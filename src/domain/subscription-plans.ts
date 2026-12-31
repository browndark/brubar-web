export const SUBSCRIPTION_PLANS = [
  {
    name: 'Essencial',
    monthlyAmountCents: 4990,
    maxUsers: 2,
    description: 'O essencial para digitalizar seu atendimento.',
    slug: 'essencial',
    features: [
      { key: 'qr_menu', name: 'Cardápio digital por QR Code', status: 'AVAILABLE' },
      { key: 'digital_orders', name: 'Pedidos digitais', status: 'AVAILABLE' },
      { key: 'basic_tables', name: 'Gestão básica de mesas', status: 'AVAILABLE' },
      { key: 'order_panel', name: 'Painel de pedidos', status: 'AVAILABLE' },
    ],
  },
  {
    name: 'Pro',
    monthlyAmountCents: 9990,
    maxUsers: 10,
    description: 'Mais controle e agilidade para o seu negócio.',
    slug: 'pro',
    features: [
      { key: 'qr_menu', name: 'Cardápio digital por QR Code', status: 'AVAILABLE' },
      { key: 'digital_orders', name: 'Pedidos digitais', status: 'AVAILABLE' },
      { key: 'basic_tables', name: 'Gestão básica de mesas', status: 'AVAILABLE' },
      { key: 'order_panel', name: 'Painel de pedidos', status: 'AVAILABLE' },
      { key: 'kitchen', name: 'Painel da cozinha', status: 'AVAILABLE' },
      { key: 'complete_tables', name: 'Gestão completa de mesas', status: 'AVAILABLE' },
      { key: 'team_permissions', name: 'Gestão de funcionários e permissões', status: 'AVAILABLE' },
      { key: 'sales_reports', name: 'Relatórios de vendas', status: 'AVAILABLE' },
    ],
  },
  {
    name: 'Premium',
    monthlyAmountCents: 19990,
    maxUsers: 0,
    description: 'Máximo desempenho para quem quer escalar.',
    slug: 'premium',
    features: [
      { key: 'qr_menu', name: 'Cardápio digital por QR Code', status: 'AVAILABLE' },
      { key: 'digital_orders', name: 'Pedidos digitais', status: 'AVAILABLE' },
      { key: 'basic_tables', name: 'Gestão básica de mesas', status: 'AVAILABLE' },
      { key: 'order_panel', name: 'Painel de pedidos', status: 'AVAILABLE' },
      { key: 'kitchen', name: 'Painel da cozinha', status: 'AVAILABLE' },
      { key: 'complete_tables', name: 'Gestão completa de mesas', status: 'AVAILABLE' },
      { key: 'team_permissions', name: 'Gestão de funcionários e permissões', status: 'AVAILABLE' },
      { key: 'sales_reports', name: 'Relatórios de vendas', status: 'AVAILABLE' },
      { key: 'whatsapp', name: 'Integração com WhatsApp', status: 'FUTURE' },
      { key: 'loyalty', name: 'Programa de fidelidade', status: 'AVAILABLE' },
      { key: 'coupons', name: 'Cupons promocionais', status: 'AVAILABLE' },
      { key: 'inventory', name: 'Controle de estoque', status: 'AVAILABLE' },
      { key: 'advanced_reports', name: 'Relatórios avançados', status: 'AVAILABLE' },
      { key: 'brubar_equipe', name: 'Brubar Equipe: cargos, permissões, ponto e escalas', status: 'FUTURE' },
      { key: 'priority_support', name: 'Suporte prioritário', status: 'AVAILABLE' },
    ],
  },
] as const

export type SubscriptionPlanName = typeof SUBSCRIPTION_PLANS[number]['name']

export function getSubscriptionPlan(name: string) {
  return SUBSCRIPTION_PLANS.find((plan) => plan.name === name)
}

export function isUpgradePlan(currentName: string, requestedName: string) {
  const currentIndex = SUBSCRIPTION_PLANS.findIndex((plan) => plan.name === currentName)
  const requestedIndex = SUBSCRIPTION_PLANS.findIndex((plan) => plan.name === requestedName)
  return requestedIndex >= 0 && requestedIndex > Math.max(currentIndex, -1)
}

export type PlanFeatureStatus = 'AVAILABLE' | 'FUTURE' | 'DISABLED'
export type StoredPlanFeature = { key: string; name: string; status: PlanFeatureStatus }

/**
 * Keeps stored plan features in step with what the product actually ships.
 * A feature the code marks AVAILABLE must never keep showing as "em breve"
 * just because the database row predates its launch. A feature explicitly
 * DISABLED in the CRM stays disabled, and custom stored features survive.
 */
export function syncPlanFeatures(planName: string, stored: unknown): StoredPlanFeature[] {
  const catalog = getSubscriptionPlan(planName)
  const storedList: StoredPlanFeature[] = []
  if (Array.isArray(stored)) {
    for (const value of stored) {
      if (!value || typeof value !== 'object') continue
      const feature = value as { key?: unknown; name?: unknown; status?: unknown }
      if (typeof feature.key === 'string' && typeof feature.name === 'string'
        && (feature.status === 'AVAILABLE' || feature.status === 'FUTURE' || feature.status === 'DISABLED')) {
        storedList.push({ key: feature.key, name: feature.name, status: feature.status })
      }
    }
  }
  if (!catalog) return storedList
  const storedByKey = new Map(storedList.map((feature) => [feature.key, feature]))
  const synced = catalog.features.map((feature) => {
    const existing = storedByKey.get(feature.key)
    if (existing?.status === 'DISABLED') return existing
    return { key: feature.key, name: existing?.name ?? feature.name, status: feature.status as PlanFeatureStatus }
  })
  const catalogKeys = new Set<string>(catalog.features.map((feature) => feature.key))
  for (const feature of storedList) {
    if (!catalogKeys.has(feature.key)) synced.push(feature)
  }
  return synced
}
