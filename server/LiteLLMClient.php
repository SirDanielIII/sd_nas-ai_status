<?php
declare(strict_types=1);

namespace SdNas\Status;

use RuntimeException;

final readonly class UpstreamResponse
{
    public function __construct(
        public int $httpCode = 0,
        public string $body = '',
        public string $failure = '',
    ) {}
}

final class LiteLLMClient
{
    /** Only administrator-configured destinations. Never accepts browser input. */
    public function check(Config $config): array
    {
        if (!extension_loaded('curl')) {
            throw new RuntimeException('cURL unavailable.');
        }
        $multi = curl_multi_init();
        $handles = [];
        $urls = ['gateway' => $config->livenessUrl, 'health' => $config->healthUrl];
        if ($config->modelInfoUrl !== null) {
            $urls['modelInfo'] = $config->modelInfoUrl;
        }
        $bodies = [];
        try {
            foreach ($urls as $name => $url) {
                $bodies[$name] = '';
                $handle = curl_init($url);
                curl_setopt_array($handle, [
                    CURLOPT_HTTPGET => true,
                    CURLOPT_FOLLOWLOCATION => false,
                    CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                    CURLOPT_CONNECTTIMEOUT => $config->connectTimeout,
                    // Optional metadata should not hold up a completed health check for the full timeout.
                    CURLOPT_TIMEOUT => $name === 'modelInfo' ? $config->connectTimeout : $config->requestTimeout,
                    CURLOPT_SSL_VERIFYPEER => true,
                    CURLOPT_SSL_VERIFYHOST => 2,
                    // Never send private credentials through an ambient HTTP proxy.
                    CURLOPT_PROXY => '',
                    CURLOPT_HTTPHEADER => ['Accept: application/json', 'Authorization: Bearer ' . $config->apiKey],
                    CURLOPT_USERAGENT => 'SDNAS-Status/1.1',
                    CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (&$bodies, $name): int {
                        if (strlen($bodies[$name]) + strlen($chunk) > 1048576) {
                            return 0;
                        }
                        $bodies[$name] .= $chunk;
                        return strlen($chunk);
                    },
                ]);
                $handles[$name] = $handle;
                curl_multi_add_handle($multi, $handle);
            }
            do {
                $code = curl_multi_exec($multi, $running);
                if ($code !== CURLM_OK) {
                    throw new RuntimeException('Health transport unavailable.');
                }
                if ($running > 0 && curl_multi_select($multi, 0.2) === -1) {
                    usleep(1000);
                }
            } while ($running > 0);

            $results = [];
            foreach ($handles as $name => $handle) {
                $error = curl_errno($handle);
                // Timeouts, TLS/DNS errors and oversized bodies are inconclusive.
                $failure = match ($error) {
                    CURLE_OK => '',
                    CURLE_COULDNT_CONNECT => 'unreachable',
                    CURLE_OPERATION_TIMEDOUT => 'timeout',
                    default => 'transport',
                };
                $results[$name] = new UpstreamResponse(
                    (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE),
                    $error === CURLE_OK ? $bodies[$name] : '',
                    $failure,
                );
            }
            return $results;
        } finally {
            foreach ($handles as $handle) {
                curl_multi_remove_handle($multi, $handle);
            }
            curl_multi_close($multi);
        }
    }
}
