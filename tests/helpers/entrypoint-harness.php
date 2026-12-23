<?php
declare(strict_types=1);

// Run the unmodified public entry point under CLI, where local path overrides
// are disabled, to test the actual deployment's sibling-directory resolution.
$_SERVER['DOCUMENT_ROOT'] = $argv[2];
$_SERVER['REQUEST_METHOD'] = 'GET';
$_SERVER['QUERY_STRING'] = '';
require $argv[1];
