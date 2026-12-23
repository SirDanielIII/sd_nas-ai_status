<?php
declare(strict_types=1);

namespace SdNas\Status;

final class StatusService
{
    public static function normalize(array $responses, Config $config, int $checkedAt): array
    {
        $gatewayResponse = $responses['gateway'] ?? new UpstreamResponse();
        $healthResponse = $responses['health'] ?? new UpstreamResponse();
        $gateway = HealthParser::gateway($gatewayResponse);
        $backends = HealthParser::deployments($healthResponse, $config, $responses['modelInfo'] ?? null);
        // A successful health reply contradicts an unavailable liveness endpoint.
        if ($gateway === 'offline' && $healthResponse->failure === '' && $healthResponse->httpCode === 200) {
            $gateway = 'unknown';
        }
        $snapshot = Snapshot::create($gateway, $backends['desktop']['status'], $backends['homelab']['status'], $checkedAt, $config->cacheSeconds);
        foreach ($backends as $backend => $details) {
            $snapshot[$backend] += $details;
        }
        return $snapshot;
    }
}
