import type { Prisma } from '@prisma/client'

export function buildOverdueSuspensionFilter(cutoff: Date): Prisma.TenantWhereInput {
  return {
    archivedAt: null,
    subscriptionStatus: 'PAST_DUE',
    OR: [
      { nextDueAt: { lte: cutoff } },
      { nextDueAt: null, trialEndsAt: { lte: cutoff } },
    ],
  }
}