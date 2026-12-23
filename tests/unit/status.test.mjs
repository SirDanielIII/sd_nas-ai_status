import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { currentSnapshot, deriveOverall, deriveRouting, expireSnapshot, fetchSnapshot, formatContextLength, parseSnapshot, unknownSnapshot, REFRESH_MS } from '../../src/status/status.ts'

const cases = JSON.parse(readFileSync(new URL('../fixtures/public-states.json', import.meta.url), 'utf8'))
const checked = '2026-11-14T07:00:00Z'
const expires = '2026-11-14T07:01:00Z'

function snapshotFor(item) {
  return {
    overall: item.overall,
    gateway: { status: item.gateway, lastChecked: checked },
    desktop: { status: item.desktop, lastChecked: checked },
    homelab: { status: item.homelab, lastChecked: checked },
    cacheSeconds: 60,
    routing: { status: item.routing, preferredBackend: item.routing === 'primary' ? 'desktop' : item.routing === 'fallback' ? 'homelab' : null },
    updatedAt: checked, expiresAt: expires, stale: item.name === 'stale', refreshAfterSeconds: 30,
  }
}
for (const fixture of cases) {
  test(`frontend status contract: ${fixture.name}`, () => {
    const snapshot = snapshotFor(fixture)
    assert.deepEqual(parseSnapshot(snapshot), snapshot)
    assert.equal(deriveOverall(fixture.gateway, fixture.desktop, fixture.homelab), fixture.overall)
    assert.equal(deriveRouting(fixture.gateway, fixture.desktop, fixture.homelab).status, fixture.routing)
  })
}
test('stale and TTL-expired evidence is never displayed as available', () => {
  const good = snapshotFor(cases[0])
  assert.equal(currentSnapshot(good, Date.parse(expires) - 1).overall, 'operational')
  const expired = currentSnapshot(good, Date.parse(expires))
  assert.equal(expired.overall, 'unknown')
  assert.equal(expired.desktop.status, 'unknown')
  assert.equal(expired.routing.status, 'unknown')
  assert.equal(expired.updatedAt, checked)
  assert.equal(expired.stale, true)
  assert.equal(currentSnapshot({ ...good, stale: true }, Date.parse(checked)).overall, 'unknown')
  assert.equal(currentSnapshot(good, Date.parse(checked) - 10_000).overall, 'unknown')
})
test('malformed, contradictory and missing responses are rejected', () => {
  const good = snapshotFor(cases[0])
  for (const input of [null, {}, [], { ...good, overall: 'offline' }, { ...good, routing: { status: 'fallback', preferredBackend: 'homelab' } }, { ...good, desktop: { status: 'maybe', lastChecked: checked } }, { ...good, expiresAt: checked }, { ...good, updatedAt: '2026-02-30T00:00:00Z' }, { ...good, expiresAt: null }, { ...good, gateway: { status: 'online', lastChecked: 'broken' } }]) {
    assert.throws(() => parseSnapshot(input))
  }
})
test('unneeded public response properties are discarded', () => {
  const snapshot = snapshotFor(cases[0])
  assert.deepEqual(parseSnapshot({ ...snapshot, private: 'not retained', desktop: { ...snapshot.desktop, error: 'not retained' } }), snapshot)
})
test('fetch failure immediately clears old availability claims', () => {
  const result = expireSnapshot(snapshotFor(cases[0]))
  assert.equal(result.overall, 'unknown')
  assert.equal(result.updatedAt, checked)
  assert.deepEqual(currentSnapshot(unknownSnapshot()), unknownSnapshot())
  assert.equal(REFRESH_MS, 30_000)
})
test('old presentation fields never override the frontend JSON configuration', () => {
  const input = snapshotFor(cases[0])
  const legacy = { ...input, models: { desktop: 'Old model' }, details: '<script>', cards: { desktop: { title: 'Old title', colors: 'bad' } } }
  assert.deepEqual(parseSnapshot(legacy), input)
})
test('only public HTTP(S) gateway URLs survive parsing and expiration', () => {
  const snapshot = snapshotFor(cases[0])
  const publicGatewayUrl = 'https://gateway.example.org:8443/api/v1/'
  const parsed = parseSnapshot({ ...snapshot, publicGatewayUrl })
  assert.equal(parsed.publicGatewayUrl, publicGatewayUrl)
  assert.equal(expireSnapshot(parsed).publicGatewayUrl, publicGatewayUrl)
  for (const value of [null, 42, '', '/v1/', 'https://', 'file:///local', 'https://user:pass@example.org/',
    'https://example.org/?token=abc', 'https://example.org/#abc', 'http://bad host/']) {
    assert.deepEqual(parseSnapshot({ ...snapshot, publicGatewayUrl: value }), snapshot)
  }
})
test('configured monitoring timings survive parsing and expiration', () => {
  const input = { ...snapshotFor(cases[0]), cacheSeconds: 120, refreshAfterSeconds: 45 }
  const expired = expireSnapshot(parseSnapshot(input))
  assert.equal(expired.cacheSeconds, 120)
  assert.equal(expired.refreshAfterSeconds, 45)
  for (const value of [0, 14, 3601, 30.5, '30', null]) {
    assert.throws(() => parseSnapshot({ ...input, refreshAfterSeconds: value }))
    assert.throws(() => parseSnapshot({ ...input, cacheSeconds: value }))
  }
})
test('HTTP adapter accepts safe stale 503 JSON and rejects PHP source/HTML', async (context) => {
  const mock = context.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(unknownSnapshot()), { status: 503, headers: { 'Content-Type': 'application/json' } }))
  assert.deepEqual(await fetchSnapshot('/status/api/status.php', new AbortController().signal), unknownSnapshot())
  mock.mock.mockImplementation(async () => new Response('<?php secret', { headers: { 'Content-Type': 'text/plain' } }))
  await assert.rejects(fetchSnapshot('/status/api/status.php', new AbortController().signal))
  mock.mock.mockImplementation(async () => new Response('<html lang="en">LibreChat</html>', { status: 404 }))
  await assert.rejects(fetchSnapshot('/status/api/status.php', new AbortController().signal))
})

test('context labels compact exact binary and decimal limits', () => {
  for (const [tokens, label] of [[1048576, '1M'], [1000000, '1M'], [98304, '96K'], [96000, '96K'], [131072, '128K'], [128000, '128K'], [12345, '12,345']]) {
    assert.equal(formatContextLength(tokens), label)
  }
})

test('only fresh backend model labels can carry a positive integer context length', () => {
  const input = snapshotFor(cases[0])
  input.desktop.contextLength = 65536
  assert.equal(parseSnapshot(input).desktop.contextLength, undefined)
  input.desktop.model = 'unlisted-model'
  assert.deepEqual(parseSnapshot(input), input)
  assert.equal(expireSnapshot(input).desktop.contextLength, undefined)
  assert.equal(parseSnapshot({ ...input, stale: true }).desktop.contextLength, undefined)
  for (const contextLength of [0, -1, 1.5, '8192', null, true, {}, Number.MAX_SAFE_INTEGER + 1]) {
    const result = parseSnapshot({ ...input, desktop: { ...input.desktop, contextLength } })
    assert.equal(result.desktop.contextLength, undefined)
    assert.equal(result.desktop.model, 'unlisted-model')
  }
})

test('optional reported model labels are validated and expire without altering health', () => {
  const input = snapshotFor(cases[0])
  input.desktop.model = 'qwen4-35b'
  input.homelab.model = 'bonsai-27b'
  assert.deepEqual(parseSnapshot(input), input)
  assert.equal(expireSnapshot(input).desktop.model, undefined)
  assert.equal(parseSnapshot({ ...input, stale: true }).desktop.model, undefined)
  for (const model of ['http://private:18020', 'sk-local-secret', 'SD_NAS-example-auto', '192.168.2.18', '<script>', 'qwen\n', 'a'.repeat(81)]) {
    const result = parseSnapshot({ ...input, desktop: { ...input.desktop, model } })
    assert.equal(result.desktop.model, undefined)
    assert.equal(result.desktop.status, 'online')
  }
  assert.equal(parseSnapshot({ ...input, gateway: { ...input.gateway, model: 'not-a-backend' } }).gateway.model, undefined)
})
