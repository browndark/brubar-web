import type { Order } from '../db'

export const TERMINAL_KITCHEN_RETENTION_MINUTES = 60

export function isOrderOpenForCheckout(order: Pick<Order, 'status' | 'productionStatus'>) {
  return order.status === 'OPEN' && order.productionStatus !== 'CANCELED'
}

export function isKitchenVisible(order: Order, now: number) {
  // Comanda vazia (ex.: salão recém-aberto, sem itens) não é trabalho de cozinha.
  if (order.items.length === 0) return false
  if (order.status === 'PAID') return false
  if (order.productionStatus !== 'COMPLETED' && order.productionStatus !== 'CANCELED') return true
  if (order.kanbanHiddenAt) return false
  const terminalAt = Date.parse(order.closedAt ?? order.openedAt)
  if (!Number.isFinite(terminalAt)) return true
  return now - terminalAt < TERMINAL_KITCHEN_RETENTION_MINUTES * 60_000
}

/** Comanda criada pelo cliente no QR da mesa (inclui comandas antigas qr:<slug>:<mesa>). */
export function isQrOrder(order: Pick<Order, 'tableId' | 'publicRequestId'>) {
  return Boolean(order.publicRequestId) || order.tableId.startsWith('qr:')
}

/** Mesa real da comanda, resolvendo o formato antigo qr:<slug>:<id-da-mesa>. */
export function effectiveTableId(order: Pick<Order, 'tableId'>) {
  if (!order.tableId.startsWith('qr:')) return order.tableId
  const parts = order.tableId.split(':')
  return parts.length >= 3 ? parts.slice(2).join(':') : order.tableId
}

/** Subtotal da comanda, sem taxa de serviço (a taxa é opcional e decidida no pagamento). */
export function orderSubtotalCents(order: Pick<Order, 'items' | 'discountCents'>) {
  return Math.max(0, order.items.reduce((sum, item) => sum + item.quantity * item.priceCents, 0) - order.discountCents)
}

/** Nome da comanda dentro da mesa: cliente do QR ou salão. */
export function comandaLabel(order: Pick<Order, 'tableId' | 'publicRequestId' | 'attendantName'>) {
  return isQrOrder(order) ? order.attendantName : 'Salão'
}
