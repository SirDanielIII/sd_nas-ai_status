import { useCallback, useEffect, useRef, useState } from 'react'
import { currentSnapshot, expireSnapshot, fetchSnapshot, FETCH_TIMEOUT_MS, REFRESH_MS, unknownSnapshot } from './status'
import { readStatusCache, writeStatusCache } from './statusCache'
import type { StatusSnapshot } from './status'

// Vite removes this import branch from production, even in `build --mode mock`.
export const MOCK_MODE = import.meta.env.DEV && import.meta.env.MODE === 'mock'
const mockModule = MOCK_MODE ? import('./mockStatus') : null

export function useStatus(scenario: string) {
  const [snapshot, setSnapshot] = useState<StatusSnapshot | null>(() => MOCK_MODE ? null : readStatusCache(() => window.sessionStorage))
  const [refreshing, setRefreshing] = useState(true)
  const [error, setError] = useState(false)
  const [now, setNow] = useState(Date.now)
  const refreshRef = useRef<() => void>(() => {})
  const snapshotRef = useRef(snapshot)

  useEffect(() => {
    let disposed = false
    let controller: AbortController | null = null
    let poll: number | undefined
    let refreshSeconds = snapshotRef.current?.refreshAfterSeconds ?? REFRESH_MS / 1000
    async function refresh() {
      if (disposed || controller) return
      window.clearTimeout(poll)
      controller = new AbortController()
      const activeController = controller
      const timeout = window.setTimeout(() => activeController.abort(), FETCH_TIMEOUT_MS)
      setRefreshing(true)
      try {
        const next = mockModule
          ? (await mockModule).mockSnapshot(scenario)
          : await fetchSnapshot(`${import.meta.env.BASE_URL}api/status.php`, activeController.signal)
        if (!disposed) {
          setSnapshot(next)
          snapshotRef.current = next
          setNow(Date.now())
          setError(false)
          refreshSeconds = next.refreshAfterSeconds
          if (!MOCK_MODE) writeStatusCache(() => window.sessionStorage, next)
        }
      } catch {
        if (!disposed) {
          const expired = expireSnapshot(snapshotRef.current ?? unknownSnapshot())
          snapshotRef.current = expired
          setSnapshot(expired)
          if (!MOCK_MODE) writeStatusCache(() => window.sessionStorage, expired)
          setError(true)
        }
      } finally {
        window.clearTimeout(timeout)
        controller = null
        if (!disposed) {
          setRefreshing(false)
          poll = window.setTimeout(() => { void refresh() }, refreshSeconds * 1000)
        }
      }
    }
    refreshRef.current = () => { void refresh() }
    void refresh()
    // Keep expiry and wall-clock-skew checks, but only render when freshness changes.
    const tick = window.setInterval(() => {
      const current = snapshotRef.current
      if (!current || current.stale) return
      setNow(previous => {
        const next = Date.now()
        const wasFresh = currentSnapshot(current, previous) === current
        const isFresh = currentSnapshot(current, next) === current
        return wasFresh === isFresh ? previous : next
      })
    }, 1000)
    const suspend = () => {
      disposed = true
      window.clearTimeout(poll)
      window.clearInterval(tick)
      controller?.abort()
    }
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload()
    }
    window.addEventListener('pagehide', suspend)
    window.addEventListener('pageshow', resume)
    return () => {
      suspend()
      window.removeEventListener('pagehide', suspend)
      window.removeEventListener('pageshow', resume)
      refreshRef.current = () => {}
    }
  }, [scenario])

  const refresh = useCallback(() => refreshRef.current(), [])
  return { snapshot: snapshot ? currentSnapshot(snapshot, now) : null, refreshing, error, refresh }
}
