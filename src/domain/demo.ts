import { z } from 'zod'
import { calculateCheckout } from './finance'

export const DEMO_STORAGE_KEY = 'brubar-demo-v1'
export const DEMO_ORDER_LIMIT = 30
export const DEMO_PRODUCTS = [
  { id: 'burger', name: 'Burger da Casa', category: 'Cozinha', description: 'Pão brioche, queijo e molho da casa', priceCents: 3200 },
  { id: 'batata', name: 'Batata crocante', category: 'Cozinha', description: 'Porção para compartilhar', priceCents: 2400 },
  { id: 'pastel', name: 'Pastéis do balcão', category: 'Cozinha', description: 'Seleção de seis unidades', priceCents: 2700 },
  { id: 'citrus', name: 'Cítrico da casa', category: 'Bar', description: 'Limão, tônica e ervas', priceCents: 1800 },
  { id: 'chopp', name: 'Chopp artesanal', category: 'Bar', description: 'Copo de 400 ml', priceCents: 1600 },
  { id: 'agua', name: 'Água com gás', category: 'Bar', description: 'Garrafa de 350 ml', priceCents: 700 },
] as const

const itemSchema = z.object({ productId: z.enum(['burger', 'batata', 'pastel', 'citrus', 'chopp', 'agua']), quantity: z.number().int().min(1).max(10) })
const orderSchema = z.object({
  id: z.string().min(1).max(80),
  table: z.number().int().min(1).max(8),
  items: z.array(itemSchema).min(1).max(6),
  status: z.enum(['RECEIVED', 'PREPARING', 'READY', 'COMPLETED']),
  paid: z.boolean(),
  createdAt: z.string().datetime(),
})
const stateSchema = z.object({ version: z.literal(1), orders: z.array(orderSchema).max(DEMO_ORDER_LIMIT) })
export type DemoOrder = z.infer<typeof orderSchema>
export type DemoState = z.infer<typeof stateSchema>

export function createDemoSeed(now = new Date()): DemoState {
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString()
  return { version: 1, orders: [
    { id: 'demo-101', table: 2, items: [{ productId: 'burger', quantity: 2 }, { productId: 'citrus', quantity: 2 }], status: 'RECEIVED', paid: false, createdAt: ago(6) },
    { id: 'demo-102', table: 4, items: [{ productId: 'batata', quantity: 1 }, { productId: 'chopp', quantity: 2 }], status: 'PREPARING', paid: false, createdAt: ago(14) },
    { id: 'demo-103', table: 6, items: [{ productId: 'pastel', quantity: 1 }, { productId: 'agua', quantity: 2 }], status: 'READY', paid: false, createdAt: ago(22) },
    { id: 'demo-104', table: 1, items: [{ productId: 'burger', quantity: 1 }, { productId: 'chopp', quantity: 1 }], status: 'COMPLETED', paid: true, createdAt: ago(65) },
    { id: 'demo-105', table: 3, items: [{ productId: 'batata', quantity: 2 }, { productId: 'citrus', quantity: 2 }], status: 'COMPLETED', paid: true, createdAt: ago(125) },
  ] }
}

export function parseDemoState(value: string | null): DemoState | undefined {
  if (!value || value.length > 30_000) return undefined
  try {
    const result = stateSchema.safeParse(JSON.parse(value))
    return result.success ? result.data : undefined
  } catch {
    return undefined
  }
}

export function demoOrderTotal(order: DemoOrder) {
  return calculateCheckout({
    lines: order.items.map((item) => ({ quantity: item.quantity, unitPriceCents: DEMO_PRODUCTS.find((product) => product.id === item.productId)?.priceCents ?? 0 })),
    discountCents: 0,
    serviceChargeRate: 0.1,
  }).totalCents
}

export function addDemoOrder(state: DemoState, table: number, items: DemoOrder['items'], now = new Date()): DemoState {
  if (state.orders.length >= DEMO_ORDER_LIMIT) throw new Error('Limite de pedidos atingido. Restaure a demonstração para continuar.')
  const order = orderSchema.parse({ id: crypto.randomUUID(), table, items, status: 'RECEIVED', paid: false, createdAt: now.toISOString() })
  if (new Set(order.items.map((item) => item.productId)).size !== order.items.length) throw new Error('Produtos duplicados no pedido.')
  return { ...state, orders: [order, ...state.orders] }
}