<?php
declare(strict_types=1);

$lock = fopen($argv[1], 'c');
flock($lock, LOCK_EX);
echo "locked\n";
flush();
sleep((int) ($argv[2] ?? 15));
flock($lock, LOCK_UN);
fclose($lock);
