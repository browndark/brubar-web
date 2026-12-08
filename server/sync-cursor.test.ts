import { describe, expect, it } from 'vitest'
import { buildSyncCursorFilter } from './sync-cursor.ts'

describe('buildSyncCursorFilter', () => {
  it('starts from the beginning when no cursor is available', () => {
    expect(buildSyncCursorFilter()).toEqual({})
  })

  it('includes the cursor timestamp when upgrading from a legacy timestamp-only cursor', () => {
    const since = '2026-12-07T12:00:00.000Z'
    expect(buildSyncCursorFilter(since)).toEqual({ createdAt: { gte: new Date(since) } })
  })

  it('uses the row id to continue through changes with the same timestamp', () => {
    const since = '2026-12-07T12:00:00.000Z'
    const sinceId = '00000000-0000-4000-8000-000000000001'
    expect(buildSyncCursorFilter(since, sinceId)).toEqual({
      OR: [
        { createdAt: { gt: new Date(since) } },
        { createdAt: new Date(since), id: { gt: sinceId } },
      ],
    })
  })
})
