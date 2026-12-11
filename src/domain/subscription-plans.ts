export const SUBSCRIPTION_PLANS = [
  {
    name: 'Essencial',
    monthlyAmountCents: 4990,
    description: 'O essencial para digitalizar seu atendimento.',
    features: [
      'Cardápio digital com QR Code',
      'Pedidos online',
      'Gestão básica de mesas',
      'Painel de pedidos',
      'Histórico e resumo diário',
    ],
  },
  {
    name: 'Pro',
    monthlyAmountCents: 9990,
    description: 'Mais controle e agilidade para o seu negócio.',
    features: [
      'Tudo do Essencial',
      'Painel da cozinha (KDS)',
      'Gestão de mesas e pedidos em tempo real',
      'Relatórios de vendas e desempenho',
      'Atendimento por tickets',
    ],
  },
  {
    name: 'Premium',
    monthlyAmountCents: 19990,
    description: 'Máximo desempenho para quem quer escalar.',
    features: [
      'Tudo do Pro',
      'WhatsApp integrado — em breve',
      'Programa de fidelidade e cupons — em breve',
      'Controle de estoque — em breve',
      'Relatórios avançados — em breve',
      'Suporte prioritário',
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
