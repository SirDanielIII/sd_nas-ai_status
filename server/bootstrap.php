<?php
declare(strict_types=1);

use SdNas\Status\Cache;
use SdNas\Status\Config;
use SdNas\Status\LiteLLMClient;
use SdNas\Status\StatusService;

require_once __DIR__ . '/Config.php';
require_once __DIR__ . '/LiteLLMClient.php';
require_once __DIR__ . '/HealthParser.php';
require_once __DIR__ . '/Snapshot.php';
require_once __DIR__ . '/StatusService.php';
require_once __DIR__ . '/Cache.php';

return static function (string $privateDirectory): array {
    $config = Config::fromPrivateDirectory($privateDirectory);
    $cache = new Cache($config->cacheDirectory, $config->fingerprint());
    $snapshot = $cache->remember(static function (int $checkedAt) use ($config): array {
        return StatusService::normalize((new LiteLLMClient())->check($config), $config, $checkedAt);
    });
    $snapshot['cacheSeconds'] = $config->cacheSeconds;
    $snapshot['refreshAfterSeconds'] = $config->frontendRefreshSeconds;
    if ($config->publicGatewayUrl !== null) {
        $snapshot['publicGatewayUrl'] = $config->publicGatewayUrl;
    }
    return $snapshot;
};
