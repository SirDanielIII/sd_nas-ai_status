<?php
declare(strict_types=1);

require __DIR__ . '/../../server/bootstrap.php';

$cache = new \SdNas\Status\Cache($argv[1], 'concurrent-fixture');
$result = $cache->remember(static function (int $now) use ($argv): array {
    file_put_contents($argv[2], '1', FILE_APPEND | LOCK_EX);
    usleep(250000);
    return \SdNas\Status\Snapshot::create('online', 'online', 'online', $now);
});
echo json_encode($result, JSON_THROW_ON_ERROR);
