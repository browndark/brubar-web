export type LoyaltyConfig = {
  pointsPerReal: number
  redeemPoints: number
  redeemValueCents: number
}

export const DEFAULT_LOYALTY_CONFIG: LoyaltyConfig = {
  pointsPerReal: 1,
  redeemPoints: 100,
  redeemValueCents: 500,
}

export type LoyaltyAccount = {
  phone: string
  name?: string
  points: number
  earnedOrderIds: string[]
}

export function normalizePhone(phone: string) {
  return phone.replace(/\D/g, '')
}

export function pointsForPayment(amountCents: number, config = DEFAULT_LOYALTY_CONFIG) {
  return Math.floor((amountCents / 100) * Math.max(0, config.pointsPerReal))
}

export function earnPoints(
  accounts: LoyaltyAccount[],
  phone: string,
  name: string | undefined,
  orderId: string,
  amountCents: number,
  config = DEFAULT_LOYALTY_CONFIG,
): { accounts: LoyaltyAccount[]; earned: number } {
  const normalized = normalizePhone(phone)
  if (normalized.length < 10) return { accounts, earned: 0 }
  const existing = accounts.find((account) => account.phone === normalized)
  if (existing?.earnedOrderIds.includes(orderId)) return { accounts, earned: 0 }
  const earned = pointsForPayment(amountCents, config)
  if (!existing) {
    return {
      accounts: [...accounts, { phone: normalized, name, points: earned, earnedOrderIds: [orderId] }],
      earned,
    }
  }
  return {
    accounts: accounts.map((account) => account.phone === normalized
      ? { ...account, name: name ?? account.name, points: account.points + earned, earnedOrderIds: [...account.earnedOrderIds, orderId] }
      : account),
    earned,
  }
}

export function redeemDiscount(
  accounts: LoyaltyAccount[],
  phone: string,
  subtotalCents: number,
  config = DEFAULT_LOYALTY_CONFIG,
): { ok: true; pointsUsed: number; discountCents: number } | { ok: false; reason: string } {
  const normalized = normalizePhone(phone)
  const account = accounts.find((item) => item.phone === normalized)
  if (!account) return { ok: false, reason: 'Cliente não encontrado no programa de fidelidade.' }
  if (account.points < config.redeemPoints) {
    return { ok: false, reason: `Saldo insuficiente: ${account.points} ponto(s), resgate a partir de ${config.redeemPoints}.` }
  }
  const blocks = Math.floor(account.points / config.redeemPoints)
  const discountCents = Math.min(blocks * config.redeemValueCents, subtotalCents)
  const pointsUsed = Math.ceil(discountCents / config.redeemValueCents) * config.redeemPoints
  return { ok: true, pointsUsed: Math.min(pointsUsed, account.points), discountCents }
}

// O resgate é calculado sobre o que falta depois do cupom; se o cupom entra
// depois do resgate, o desconto de fidelidade encolhe para o restante da
// comanda e os pontos cobrados encolhem junto (nunca desconto > subtotal).
export function effectiveRedemption(
  applied: { pointsUsed: number; discountCents: number } | undefined,
  maxDiscountCents: number,
  config = DEFAULT_LOYALTY_CONFIG,
) {
  if (!applied) return { pointsUsed: 0, discountCents: 0 }
  const discountCents = Math.min(applied.discountCents, Math.max(0, maxDiscountCents))
  const pointsUsed = Math.min(applied.pointsUsed, Math.ceil(discountCents / config.redeemValueCents) * config.redeemPoints)
  return { pointsUsed, discountCents }
}

export function applyRedemption(accounts: LoyaltyAccount[], phone: string, pointsUsed: number) {
  const normalized = normalizePhone(phone)
  return accounts.map((account) => account.phone === normalized
    ? { ...account, points: Math.max(0, account.points - pointsUsed) }
    : account)
}
