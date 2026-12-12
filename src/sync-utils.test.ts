import { describe, expect, it } from 'vitest'
import { getSyncRetryDelay, hasPendingEntityChange, orderSyncChanges, parseSyncCursor, serializeSyncCursor, shouldApplyRemoteChange } from './sync-utils'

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

  it('uses bounded exponential backoff for sync retries', () => {
    expect(getSyncRetryDelay(1)).toBe(5000)
    expect(getSyncRetryDelay(3)).toBe(20000)
    expect(getSyncRetryDelay(20)).toBe(640000)
  })
})
