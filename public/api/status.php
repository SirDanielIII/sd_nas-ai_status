<?php
declare(strict_types=1);

// This is the ONLY public PHP file. Vite copies it without compilation.
ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, max-age=0');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
header('X-Frame-Options: DENY');
header('Cross-Origin-Resource-Policy: same-origin');

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    header('Allow: GET');
    http_response_code(405);
    echo '{"error":"Method not allowed"}';
    exit;
}
// No public query controls (not even force-refresh) can affect upstream requests.
if (($_SERVER['QUERY_STRING'] ?? '') !== '') {
    http_response_code(400);
    echo '{"error":"Query parameters are not supported"}';
    exit;
}

$unknown = [
    'overall' => 'unknown',
    'gateway' => ['status' => 'unknown', 'lastChecked' => null],
    'desktop' => ['status' => 'unknown', 'lastChecked' => null],
    'homelab' => ['status' => 'unknown', 'lastChecked' => null],
    'cacheSeconds' => 60,
    'routing' => ['status' => 'unknown', 'preferredBackend' => null],
    'updatedAt' => null, 'expiresAt' => null, 'stale' => true, 'refreshAfterSeconds' => 30,
];

$stage = 'resolve-private-directory';
try {
    // .../Websites/sd_nas-ai_status/api -> .../Websites
    // Independent of the source checkout and of any development-machine path.
    $publicDirectory = dirname(__DIR__);
    $privateDirectory = dirname($publicDirectory) . '/sd_nas-ai_status_private';
    // CLI-server-only override supports a local document root containing /status/.
    // Apache/FPM never consults this override or any browser-supplied parameter.
    if (PHP_SAPI === 'cli-server' && getenv('SDNAS_LOCAL_PRIVATE_DIR') !== false) {
        $privateDirectory = (string) getenv('SDNAS_LOCAL_PRIVATE_DIR');
    }
    $privateDirectory = realpath($privateDirectory);
    $documentRoot = realpath($_SERVER['DOCUMENT_ROOT'] ?? $publicDirectory);
    if ($privateDirectory === false || $documentRoot === false) {
        throw new RuntimeException('Private implementation unavailable.');
    }
    $stage = 'check-private-directory-boundary';
    $normalize = static fn (string $path): string => strtolower(str_replace('\\', '/', rtrim($path, '/\\')));
    $privatePath = $normalize($privateDirectory);
    $rootPath = $normalize($documentRoot);
    $publicPath = $normalize($publicDirectory);
    if ($privatePath === $rootPath || str_starts_with($privatePath, $rootPath . '/')
        || $privatePath === $publicPath || str_starts_with($privatePath, $publicPath . '/')) {
        throw new RuntimeException('Private implementation must be outside the document root.');
    }
    $stage = 'load-private-bootstrap';
    $handler = require $privateDirectory . '/server/bootstrap.php';
    $stage = 'load-config-and-run-status-service';
    $result = $handler($privateDirectory);
    // Even a handler's result passes the allowlist immediately before output.
    // Keep status reporting working during a staged public/private upgrade.
    $interval = static fn (mixed $value, int $default): int => is_int($value) && $value >= 15 && $value <= 3600 ? $value : $default;
    $refreshSeconds = $interval($result['refreshAfterSeconds'] ?? null, 30);
    $cacheSeconds = $interval($result['cacheSeconds'] ?? null, 60);
    $publicGatewayUrl = isset($result['publicGatewayUrl'])
        ? \SdNas\Status\Config::publicGatewayUrl($result['publicGatewayUrl']) : null;
    $result = \SdNas\Status\Snapshot::sanitize($result) ?? $unknown;
    $result['refreshAfterSeconds'] = $refreshSeconds;
    $result['cacheSeconds'] = $cacheSeconds;
    if ($publicGatewayUrl !== null) {
        $result['publicGatewayUrl'] = $publicGatewayUrl;
    }
    if ($result['stale']) {
        http_response_code(503);
        header('Retry-After: ' . $refreshSeconds);
    }
    echo json_encode($result, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
} catch (Throwable) {
    error_log('[SDNAS status] startup failed at ' . $stage . '; run the private CLI diagnose.php checks');
    http_response_code(503);
    header('Retry-After: 30');
    echo json_encode($unknown, JSON_THROW_ON_ERROR);
}
