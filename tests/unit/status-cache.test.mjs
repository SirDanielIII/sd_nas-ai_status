import test from 'node:test'
import assert from 'node:assert/strict'
import { readStatusCache, writeStatusCache } from '../../src/status/statusCache.ts'
import { deriveOverall, deriveRouting, unknownSnapshot } from '../../src/status/status.ts'

function storage() {
  let data = null
  return { getItem: () => data, setItem: (_key, value) => { data = value } }
}
function freshSnapshot() {
  const snapshot = unknownSnapshot()
  for (const id of ['gateway', 'desktop', 'homelab']) snapshot[id] = { status: 'online', lastChecked: '2026-11-14T07:00:00Z' }
  snapshot.overall = deriveOverall('online', 'online', 'online')
  snapshot.routing = deriveRouting('online', 'online', 'online')
  snapshot.updatedAt = snapshot.gateway.lastChecked
  snapshot.expiresAt = '2026-11-14T07:01:00Z'
  snapshot.stale = false
  return snapshot
}

test('reload immediately restores validated unexpired status', () => {
  const memory = storage()
  const snapshot = freshSnapshot()
  snapshot.desktop = { ...snapshot.desktop, model: 'new-model', contextLength: 16384 }
  writeStatusCache(() => memory, snapshot)
  assert.deepEqual(readStatusCache(() => memory, Date.parse(snapshot.updatedAt) + 1000), snapshot)
})
test('cached evidence becomes Unknown at expiry, while preserving timestamps', () => {
  const memory = storage()
  const snapshot = freshSnapshot()
  writeStatusCache(() => memory, snapshot)
  const result = readStatusCache(() => memory, Date.parse(snapshot.expiresAt))
  assert.equal(result.overall, 'unknown')
  assert.equal(result.desktop.status, 'unknown')
  assert.equal(result.updatedAt, snapshot.updatedAt)
  assert.equal(readStatusCache(() => memory, Date.parse(snapshot.updatedAt) - 10000).overall, 'unknown')
})
test('broken, contradictory, oversized or inaccessible storage cannot break loading', () => {
  const memory = storage()
  for (const serialized of ['bad JSON', '{}', 'x'.repeat(65537), JSON.stringify({ ...freshSnapshot(), overall: 'offline' })]) {
    memory.setItem('', serialized)
    assert.equal(readStatusCache(() => memory), null)
  }
  const denied = () => { throw new Error('Storage denied') }
  assert.equal(readStatusCache(denied), null)
  assert.doesNotThrow(() => writeStatusCache(denied, freshSnapshot()))
})
test('cached presentation from older releases is discarded on reload', () => {
  const memory = storage()
  const snapshot = freshSnapshot()
  memory.setItem('', JSON.stringify({ ...snapshot, models: { desktop: 'Old model' }, cards: { desktop: { title: 'Old title' } } }))
  assert.deepEqual(readStatusCache(() => memory, Date.parse(snapshot.updatedAt) + 1000), snapshot)
})
