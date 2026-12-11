import type { Order } from '../db'

export const TERMINAL_KITCHEN_RETENTION_MINUTES = 60

export function isOrderOpenForCheckout(order: Pick<Order, 'status' | 'productionStatus'>) {
  return order.status === 'OPEN' && order.productionStatus !== 'CANCELED'
}

export function isKitchenVisible(order: Order, now: number) {
  if (order.status === 'PAID') return false
  if (order.productionStatus !== 'COMPLETED' && order.productionStatus !== 'CANCELED') return true
  if (order.kanbanHiddenAt) return false
  const terminalAt = Date.parse(order.closedAt ?? order.openedAt)
  if (!Number.isFinite(terminalAt)) return true
  return now - terminalAt < TERMINAL_KITCHEN_RETENTION_MINUTES * 60_000
}
