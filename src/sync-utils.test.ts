import { describe, expect, it } from 'vitest'
import { classifySyncHttpStatus, getSyncRetryDelay, hasPendingEntityChange, isDeterministicSyncStatus, nextSyncBatch, orderSyncChanges, parseSyncCursor, serializeSyncCursor, shouldApplyRemoteChange, syncPushUnits } from './sync-utils'
import { getLocalDatabaseName } from './db'

describe('tenant local database isolation', () => {
  it('uses separate IndexedDB names for tenants and logout', () => {
    expect(getLocalDatabaseName('tenant-a')).toBe('brubar-local-tenant-a')
    expect(getLocalDatabaseName('tenant-b')).toBe('brubar-local-tenant-b')
    expect(getLocalDatabaseName()).toBe('brubar-local-logged-out')
  })
})

describe('sync cursor storage', () => {
  it('restarts from the beginning for legacy timestamp-only cursors', () => {
    expect(parseSyncCursor('2026-12-07T12:00:00.000Z')).toBeUndefined()
  })

  it('round-trips the timestamp and row id together', () => {
    const cursor = { createdAt: '2026-12-07T12:00:00.000Z', id: 'change-id' }
    expect(parseSyncCursor(serializeSyncCursor(cursor))).toEqual(cursor)
  })

  it('orders queued changes by creation time and then id', () => {
    const changes = [
      { id: 'b', createdAt: '2026-12-07T12:00:00.001Z' },
      { id: 'c', createdAt: '2026-12-07T12:00:00.000Z' },
      { id: 'a', createdAt: '2026-12-07T12:00:00.000Z' },
    ]
    expect(orderSyncChanges(changes).map((change) => change.id)).toEqual(['a', 'c', 'b'])
    expect(changes[0].id).toBe('b')
  })

  it('detects pending local changes before applying a remote conflict', () => {
    const queue = [{ id: 'q1', entityType: 'Order', entityId: 'order-1', syncedAt: undefined }]
    expect(hasPendingEntityChange(queue, 'Order', 'order-1')).toBe(true)
    expect(shouldApplyRemoteChange(queue, 'Order', 'order-1')).toBe(false)
  })

  it('allows remote changes after the local queue item is confirmed', () => {
    const queue = [{ id: 'q1', entityType: 'Order', entityId: 'order-1', syncedAt: '2026-12-12T00:00:00.000Z' }]
    expect(shouldApplyRemoteChange(queue, 'Order', 'order-1')).toBe(true)
  })

  it('classifies subscription, authentication, conflict and partial API failures', () => {
    expect(classifySyncHttpStatus(402)).toBe('BLOCKED')
    expect(classifySyncHttpStatus(401)).toBe('AUTH')
    expect(classifySyncHttpStatus(403)).toBe('AUTH')
    expect(classifySyncHttpStatus(409)).toBe('CONFLICT')
    expect(classifySyncHttpStatus(500)).toBe('RETRY')
    expect(classifySyncHttpStatus(503)).toBe('RETRY')
    expect(classifySyncHttpStatus(400)).toBe('BLOCKED')
    expect(classifySyncHttpStatus(413)).toBe('BLOCKED')
    expect(isDeterministicSyncStatus(409)).toBe(true)
    expect(isDeterministicSyncStatus(500)).toBe(false)
  })

  it('stops the batch before a stuck item so earlier items still drain', () => {
    const at = (id: string, extra: object = {}) => ({ id, createdAt: `2026-12-27T00:00:0${id}.000Z`, ...extra })
    expect(nextSyncBatch([at('1'), at('2', { status: 'CONFLICT', httpStatus: 409 }), at('3')], 0).map((item) => item.id)).toEqual(['1'])
    expect(nextSyncBatch([at('1', { status: 'BLOCKED', httpStatus: 400 }), at('2')], 0)).toEqual([])
    // Bloqueio de sessão/assinatura volta a tentar sozinho após novo login.
    expect(nextSyncBatch([at('1', { status: 'BLOCKED', httpStatus: 403 })], 0)).toHaveLength(1)
  })

  it('keeps checkout groups together when isolating a failing batch', () => {
    const items = [{ id: 'a' }, { id: 'b', groupId: 'sale' }, { id: 'c', groupId: 'sale' }, { id: 'd' }]
    expect(syncPushUnits(items).map((unit) => unit.map((item) => item.id))).toEqual([['a'], ['b', 'c'], ['d']])
  })

  it('uses bounded exponential backoff for sync retries', () => {
    expect(getSyncRetryDelay(1)).toBe(5000)
    expect(getSyncRetryDelay(3)).toBe(20000)
    expect(getSyncRetryDelay(20)).toBe(640000)
  })
})
