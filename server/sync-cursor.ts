import type { Prisma } from '@prisma/client'

export function buildSyncCursorFilter(since?: string, sinceId?: string): Prisma.SyncChangeWhereInput {
  if (!since) return {}

  const createdAt = new Date(since)
  if (!sinceId) return { createdAt: { gte: createdAt } }

  return {
    OR: [
      { createdAt: { gt: createdAt } },
      { createdAt, id: { gt: sinceId } },
    ],
  }
}
