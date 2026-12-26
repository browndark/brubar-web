import { describe, expect, it } from 'vitest'
import { buildOverdueSuspensionFilter } from './subscription-lifecycle.ts'

describe('overdue suspension filter', () => {
  it('uses the subscription due date before falling back to the trial end', () => {
    const cutoff = new Date('2026-11-12T00:00:00.000Z')
    expect(buildOverdueSuspensionFilter(cutoff)).toEqual({
      archivedAt: null,
      subscriptionStatus: 'PAST_DUE',
      OR: [
        { nextDueAt: { lte: cutoff } },
        { nextDueAt: null, trialEndsAt: { lte: cutoff } },
      ],
    })
  })
})