<?php
declare(strict_types=1);

use SdNas\Status\Cache;
use SdNas\Status\Config;
use SdNas\Status\HealthParser;
use SdNas\Status\Snapshot;
use SdNas\Status\StatusService;
use SdNas\Status\UpstreamResponse;

require __DIR__ . '/../../server/bootstrap.php';

$passed = 0;
function test(string $name, callable $run): void
{
    global $passed;
    try {
        $run();
        $passed++;
        echo "PASS $name\n";
    } catch (Throwable $error) {
        fwrite(STDERR, "FAIL $name: {$error->getMessage()}\n");
        exit(1);
    }
}
function same(mixed $actual, mixed $expected): void
{
    if ($actual !== $expected) {
        throw new RuntimeException(json_encode(['expected' => $expected, 'actual' => $actual], JSON_THROW_ON_ERROR));
    }
}
function response(mixed $body, int $code = 200, string $failure = ''): UpstreamResponse
{
    return new UpstreamResponse($code, json_encode($body, JSON_THROW_ON_ERROR), $failure);
}
$config = new Config('http://localhost/health', 'http://localhost/health/liveliness', 'fixture-only-key', 'example-desktop', 'example-homelab', sys_get_temp_dir());
$fixtures = json_decode(file_get_contents(__DIR__ . '/../fixtures/health.json'), true, 64, JSON_THROW_ON_ERROR);
$expected = json_decode(file_get_contents(__DIR__ . '/../fixtures/public-states.json'), true, 64, JSON_THROW_ON_ERROR);
$now = time();

test('PHP 8.3+ and cURL are available', function (): void {
    same(PHP_VERSION_ID >= 80300, true);
    same(extension_loaded('curl'), true);
});

foreach ($expected as $case) {
    if ($case['name'] === 'stale') {
        continue;
    }
    test('fixture: ' . $case['name'], function () use ($case, $fixtures, $config, $now): void {
        $gateway = response("I'm alive!");
        $health = response($fixtures[$case['name']] ?? $fixtures['both-online']);
        switch ($case['name']) {
            case 'gateway-offline':
                $gateway = $health = new UpstreamResponse(0, '', 'unreachable');
                break;
            case 'auth-failure':
                $health = response(['error' => 'Unauthorized'], 401);
                break;
            case 'malformed':
                $health = new UpstreamResponse(200, '{broken');
                break;
            case 'partial-timeout':
                $gateway = new UpstreamResponse(0, '', 'timeout');
                break;
            case 'health-timeout':
                $health = new UpstreamResponse(0, '', 'timeout');
                break;
        }
        $result = StatusService::normalize(['gateway' => $gateway, 'health' => $health], $config, $now);
        foreach (['gateway', 'desktop', 'homelab'] as $key) {
            same($result[$key]['status'], $case[$key]);
        }
        same($result['overall'], $case['overall']);
        same($result['routing']['status'], $case['routing']);
        same($result['stale'], false);
    });
}

test('missing, malformed and totals-only payloads never establish deployment health', function () use ($config): void {
    foreach ([null, [], ['healthy_count' => 2, 'unhealthy_count' => 0], ['healthy_endpoints' => 'bad', 'unhealthy_endpoints' => []], ['healthy_endpoints' => [null], 'unhealthy_endpoints' => []]] as $body) {
        same(HealthParser::deployments(response($body), $config), ['desktop' => ['status' => 'unknown'], 'homelab' => ['status' => 'unknown']]);
    }
});
test('nested model_info.id is accepted; conflicting explicit identities are unknown', function () use ($config): void {
    $body = ['healthy_endpoints' => [['model_info' => ['id' => 'example-desktop']], ['model_id' => 'example-homelab']], 'unhealthy_endpoints' => []];
    same(HealthParser::deployments(response($body), $config), ['desktop' => ['status' => 'online'], 'homelab' => ['status' => 'online']]);
    $body['healthy_endpoints'][0]['model_id'] = 'example-homelab';
    same(HealthParser::deployments(response($body), $config), ['desktop' => ['status' => 'unknown'], 'homelab' => ['status' => 'unknown']]);
});
test('upstream authentication failures never claim a backend outage', function () use ($config, $fixtures): void {
    foreach ([401, 403] as $code) {
        same(HealthParser::gateway(response(['error' => 'bad key'], $code)), 'unknown');
        same(HealthParser::deployments(response($fixtures['both-online'], $code), $config), ['desktop' => ['status' => 'unknown'], 'homelab' => ['status' => 'unknown']]);
        $body = $fixtures['both-offline'];
        foreach ($body['unhealthy_endpoints'] as &$entry) { $entry['exception_status'] = $code; }
        unset($entry);
        same(HealthParser::deployments(response($body), $config), ['desktop' => ['status' => 'unknown'], 'homelab' => ['status' => 'unknown']]);
    }
});
test('liveness requires a recognized body; TLS/DNS/timeouts are inconclusive', function (): void {
    foreach ([new UpstreamResponse(200, '<html>Login</html>'), new UpstreamResponse(200, '{}'), new UpstreamResponse(0, '', 'transport'), new UpstreamResponse(0, '', 'timeout')] as $response) {
        same(HealthParser::gateway($response), 'unknown');
    }
    same(HealthParser::gateway(response(['status' => 'shutting_down'], 503)), 'offline');
});
test('older health entries with authentication errors remain Unknown without an HTTP code', function () use ($config): void {
    $body = ['healthy_endpoints' => [], 'unhealthy_endpoints' => [
        ['model_id' => 'example-desktop', 'error' => 'litellm.AuthenticationError: invalid key'],
        ['model_id' => 'example-homelab', 'error' => 'Unauthorized'],
    ]];
    same(HealthParser::deployments(response($body), $config), ['desktop' => ['status' => 'unknown'], 'homelab' => ['status' => 'unknown']]);
});
test('contradictory gateway results do not establish an outage', function () use ($config, $fixtures, $now): void {
    $result = StatusService::normalize(['gateway' => response('Unavailable', 503), 'health' => response($fixtures['both-online'])], $config, $now);
    same($result['overall'], 'unknown');
    same($result['gateway']['status'], 'unknown');
});
test('public snapshot excludes arbitrary fields, errors, addresses and credentials', function () use ($config, $fixtures, $now): void {
    $body = $fixtures['both-online'];
    $body['healthy_endpoints'][0] += ['api_key' => 'do-not-leak', 'api_base' => 'http://secret-host:1234', 'raw_request_typed_dict' => ['secret' => true]];
    $result = StatusService::normalize(['gateway' => response("I'm alive!"), 'health' => response($body)], $config, $now);
    $result['secret'] = 'do-not-leak';
    $result['publicGatewayUrl'] = 'https://secret-host/v1/';
    $clean = Snapshot::sanitize($result);
    foreach (['do-not-leak', 'secret-host', 'model_id', $config->desktopId, $config->homelabId, 'api_key'] as $secret) {
        same(str_contains(json_encode($clean, JSON_THROW_ON_ERROR), $secret), false);
    }
});
test('reported model labels survive sanitization and expire with health evidence', function () use ($config, $fixtures, $now): void {
    $result = StatusService::normalize(['gateway' => response("I'm alive!"), 'health' => response($fixtures['both-online'])], $config, $now);
    same($result['desktop']['model'], 'qwen4-35b');
    same($result['homelab']['model'], 'bonsai-27b');
    same(Snapshot::sanitize($result), $result);
    same(isset(Snapshot::expired($result)['desktop']['model']), false);
    $result['desktop']['model'] = 'http://private-host:18020/v1';
    same(isset(Snapshot::sanitize($result)['desktop']['model']), false);
});
test('model discovery rejects aliases, unsafe names and ambiguous deployment evidence', function () use ($config, $fixtures, $now): void {
    $base = $fixtures['both-online'];
    foreach ([null, 'SD_NAS-example-auto', 'sk-local-secret', 'hf_secret', 'http://private:18020', 'C:/models/private', '<script>', '192.168.2.18', str_repeat('a', 81)] as $bad) {
        $body = $base;
        $body['healthy_endpoints'][0]['model'] = $bad;
        $states = HealthParser::deployments(response($body), $config);
        same($states['desktop'], ['status' => 'online']);
        same($states['homelab']['model'], 'bonsai-27b');
    }
    $base['healthy_endpoints'][] = ['model_id' => 'example-desktop', 'model' => 'openai/different-model'];
    same(HealthParser::deployments(response($base), $config)['desktop'], ['status' => 'online']);
    $base['unhealthy_endpoints'][] = ['model_id' => 'example-desktop', 'model' => 'openai/qwen4-35b', 'exception_status' => 503];
    same(HealthParser::deployments(response($base), $config)['desktop'], ['status' => 'unknown']);
    same(HealthParser::deployments(response($base, 401), $config)['homelab'], ['status' => 'unknown']);
});
test('context follows the deployment even for identical model names and reversed order', function () use ($config, $fixtures, $now): void {
    $body = $fixtures['both-online'];
    $body['healthy_endpoints'][0]['model'] = $body['healthy_endpoints'][1]['model'] = 'openai/new-model';
    $catalog = ['data' => [
        ['model_info' => ['id' => $config->homelabId, 'max_input_tokens' => 32768]],
        ['model_info' => ['id' => 'another-id', 'max_input_tokens' => 512]],
        ['model_info' => ['id' => $config->desktopId, 'max_input_tokens' => 131072], 'litellm_params' => ['model' => 'openai/new-model', 'api_key' => 'private']],
    ]];
    $result = StatusService::normalize(['health' => response($body), 'modelInfo' => response($catalog)], $config, $now);
    same($result['desktop']['contextLength'], 131072);
    same($result['homelab']['contextLength'], 32768);
    same(str_contains(json_encode($result), 'private'), false);
    same(Snapshot::sanitize($result), $result);
    same(isset(Snapshot::expired($result)['desktop']['contextLength']), false);
    $result['desktop']['model'] = 'sk-secret';
    same(isset(Snapshot::sanitize($result)['desktop']['contextLength']), false);
    $catalog['data'][2]['model_info']['max_input_tokens'] = 65536;
    same(HealthParser::deployments(response($body), $config, response($catalog))['desktop']['contextLength'], 65536);
});
test('a direct route cannot fill a missing context on the automatic homelab deployment', function () use ($config, $fixtures): void {
    $body = $fixtures['both-online'];
    $body['healthy_endpoints'][1]['model'] = 'openai/bonsai-2.5-27b';
    $catalog = ['data' => [
        ['model_name' => 'SD_NAS-example-auto', 'model_info' => ['id' => $config->desktopId, 'max_input_tokens' => 1048576]],
        ['model_name' => 'SD_NAS-example-auto', 'model_info' => ['id' => $config->homelabId]],
        ['model_info' => ['id' => 'example-desktop-direct', 'max_input_tokens' => 1048576]],
        ['model_info' => ['id' => 'example-homelab-direct', 'max_input_tokens' => 98304]],
    ]];
    $states = HealthParser::deployments(response($body), $config, response($catalog));
    same($states['desktop']['contextLength'], 1048576);
    same($states['homelab'], ['status' => 'online', 'model' => 'bonsai-2.5-27b']);
    $catalog['data'][1]['model_info']['max_input_tokens'] = 98304;
    same(HealthParser::deployments(response($body), $config, response($catalog))['homelab']['contextLength'], 98304);
});
test('unavailable, conflicting or mismatched metadata never changes health or labels', function () use ($config, $fixtures): void {
    $health = response($fixtures['both-online']);
    $entry = ['model_info' => ['id' => $config->desktopId, 'max_input_tokens' => 4096]];
    $conflict = ['model_info' => ['id' => $config->desktopId, 'max_input_tokens' => 8192]];
    foreach ([new UpstreamResponse(0, '', 'timeout'), new UpstreamResponse(200, '{'), response(['data' => [$entry]], 403),
        response(['data' => [$entry, $conflict]]), response(['data' => [$entry + ['litellm_params' => ['model' => 'openai/old-model']]]]),
        response(['data' => [['model_info' => ['id' => $config->desktopId, 'max_tokens' => 8, 'max_output_tokens' => 4096]]]]),
    ] as $metadata) {
        same(HealthParser::deployments($health, $config, $metadata), HealthParser::deployments($health, $config));
    }
});
test('inline context is validated at collection and cache read', function () use ($config, $fixtures, $now): void {
    $body = $fixtures['both-online'];
    $body['healthy_endpoints'][0]['model_info'] = ['max_input_tokens' => 4096];
    $body['healthy_endpoints'][1]['context_length'] = 32000;
    $result = StatusService::normalize(['health' => response($body)], $config, $now);
    same($result['desktop']['contextLength'], 4096);
    same($result['homelab']['contextLength'], 32000);
    foreach ([null, true, 0, -1, 1.5, '4096', [], 9007199254740992] as $invalid) {
        $result['desktop']['contextLength'] = $invalid;
        $body['healthy_endpoints'][0]['model_info']['max_input_tokens'] = $invalid;
        same(isset(HealthParser::deployments(response($body), $config)['desktop']['contextLength']), false);
        same(isset(Snapshot::sanitize($result)['desktop']['contextLength']), false);
    }
});
test('all 27 service combinations obey conservative overall semantics', function () use ($now): void {
    foreach (['online', 'offline', 'unknown'] as $gateway) {
        foreach (['online', 'offline', 'unknown'] as $desktop) {
            foreach (['online', 'offline', 'unknown'] as $homelab) {
                $result = Snapshot::create($gateway, $desktop, $homelab, $now);
                if ($result['overall'] === 'operational') same([$gateway, $desktop, $homelab], ['online', 'online', 'online']);
                if ($gateway === 'unknown') same($result['overall'], 'unknown');
                if ($gateway === 'offline') same($result['overall'], 'offline');
                if ($desktop === 'unknown' && $homelab === 'online' && $gateway === 'online') same($result['routing']['status'], 'unknown');
            }
        }
    }
});

$temp = sys_get_temp_dir() . '/sdnas-test-' . bin2hex(random_bytes(8));
mkdir($temp, 0700);
try {
    test('private dotenv loads without evaluation; missing credentials fail safely', function () use ($temp): void {
        $env = "LITELLM_HEALTH_URL=http://localhost/health\nLITELLM_LIVENESS_URL=http://localhost/health/liveliness\nLITELLM_API_KEY='fixture-\$literal'\nDEPLOYMENT_DESKTOP=one\nDEPLOYMENT_HOMELAB=two\n";
        file_put_contents($temp . '/.env', $env);
        same(Config::fromPrivateDirectory($temp)->apiKey, 'fixture-$literal');
        same(Config::fromPrivateDirectory($temp)->modelInfoUrl, 'http://localhost/model/info');
        file_put_contents($temp . '/.env', str_replace('/health', '/proxy/health/', $env));
        same(Config::fromPrivateDirectory($temp)->modelInfoUrl, 'http://localhost/proxy/model/info');
        foreach ([str_replace("'fixture-\$literal'", '', $env), str_replace("'fixture-\$literal'", 'REPLACE_WITH_PRIVATE_API_KEY', $env)] as $invalid) {
            file_put_contents($temp . '/.env', $invalid);
            $thrown = false;
            try { Config::fromPrivateDirectory($temp); } catch (RuntimeException) { $thrown = true; }
            same($thrown, true);
        }
    });
    test('only explicit public HTTP(S) addresses override the display and never affect cached health', function () use ($temp): void {
        $env = "LITELLM_HEALTH_URL=http://localhost/health\nLITELLM_LIVENESS_URL=http://localhost/live\nLITELLM_API_KEY=fixture-only\nDEPLOYMENT_DESKTOP=one\nDEPLOYMENT_HOMELAB=two\n";
        file_put_contents($temp . '/.env', $env);
        $original = Config::fromPrivateDirectory($temp);
        same($original->publicGatewayUrl, null);
        foreach (['https://gateway.example/v1/', 'http://localhost:4000/proxy/custom'] as $url) {
            file_put_contents($temp . '/.env', $env . "PUBLIC_GATEWAY_URL=\"$url\"\n");
            $config = Config::fromPrivateDirectory($temp);
            same($config->publicGatewayUrl, $url);
            same($config->fingerprint(), $original->fingerprint());
        }
        foreach (['', '/v1/', '//host/v1/', 'file:///etc/passwd', 'ftp://host/v1/', 'https://bad host/v1/',
            'https://user@host/', 'https://user:secret@host/', 'https://host/?key=secret', 'https://host/#secret',
            'https://host/path\\other', 'https://host:99999/'] as $url) {
            file_put_contents($temp . '/.env', $env . "PUBLIC_GATEWAY_URL=\"$url\"\n");
            same(get_object_vars(Config::fromPrivateDirectory($temp)), get_object_vars($original));
        }
    });
    test('configuration rejects unsafe URLs and authentication header injection', function () use ($temp): void {
        foreach (['file:///etc/passwd', 'https://user:pass@host/health', 'http://host/health?url=anything', 'ftp://host/health'] as $url) {
            $thrown = false;
            try { new Config($url, 'http://localhost/health/liveliness', 'key', 'one', 'two', $temp); } catch (RuntimeException) { $thrown = true; }
            same($thrown, true);
        }
        $thrown = false;
        try { new Config('http://localhost/health', 'http://localhost/live', "key\r\nInjected: yes", 'one', 'two', $temp); } catch (RuntimeException) { $thrown = true; }
        same($thrown, true);
    });
    test('legacy presentation environment fields are ignored by monitoring configuration', function () use ($temp): void {
        $env = "LITELLM_HEALTH_URL=http://localhost/health\nLITELLM_LIVENESS_URL=http://localhost/live\nLITELLM_API_KEY=fixture-only\nDEPLOYMENT_DESKTOP=one\nDEPLOYMENT_HOMELAB=two\n";
        file_put_contents($temp . '/.env', $env);
        $original = Config::fromPrivateDirectory($temp);
        file_put_contents($temp . '/.env', $env . "MODEL_DESKTOP_NAME=Old display\nDESKTOP_TITLE=Old title\nGATEWAY_PROTOCOL=Old protocol\nROUTING_ORDER=Old order\n");
        $legacy = Config::fromPrivateDirectory($temp);
        same(get_object_vars($legacy), get_object_vars($original));
        same($legacy->fingerprint(), $original->fingerprint());
    });
    $cache = new Cache($temp, 'fixture-config');
    test('fresh shared cache prevents duplicate upstream checks', function () use ($cache, $now): void {
        $calls = 0;
        $collect = function (int $time) use (&$calls): array { $calls++; return Snapshot::create('online', 'online', 'online', $time); };
        same($cache->remember($collect)['overall'], 'operational');
        same($cache->remember($collect)['overall'], 'operational');
        same($calls, 1);
    });
    test('expired last-known-good data becomes Unknown while another visitor holds the lock', function () use ($temp, $cache, $now): void {
        $lock = fopen($temp . '/status.lock', 'c');
        flock($lock, LOCK_EX);
        try {
            $result = $cache->remember(fn () => throw new RuntimeException('Must not call upstream'), $now + 61);
            same($result['overall'], 'unknown');
            same($result['desktop']['status'], 'unknown');
            same($result['routing']['status'], 'unknown');
            same($result['stale'], true);
            same($result['updatedAt'], gmdate('Y-m-d\TH:i:s\Z', $now));
        } finally { flock($lock, LOCK_UN); fclose($lock); }
    });
    test('unknown authentication results are cached, replacing healthy evidence', function () use ($temp, $now): void {
        $cache = new Cache($temp, 'new-credential');
        same($cache->remember(fn (int $time) => Snapshot::unknown($time))['overall'], 'unknown');
        same($cache->remember(fn () => throw new RuntimeException('Must use cached unknown'))['stale'], false);
    });
    test('corrupt cache and failed refresh return safe Unknown; no exception text', function () use ($temp): void {
        file_put_contents($temp . '/status.json', '{corrupt');
        $result = (new Cache($temp, 'fixture-config'))->remember(fn () => throw new RuntimeException('private secret'));
        same($result['overall'], 'unknown');
        same($result['stale'], true);
        same(str_contains(json_encode($result), 'private secret'), false);
    });
    test('missing cache directory is created automatically and caches results', function () use ($temp): void {
        $directory = $temp . '/new-cache';
        $cache = new Cache($directory, 'fixture');
        $calls = 0;
        $collect = function (int $time) use (&$calls): array { $calls++; return Snapshot::create('online', 'online', 'online', $time); };
        same($cache->remember($collect)['overall'], 'operational');
        same($cache->remember($collect)['overall'], 'operational');
        same(is_dir($directory), true);
        same($calls, 1);
        if (DIRECTORY_SEPARATOR === '/') { same(fileperms($directory) & 0077, 0); }
        foreach (glob($directory . '/*') ?: [] as $path) { unlink($path); }
        rmdir($directory);
    });
    test('an impossible cache path fails safely before any upstream check', function () use ($temp): void {
        file_put_contents($temp . '/blocked-cache', 'not a directory');
        $result = (new Cache($temp . '/blocked-cache', 'fixture'))->remember(fn () => throw new RuntimeException('Must not call upstream'));
        same($result['overall'], 'unknown');
        same($result['stale'], true);
    });
} finally {
    foreach (glob($temp . '/*') ?: [] as $path) { unlink($path); }
    if (is_file($temp . '/.env')) { unlink($temp . '/.env'); }
    rmdir($temp);
}
echo "\n$passed PHP tests passed. No live services contacted.\n";
