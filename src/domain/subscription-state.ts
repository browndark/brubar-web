export type SubscriptionStatus = 'TRIAL' | 'ACTIVE' | 'PAST_DUE' | 'SUSPENDED' | 'CANCELED'

export type SubscriptionTransitionInput = {
  status: SubscriptionStatus
  trialEndsAt: Date | null
  nextDueAt: Date | null
  cancellationRequestedAt?: Date | null
}

export function isSubscriptionActive(input: SubscriptionTransitionInput, now = new Date()) {
  if (input.status === 'TRIAL') return Boolean(input.trialEndsAt && input.trialEndsAt > now)
  if (input.status === 'ACTIVE') return !input.nextDueAt || input.nextDueAt > now
  return false
}

export function subscriptionTransition(
  current: SubscriptionTransitionInput,
  action: 'START_TRIAL' | 'ACTIVATE' | 'MARK_PAST_DUE' | 'SUSPEND' | 'CANCEL' | 'RENEW' | 'RESTORE',
  dates: { trialEndsAt?: Date | null; nextDueAt?: Date | null } = {},
): SubscriptionTransitionInput {
  if (action === 'START_TRIAL') {
    return { status: 'TRIAL', trialEndsAt: dates.trialEndsAt ?? null, nextDueAt: null, cancellationRequestedAt: null }
  }
  if (action === 'ACTIVATE' || action === 'RENEW') {
    return { status: 'ACTIVE', trialEndsAt: null, nextDueAt: dates.nextDueAt ?? current.nextDueAt, cancellationRequestedAt: null }
  }
  if (action === 'MARK_PAST_DUE') {
    return { status: 'PAST_DUE', trialEndsAt: current.trialEndsAt, nextDueAt: dates.nextDueAt ?? current.nextDueAt, cancellationRequestedAt: current.cancellationRequestedAt }
  }
  if (action === 'SUSPEND') {
    return { status: 'SUSPENDED', trialEndsAt: current.trialEndsAt, nextDueAt: current.nextDueAt, cancellationRequestedAt: current.cancellationRequestedAt }
  }
  if (action === 'CANCEL') {
    return { status: 'CANCELED', trialEndsAt: current.trialEndsAt, nextDueAt: current.nextDueAt, cancellationRequestedAt: new Date() }
  }
  return { status: 'ACTIVE', trialEndsAt: null, nextDueAt: dates.nextDueAt ?? current.nextDueAt, cancellationRequestedAt: null }
}

export function canCancelSubscription(status: SubscriptionStatus) {
  return status !== 'CANCELED'
}

export function canChangePlan(status: SubscriptionStatus) {
  return status === 'TRIAL' || status === 'ACTIVE' || status === 'PAST_DUE'
}

export function allowsExistingOrders(status: SubscriptionStatus) {
  void status
  return true
}

export function allowsNewOperationalActions(status: SubscriptionStatus) {
  return status === 'TRIAL' || status === 'ACTIVE'
}
