import { describe, expect, it } from 'vitest'
import { comandaLabel, effectiveTableId, isKitchenVisible, isOrderOpenForCheckout, isQrOrder, orderSubtotalCents } from './order-display'
import type { Order } from '../db'

const now = Date.parse('2026-12-09T12:00:00.000Z')
function order(overrides: Partial<Order>): Order {
  return {
    id: 'order-1',
    tableId: 'table-1',
    attendantName: 'Cliente',
    items: [{ priceCents: 1000, quantity: 1 } as never],
    openedAt: new Date(now - 11 * 60_000).toISOString(),
    discountCents: 0,
    serviceChargeRate: 0,
    status: 'OPEN',
    productionStatus: 'COMPLETED',
    closedAt: new Date(now - 11 * 60_000).toISOString(),
    ...overrides,
  }
}

describe('kitchen terminal order visibility', () => {
  it('keeps terminal orders for one hour, then hides them', () => {
    expect(isKitchenVisible(order({ productionStatus: 'COMPLETED', closedAt: new Date(now - 59 * 60_000).toISOString() }), now)).toBe(true)
    expect(isKitchenVisible(order({ productionStatus: 'COMPLETED', closedAt: new Date(now - 60 * 60_000).toISOString() }), now)).toBe(false)
    expect(isKitchenVisible(order({ productionStatus: 'CANCELED', closedAt: new Date(now - 60 * 60_000).toISOString() }), now)).toBe(false)
  })

  it('allows terminal orders to be archived manually', () => {
    expect(isKitchenVisible(order({ productionStatus: 'COMPLETED', kanbanHiddenAt: new Date(now).toISOString() }), now)).toBe(false)
  })

  it('hides empty comandas from the kitchen board', () => {
    expect(isKitchenVisible(order({ items: [], productionStatus: 'RECEIVED' }), now)).toBe(false)
    expect(isKitchenVisible(order({ items: [], productionStatus: 'PREPARING' }), now)).toBe(false)
  })

  it('keeps active orders visible and never treats paid orders as kitchen work', () => {
    expect(isKitchenVisible(order({ productionStatus: 'PREPARING' }), now)).toBe(true)
    expect(isKitchenVisible(order({ status: 'PAID' }), now)).toBe(false)
  })
})

describe('open order checkout availability', () => {
  it('keeps completed unpaid orders checkoutable after kitchen retention or manual archive', () => {
    const completed = order({
      status: 'OPEN',
      productionStatus: 'COMPLETED',
      closedAt: new Date(now - 60 * 60_000).toISOString(),
      kanbanHiddenAt: new Date(now - 60 * 60_000).toISOString(),
    })

    expect(isKitchenVisible(completed, now)).toBe(false)
    expect(isOrderOpenForCheckout(completed)).toBe(true)
  })

  it('does not offer checkout for paid or canceled orders', () => {
    expect(isOrderOpenForCheckout(order({ status: 'PAID' }))).toBe(false)
    expect(isOrderOpenForCheckout(order({ status: 'CANCELED', productionStatus: 'CANCELED' }))).toBe(false)
  })
})

describe('table session comandas', () => {
  it('identifies QR comandas and resolves the real table, including the legacy qr: format', () => {
    expect(isQrOrder(order({ publicRequestId: 'req-1' }))).toBe(true)
    expect(isQrOrder(order({ tableId: 'qr:bar-teste:table-9' }))).toBe(true)
    expect(isQrOrder(order({}))).toBe(false)
    expect(effectiveTableId(order({ tableId: 'qr:bar-teste:table-9' }))).toBe('table-9')
    expect(effectiveTableId(order({ tableId: 'table-1' }))).toBe('table-1')
  })

  it('labels comandas by customer or salon and totals without service fee', () => {
    const customer = order({ publicRequestId: 'req-1', attendantName: 'Maria', items: [{ priceCents: 2500, quantity: 2 } as never], discountCents: 500 })
    expect(comandaLabel(customer)).toBe('Maria')
    expect(comandaLabel(order({ attendantName: 'Administrador' }))).toBe('Salão')
    expect(orderSubtotalCents(customer)).toBe(4500)
  })
})
