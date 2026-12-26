import { describe, expect, it } from 'vitest'
import { allowsExistingOrders, allowsNewOperationalActions, canCancelSubscription, canChangePlan, isSubscriptionActive, subscriptionTransition } from './subscription-state'

describe('subscription state transitions', () => {
  it('starts a trial and expires exactly at the end', () => {
    const trial = subscriptionTransition({ status: 'CANCELED', trialEndsAt: null, nextDueAt: null }, 'START_TRIAL', { trialEndsAt: new Date('2026-12-20T00:00:00Z') })
    expect(trial.status).toBe('TRIAL')
    expect(isSubscriptionActive(trial, new Date('2026-12-19T00:00:00Z'))).toBe(true)
    expect(isSubscriptionActive(trial, new Date('2026-12-20T00:00:00Z'))).toBe(false)
  })

  it('renews an active plan and sets the next due date', () => {
    const active = subscriptionTransition({ status: 'PAST_DUE', trialEndsAt: null, nextDueAt: new Date('2026-12-10T00:00:00Z') }, 'RENEW', { nextDueAt: new Date('2027-01-10T00:00:00Z') })
    expect(active.status).toBe('ACTIVE')
    expect(active.nextDueAt?.toISOString()).toBe('2027-01-10T00:00:00.000Z')
  })

  it('marks expired subscriptions overdue', () => {
    const overdue = subscriptionTransition({ status: 'ACTIVE', trialEndsAt: null, nextDueAt: new Date('2026-12-10T00:00:00Z') }, 'MARK_PAST_DUE')
    expect(overdue.status).toBe('PAST_DUE')
  })

  it('suspends or cancels without immediately erasing history', () => {
    const suspended = subscriptionTransition({ status: 'ACTIVE', trialEndsAt: null, nextDueAt: new Date('2027-01-10T00:00:00Z') }, 'SUSPEND')
    const canceled = subscriptionTransition(suspended, 'CANCEL')
    expect(suspended.status).toBe('SUSPENDED')
    expect(canceled.status).toBe('CANCELED')
    expect(allowsExistingOrders(canceled.status)).toBe(true)
  })

  it('blocks new operations for suspended and overdue accounts', () => {
    expect(allowsNewOperationalActions('ACTIVE')).toBe(true)
    expect(allowsNewOperationalActions('TRIAL')).toBe(true)
    expect(allowsNewOperationalActions('PAST_DUE')).toBe(false)
    expect(allowsNewOperationalActions('SUSPENDED')).toBe(false)
    expect(allowsNewOperationalActions('CANCELED')).toBe(false)
  })

  it('allows plan changes only in active, trial or overdue states', () => {
    expect(canChangePlan('TRIAL')).toBe(true)
    expect(canChangePlan('ACTIVE')).toBe(true)
    expect(canChangePlan('PAST_DUE')).toBe(true)
    expect(canChangePlan('SUSPENDED')).toBe(false)
    expect(canChangePlan('CANCELED')).toBe(false)
  })

  it('does not allow a canceled subscription to cancel again', () => {
    expect(canCancelSubscription('ACTIVE')).toBe(true)
    expect(canCancelSubscription('CANCELED')).toBe(false)
  })
})
