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
      { key: 'loyalty', name: 'Programa de fidelidade', status: 'FUTURE' },
      { key: 'coupons', name: 'Cupons promocionais', status: 'FUTURE' },
      { key: 'inventory', name: 'Controle de estoque', status: 'FUTURE' },
      { key: 'advanced_reports', name: 'Relatórios avançados', status: 'FUTURE' },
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
