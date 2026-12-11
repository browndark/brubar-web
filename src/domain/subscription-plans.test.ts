import { describe, expect, it } from 'vitest'
import { getSubscriptionPlan, isUpgradePlan } from './subscription-plans'

describe('subscription plans', () => {
  it('uses the published monthly prices', () => {
    expect(getSubscriptionPlan('Essencial')?.monthlyAmountCents).toBe(4990)
    expect(getSubscriptionPlan('Pro')?.monthlyAmountCents).toBe(9990)
    expect(getSubscriptionPlan('Premium')?.monthlyAmountCents).toBe(19990)
  })

  it('allows only a higher known plan to be requested', () => {
    expect(isUpgradePlan('Básico', 'Essencial')).toBe(true)
    expect(isUpgradePlan('Essencial', 'Pro')).toBe(true)
    expect(isUpgradePlan('Premium', 'Pro')).toBe(false)
    expect(isUpgradePlan('Pro', 'Pro')).toBe(false)
    expect(isUpgradePlan('Essencial', 'unknown')).toBe(false)
  })
})
