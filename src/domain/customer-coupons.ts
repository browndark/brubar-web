export type CustomerCoupon = {
  id: string
  code: string
  kind: 'PERCENT' | 'FIXED'
  value: number
  active: boolean
  expiresAt?: string
  maxUses?: number
  usedCount: number
  minSubtotalCents?: number
}

export function normalizeCouponCode(code: string) {
  return code.trim().toUpperCase().replace(/\s+/g, '')
}

export type CouponEvaluation =
  | { ok: true; coupon: CustomerCoupon; discountCents: number }
  | { ok: false; reason: string }

export function evaluateCoupon(
  coupons: CustomerCoupon[],
  rawCode: string,
  subtotalCents: number,
  now = new Date(),
): CouponEvaluation {
  const code = normalizeCouponCode(rawCode)
  if (!code) return { ok: false, reason: 'Informe o código do cupom.' }
  const coupon = coupons.find((item) => normalizeCouponCode(item.code) === code)
  if (!coupon || !coupon.active) return { ok: false, reason: 'Cupom não encontrado ou desativado.' }
  if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() < now.getTime()) {
    return { ok: false, reason: 'Este cupom já venceu.' }
  }
  if (coupon.maxUses !== undefined && coupon.maxUses > 0 && coupon.usedCount >= coupon.maxUses) {
    return { ok: false, reason: 'Este cupom já atingiu o limite de usos.' }
  }
  if (coupon.minSubtotalCents && subtotalCents < coupon.minSubtotalCents) {
    return { ok: false, reason: 'O valor da comanda está abaixo do mínimo deste cupom.' }
  }
  const rawDiscount = coupon.kind === 'PERCENT'
    ? Math.round(subtotalCents * Math.min(100, Math.max(0, coupon.value)) / 100)
    : Math.max(0, Math.round(coupon.value))
  return { ok: true, coupon, discountCents: Math.min(rawDiscount, subtotalCents) }
}

export function registerCouponUse(coupons: CustomerCoupon[], couponId: string): CustomerCoupon[] {
  return coupons.map((coupon) => coupon.id === couponId
    ? { ...coupon, usedCount: coupon.usedCount + 1 }
    : coupon)
}
