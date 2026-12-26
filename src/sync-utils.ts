export type SyncCursor = { createdAt: string; id: string }

export function parseSyncCursor(value: string | null): SyncCursor | undefined {
  if (!value) return undefined
  try {
    const cursor = JSON.parse(value) as Partial<SyncCursor>
    if (typeof cursor.createdAt !== 'string' || !Number.isFinite(Date.parse(cursor.createdAt))) return undefined
    if (typeof cursor.id !== 'string' || !cursor.id) return undefined
    return { createdAt: cursor.createdAt, id: cursor.id }
  } catch {
    return undefined
  }
}

export function serializeSyncCursor(cursor: SyncCursor) {
  return JSON.stringify(cursor)
}

export function orderSyncChanges<T extends { createdAt: string; id: string }>(changes: T[]) {
  return [...changes].sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
}

export function hasPendingEntityChange<T extends { entityType: string; entityId: string; syncedAt?: string }>(
  queue: T[],
  entityType: string,
  entityId: string,
) {
  return queue.some((item) => !item.syncedAt && item.entityType === entityType && item.entityId === entityId)
}

export function shouldApplyRemoteChange<T extends { entityType: string; entityId: string; syncedAt?: string }>(
  queue: T[],
  entityType: string,
  entityId: string,
) {
  return !hasPendingEntityChange(queue, entityType, entityId)
}

export type SyncHttpFailure = 'RETRY' | 'CONFLICT' | 'BLOCKED' | 'AUTH'
export function classifySyncHttpStatus(status: number): SyncHttpFailure {
  if (status === 409) return 'CONFLICT'
  if (status === 402) return 'BLOCKED'
  if (status === 401 || status === 403) return 'AUTH'
  return 'RETRY'
}
export function getSyncRetryDelay(attempts: number) {
  return Math.min(60 * 60 * 1000, 5000 * (2 ** Math.min(Math.max(attempts - 1, 0), 7)))
}

export function nextSyncBatch<T extends { createdAt: string; id: string; groupId?: string; nextRetryAt?: string }>(items: T[], now: number) {
  const ordered = orderSyncChanges(items)
  const waiting = ordered.findIndex(item => item.nextRetryAt && Date.parse(item.nextRetryAt) > now)
  let end = Math.min(500, waiting < 0 ? ordered.length : waiting)
  // Checkout entries are appended together in one IndexedDB transaction.
  const group = ordered[end]?.groupId
  if (group) while (end > 0 && ordered[end - 1].groupId === group) end--
  return ordered.slice(0, end)
}
