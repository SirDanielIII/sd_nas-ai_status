<?php
declare(strict_types=1);

namespace SdNas\Status;

use Throwable;

final readonly class Cache
{
    public function __construct(private string $directory, private string $fingerprint) {}

    /** One nonblocking lock per cache. Other visitors get explicit stale/unknown evidence. */
    public function remember(callable $collect, ?int $now = null): array
    {
        $now ??= time();
        $cached = $this->read();
        if ($this->isFresh($cached, $now)) {
            return $cached;
        }
        if (!is_dir($this->directory) && !file_exists($this->directory) && !is_link($this->directory)) {
            // Create only the cache leaf, never private parents. Another worker
            // may create it concurrently; recheck after the mkdir attempt.
            @mkdir($this->directory, 0700);
            clearstatcache(true, $this->directory);
        }
        if (!is_dir($this->directory) || !is_writable($this->directory)) {
            error_log('[SDNAS status] private cache directory cannot be created or is not writable');
            return Snapshot::expired($cached);
        }
        $lock = fopen($this->directory . '/status.lock', 'c');
        if ($lock === false) {
            error_log('[SDNAS status] cannot open private cache lock file');
            return Snapshot::expired($cached);
        }
        if (!flock($lock, LOCK_EX | LOCK_NB)) {
            fclose($lock);
            return Snapshot::expired($cached);
        }
        try {
            $cached = $this->read();
            if ($this->isFresh($cached, $now)) {
                return $cached;
            }
            $snapshot = Snapshot::sanitize($collect($now));
            if ($snapshot === null) {
                $snapshot = Snapshot::unknown($now);
            }
            $this->write($snapshot);
            return $this->isFresh($snapshot, time()) ? $snapshot : Snapshot::expired($snapshot);
        } catch (Throwable) {
            error_log('[SDNAS status] upstream collection or private cache write failed; check PHP cURL and cache permissions');
            return Snapshot::expired($cached);
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    private function isFresh(?array $snapshot, int $now): bool
    {
        return $snapshot !== null && !$snapshot['stale']
            && Snapshot::timestamp($snapshot['updatedAt']) <= $now
            && Snapshot::timestamp($snapshot['expiresAt']) > $now;
    }

    private function read(): ?array
    {
        $path = $this->directory . '/status.json';
        if (!is_file($path) || filesize($path) > 16384) {
            return null;
        }
        $data = json_decode(file_get_contents($path) ?: '', true);
        if (!is_array($data) || ($data['version'] ?? null) !== 1 || ($data['fingerprint'] ?? '') !== $this->fingerprint) {
            return null;
        }
        return Snapshot::sanitize($data['snapshot'] ?? null);
    }

    private function write(array $snapshot): void
    {
        $path = tempnam($this->directory, 'status-');
        if ($path === false) {
            throw new \RuntimeException('Private cache unavailable.');
        }
        try {
            chmod($path, 0600);
            $written = file_put_contents($path, json_encode([
                'version' => 1, 'fingerprint' => $this->fingerprint, 'snapshot' => $snapshot,
            ], JSON_THROW_ON_ERROR), LOCK_EX);
            if ($written === false || !rename($path, $this->directory . '/status.json')) {
                throw new \RuntimeException('Private cache unavailable.');
            }
        } finally {
            if (is_file($path)) {
                unlink($path);
            }
        }
    }
}
