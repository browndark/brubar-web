import { describe, expect, it } from 'vitest'
import { evaluateCoupon, registerCouponUse, type CustomerCoupon } from './customer-coupons'

const base: CustomerCoupon = {
  id: 'c1', code: 'BEMVINDO10', kind: 'PERCENT', value: 10, active: true, usedCount: 0,
}

describe('customer coupons', () => {
  it('applies a percent coupon case-insensitively', () => {
    const result = evaluateCoupon([base], ' bemvindo10 ', 10000)
    expect(result).toMatchObject({ ok: true, discountCents: 1000 })
  })

  it('caps a fixed coupon at the subtotal', () => {
    const result = evaluateCoupon([{ ...base, kind: 'FIXED', value: 5000 }], 'BEMVINDO10', 3000)
    expect(result).toMatchObject({ ok: true, discountCents: 3000 })
  })

  it('rejects expired, exhausted, inactive and below-minimum coupons', () => {
    expect(evaluateCoupon([{ ...base, expiresAt: '2020-01-01' }], 'BEMVINDO10', 10000).ok).toBe(false)
    expect(evaluateCoupon([{ ...base, maxUses: 2, usedCount: 2 }], 'BEMVINDO10', 10000).ok).toBe(false)
    expect(evaluateCoupon([{ ...base, active: false }], 'BEMVINDO10', 10000).ok).toBe(false)
    expect(evaluateCoupon([{ ...base, minSubtotalCents: 20000 }], 'BEMVINDO10', 10000).ok).toBe(false)
    expect(evaluateCoupon([base], 'OUTRO', 10000).ok).toBe(false)
  })

  it('registers use without mutating the list', () => {
    const updated = registerCouponUse([base], 'c1')
    expect(updated[0].usedCount).toBe(1)
    expect(base.usedCount).toBe(0)
  })
})
