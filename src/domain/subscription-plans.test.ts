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

  it('defines user limits and premium feature flags', () => {
    expect(getSubscriptionPlan('Essencial')?.maxUsers).toBe(2)
    expect(getSubscriptionPlan('Pro')?.maxUsers).toBe(10)
    expect(getSubscriptionPlan('Premium')?.maxUsers).toBe(0)
    expect(getSubscriptionPlan('Essencial')?.features.find((feature) => feature.key === 'kitchen')?.status).toBeUndefined()
    expect(getSubscriptionPlan('Pro')?.features.find((feature) => feature.key === 'kitchen')?.status).toBe('AVAILABLE')
    expect(getSubscriptionPlan('Premium')?.features.find((feature) => feature.key === 'whatsapp')?.status).toBe('FUTURE')
  })
})

describe('syncPlanFeatures', () => {
  it('promotes a launched feature stuck as FUTURE in the database', async () => {
    const { syncPlanFeatures } = await import('./subscription-plans')
    const synced = syncPlanFeatures('Pro', [
      { key: 'team_permissions', name: 'Gestão de funcionários e permissões', status: 'FUTURE' },
    ])
    expect(synced.find((f) => f.key === 'team_permissions')?.status).toBe('AVAILABLE')
    expect(synced.find((f) => f.key === 'kitchen')?.status).toBe('AVAILABLE')
  })

  it('keeps an explicitly disabled feature disabled and preserves custom features', async () => {
    const { syncPlanFeatures } = await import('./subscription-plans')
    const synced = syncPlanFeatures('Premium', [
      { key: 'whatsapp', name: 'Integração com WhatsApp', status: 'DISABLED' },
      { key: 'custom_x', name: 'Recurso personalizado', status: 'AVAILABLE' },
    ])
    expect(synced.find((f) => f.key === 'whatsapp')?.status).toBe('DISABLED')
    expect(synced.find((f) => f.key === 'loyalty')?.status).toBe('AVAILABLE')
    expect(synced.find((f) => f.key === 'custom_x')?.status).toBe('AVAILABLE')
  })
})
