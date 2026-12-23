export type ServiceStatus = 'online' | 'offline' | 'unknown'
export type OverallStatus = 'operational' | 'degraded' | 'offline' | 'unknown'
export type RoutingStatus = 'primary' | 'fallback' | 'none' | 'unknown'

export interface ServiceState {
  status: ServiceStatus
  lastChecked: string | null
  model?: string
  contextLength?: number
}

/** Compact common binary and decimal token counts without rounding up a limit. */
export function formatContextLength(tokens: number): string {
  if (tokens % 1_048_576 === 0) return `${tokens / 1_048_576}M`
  if (tokens % 1_000_000 === 0) return `${tokens / 1_000_000}M`
  if (tokens % 1000 === 0) return `${tokens / 1000}K`
  if (tokens % 1024 === 0) return `${tokens / 1024}K`
  return tokens.toLocaleString('en-US')
}

export interface StatusSnapshot {
  overall: OverallStatus
  publicGatewayUrl?: string
  gateway: ServiceState
  desktop: ServiceState
  homelab: ServiceState
  cacheSeconds: number
  routing: { status: RoutingStatus; preferredBackend: 'desktop' | 'homelab' | null }
  updatedAt: string | null
  expiresAt: string | null
  stale: boolean
  refreshAfterSeconds: number
}

export const REFRESH_MS = 30_000
export const FETCH_TIMEOUT_MS = 25_000

export function unknownSnapshot(): StatusSnapshot {
  return {
    overall: 'unknown',
    gateway: { status: 'unknown', lastChecked: null },
    desktop: { status: 'unknown', lastChecked: null },
    homelab: { status: 'unknown', lastChecked: null },
    cacheSeconds: 60,
    routing: { status: 'unknown', preferredBackend: null },
    updatedAt: null, expiresAt: null, stale: true, refreshAfterSeconds: REFRESH_MS / 1000,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validInterval(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 15 && value <= 3600
}

function isTimestamp(value: unknown): value is string | null {
  return value === null || (typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)
    && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().replace('.000Z', 'Z') === value)
}

export function deriveOverall(gateway: ServiceStatus, desktop: ServiceStatus, homelab: ServiceStatus): OverallStatus {
  if (gateway === 'offline') return 'offline'
  if (gateway !== 'online') return 'unknown'
  if (desktop === 'online' && homelab === 'online') return 'operational'
  if (desktop === 'offline' && homelab === 'offline') return 'offline'
  if ([desktop, homelab].includes('online') && [desktop, homelab].includes('offline')) return 'degraded'
  return 'unknown'
}

export function deriveRouting(gateway: ServiceStatus, desktop: ServiceStatus, homelab: ServiceStatus): StatusSnapshot['routing'] {
  if (gateway === 'offline' || (gateway === 'online' && desktop === 'offline' && homelab === 'offline')) {
    return { status: 'none', preferredBackend: null }
  }
  if (gateway === 'online' && desktop === 'online') return { status: 'primary', preferredBackend: 'desktop' }
  if (gateway === 'online' && desktop === 'offline' && homelab === 'online') return { status: 'fallback', preferredBackend: 'homelab' }
  return { status: 'unknown', preferredBackend: null }
}

/** Reject partial, malformed and internally contradictory API responses. */
export function parseSnapshot(input: unknown): StatusSnapshot {
  if (!isRecord(input) || typeof input.stale !== 'boolean'
    || !isTimestamp(input.updatedAt) || !isTimestamp(input.expiresAt)
    || !validInterval(input.refreshAfterSeconds)) throw new Error('Invalid status response')
  const result = unknownSnapshot()
  result.refreshAfterSeconds = input.refreshAfterSeconds
  const url = input.publicGatewayUrl
  if (typeof url === 'string' && /^https?:\/\//i.test(url) && !/[\s\\?#]/.test(url) && URL.canParse(url)) {
    const parsed = new URL(url)
    if (!parsed.username && !parsed.password) result.publicGatewayUrl = url
  }
  if (input.cacheSeconds !== undefined) {
    if (!validInterval(input.cacheSeconds)) throw new Error('Invalid cache interval')
    result.cacheSeconds = input.cacheSeconds
  }
  for (const key of ['gateway', 'desktop', 'homelab'] as const) {
    const service = input[key]
    if (!isRecord(service) || !['online', 'offline', 'unknown'].includes(String(service.status))
      || !isTimestamp(service.lastChecked) || service.lastChecked !== input.updatedAt) {
      throw new Error('Invalid service response')
    }
    result[key] = { status: service.status as ServiceStatus, lastChecked: service.lastChecked }
    const model = service.model
    if (key !== 'gateway' && service.status !== 'unknown' && !input.stale && typeof model === 'string'
      && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(model) && !/[\r\n]/.test(model)
      && !/^(sk[-_]|hf_|sdnas[-_]|sd_nas[-_])/i.test(model) && !/^\d+(\.\d+){3}$/.test(model)) {
      result[key].model = model
      const length = service.contextLength
      if (typeof length === 'number' && Number.isSafeInteger(length) && length > 0) {
        result[key].contextLength = length
      }
    }
  }
  result.overall = deriveOverall(result.gateway.status, result.desktop.status, result.homelab.status)
  result.routing = deriveRouting(result.gateway.status, result.desktop.status, result.homelab.status)
  if (input.overall !== result.overall || !isRecord(input.routing)
    || input.routing.status !== result.routing.status || input.routing.preferredBackend !== result.routing.preferredBackend) {
    throw new Error('Contradictory status response')
  }
  if (!input.stale && (input.updatedAt === null || input.expiresAt === null)) throw new Error('Missing freshness')
  if (input.updatedAt !== null && input.expiresAt !== null
    && (Date.parse(input.expiresAt) <= Date.parse(input.updatedAt)
      || Date.parse(input.expiresAt) - Date.parse(input.updatedAt) > 3_600_000)) throw new Error('Invalid freshness')
  result.updatedAt = input.updatedAt
  result.expiresAt = input.expiresAt
  result.stale = input.stale
  return result
}

/** Old evidence retains its time, but never its healthy/unhealthy claims. */
export function expireSnapshot(snapshot: StatusSnapshot): StatusSnapshot {
  const result = unknownSnapshot()
  result.cacheSeconds = snapshot.cacheSeconds
  if (snapshot.publicGatewayUrl) result.publicGatewayUrl = snapshot.publicGatewayUrl
  result.refreshAfterSeconds = snapshot.refreshAfterSeconds
  result.updatedAt = snapshot.updatedAt
  result.expiresAt = snapshot.expiresAt
  for (const key of ['gateway', 'desktop', 'homelab'] as const) result[key].lastChecked = snapshot[key].lastChecked
  return result
}

export function currentSnapshot(snapshot: StatusSnapshot, now = Date.now()): StatusSnapshot {
  return snapshot.stale || snapshot.expiresAt === null || snapshot.updatedAt === null
    || Date.parse(snapshot.expiresAt) <= now || Date.parse(snapshot.updatedAt) > now + 5000
    ? expireSnapshot(snapshot) : snapshot
}

export async function fetchSnapshot(url: string, signal: AbortSignal): Promise<StatusSnapshot> {
  const response = await fetch(url, { signal, cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } })
  if (!response.ok && response.status !== 503) throw new Error('Status unavailable')
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Expected JSON')
  const snapshot = parseSnapshot(await response.json())
  if (!response.ok && !snapshot.stale) throw new Error('Invalid availability response')
  return snapshot
}
