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
  // 400/413/422 são determinísticos: reenviar o mesmo item nunca passa.
  if (status === 402 || status === 400 || status === 413 || status === 422) return 'BLOCKED'
  if (status === 401 || status === 403) return 'AUTH'
  return 'RETRY'
}

export function isDeterministicSyncStatus(status: number) {
  return status === 400 || status === 403 || status === 409 || status === 413 || status === 422
}
export function getSyncRetryDelay(attempts: number) {
  return Math.min(60 * 60 * 1000, 5000 * (2 ** Math.min(Math.max(attempts - 1, 0), 7)))
}

export function nextSyncBatch<T extends { createdAt: string; id: string; groupId?: string; nextRetryAt?: string; status?: string; httpStatus?: number }>(items: T[], now: number) {
  const ordered = orderSyncChanges(items)
  // Item em conflito ou bloqueado por erro determinístico não volta sozinho:
  // o lote para antes dele (os anteriores drenam) em vez de reenviá-lo a
  // cada ciclo e derrubar o lote inteiro. Reprocessar manual reseta o status.
  // Bloqueio por sessão/assinatura (401/402/403) continua tentando, pois
  // login novo ou assinatura reativada destrava sem intervenção na fila.
  const stuck = ordered.findIndex(item => item.status === 'CONFLICT' ||
    (item.status === 'BLOCKED' && item.httpStatus !== undefined && [400, 413, 422].includes(item.httpStatus)))
  const waiting = ordered.findIndex(item => item.nextRetryAt && Date.parse(item.nextRetryAt) > now)
  const limit = Math.min(stuck < 0 ? ordered.length : stuck, waiting < 0 ? ordered.length : waiting)
  let end = Math.min(500, limit)
  // Checkout entries are appended together in one IndexedDB transaction.
  const group = ordered[end]?.groupId
  if (group) while (end > 0 && ordered[end - 1].groupId === group) end--
  return ordered.slice(0, end)
}

// Unidades de reenvio isolado: grupo de checkout junto, resto um a um.
export function syncPushUnits<T extends { groupId?: string }>(items: T[]): T[][] {
  const units: T[][] = []
  for (const item of items) {
    const last = units[units.length - 1]
    if (item.groupId && last?.[0]?.groupId === item.groupId) last.push(item)
    else units.push([item])
  }
  return units
}
