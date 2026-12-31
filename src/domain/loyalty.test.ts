import { describe, expect, it } from 'vitest'
import { applyRedemption, earnPoints, effectiveRedemption, redeemDiscount } from './loyalty'

describe('loyalty', () => {
  it('earns 1 point per real and is idempotent per order', () => {
    const first = earnPoints([], '(62) 99999-0000', 'Ana', 'order-1', 12345)
    expect(first.earned).toBe(123)
    const again = earnPoints(first.accounts, '62999990000', 'Ana', 'order-1', 12345)
    expect(again.earned).toBe(0)
    expect(again.accounts[0].points).toBe(123)
  })

  it('redeems blocks of 100 points for R$ 5 capped at subtotal', () => {
    const accounts = [{ phone: '62999990000', points: 250, earnedOrderIds: [] }]
    expect(redeemDiscount(accounts, '62999990000', 10000)).toEqual({ ok: true, pointsUsed: 200, discountCents: 1000 })
    expect(redeemDiscount(accounts, '62999990000', 300)).toEqual({ ok: true, pointsUsed: 100, discountCents: 300 })
    expect(applyRedemption(accounts, '62999990000', 200)[0].points).toBe(50)
  })

  it('shrinks redemption and points when a coupon applied later leaves less room', () => {
    // Resgate de R$ 10 numa comanda de R$ 10, depois cupom de 50%: sobram
    // R$ 5 para a fidelidade e só 100 pontos podem ser cobrados.
    expect(effectiveRedemption({ pointsUsed: 200, discountCents: 1000 }, 500)).toEqual({ pointsUsed: 100, discountCents: 500 })
    expect(effectiveRedemption({ pointsUsed: 200, discountCents: 1000 }, 0)).toEqual({ pointsUsed: 0, discountCents: 0 })
    expect(effectiveRedemption(undefined, 500)).toEqual({ pointsUsed: 0, discountCents: 0 })
  })

  it('rejects unknown or low-balance customers', () => {
    expect(redeemDiscount([], '62999990000', 10000).ok).toBe(false)
    expect(redeemDiscount([{ phone: '62999990000', points: 50, earnedOrderIds: [] }], '62999990000', 10000).ok).toBe(false)
  })
})
