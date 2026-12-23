import fixtures from '../../tests/fixtures/public-states.json'
import { deriveOverall, deriveRouting, expireSnapshot, unknownSnapshot } from './status'
import type { ServiceStatus, StatusSnapshot } from './status'

/** Imported only behind import.meta.env.DEV; production cannot select a fixture. */
export function mockSnapshot(name: string, now = Date.now()): StatusSnapshot {
  if (name === 'malformed') throw new Error('Fixture: invalid response')
  const fixture = fixtures.find((item) => item.name === name)
  if (!fixture) return unknownSnapshot()
  const checked = new Date(now - (name === 'stale' ? 120_000 : 0)).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const snapshot = unknownSnapshot()
  for (const key of ['gateway', 'desktop', 'homelab'] as const) {
    const model = key === 'gateway' ? undefined : fixture.models?.[key]
    snapshot[key] = { status: fixture[key] as ServiceStatus, lastChecked: checked, ...model }
  }
  snapshot.overall = deriveOverall(snapshot.gateway.status, snapshot.desktop.status, snapshot.homelab.status)
  snapshot.routing = deriveRouting(snapshot.gateway.status, snapshot.desktop.status, snapshot.homelab.status)
  snapshot.updatedAt = checked
  snapshot.expiresAt = new Date(Date.parse(checked) + 60_000).toISOString().replace('.000Z', 'Z')
  snapshot.stale = false
  return name === 'stale' ? expireSnapshot(snapshot) : snapshot
}
