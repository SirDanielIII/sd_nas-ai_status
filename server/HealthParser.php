<?php
declare(strict_types=1);

namespace SdNas\Status;

use JsonException;

final class HealthParser
{
    public static function gateway(UpstreamResponse $response): string
    {
        if ($response->failure !== '') {
            return $response->failure === 'unreachable' ? 'offline' : 'unknown';
        }
        if ($response->httpCode >= 500 && $response->httpCode <= 599) {
            return 'offline';
        }
        if ($response->httpCode !== 200) {
            return 'unknown';
        }
        // A 200 HTML login page or reverse proxy fallback is not LiteLLM liveness.
        try {
            $body = json_decode($response->body, true, 32, JSON_THROW_ON_ERROR);
        } catch (JsonException) {
            return 'unknown';
        }
        return $body === "I'm alive!" || (is_array($body) && ($body['status'] ?? null) === 'healthy')
            ? 'online' : 'unknown';
    }

    private static function modelName(mixed $model): ?string
    {
        if (is_string($model) && str_starts_with($model, 'openai/')) {
            $model = substr($model, strlen('openai/'));
        }
        return Snapshot::modelName($model);
    }

    private static function payload(?UpstreamResponse $response): ?array
    {
        if ($response === null || $response->failure !== '' || $response->httpCode !== 200) {
            return null;
        }
        $body = json_decode($response->body, true, 64);
        return is_array($body) && !isset($body['error']) ? $body : null;
    }

    private static function contextLength(array $entry): ?int
    {
        // max_tokens may be an output limit, including on a health probe.
        return Snapshot::contextLength($entry['model_info']['context_length'] ?? $entry['context_length']
            ?? $entry['model_info']['max_input_tokens'] ?? $entry['max_input_tokens'] ?? null);
    }

    private static function resolveContextLength(array $lengths, array $catalog, string $id, string $model): ?int
    {
        foreach ($catalog as $entry) {
            if (($entry['model_info']['id'] ?? null) !== $id) {
                continue;
            }
            // A deployment may have switched models between the two responses.
            $reported = $entry['litellm_params']['model'] ?? null;
            if ($reported !== null && self::modelName($reported) !== $model) {
                continue;
            }
            $length = self::contextLength($entry);
            if ($length !== null) {
                $lengths[] = $length;
            }
        }
        return count(array_unique($lengths)) === 1 ? $lengths[0] : null;
    }

    /** @return array<string, array{status: string, model?: string, contextLength?: int}> */
    public static function deployments(UpstreamResponse $response, Config $config, ?UpstreamResponse $modelInfo = null): array
    {
        $unknown = ['desktop' => ['status' => 'unknown'], 'homelab' => ['status' => 'unknown']];
        $body = self::payload($response);
        if (!isset($body['healthy_endpoints'], $body['unhealthy_endpoints'])
            || !is_array($body['healthy_endpoints']) || !array_is_list($body['healthy_endpoints'])
            || !is_array($body['unhealthy_endpoints']) || !array_is_list($body['unhealthy_endpoints'])) {
            return $unknown;
        }
        $evidence = ['desktop' => [], 'homelab' => []];
        $modelEvidence = ['desktop' => [], 'homelab' => []];
        $lengths = ['desktop' => [], 'homelab' => []];
        $deployments = ['desktop' => $config->desktopId, 'homelab' => $config->homelabId];
        foreach (['healthy_endpoints' => 'online', 'unhealthy_endpoints' => 'offline'] as $group => $state) {
            foreach ($body[$group] as $entry) {
                if (!is_array($entry) || array_is_list($entry)) {
                    return $unknown;
                }
                // Only explicit deployment identities. Never model aliases, API bases, ordering or totals.
                $ids = [];
                if (isset($entry['model_id']) && is_string($entry['model_id'])) {
                    $ids[] = $entry['model_id'];
                }
                if (isset($entry['model_info']['id']) && is_string($entry['model_info']['id'])) {
                    $ids[] = $entry['model_info']['id'];
                }
                $ids = array_values(array_unique($ids));
                foreach ($deployments as $backend => $id) {
                    if (!in_array($id, $ids, true)) {
                        continue;
                    }
                    $authFailure = in_array((string) ($entry['exception_status'] ?? ''), ['401', '403'], true)
                        || (is_string($entry['error'] ?? null)
                            && preg_match('/AuthenticationError|PermissionDeniedError|Unauthorized|Forbidden|invalid.api.key|authentication.failed/i', $entry['error']) === 1);
                    $contradiction = $state === 'online' && (isset($entry['error']) || isset($entry['exception_status']));
                    $observed = count($ids) !== 1 || $authFailure || $contradiction ? 'unknown' : $state;
                    $evidence[$backend][] = $observed;
                    $modelEvidence[$backend][] = self::modelName($entry['model'] ?? null);
                    $length = self::contextLength($entry);
                    if ($length !== null) {
                        $lengths[$backend][] = $length;
                    }
                }
            }
        }
        $catalog = self::payload($modelInfo)['data'] ?? [];
        if (!is_array($catalog) || !array_is_list($catalog)) {
            $catalog = [];
        }
        $result = $unknown;
        foreach ($evidence as $backend => $states) {
            $states = array_unique($states);
            $result[$backend]['status'] = count($states) === 1 ? reset($states) : 'unknown';
            $names = array_unique($modelEvidence[$backend]);
            if ($result[$backend]['status'] === 'unknown' || count($names) !== 1 || !is_string(reset($names))) {
                continue;
            }
            $result[$backend]['model'] = $names[0];
            $length = self::resolveContextLength($lengths[$backend], $catalog, $deployments[$backend], $names[0]);
            if ($length !== null) {
                $result[$backend]['contextLength'] = $length;
            }
        }
        return $result;
    }
}
