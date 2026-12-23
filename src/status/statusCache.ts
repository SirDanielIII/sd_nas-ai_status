import { currentSnapshot, parseSnapshot } from './status.ts'
import type { StatusSnapshot } from './status.ts'

const KEY = 'sdnas_status_v1'
type StorageAccess = () => Pick<Storage, 'getItem' | 'setItem'>

/** Browser storage is untrusted. Revalidate, expire old claims, and tolerate blocked access. */
export function readStatusCache(storage: StorageAccess, now = Date.now()): StatusSnapshot | null {
  try {
    const serialized = storage().getItem(KEY)
    if (!serialized || serialized.length > 65536) return null
    return currentSnapshot(parseSnapshot(JSON.parse(serialized)), now)
  } catch { return null }
}

export function writeStatusCache(storage: StorageAccess, snapshot: StatusSnapshot): void {
  try { storage().setItem(KEY, JSON.stringify(parseSnapshot(snapshot))) } catch { /* Storage is optional. */ }
}
