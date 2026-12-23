<?php
declare(strict_types=1);

namespace SdNas\Status;

use RuntimeException;

final readonly class Config
{
    public ?string $modelInfoUrl;
    public ?string $publicGatewayUrl;

    public function __construct(
        public string $healthUrl,
        public string $livenessUrl,
        public string $apiKey,
        public string $desktopId,
        public string $homelabId,
        public string $cacheDirectory,
        public int $cacheSeconds = 60,
        public int $connectTimeout = 3,
        public int $requestTimeout = 20,
        public int $frontendRefreshSeconds = 30,
        ?string $publicGatewayUrl = null,
    ) {
        $this->publicGatewayUrl = self::publicGatewayUrl($publicGatewayUrl);
        foreach ([$healthUrl, $livenessUrl] as $url) {
            $parts = parse_url($url);
            if (!is_array($parts) || !in_array($parts['scheme'] ?? '', ['http', 'https'], true)
                || empty($parts['host']) || isset($parts['user']) || isset($parts['pass'])
                || isset($parts['fragment']) || isset($parts['query']) || preg_match('/[\s\x00-\x1f]/', $url)) {
                throw new RuntimeException('Invalid endpoint configuration.');
            }
        }
        // Preserve reverse-proxy prefixes and only infer a sibling of /health.
        $path = rtrim((string) parse_url($healthUrl, PHP_URL_PATH), '/');
        $this->modelInfoUrl = str_ends_with($path, '/health')
            ? substr(rtrim($healthUrl, '/'), 0, -strlen('/health')) . '/model/info' : null;
        if ($apiKey === '' || str_contains($apiKey, 'REPLACE_') || preg_match('/[\r\n\x00]/', $apiKey)
            || $desktopId === '' || $homelabId === '' || $desktopId === $homelabId
            || $cacheSeconds < 15 || $cacheSeconds > 3600 || $connectTimeout < 1
            || $requestTimeout < $connectTimeout || $requestTimeout > 20
            || $frontendRefreshSeconds < 15 || $frontendRefreshSeconds > 3600) {
            throw new RuntimeException('Invalid private configuration.');
        }
    }

    public static function fromPrivateDirectory(string $directory): self
    {
        $values = self::readEnv($directory . '/.env');
        return new self(
            self::required($values, 'LITELLM_HEALTH_URL'),
            self::required($values, 'LITELLM_LIVENESS_URL'),
            self::required($values, 'LITELLM_API_KEY'),
            self::required($values, 'DEPLOYMENT_DESKTOP'),
            self::required($values, 'DEPLOYMENT_HOMELAB'),
            $directory . '/cache',
            self::integer($values, 'STATUS_CACHE_SECONDS', 60),
            self::integer($values, 'CONNECT_TIMEOUT_SECONDS', 3),
            self::integer($values, 'REQUEST_TIMEOUT_SECONDS', 20),
            self::integer($values, 'FRONTEND_REFRESH_SECONDS', 30),
            $values['PUBLIC_GATEWAY_URL'] ?? null,
        );
    }

    /** Only an explicitly configured public address may be displayed. */
    public static function publicGatewayUrl(mixed $value): ?string
    {
        if (!is_string($value) || filter_var($value, FILTER_VALIDATE_URL) === false || str_contains($value, '\\')) {
            return null;
        }
        $parts = parse_url($value);
        return in_array(strtolower($parts['scheme'] ?? ''), ['http', 'https'], true)
            && !isset($parts['user']) && !isset($parts['pass'])
            && !isset($parts['query']) && !isset($parts['fragment']) ? $value : null;
    }

    /** A change of endpoint, credential or identity invalidates old evidence. */
    public function fingerprint(): string
    {
        return hash('sha256', json_encode([
            $this->healthUrl, $this->livenessUrl, $this->modelInfoUrl, $this->apiKey,
            $this->desktopId, $this->homelabId, $this->cacheSeconds,
            $this->connectTimeout, $this->requestTimeout,
        ], JSON_THROW_ON_ERROR));
    }

    /** Minimal dotenv reader: no evaluation, interpolation, exports or process mutation. */
    private static function readEnv(string $path): array
    {
        if (!is_file($path) || !is_readable($path) || filesize($path) > 32768) {
            throw new RuntimeException('Private configuration unavailable.');
        }
        $values = [];
        foreach (file($path, FILE_IGNORE_NEW_LINES) ?: [] as $index => $line) {
            $line = trim($index === 0 ? preg_replace('/^\xEF\xBB\xBF/', '', $line) : $line);
            if ($line === '' || str_starts_with($line, '#')) {
                continue;
            }
            if (!preg_match('/^([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/', $line, $matches)) {
                throw new RuntimeException('Invalid private configuration.');
            }
            [, $name, $value] = $matches;
            if (array_key_exists($name, $values)) {
                throw new RuntimeException('Duplicate configuration value.');
            }
            if (str_starts_with($value, '"') || str_starts_with($value, "'")) {
                $quote = $value[0];
                if (strlen($value) < 2 || !str_ends_with($value, $quote)) {
                    throw new RuntimeException('Invalid quoted configuration.');
                }
                $value = substr($value, 1, -1);
            } else {
                $value = trim(preg_replace('/\s+#.*$/', '', $value));
            }
            $values[$name] = $value;
        }
        return $values;
    }

    private static function required(array $values, string $name): string
    {
        if (!isset($values[$name]) || $values[$name] === '') {
            throw new RuntimeException('Missing private configuration.');
        }
        return $values[$name];
    }

    private static function integer(array $values, string $name, int $default): int
    {
        $value = $values[$name] ?? (string) $default;
        if (!preg_match('/^[0-9]{1,5}$/', $value)) {
            throw new RuntimeException('Invalid numeric configuration.');
        }
        return (int) $value;
    }
}
