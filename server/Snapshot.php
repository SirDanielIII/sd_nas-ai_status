<?php
declare(strict_types=1);

namespace SdNas\Status;

final class Snapshot
{
    public static function create(string $gateway, string $desktop, string $homelab, ?int $checkedAt, int $ttl = 60): array
    {
        $overall = 'unknown';
        if ($gateway === 'offline') {
            $overall = 'offline';
        } elseif ($gateway === 'online') {
            if ($desktop === 'online' && $homelab === 'online') {
                $overall = 'operational';
            } elseif ($desktop === 'offline' && $homelab === 'offline') {
                $overall = 'offline';
            } elseif (in_array('online', [$desktop, $homelab], true) && in_array('offline', [$desktop, $homelab], true)) {
                $overall = 'degraded';
            }
        }
        $routing = ['status' => 'unknown', 'preferredBackend' => null];
        if ($gateway === 'offline' || ($gateway === 'online' && $desktop === 'offline' && $homelab === 'offline')) {
            $routing['status'] = 'none';
        } elseif ($gateway === 'online' && $desktop === 'online') {
            $routing = ['status' => 'primary', 'preferredBackend' => 'desktop'];
        } elseif ($gateway === 'online' && $desktop === 'offline' && $homelab === 'online') {
            $routing = ['status' => 'fallback', 'preferredBackend' => 'homelab'];
        }
        $timestamp = $checkedAt === null ? null : gmdate('Y-m-d\TH:i:s\Z', $checkedAt);
        return [
            'overall' => $overall,
            'gateway' => ['status' => $gateway, 'lastChecked' => $timestamp],
            'desktop' => ['status' => $desktop, 'lastChecked' => $timestamp],
            'homelab' => ['status' => $homelab, 'lastChecked' => $timestamp],
            'routing' => $routing,
            'updatedAt' => $timestamp,
            'expiresAt' => $checkedAt === null ? null : gmdate('Y-m-d\TH:i:s\Z', $checkedAt + $ttl),
            'stale' => $checkedAt === null,
            'refreshAfterSeconds' => 30,
        ];
    }

    public static function unknown(?int $checkedAt = null, int $ttl = 60): array
    {
        return self::create('unknown', 'unknown', 'unknown', $checkedAt, $ttl);
    }

    /** Only short public model slugs; never URLs, paths, routing aliases or obvious credentials. */
    public static function modelName(mixed $value): ?string
    {
        return is_string($value)
            && preg_match('/\A[A-Za-z0-9][A-Za-z0-9._-]{0,79}\z/', $value) === 1
            && preg_match('/\A(?:sk[-_]|hf_|sdnas[-_]|sd_nas[-_])/i', $value) !== 1
            && filter_var($value, FILTER_VALIDATE_IP) === false ? $value : null;
    }

    public static function contextLength(mixed $value): ?int
    {
        // The browser must be able to represent the exact token count.
        return is_int($value) && $value > 0 && $value <= 9_007_199_254_740_991 ? $value : null;
    }

    /** Reconstruct even cache reads through a strict allowlist. */
    public static function sanitize(mixed $value): ?array
    {
        if (!is_array($value) || !isset($value['stale']) || !is_bool($value['stale'])) {
            return null;
        }
        foreach (['gateway', 'desktop', 'homelab'] as $name) {
            if (!in_array($value[$name]['status'] ?? '', ['online', 'offline', 'unknown'], true)) {
                return null;
            }
        }
        $checked = self::timestamp($value['updatedAt'] ?? null);
        $expires = self::timestamp($value['expiresAt'] ?? null);
        if ($checked === null || $expires === null || $expires <= $checked || $expires - $checked > 3600) {
            return null;
        }
        $clean = self::create($value['gateway']['status'], $value['desktop']['status'], $value['homelab']['status'], $checked, $expires - $checked);
        foreach (['desktop', 'homelab'] as $name) {
            $model = self::modelName($value[$name]['model'] ?? null);
            if ($clean[$name]['status'] !== 'unknown' && $model !== null) {
                $clean[$name]['model'] = $model;
                $length = self::contextLength($value[$name]['contextLength'] ?? null);
                if ($length !== null) {
                    $clean[$name]['contextLength'] = $length;
                }
            }
        }
        return $value['stale'] ? self::expired($clean) : $clean;
    }

    public static function timestamp(mixed $value): ?int
    {
        if (!is_string($value) || !preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/', $value)) {
            return null;
        }
        $time = strtotime($value);
        return $time !== false && gmdate('Y-m-d\TH:i:s\Z', $time) === $value ? $time : null;
    }

    public static function expired(?array $snapshot): array
    {
        $result = self::unknown();
        if ($snapshot !== null) {
            foreach (['gateway', 'desktop', 'homelab'] as $name) {
                $result[$name]['lastChecked'] = $snapshot[$name]['lastChecked'];
            }
            $result['updatedAt'] = $snapshot['updatedAt'];
            $result['expiresAt'] = $snapshot['expiresAt'];
        }
        return $result;
    }
}
