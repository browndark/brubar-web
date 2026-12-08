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
