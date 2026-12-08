import { describe, expect, it } from 'vitest'
import { orderSyncChanges, parseSyncCursor, serializeSyncCursor } from './sync-utils'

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
})
