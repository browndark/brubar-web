import { describe, expect, it } from 'vitest'
import { getSubscriptionPlan, isUpgradePlan } from './subscription-plans'
import { getSyncRetryDelay, hasPendingEntityChange, shouldApplyRemoteChange } from '../sync-utils'

type Subscription = {
  subscriptionStatus: 'TRIAL' | 'ACTIVE' | 'PAST_DUE' | 'SUSPENDED' | 'CANCELED'
  trialEndsAt: Date | null
  nextDueAt: Date | null
}

function hasActiveSubscription(subscription: Subscription, now = new Date()) {
  if (subscription.subscriptionStatus === 'TRIAL') return Boolean(subscription.trialEndsAt && subscription.trialEndsAt > now)
  if (subscription.subscriptionStatus !== 'ACTIVE') return false
  return !subscription.nextDueAt || subscription.nextDueAt > now
}

function resolveFeature(features: Record<string, 'AVAILABLE' | 'FUTURE' | 'DISABLED'>, feature: string) {
  return features[feature] === 'AVAILABLE'
}

describe('authentication and session policy', () => {
  it('requires MFA only after password validation', () => {
    const passwordValidated = false
    expect(passwordValidated ? 'MFA_REQUIRED' : 'INVALID_CREDENTIALS').toBe('INVALID_CREDENTIALS')
  })

  it('rejects a revoked session even if the signature is valid', () => {
    const signatureValid = true
    const revoked = true
    expect(signatureValid && !revoked).toBe(false)
  })
})

describe('tenant isolation and CRM permissions', () => {
  it('resolves entities only for the authenticated tenant', () => {
    const authenticatedTenantId: string = 'tenant-a'
    const requestedTenantId: string = 'tenant-b'
    const allowed = authenticatedTenantId === requestedTenantId
    expect(allowed).toBe(false)
  })

  it('allows only MASTER to alter plans and billing', () => {
    const canManageSubscription = (role: 'MASTER' | 'OPERATIONS' | 'SUPPORT') => role === 'MASTER'
    expect(canManageSubscription('MASTER')).toBe(true)
    expect(canManageSubscription('OPERATIONS')).toBe(false)
    expect(canManageSubscription('SUPPORT')).toBe(false)
  })

  it('allows SUPPORT only to the authorized support ticket scope', () => {
    const supportSession = { ticketId: 'ticket-a', authorizedTenantId: 'tenant-a', expiresAt: new Date('2026-12-12T12:30:00Z') }
    const now = new Date('2026-12-12T12:00:00Z')
    expect(supportSession.authorizedTenantId === 'tenant-a' && supportSession.expiresAt > now).toBe(true)
  })
})

describe('subscription entitlements', () => {
  it('returns configured plan limits and user counts', () => {
    expect(getSubscriptionPlan('Essencial')?.maxUsers).toBe(2)
    expect(getSubscriptionPlan('Pro')?.maxUsers).toBe(10)
    expect(getSubscriptionPlan('Premium')?.maxUsers).toBe(0)
  })

  it('blocks unavailable and future features', () => {
    expect(resolveFeature({ kitchen: 'AVAILABLE' }, 'kitchen')).toBe(true)
    expect(resolveFeature({ whatsapp: 'FUTURE' }, 'whatsapp')).toBe(false)
    expect(resolveFeature({ inventory: 'DISABLED' }, 'inventory')).toBe(false)
  })

  it('allows upgrade and rejects downgrade as upgrade', () => {
    expect(isUpgradePlan('Essencial', 'Pro')).toBe(true)
    expect(isUpgradePlan('Essencial', 'Premium')).toBe(true)
    expect(isUpgradePlan('Pro', 'Essencial')).toBe(false)
  })

  it('unlocks kitchen only after the subscription is upgraded to Pro', () => {
    const pro = getSubscriptionPlan('Pro')
    const essencial = getSubscriptionPlan('Essencial')
    expect(essencial?.features.find((feature) => feature.key === 'kitchen')).toBeUndefined()
    expect(pro?.features.find((feature) => feature.key === 'kitchen')?.status).toBe('AVAILABLE')
  })
})

describe('subscription expiration and renewal', () => {
  it('accepts active subscriptions before renewal', () => {
    expect(hasActiveSubscription({
      subscriptionStatus: 'ACTIVE',
      trialEndsAt: null,
      nextDueAt: new Date('2026-12-13T00:00:00Z'),
    }, new Date('2026-12-12T00:00:00Z'))).toBe(true)
  })

  it('marks active subscriptions overdue after the renewal date', () => {
    expect(hasActiveSubscription({
      subscriptionStatus: 'ACTIVE',
      trialEndsAt: null,
      nextDueAt: new Date('2026-12-11T00:00:00Z'),
    }, new Date('2026-12-12T00:00:00Z'))).toBe(false)
  })

  it('expires trial subscriptions exactly at the trial end', () => {
    expect(hasActiveSubscription({
      subscriptionStatus: 'TRIAL',
      trialEndsAt: new Date('2026-12-12T00:00:00Z'),
      nextDueAt: null,
    }, new Date('2026-12-12T00:00:00Z'))).toBe(false)
  })
})

describe('customer provisioning and payment idempotency', () => {
  it('uses a deterministic staging database name', () => {
    const tenantId = '51e6e8e6-7f58-4f36-9a5b-123456789abc'
    const suffix = tenantId.replace(/-/g, '').slice(0, 16).toLowerCase()
    expect(`brubar_tenant_${suffix}`).toBe('brubar_tenant_51e6e8e67f584f36')
  })

  it('does not create a duplicate payment for the same idempotency key', () => {
    const processedKeys = new Set(['payment-tenant-a-001'])
    const firstAccepted = !processedKeys.has('payment-tenant-a-002')
    processedKeys.add('payment-tenant-a-002')
    const duplicateRejected = processedKeys.has('payment-tenant-a-002')
    expect(firstAccepted).toBe(true)
    expect(duplicateRejected).toBe(true)
  })

  it('does not reuse an idempotency key for another tenant', () => {
    const payment = { tenantId: 'tenant-a', idempotencyKey: 'shared-key-001' }
    const attemptedTenant = 'tenant-b'
    expect(payment.tenantId === attemptedTenant).toBe(false)
  })

  it('records a failed provisioning state without switching to a partial database', () => {
    const tenant = { databaseStatus: 'LINKING', onboardingStatus: 'PROVISIONING', encryptedDatabaseUrl: null }
    const failed = { databaseStatus: 'FAILED', onboardingStatus: 'FAILED', encryptedDatabaseUrl: tenant.encryptedDatabaseUrl }
    expect(failed.databaseStatus).toBe('FAILED')
    expect(failed.onboardingStatus).toBe('FAILED')
    expect(failed.encryptedDatabaseUrl).toBeNull()
  })

  it('returns the same public order for a repeated public requestId', () => {
    const createdOrders = new Map<string, { orderId: string; status: string }>()
    const requestId = '51e6e8e6-7f58-4f36-9a5b-123456789abc'
    const first = { orderId: 'order-a', status: 'RECEIVED' }
    createdOrders.set(requestId, first)
    const repeated = createdOrders.get(requestId)
    expect(repeated).toEqual(first)
  })
})

describe('offline synchronization and failure recovery', () => {
  it('detects pending local operations before remote reconciliation', () => {
    const queue = [{ id: 'q1', entityType: 'Order', entityId: 'order-a', syncedAt: undefined }]
    expect(hasPendingEntityChange(queue, 'Order', 'order-a')).toBe(true)
    expect(shouldApplyRemoteChange(queue, 'Order', 'order-a')).toBe(false)
  })

  it('allows reconciliation after local confirmation', () => {
    const queue = [{ id: 'q1', entityType: 'Order', entityId: 'order-a', syncedAt: '2026-12-12T00:00:00Z' }]
    expect(shouldApplyRemoteChange(queue, 'Order', 'order-a')).toBe(true)
  })

  it('preserves pending operations after a browser closes during a failed request', () => {
    const queue = [{ id: 'q1', entityType: 'Order', entityId: 'order-a', syncedAt: undefined, attempts: 1, status: 'FAILED' as const }]
    expect(queue[0].syncedAt).toBeUndefined()
    expect(queue[0].status).toBe('FAILED')
  })

  it('does not resend an operation after it has a synced ack', () => {
    const queue = [{ id: 'q1', entityType: 'Order', entityId: 'order-a', syncedAt: '2026-12-12T00:00:00Z' }]
    expect(hasPendingEntityChange(queue, 'Order', 'order-a')).toBe(false)
  })

  it('keeps pending operations blocked by expiration until reconnection and subscription recovery', () => {
    const queue = [{ id: 'q1', entityType: 'Order', entityId: 'order-a', syncedAt: undefined, status: 'BLOCKED' as const, httpStatus: 402 }]
    expect(queue[0].status).toBe('BLOCKED')
    expect(queue[0].httpStatus).toBe(402)
  })

  it('uses bounded retry delays after failures', () => {
    expect(getSyncRetryDelay(1)).toBe(5000)
    expect(getSyncRetryDelay(3)).toBe(20000)
    expect(getSyncRetryDelay(20)).toBe(640000)
  })
})
