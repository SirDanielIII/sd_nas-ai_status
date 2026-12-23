<?php
declare(strict_types=1);

// Built-in PHP otherwise falls back to a parent index for nonexistent paths.
// Match the Alias layout for fixture previews, without adding SPA rewrites.
$path = rawurldecode(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/');
if ($path === '/status') {
    header('Location: /status/', true, 301);
    return true;
}
$root = realpath($_SERVER['DOCUMENT_ROOT']);
$file = realpath($root . $path);
$prefix = str_replace('\\', '/', $root) . '/status/';
if ($path === '/status/' || ($file !== false && is_file($file) && str_starts_with(str_replace('\\', '/', $file), $prefix))) {
    return false;
}
http_response_code(404);
header('Content-Type: text/plain; charset=utf-8');
echo 'Not found';
return true;
