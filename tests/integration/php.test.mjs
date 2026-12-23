import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, cpSync, mkdirSync, readFileSync, writeFileSync, unlinkSync, existsSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { parseSnapshot } from '../../src/status/status.ts'
import { startLocalStack } from '../helpers/local-stack.mjs'
import { phpRuntime } from '../../scripts/php-runtime.mjs'

const expectations = JSON.parse(readFileSync(new URL('../fixtures/public-states.json', import.meta.url), 'utf8'))

for (const name of ['both-online', 'fallback', 'desktop-only', 'both-offline', 'gateway-offline', 'auth-failure', 'malformed', 'counts-only', 'partial-timeout', 'health-timeout', 'all-models-online', 'contradictory']) {
  test(`compiled /status/ + PHP + cURL: ${name}`, async () => {
    const stack = await startLocalStack({ scenario: name })
    try {
      const page = await (await fetch(stack.url)).text()
      assert.ok(page.includes('LOCAL FIXTURE PREVIEW'))
      const assets = [...page.matchAll(/(?:href|src)="(\/status\/assets\/[^"?#]+)"/g)].map((match) => match[1])
      assert.ok(assets.length >= 2)
      for (const asset of assets) assert.equal((await fetch(new URL(asset, stack.url))).status, 200)
      const response = await fetch(`${stack.url}api/status.php`)
      assert.equal(response.status, 200)
      assert.match(response.headers.get('content-type'), /application\/json/)
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
      assert.equal(response.headers.get('cache-control'), 'no-store, max-age=0')
      assert.equal(response.headers.get('access-control-allow-origin'), null)
      const raw = await response.json()
      assert.doesNotMatch(JSON.stringify(raw), /127\.0\.0\.1|api_key|example-(?:desktop|homelab)|model_id|fixture-only|litellm_params|model_info/)
      const data = parseSnapshot(raw)
      assert.equal(data.cacheSeconds, 60)
      const expected = expectations.find((item) => item.name === name)
      assert.equal(data.overall, expected.overall)
      for (const key of ['desktop', 'homelab', 'gateway']) assert.equal(data[key].status, expected[key])
      assert.equal(data.routing.status, expected.routing)
      if (expected.models) {
        for (const key of ['desktop', 'homelab']) {
          assert.equal(data[key].model, expected.models[key].model)
          assert.equal(data[key].contextLength, expected.models[key].contextLength)
        }
        assert.equal(stack.requests.modelInfo, 1)
      }
      const count = { ...stack.requests }
      const cached = await Promise.all(Array.from({ length: 8 }, () => fetch(`${stack.url}api/status.php`).then((item) => item.json())))
      for (const item of cached) assert.deepEqual(item, raw)
      assert.deepEqual(stack.requests, count)
      assert.equal((await fetch(`${stack.url}api/status.php?url=http://untrusted.invalid`)).status, 400)
      assert.equal((await fetch(`${stack.url}api/status.php`, { method: 'POST', body: 'prompt' })).status, 405)
      assert.equal((await fetch(`${stack.url}.env`)).status, 404)
      assert.equal((await fetch(`${stack.url}server/Config.php`)).status, 404)
      assert.doesNotMatch(stack.getLogs(), /Warning|Fatal error|Deprecated|Parse error/)
    } finally { await stack.stop() }
  })
}

test('denied metadata preserves model names and health without guessing lengths', async () => {
  const stack = await startLocalStack({ denyModelInfo: true })
  try {
    const fresh = parseSnapshot(await (await fetch(`${stack.url}api/status.php`)).json())
    const expected = expectations.find(item => item.name === 'both-online')
    assert.equal(stack.requests.health, 1)
    assert.equal(stack.requests.modelInfo, 1)
    assert.equal(fresh.overall, 'operational')
    for (const key of ['desktop', 'homelab']) {
      assert.equal(fresh[key].model, expected.models[key].model)
      assert.equal(fresh[key].contextLength, undefined)
    }
  } finally { await stack.stop() }
})

test('missing private configuration returns sanitized 503 Unknown', async () => {
  const stack = await startLocalStack()
  try {
    unlinkSync(join(stack.privateDirectory, '.env'))
    const response = await fetch(`${stack.url}api/status.php`)
    assert.equal(response.status, 503)
    assert.equal(parseSnapshot(await response.json()).overall, 'unknown')
    assert.equal(stack.requests.health, 0)
    assert.equal(response.headers.get('retry-after'), '30')
  } finally { await stack.stop() }
})

test('PHP creates a missing private cache directory on the first HTTP check', async () => {
  const stack = await startLocalStack()
  try {
    const directory = join(stack.privateDirectory, 'cache')
    rmdirSync(directory) // Empty local fixture directory only.
    const response = await fetch(`${stack.url}api/status.php`)
    assert.equal(response.status, 200)
    assert.equal(parseSnapshot(await response.json()).overall, 'operational')
    assert.ok(existsSync(join(directory, 'status.json')))
    assert.equal(stack.requests.health, 1)
    await fetch(`${stack.url}api/status.php`)
    assert.equal(stack.requests.health, 1)
    assert.doesNotMatch(stack.getLogs(), /Warning|Fatal error/)
  } finally { await stack.stop() }
})

test('the public gateway URL follows private .env edits without changing health checks', async () => {
  const stack = await startLocalStack()
  try {
    const read = async () => (await fetch(`${stack.url}api/status.php`)).json()
    const path = join(stack.privateDirectory, '.env')
    const original = readFileSync(path, 'utf8')
    const initial = await read()
    assert.equal(initial.publicGatewayUrl, undefined)
    const url = 'https://gateway.example.org:8443/v1/'
    appendFileSync(path, `\nPUBLIC_GATEWAY_URL=${url}\n`)
    assert.deepEqual(parseSnapshot(await read()), { ...parseSnapshot(initial), publicGatewayUrl: url })
    writeFileSync(path, `${original}\nPUBLIC_GATEWAY_URL=https://user:pass@example.org/v1/\n`)
    assert.deepEqual(await read(), initial)
    assert.equal(stack.requests.health, 1)
    assert.equal(stack.requests.gateway, 1)
  } finally { await stack.stop() }
})

test('legacy .env presentation is ignored while timing edits reuse health evidence', async () => {
  const stack = await startLocalStack()
  try {
    const initial = await (await fetch(`${stack.url}api/status.php`)).json()
    appendFileSync(join(stack.privateDirectory, '.env'), '\nMODEL_DESKTOP_NAME="Desktop 32B (Q4_K_M)"\nMODEL_HOMELAB_NAME="Lab 8B"\nGATEWAY_PROTOCOL="OpenAI API v1"\nROUTING_ORDER="Desktop first / Homelab backup"\nDESKTOP_TITLE="Workstation"\nDESKTOP_SUBTITLE="Desktop accelerator"\nDESKTOP_ROLE="Preferred"\nDESKTOP_DETAIL_LABEL="Loaded model"\nDESKTOP_LAST_CHECKED_LABEL="Checked"\nDESKTOP_NOT_CHECKED_LABEL="Pending"\nDESKTOP_STATUS_ONLINE="Available"\nDESKTOP_ICON=gateway\nDESKTOP_THEME=intel\nROUTING_TITLE="Backend selector"\nROUTING_ROLE="Automatic"\nROUTING_STATUS_PRIMARY="Workstation selected"\nFRONTEND_REFRESH_SECONDS=45\n')
    const updated = parseSnapshot(await (await fetch(`${stack.url}api/status.php`)).json())
    for (const key of ['models', 'details', 'cards']) assert.equal(key in updated, false)
    assert.equal(updated.refreshAfterSeconds, 45)
    assert.equal(updated.cacheSeconds, 60)
    assert.equal(updated.updatedAt, initial.updatedAt)
    assert.equal(stack.requests.health, 1)
    assert.equal(stack.requests.gateway, 1)
    assert.equal(updated.overall, 'operational')
  } finally { await stack.stop() }
})

test('a staged upgrade with an older private handler still reports status', async () => {
  const stack = await startLocalStack()
  try {
    writeFileSync(join(stack.privateDirectory, 'server', 'bootstrap.php'), '<?php\nrequire_once __DIR__ . "/Snapshot.php";\nreturn static fn (string $path): array => \\SdNas\\Status\\Snapshot::create("online", "online", "online", time());\n')
    const response = await fetch(`${stack.url}api/status.php`)
    assert.equal(response.status, 200)
    const result = parseSnapshot(await response.json())
    assert.equal(result.overall, 'operational')
  } finally { await stack.stop() }
})

test('both tab icon formats are packaged and served beneath /status/', async () => {
  const stack = await startLocalStack()
  try {
    const page = await (await fetch(stack.url)).text()
    for (const filename of ['favicon.ico', 'favicon.svg']) {
      assert.ok(page.includes(`/status/${filename}?v=2`))
      const response = await fetch(`${stack.url}${filename}?v=2`)
      assert.equal(response.status, 200)
      const bytes = new Uint8Array(await response.arrayBuffer())
      assert.ok(bytes.length > 100)
      if (filename.endsWith('.ico')) assert.deepEqual([...bytes.slice(0, 6)], [0, 0, 1, 0, 1, 0])
      else assert.match(new TextDecoder().decode(bytes), /<svg/)
    }
  } finally { await stack.stop() }
})

test('the public refresh/cache timings reflect the private configuration even on stale responses', async () => {
  const stack = await startLocalStack({ scenario: 'stale' })
  try {
    appendFileSync(join(stack.privateDirectory, '.env'), '\nFRONTEND_REFRESH_SECONDS=45\n')
    const envPath = join(stack.privateDirectory, '.env')
    writeFileSync(envPath, readFileSync(envPath, 'utf8').replace('STATUS_CACHE_SECONDS=60', 'STATUS_CACHE_SECONDS=120'))
    const response = await fetch(`${stack.url}api/status.php`)
    assert.equal(response.status, 503)
    const result = parseSnapshot(await response.json())
    assert.equal(result.cacheSeconds, 120)
    assert.equal(result.refreshAfterSeconds, 45)
    assert.equal(response.headers.get('retry-after'), '45')
    assert.equal(result.overall, 'unknown')
  } finally { await stack.stop() }
})

test('legacy presentation settings do not change stale health evidence', async () => {
  const stack = await startLocalStack({ scenario: 'stale' })
  try {
    appendFileSync(join(stack.privateDirectory, '.env'), '\nMODEL_DESKTOP_NAME=Desktop 32B\nMODEL_HOMELAB_NAME=Lab 8B\nGATEWAY_PROTOCOL="OpenAI API v1"\nROUTING_ORDER="Desktop first"\n')
    const response = await fetch(`${stack.url}api/status.php`)
    assert.equal(response.status, 503)
    const result = parseSnapshot(await response.json())
    assert.equal(result.desktop.status, 'unknown')
    assert.equal(result.stale, true)
    assert.equal(stack.requests.health, 1)
  } finally { await stack.stop() }
})

for (const deployedPublicFolder of ['sd_nas-ai_status', 'local_ai_status_checker']) {
test(`packaged entry point resolves its private sibling from ${deployedPublicFolder} without a local override`, async () => {
  const stack = await startLocalStack()
  try {
    const websites = join(stack.directory, 'Websites')
    const publicDirectory = join(websites, deployedPublicFolder)
    const privateDirectory = join(websites, 'sd_nas-ai_status_private')
    mkdirSync(websites)
    cpSync('dist/sd_nas-ai_status', publicDirectory, { recursive: true })
    cpSync(stack.privateDirectory, privateDirectory, { recursive: true })
    const runtime = phpRuntime()
    const child = spawn(runtime.executable, [...runtime.args, 'tests/helpers/entrypoint-harness.php', join(publicDirectory, 'api', 'status.php'), stack.documentRoot], {
      env: { ...process.env, SDNAS_LOCAL_PRIVATE_DIR: 'must-be-ignored-outside-cli-server' },
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    let errors = ''
    child.stdout.on('data', (chunk) => { output += chunk })
    child.stderr.on('data', (chunk) => { errors += chunk })
    const [code] = await once(child, 'exit')
    assert.equal(code, 0)
    assert.equal(errors, '')
    assert.equal(parseSnapshot(JSON.parse(output)).overall, 'operational')
    assert.equal(stack.requests.health, 1)
  } finally { await stack.stop() }
})
}

test('private CLI deployment diagnostics detect setup failures without exposing configuration or probing upstream', async () => {
  const stack = await startLocalStack()
  try {
    const websites = join(stack.directory, 'diagnostic-layout')
    mkdirSync(websites)
    const privateDirectory = join(websites, 'sd_nas-ai_status_private')
    cpSync(stack.privateDirectory, privateDirectory, { recursive: true })
    cpSync('dist/sd_nas-ai_status', join(websites, 'sd_nas-ai_status'), { recursive: true })
    const runtime = phpRuntime()
    async function diagnose(args = []) {
      const child = spawn(runtime.executable, [...runtime.args, join(privateDirectory, 'server', 'diagnose.php'), ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let output = ''
      child.stdout.on('data', chunk => { output += chunk })
      child.stderr.on('data', chunk => { output += chunk })
      const [code] = await once(child, 'exit')
      assert.doesNotMatch(output, /local-fixture-only|example-(?:desktop|homelab)|127\.0\.0\.1|REPLACE_WITH_PRIVATE/)
      return { code, output }
    }
    assert.equal((await diagnose()).code, 0)
    const boundary = await diagnose([websites])
    assert.equal(boundary.code, 1)
    assert.match(boundary.output, /FAIL private directory is outside/)
    const envPath = join(privateDirectory, '.env')
    writeFileSync(envPath, readFileSync(envPath, 'utf8').replace('local-fixture-only-not-a-real-key', 'REPLACE_WITH_PRIVATE_API_KEY'))
    assert.match((await diagnose()).output, /FAIL private configuration/)
    unlinkSync(join(privateDirectory, 'server', 'HealthParser.php'))
    assert.match((await diagnose()).output, /FAIL private source: HealthParser.php/)
    assert.equal(stack.requests.health, 0)
    assert.equal(stack.requests.gateway, 0)
  } finally { await stack.stop() }
})

test('local stale preview exercises real expired-cache behavior', async () => {
  const stack = await startLocalStack({ scenario: 'stale' })
  try {
    const response = await fetch(`${stack.url}api/status.php`)
    assert.equal(response.status, 503)
    const data = parseSnapshot(await response.json())
    assert.equal(data.overall, 'unknown')
    assert.equal(data.stale, true)
    assert.equal(data.desktop.status, 'unknown')
    assert.equal(stack.requests.health, 1)
  } finally { await stack.stop() }
})

test('expired cache and locked refresh replace old healthy evidence', async () => {
  const stack = await startLocalStack()
  try {
    const data = await (await fetch(`${stack.url}api/status.php`)).json()
    const path = join(stack.privateDirectory, 'cache', 'status.json')
    const cache = JSON.parse(readFileSync(path, 'utf8'))
    const checked = new Date(Date.now() - 120_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
    data.updatedAt = checked
    data.expiresAt = new Date(Date.parse(checked) + 60_000).toISOString().replace('.000Z', 'Z')
    for (const key of ['gateway', 'desktop', 'homelab']) data[key].lastChecked = checked
    cache.snapshot = data
    writeFileSync(path, JSON.stringify(cache))
    // Missing cache directory must suppress upstream work as well as cached claims.
    const runtime = phpRuntime()
    const holder = spawn(runtime.executable, [...runtime.args, 'tests/helpers/hold-lock.php', join(stack.privateDirectory, 'cache', 'status.lock')], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    try {
      await once(holder.stdout, 'data')
      const response = await fetch(`${stack.url}api/status.php`)
      assert.equal(response.status, 503)
      const expired = parseSnapshot(await response.json())
      assert.equal(expired.overall, 'unknown')
      assert.equal(expired.desktop.status, 'unknown')
      assert.equal(expired.stale, true)
      assert.equal(expired.updatedAt, checked)
      assert.equal(stack.requests.health, 1)
    } finally {
      const done = once(holder, 'exit')
      holder.kill()
      await done
    }
  } finally { await stack.stop() }
})

test('separate PHP processes share one lock and perform one cold-cache collection', async () => {
  const stack = await startLocalStack()
  try {
    const runtime = phpRuntime()
    const counter = join(stack.privateDirectory, 'counter.txt')
    const children = Array.from({ length: 6 }, () => spawn(runtime.executable, [...runtime.args, 'tests/helpers/cache-worker.php', join(stack.privateDirectory, 'cold-cache'), counter], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }))
    const outputs = await Promise.all(children.map(async (child) => {
      let output = ''
      child.stdout.on('data', (chunk) => { output += chunk })
      const [code] = await once(child, 'exit')
      assert.equal(code, 0)
      return JSON.parse(output)
    }))
    assert.equal(readFileSync(counter, 'utf8'), '1')
    assert.ok(outputs.some((item) => item.overall === 'operational'))
    assert.ok(outputs.every((item) => item.overall === 'operational' || item.stale && item.overall === 'unknown'))
    assert.equal(existsSync(join(stack.documentRoot, 'cache')), false)
  } finally { await stack.stop() }
})
