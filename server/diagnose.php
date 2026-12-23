<?php
declare(strict_types=1);

// Private CLI-only deployment checks. Never calls LiteLLM or prints .env values.
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
ini_set('display_errors', '0');
$failed = false;
$check = static function (bool $ok, string $label) use (&$failed): void {
    echo ($ok ? 'PASS ' : 'FAIL ') . $label . PHP_EOL;
    $failed = $failed || !$ok;
};
$check(PHP_VERSION_ID >= 80300, 'PHP 8.3+');
$check(extension_loaded('curl'), 'cURL enabled in this PHP runtime');
$private = dirname(__DIR__);
$public = dirname($private) . '/sd_nas-ai_status';
$check(is_file($public . '/api/status.php') && is_readable($public . '/api/status.php'), 'public entry point in the expected sibling directory');
$filesReady = true;
foreach (['bootstrap.php', 'Config.php', 'LiteLLMClient.php', 'HealthParser.php', 'Snapshot.php', 'StatusService.php', 'Cache.php'] as $file) {
    $ok = is_file(__DIR__ . '/' . $file) && is_readable(__DIR__ . '/' . $file);
    $check($ok, 'private source: ' . $file);
    $filesReady = $filesReady && $ok;
}
$check(is_file($private . '/.env') && is_readable($private . '/.env'), 'private .env exists and is readable');
if ($filesReady && PHP_VERSION_ID >= 80300) {
    try {
        require_once __DIR__ . '/Config.php';
        \SdNas\Status\Config::fromPrivateDirectory($private);
        $check(true, 'private configuration is valid');
    } catch (Throwable $error) {
        $reasons = [
            'Private configuration unavailable.' => 'file unavailable or too large',
            'Invalid private configuration.' => 'invalid values, placeholder key, duplicate IDs, or timeout limits',
            'Invalid endpoint configuration.' => 'endpoint URLs must be HTTP(S), without credentials, query strings or fragments',
            'Duplicate configuration value.' => 'duplicate variable names',
            'Invalid quoted configuration.' => 'unbalanced quotes',
            'Missing private configuration.' => 'missing required health URLs, API key or deployment IDs',
            'Invalid numeric configuration.' => 'non-integer cache/timeout settings',
        ];
        $check(false, 'private configuration: ' . ($reasons[$error->getMessage()] ?? 'cannot load configuration; check dotenv syntax and transferred source versions'));
    }
}
$cache = $private . '/cache';
$check(is_dir($cache) && is_writable($cache), 'private cache directory exists and is writable');
foreach (['status.lock', 'status.json'] as $name) {
    if (file_exists($cache . '/' . $name)) {
        $check(is_readable($cache . '/' . $name) && is_writable($cache . '/' . $name), 'existing cache file readable/writable: ' . $name);
    }
}
if (is_dir($cache) && is_writable($cache)) {
    $temp = tempnam($cache, 'diagnose-');
    $next = $temp === false ? null : $temp . '.renamed';
    $handle = false;
    try {
        $handle = $temp === false ? false : fopen($temp, 'r+');
        $ok = $handle !== false && flock($handle, LOCK_EX | LOCK_NB) && fwrite($handle, 'test') === 4;
        if ($handle !== false) {
            flock($handle, LOCK_UN);
            fclose($handle);
            $handle = false;
        }
        $check($ok && rename($temp, $next), 'cache file creation, writing, locking and atomic rename');
    } finally {
        if ($handle !== false) { fclose($handle); }
        foreach ([$temp, $next] as $file) {
            if (is_string($file) && is_file($file)) { unlink($file); }
        }
    }
}
if (isset($argv[1])) {
    $root = realpath($argv[1]);
    $normalize = static fn (string $path): string => strtolower(str_replace('\\', '/', rtrim($path, '/\\')));
    $privatePath = $normalize($private);
    $rootPath = $root === false ? '' : $normalize($root);
    $check($root !== false && $privatePath !== $rootPath && !str_starts_with($privatePath, $rootPath . '/'), 'private directory is outside the supplied Apache DocumentRoot');
}
echo "No upstream requests were made. CLI checks do not verify Apache/FPM extensions or open_basedir restrictions.\n";
exit($failed ? 1 : 0);
