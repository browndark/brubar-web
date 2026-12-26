import { describe, expect, it } from 'vitest'
import { buildAdvancedReport, type ReportOrder } from './advanced-reports'

const from = new Date('2026-12-20T00:00:00')
const to = new Date('2026-12-27T00:00:00')

function sale(overrides: Partial<ReportOrder>): ReportOrder {
  return {
    status: 'PAID',
    tableId: 'table-1',
    productionStatus: 'COMPLETED',
    openedAt: '2026-12-26T19:00:00',
    closedAt: '2026-12-26T20:00:00',
    totalCents: 5000,
    paymentMethod: 'PIX',
    items: [{ name: 'Chopp', category: 'Bebidas', quantity: 2, priceCents: 1290 }],
    ...overrides,
  }
}

describe('advanced reports', () => {
  it('aggregates revenue, ticket, products, peak hour and payment share', () => {
    const report = buildAdvancedReport([
      sale({ serverName: 'Carlos' }),
      sale({
        closedAt: '2026-12-26T20:30:00',
        totalCents: 3000,
        paymentMethod: 'CASH',
        items: [{ name: 'Torresmo', category: 'Petiscos', quantity: 1, priceCents: 3490 }],
      }),
      sale({ status: 'OPEN', productionStatus: 'PREPARING', closedAt: undefined }),
      sale({ status: 'CANCELED', productionStatus: 'CANCELED', totalCents: 9999 }),
    ], [
      { rating: 5, comment: 'ótimo', createdAt: '2026-12-26T21:00:00' },
      { rating: 3, createdAt: '2026-12-26T21:30:00' },
    ], from, to)

    expect(report.revenueCents).toBe(8000)
    expect(report.salesCount).toBe(2)
    expect(report.averageTicketCents).toBe(4000)
    expect(report.canceledCount).toBe(1)
    expect(report.topProducts[0]).toEqual({ name: 'Chopp', quantity: 2, revenueCents: 2580 })
    expect(report.peakHour).toBe(20)
    expect(report.revenueByServer).toEqual([{ serverName: 'Carlos', salesCount: 1, revenueCents: 5000 }])
    expect(report.paymentMethods[0]).toMatchObject({ method: 'PIX', sharePercent: 62.5 })
    expect(report.averageRating).toBe(4)
    expect(report.recentComments).toHaveLength(1)
  })

  it('compares with the previous window of the same length', () => {
    const report = buildAdvancedReport([
      sale({}),
      sale({ openedAt: '2026-12-15T19:00:00', closedAt: '2026-12-15T20:00:00', totalCents: 4000 }),
    ], [], from, to)
    expect(report.previousRevenueCents).toBe(4000)
    expect(report.revenueChangePercent).toBe(25)
  })

  it('returns empty aggregates without sales', () => {
    const report = buildAdvancedReport([], [], from, to)
    expect(report.revenueCents).toBe(0)
    expect(report.peakHour).toBeNull()
    expect(report.averageRating).toBeNull()
    expect(report.revenueChangePercent).toBeNull()
  })
})
