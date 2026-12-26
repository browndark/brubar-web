import { useEffect, useState, type ChangeEvent, type SubmitEvent } from 'react'
import { Activity, ArrowRight, Bell, ChartNoAxesColumnIncreasing, Copy, Crown, Database, LayoutDashboard, LogOut, MessageCircle, Plus, Search, Settings, ShieldCheck, Store, UserPlus, Users, UserRoundKey, Archive, RotateCcw } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import CrmSupportTickets from './CrmSupportTickets'
import { SUBSCRIPTION_PLANS } from './domain/subscription-plans'
import './crm.css'
import './crm-lifecycle.css'
import './crm-workspace.css'
import './crm-communications.css'

import { apiUrl } from './api-url'
const sharedProvisioningEnabled = import.meta.env.VITE_SHARED_PROVISIONING === 'true'
const tokenKey = 'brubar-crm-token'
type SubscriptionStatus = 'TRIAL' | 'ACTIVE' | 'PAST_DUE' | 'SUSPENDED' | 'CANCELED'
type TenantPayment = { id: string; amountCents: number; method: string; status?: string; provider?: string; providerPaymentId?: string | null; paymentKind?: string; prorationCents?: number; paidAt: string; periodStartsAt: string | null; periodEndsAt: string | null; reference: string | null; note: string | null }
type TenantAuditEvent = { id: string; actorEmail: string; action: string; details: unknown; createdAt: string }
type TenantSystemLog = { id: string; level: 'INFO' | 'WARN' | 'ERROR'; category: string; message: string; details: string | null; createdAt: string }
type CrmSession = { email: string; role: 'MASTER' | 'OPERATIONS' | 'SUPPORT'; name: string; csrfToken?: string }
type CrmProfile = { id: string; name: string; email: string; role: 'OPERATIONS' | 'SUPPORT'; active: boolean; setupTokenExpiresAt: string | null; createdAt: string }
type OperationalTenant = { id: string; businessName: string; contactName: string; email: string; phone: string; createdAt: string }
type CrmView = 'home' | 'tickets' | 'clients' | 'team' | 'communications' | 'coupons' | 'monitoring' | 'settings'
type DashboardMonth = { key: string; label: string; subscriptionRevenueCents: number; cancellations: number; tickets: number; newClients: number }
type CrmDashboard = {
  months: DashboardMonth[]
  metrics: {
    activeTenants: number
    delinquentTenants: number
    trialTenants: number
    monthlyRecurringRevenueCents: number
    annualRecurringRevenueCents: number
    averageTicketCents: number
    subscriptionRevenueCents: number
    cumulativeRevenueCents: number
    cancellations: number
    churnRatePercent: number
    newClients: number
    openTickets: number
    planRevenue: Array<{ planName: string; revenueCents: number }>
  }
}
type Tenant = {
  id: string
  businessName: string
  contactName: string
  email: string
  phone: string
  publicSlug: string
  planName: string
  monthlyAmountCents: number
  subscriptionStatus: SubscriptionStatus
  trialEndsAt: string | null
  nextDueAt: string | null
  databaseStatus: string
  databaseResourceId: string | null
  legacyImportKey: string | null
  notes: string | null
  billingAlertMessage: string | null
  billingAlertCreatedAt: string | null
  discountPercentBps?: number
  discountAmountCents?: number
  couponCode?: string | null
  onboardingStatus?: string
  onboardingStep?: number
  onboardingError?: string | null
  onboardingCompletedAt?: string | null
  archivedAt: string | null
  createdAt: string
  payments?: TenantPayment[]
}
type PlanChangeRequest = {
  id: string
  requestedPlanName: string
  requestedMonthlyAmountCents: number
  requestedAt: string
  tenant: Pick<Tenant, 'id' | 'businessName' | 'contactName' | 'email' | 'planName' | 'monthlyAmountCents'>
}
type SubscriptionPlan = {
  id: string
  name: string
  slug: string
  description: string
  monthlyAmountCents: number
  maxUsers: number
  features: Array<{ key: string; name: string; status: 'AVAILABLE' | 'FUTURE' | 'DISABLED' }>
  active: boolean
  sortOrder: number
}
type CommercialCoupon = {
  id: string
  code: string
  name: string
  kind: 'PERCENT' | 'FIXED'
  percentBps: number
  amountCents: number
  maxRedemptions: number
  redemptionCount: number
  expiresAt: string | null
  active: boolean
  tenantId: string | null
  createdAt: string
}

const statusNames: Record<SubscriptionStatus, string> = { TRIAL: 'Período de teste', ACTIVE: 'Ativa', PAST_DUE: 'Em atraso', SUSPENDED: 'Suspensa', CANCELED: 'Cancelada' }
const money = (cents: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100)
const dateInput = (value?: string | null) => value ? new Date(value).toISOString().slice(0, 16) : ''
const dateLabel = (value?: string | null) => value ? new Date(value).toLocaleDateString('pt-BR') : 'Não definido'
const invitationUrl = (setupToken: string) => {
  const url = new URL('/definir-senha', window.location.origin)
  url.searchParams.set('token', setupToken)
  return url.toString()
}
const crmProfileInvitationUrl = (setupToken: string) => {
  const url = new URL('/crm/ativar', window.location.origin)
  url.searchParams.set('token', setupToken)
  return url.toString()
}

async function request<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (init?.method && init.method !== 'GET' && init.method !== 'HEAD' && token) headers.set('x-csrf-token', token)
  if (init?.body === undefined || init.body === null) headers.delete('content-type')
  else if (!headers.has('content-type')) headers.set('content-type', 'application/json')
  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  })
  const data = await response.json() as T & { error?: string }
  if (!response.ok) throw new Error(data.error ?? `Falha na API (${response.status}).`)
  return data
}

export default function CrmApp() {
  const [token, setToken] = useState('cookie-session')
  const [authChecked, setAuthChecked] = useState(false)
  const [tenants, setTenants] = useState<Tenant[]>([])
  const [crmSession, setCrmSession] = useState<CrmSession>()
  const [crmProfiles, setCrmProfiles] = useState<CrmProfile[]>([])
  const [planRequests, setPlanRequests] = useState<PlanChangeRequest[]>([])
  const [plans, setPlans] = useState<SubscriptionPlan[]>([])
  const [coupons, setCoupons] = useState<CommercialCoupon[]>([])
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mfaMode, setMfaMode] = useState<'SETUP' | 'VERIFY'>()
  const [mfaToken, setMfaToken] = useState('')
  const [mfaSecret, setMfaSecret] = useState('')
  const [mfaCode, setMfaCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [setupLink, setSetupLink] = useState('')
  const [profileInviteLink, setProfileInviteLink] = useState('')
  const [auditLogs, setAuditLogs] = useState<Record<string, TenantAuditEvent[]>>({})
  const [auditTenant, setAuditTenant] = useState<string>()
  const [systemLogs, setSystemLogs] = useState<Record<string, TenantSystemLog[]>>({})
  const [systemLogTenant, setSystemLogTenant] = useState<string>()
  const [expanded, setExpanded] = useState<string>()
  const [activeView, setActiveView] = useState<CrmView>('home')
  const [dashboard, setDashboard] = useState<CrmDashboard>()
  const [clientSearch, setClientSearch] = useState('')
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('brubar-crm-theme') === 'dark')
  const [compactMode, setCompactMode] = useState(() => localStorage.getItem('brubar-crm-density') === 'compact')
  const [highContrast, setHighContrast] = useState(() => localStorage.getItem('brubar-crm-contrast') === 'high')
  const [autoRefreshTickets, setAutoRefreshTickets] = useState(() => localStorage.getItem('brubar-crm-ticket-refresh') !== 'off')
  const [announcementAudience, setAnnouncementAudience] = useState<'all' | 'tenant'>('all')

  const planOptions = (plans.length ? plans.filter((plan) => plan.active).map((plan) => ({
    value: plan.name,
    label: `${plan.name} · ${money(plan.monthlyAmountCents)}`,
  })) : SUBSCRIPTION_PLANS.map((plan) => ({
    value: plan.name,
    label: `${plan.name} · ${money(plan.monthlyAmountCents)}`,
  })))

  function updatePlanAmount(event: ChangeEvent<HTMLSelectElement>) {
    const plan = plans.find((item) => item.name === event.currentTarget.value)
      ?? SUBSCRIPTION_PLANS.find((item) => item.name === event.currentTarget.value)
    const amount = event.currentTarget.form?.elements.namedItem('monthlyAmount')
    if (plan && amount instanceof HTMLInputElement) amount.value = (plan.monthlyAmountCents / 100).toFixed(2)
  }

  async function loadTenants(currentToken = token) {
    const data = await request<{ tenants: Tenant[] }>('/api/crm/tenants', currentToken)
    setTenants(data.tenants)
  }

  async function loadProfiles(currentToken = token) {
    const data = await request<{ profiles: CrmProfile[] }>('/api/crm/profiles', currentToken)
    setCrmProfiles(data.profiles)
  }

  async function loadDashboard(currentToken = token) {
    const data = await request<CrmDashboard>('/api/crm/dashboard', currentToken)
    setDashboard(data)
  }

  async function loadPlanRequests(currentToken = token) {
    const data = await request<{ requests: PlanChangeRequest[] }>('/api/crm/plan-requests', currentToken)
    setPlanRequests(data.requests)
  }

  async function loadPlans(currentToken = token) {
    const data = await request<{ plans: SubscriptionPlan[] }>('/api/crm/plans', currentToken)
    setPlans(data.plans)
  }
  async function loadCoupons(currentToken = token) {
    const data = await request<{ coupons: CommercialCoupon[] }>('/api/crm/coupons', currentToken)
    setCoupons(data.coupons)
  }

  async function savePlan(plan: SubscriptionPlan, event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    let features: SubscriptionPlan['features']
    try {
      features = JSON.parse(String(data.get('features') ?? '[]')) as SubscriptionPlan['features']
    } catch {
      setError('A configuração de funcionalidades precisa ser um JSON válido.')
      return
    }
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/plans/${plan.id}`, token, {
        method: 'PATCH',
        body: JSON.stringify({
          name: String(data.get('name') ?? plan.name),
          slug: String(data.get('slug') ?? plan.slug),
          description: String(data.get('description') ?? plan.description),
          monthlyAmountCents: Math.round(Number(data.get('monthlyAmount') ?? plan.monthlyAmountCents / 100) * 100),
          maxUsers: Number(data.get('maxUsers') ?? plan.maxUsers),
          features,
          active: data.get('active') === 'on',
          sortOrder: Number(data.get('sortOrder') ?? plan.sortOrder),
        }),
      })
      setNotice(`Plano ${plan.name} atualizado. Novas assinaturas e upgrades usarão esta configuração.`)
      await loadPlans()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível atualizar o plano.')
    } finally {
      setBusy(false)
    }
  }

  async function confirmMfa(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const path = mfaMode === 'SETUP' ? '/api/crm/mfa/setup-confirm' : '/api/crm/mfa/verify'
      const body = mfaMode === 'SETUP'
        ? { mfaSetupToken: mfaToken, mfaSecret, code: mfaCode }
        : { mfaToken, code: mfaCode }
      const response = await fetch(`${apiUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body),
      })
      const data = await response.json() as { csrfToken?: string; recoveryCodes?: string[]; error?: string }
      if (!response.ok || !data.csrfToken) throw new Error(data.error ?? 'Não foi possível validar o MFA.')
      if (data.recoveryCodes?.length) setRecoveryCodes(data.recoveryCodes)
      setMfaMode(undefined)
      setMfaCode('')
      setToken(data.csrfToken)
      setActiveView('home')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível validar o MFA.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    localStorage.setItem('brubar-crm-theme', darkMode ? 'dark' : 'light')
    localStorage.setItem('brubar-crm-density', compactMode ? 'compact' : 'comfortable')
    localStorage.setItem('brubar-crm-contrast', highContrast ? 'high' : 'standard')
    localStorage.setItem('brubar-crm-ticket-refresh', autoRefreshTickets ? 'on' : 'off')
  }, [autoRefreshTickets, compactMode, darkMode, highContrast])

  useEffect(() => {
    if (!token) return
    let active = true
    request<CrmSession>('/api/crm/session', token)
      .then(async (session) => {
        if (!active) return
        setAuthChecked(true)
        setCrmSession(session)
        if (session.csrfToken) setToken(session.csrfToken)
        if (session.role === 'MASTER') {
          try {
            const [tenantData, profileData, dashboardData, planData, couponData] = await Promise.all([
              request<{ tenants: Tenant[] }>('/api/crm/tenants', token),
              request<{ profiles: CrmProfile[] }>('/api/crm/profiles', token),
              request<CrmDashboard>('/api/crm/dashboard', token),
              request<{ plans: SubscriptionPlan[] }>('/api/crm/plans', token),
              request<{ coupons: CommercialCoupon[] }>('/api/crm/coupons', token),
            ])
            if (active) {
              setTenants(tenantData.tenants)
              setCrmProfiles(profileData.profiles)
              setDashboard(dashboardData)
              setPlans(planData.plans)
              setCoupons(couponData.coupons)
            }
          } catch (cause) {
            if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível carregar os dados do CRM.')
          }
        }
      })
      .catch((cause: unknown) => {
        if (!active) return
        setAuthChecked(true)
        localStorage.removeItem(tokenKey)
        setToken('')
        setCrmSession(undefined)
        setCrmProfiles([])
        setDashboard(undefined)
        setAuthChecked(true)
        setError(cause instanceof Error ? cause.message : 'Não foi possível validar o acesso ao CRM.')
      })
    return () => { active = false }
  }, [token])

  useEffect(() => {
    if (!token || crmSession?.role !== 'MASTER' || activeView !== 'home') return
    let active = true
    const refresh = async () => {
      try {
        const data = await request<CrmDashboard>('/api/crm/dashboard', token)
        if (active) {
          setDashboard(data)
          setError('')
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível atualizar o resumo do CRM.')
      }
    }
    void refresh()
    const timer = window.setInterval(() => { if (!document.hidden) void refresh() }, 60000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [activeView, crmSession?.role, token])

  useEffect(() => {
    if (!token || crmSession?.role !== 'MASTER' || (activeView !== 'clients' && activeView !== 'team')) return
    let active = true
    const refresh = async () => {
      try {
        if (activeView === 'clients') {
          const data = await request<{ tenants: Tenant[] }>('/api/crm/tenants', token)
          if (active) setTenants(data.tenants)
        } else {
          const data = await request<{ profiles: CrmProfile[] }>('/api/crm/profiles', token)
          if (active) setCrmProfiles(data.profiles)
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível atualizar os dados do CRM.')
      }
    }
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 30000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [activeView, crmSession?.role, token])

  useEffect(() => {
    if (!token || crmSession?.role !== 'MASTER') return
    let active = true
    const refresh = async () => {
      try {
        const data = await request<{ requests: PlanChangeRequest[] }>('/api/crm/plan-requests', token)
        if (active) {
          setPlanRequests(data.requests)
          setError('')
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível carregar as solicitações de upgrade.')
      }
    }
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 30000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [activeView, crmSession?.role, token])

  async function login(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const response = await fetch(`${apiUrl}/api/crm/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include', body: JSON.stringify({ email, password }) })
      const data = await response.json() as { csrfToken?: string; mfaRequired?: boolean; mfaToken?: string; mfaSetupRequired?: boolean; mfaSetupToken?: string; mfaSecret?: string; error?: string }
      if (data.mfaSetupRequired && data.mfaSetupToken && data.mfaSecret) {
        setMfaMode('SETUP')
        setMfaToken(data.mfaSetupToken)
        setMfaSecret(data.mfaSecret)
        setPassword('')
        return
      }
      if (data.mfaRequired && data.mfaToken) {
        setMfaMode('VERIFY')
        setMfaToken(data.mfaToken)
        setPassword('')
        return
      }
      if (!response.ok || !data.csrfToken) throw new Error(data.error ?? 'Não foi possível entrar.')
      localStorage.removeItem(tokenKey)
      setActiveView('home')
      setToken(data.csrfToken)
      setPassword('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Erro ao acessar o CRM.')
    } finally {
      setBusy(false)
    }
  }

  async function createTenant(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token) return
    const form = event.currentTarget
    const data = new FormData(form)
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await request<{ setupToken: string }>('/api/crm/tenants', token, { method: 'POST', body: JSON.stringify({
        businessName: String(data.get('businessName') ?? ''),
        contactName: String(data.get('contactName') ?? ''),
        email: String(data.get('email') ?? ''),
        phone: String(data.get('phone') ?? ''),
        planName: String(data.get('planName') ?? ''),
        monthlyAmountCents: Math.round(Number(data.get('monthlyAmount') ?? 0) * 100),
        trialDays: Number(data.get('trialDays') ?? 14),
        notes: String(data.get('notes') ?? '') || undefined,
      }) })
      form.reset()
      setSetupLink(invitationUrl(result.setupToken))
      setNotice('Cliente cadastrado. O convite aparece somente agora e não é enviado por e-mail; copie-o e envie manualmente após vincular o banco.')
      await Promise.all([loadTenants(), loadDashboard()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível cadastrar o cliente.')
    } finally {
      setBusy(false)
    }
  }

  async function createCrmProfile(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token || crmSession?.role !== 'MASTER') return
    const form = event.currentTarget
    const data = new FormData(form)
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await request<{ setupToken: string }>('/api/crm/profiles', token, {
        method: 'POST',
        body: JSON.stringify({ name: String(data.get('name') ?? ''), email: String(data.get('email') ?? ''), role: String(data.get('role') ?? 'OPERATIONS') }),
      })
      setProfileInviteLink(crmProfileInvitationUrl(result.setupToken))
      setNotice('Perfil criado. O convite aparece somente agora, expira em 24 horas e não é enviado por e-mail; copie-o e envie manualmente.')
      form.reset()
      await loadProfiles()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível criar o perfil do CRM.')
    } finally {
      setBusy(false)
    }
  }

  async function updateCrmProfile(profile: CrmProfile, changes: { role?: CrmProfile['role']; active?: boolean }) {
    if (!token || crmSession?.role !== 'MASTER') return
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/profiles/${profile.id}`, token, { method: 'PATCH', body: JSON.stringify(changes) })
      setNotice('Permissões do funcionário atualizadas. As sessões anteriores foram encerradas.')
      await loadProfiles()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível atualizar as permissões.')
    } finally {
      setBusy(false)
    }
  }

  async function resetCrmProfilePassword(profile: CrmProfile) {
    if (!token || crmSession?.role !== 'MASTER') return
    if (!window.confirm(`Gerar um convite de troca de senha para ${profile.email}? As sessões atuais serão encerradas.`)) return
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await request<{ setupToken: string }>(`/api/crm/profiles/${profile.id}/reset-password`, token, { method: 'POST', body: '{}' })
      setProfileInviteLink(crmProfileInvitationUrl(result.setupToken))
      setNotice('Convite de troca de senha criado. O link expira em 24 horas e invalida as sessões atuais.')
      await loadProfiles()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível gerar o convite para o perfil.')
    } finally {
      setBusy(false)
    }
  }

  async function saveContact(tenant: Tenant, event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/tenants/${tenant.id}`, token, { method: 'PATCH', body: JSON.stringify({
        businessName: String(data.get('businessName') ?? ''),
        contactName: String(data.get('contactName') ?? ''),
        email: String(data.get('email') ?? ''),
        phone: String(data.get('phone') ?? ''),
      }) })
      setNotice('Cadastro do cliente atualizado.')
      await loadTenants()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível atualizar o cadastro.')
    } finally {
      setBusy(false)
    }
  }

  async function resetPassword(tenant: Tenant) {
    if (!window.confirm(`Resetar a senha de ${tenant.contactName} (${tenant.businessName})? A senha atual para de valer, as sessões são encerradas e será gerada uma senha temporária aleatória, válida por 24 horas, para o cliente definir a própria senha.`)) return
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await request<{ temporaryPassword: string; expiresAt: string }>(`/api/crm/tenants/${tenant.id}/reset-password`, token, { method: 'POST', body: '{}' })
      setNotice(`Senha resetada. Anote agora a senha temporária ${result.temporaryPassword} — ela só aparece desta vez e vale até ${new Date(result.expiresAt).toLocaleString('pt-BR')}. Informe ao cliente; ao entrar, ele define a própria senha.`)
      await loadTenants()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível resetar a senha.')
    } finally {
      setBusy(false)
    }
  }

  async function loadAudit(tenant: Tenant) {
    if (auditTenant === tenant.id) {
      setAuditTenant(undefined)
      return
    }
    setBusy(true); setError('')
    try {
      const result = await request<{ events: TenantAuditEvent[] }>(`/api/crm/tenants/${tenant.id}/audit`, token)
      setAuditLogs((current) => ({ ...current, [tenant.id]: result.events }))
      setAuditTenant(tenant.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível carregar o histórico.')
    } finally {
      setBusy(false)
    }
  }

  async function loadSystemLogs(tenant: Tenant) {
    if (systemLogTenant === tenant.id) {
      setSystemLogTenant(undefined)
      return
    }
    setBusy(true); setError('')
    try {
      const result = await request<{ logs: TenantSystemLog[] }>(`/api/crm/tenants/${tenant.id}/system-logs`, token)
      setSystemLogs((current) => ({ ...current, [tenant.id]: result.logs }))
      setSystemLogTenant(tenant.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível carregar os logs do cliente.')
    } finally {
      setBusy(false)
    }
  }

  async function setArchived(tenant: Tenant, archived: boolean) {
    const action = archived ? 'arquivar o cadastro e cancelar o acesso' : 'restaurar o cadastro como suspenso'
    if (!window.confirm(`Deseja ${action} de ${tenant.businessName}? Os dados do negócio serão preservados.`)) return
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/tenants/${tenant.id}/archive`, token, { method: 'POST', body: JSON.stringify({ archived }) })
      setNotice(archived ? 'Cliente arquivado. Os dados foram preservados.' : 'Cadastro restaurado como suspenso.')
      await Promise.all([loadTenants(), loadDashboard()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível alterar o cadastro.')
    } finally {
      setBusy(false)
    }
  }

  async function provisionSharedStagingDatabase(tenant: Tenant) {
    if (!window.confirm(`Provisionar um banco separado para ${tenant.businessName} na instância compartilhada de staging?`)) return
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/tenants/${tenant.id}/provision-staging`, token, { method: 'POST', body: '{}' })
      setNotice('Banco staging separado provisionado e migrations aplicadas.')
      await loadTenants()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível provisionar o banco compartilhado.')
      await loadTenants().catch(() => undefined)
    } finally {
      setBusy(false)
    }
  }

  async function linkDatabase(tenant: Tenant, event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const databaseUrl = String(data.get('databaseUrl') ?? '').trim()
    const copyLegacyData = data.get('copyLegacyData') === 'on'
    if (copyLegacyData && !window.confirm('Importar para este cliente os dados antigos do banco compartilhado? Faça isso somente para o seu estabelecimento, não para um novo cliente.')) return
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/tenants/${tenant.id}/link-database`, token, { method: 'POST', body: JSON.stringify({ databaseUrl, copyLegacyData }) })
      setNotice('Banco vinculado e migrations aplicadas. O cliente já pode entrar no aplicativo.')
      await loadTenants()
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Não foi possível vincular o banco.'
      setError(message)
      try {
        await loadTenants()
      } catch {
        setError(`${message} Não foi possível atualizar o estado do cliente; tente atualizar o CRM.`)
      }
    } finally {
      setBusy(false)
    }
  }

  async function updateSubscription(tenant: Tenant, event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/tenants/${tenant.id}/subscription`, token, { method: 'PATCH', body: JSON.stringify({
        planName: String(data.get('planName') ?? ''),
        monthlyAmountCents: Math.round(Number(data.get('monthlyAmount') ?? 0) * 100),
        subscriptionStatus: String(data.get('subscriptionStatus') ?? 'TRIAL'),
        trialEndsAt: data.get('trialEndsAt') ? new Date(String(data.get('trialEndsAt'))).toISOString() : null,
        nextDueAt: data.get('nextDueAt') ? new Date(String(data.get('nextDueAt'))).toISOString() : null,
        notes: String(data.get('notes') ?? '') || null,
      }) })
      setNotice('Assinatura atualizada.')
      await Promise.all([loadTenants(), loadDashboard()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível atualizar a assinatura.')
    } finally {
      setBusy(false)
    }
  }

  async function sendBillingAlert(tenant: Tenant, event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/tenants/${tenant.id}/billing-alert`, token, {
        method: 'POST',
        body: JSON.stringify({ message: String(data.get('message') ?? '') }),
      })
      setNotice(`Aviso de cobrança enviado para ${tenant.businessName}.`)
      await loadTenants()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível enviar o aviso de cobrança.')
    } finally {
      setBusy(false)
    }
  }

  async function resolveBillingAlert(tenant: Tenant) {
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/tenants/${tenant.id}/billing-alert`, token, { method: 'DELETE' })
      setNotice(`Aviso de cobrança de ${tenant.businessName} resolvido.`)
      await loadTenants()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível resolver o aviso de cobrança.')
    } finally {
      setBusy(false)
    }
  }

  async function sendAnnouncement(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (crmSession?.role !== 'MASTER') return
    const form = event.currentTarget
    const data = new FormData(form)
    const audience = String(data.get('audience') ?? 'all')
    const body = {
      title: String(data.get('title') ?? ''),
      message: String(data.get('message') ?? ''),
      audience,
      ...(audience === 'tenant' ? { tenantId: String(data.get('tenantId') ?? '') } : {}),
    }
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await request<{ recipientCount: number }>('/api/crm/notifications', token, { method: 'POST', body: JSON.stringify(body) })
      form.reset()
      setAnnouncementAudience('all')
      setNotice(`Comunicado enviado para ${result.recipientCount} estabelecimento(s).`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível enviar o comunicado.')
    } finally {
      setBusy(false)
    }
  }

  async function resolvePlanRequest(planRequest: PlanChangeRequest, decision: 'APPROVE' | 'REJECT') {
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/plan-requests/${planRequest.id}`, token, { method: 'PATCH', body: JSON.stringify({ decision }) })
      setNotice(decision === 'APPROVE' ? `Plano ${planRequest.requestedPlanName} aprovado para ${planRequest.tenant.businessName}.` : `Solicitação de ${planRequest.tenant.businessName} recusada.`)
      await Promise.all([loadPlanRequests(), loadTenants(), loadDashboard()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível resolver a solicitação de upgrade.')
    } finally {
      setBusy(false)
    }
  }

  async function addPayment(tenant: Tenant, event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await request<{ duplicated: boolean }>(`/api/crm/tenants/${tenant.id}/payments`, token, { method: 'POST', body: JSON.stringify({
        amountCents: Math.round(Number(data.get('amount') ?? 0) * 100),
        method: String(data.get('method') ?? 'PIX'),
        paidAt: new Date(String(data.get('paidAt'))).toISOString(),
        periodStartsAt: data.get('periodStartsAt') ? new Date(String(data.get('periodStartsAt'))).toISOString() : undefined,
        periodEndsAt: new Date(String(data.get('periodEndsAt'))).toISOString(),
        reference: String(data.get('reference') ?? '') || undefined,
        note: String(data.get('note') ?? '') || undefined,
        idempotencyKey: String(data.get('idempotencyKey') ?? '').trim() || undefined,
        paymentKind: String(data.get('paymentKind') ?? 'SUBSCRIPTION'),
        prorationCents: Math.round(Number(data.get('prorationAmount') ?? 0) * 100),
      }) })
      setNotice(result.duplicated ? 'Esse pagamento já foi registrado. Nenhum valor foi adicionado.' : 'Pagamento registrado e vencimento atualizado.')
      await Promise.all([loadTenants(), loadDashboard()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível registrar o pagamento.')
    } finally {
      setBusy(false)
    }
  }

  async function setTenantDiscount(tenant: Tenant, event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/tenants/${tenant.id}/discount`, token, {
        method: 'PATCH',
        body: JSON.stringify({
          discountPercentBps: Math.round(Number(data.get('discountPercent') ?? 0) * 100),
          discountAmountCents: Math.round(Number(data.get('discountAmount') ?? 0) * 100),
          couponCode: String(data.get('couponCode') ?? '').trim().toUpperCase() || null,
        }),
      })
      setNotice('Desconto comercial atualizado.')
      await loadTenants()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível atualizar o desconto.')
    } finally {
      setBusy(false)
    }
  }

  async function createCoupon(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true); setError(''); setNotice('')
    try {
      const kind = String(data.get('kind') ?? 'PERCENT')
      await request('/api/crm/coupons', token, {
        method: 'POST',
        body: JSON.stringify({
          code: String(data.get('code') ?? ''),
          name: String(data.get('name') ?? ''),
          kind,
          percentBps: kind === 'PERCENT' ? Math.round(Number(data.get('value') ?? 0) * 100) : 0,
          amountCents: kind === 'FIXED' ? Math.round(Number(data.get('value') ?? 0) * 100) : 0,
          maxRedemptions: Number(data.get('maxRedemptions') ?? 0),
          expiresAt: data.get('expiresAt') ? new Date(String(data.get('expiresAt'))).toISOString() : null,
          active: true,
          tenantId: String(data.get('tenantId') ?? '') || null,
        }),
      })
      event.currentTarget.reset()
      setNotice('Cupom comercial criado.')
      await loadCoupons()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível criar o cupom.')
    } finally {
      setBusy(false)
    }
  }

  async function updateCoupon(coupon: CommercialCoupon, active: boolean) {
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/coupons/${coupon.id}`, token, { method: 'PATCH', body: JSON.stringify({ active }) })
      setNotice(active ? 'Cupom ativado.' : 'Cupom desativado.')
      await loadCoupons()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível atualizar o cupom.')
    } finally {
      setBusy(false)
    }
  }

  async function logout() {
    const currentToken = token
    if (apiUrl && currentToken) {
      try {
        await fetch(`${apiUrl}/api/crm/logout`, {
          method: 'POST',
          headers: { 'x-csrf-token': currentToken },
          credentials: 'include',
        })
      } catch {
        // The local CRM session is always cleared; the server may not be reachable.
      }
    }
    localStorage.removeItem(tokenKey)
    setToken('')
    setTenants([])
    setCrmSession(undefined)
    setCrmProfiles([])
    setDashboard(undefined)
    setActiveView('home')
  }

  const visibleTenants = tenants.filter((tenant) => `${tenant.businessName} ${tenant.contactName} ${tenant.email} ${tenant.phone}`.toLowerCase().includes(clientSearch.trim().toLowerCase()))
  const viewDetails: Record<CrmView, { title: string; description: string }> = {
    home: { title: 'Visão geral', description: 'Indicadores de assinaturas, recebimentos, cancelamentos e suporte.' },
    tickets: { title: 'Tickets', description: 'Atenda os clientes e acompanhe cada conversa em um só lugar.' },
    clients: { title: 'Clientes', description: 'Cadastros, assinaturas, acessos e bancos dos estabelecimentos.' },
    team: { title: 'Equipe', description: 'Gerencie os acessos e as permissões dos funcionários do CRM.' },
    communications: { title: 'Comunicados', description: 'Envie notificações aos estabelecimentos e acompanhe upgrades solicitados.' },
    coupons: { title: 'Cupons comerciais', description: 'Crie descontos comerciais e acompanhe limites de utilização.' },
    monitoring: { title: 'Monitoramento', description: 'Acompanhe saúde operacional, bancos e situação comercial dos estabelecimentos.' },
    settings: { title: 'Configurações', description: 'Personalize a aparência e os recursos de uso do CRM.' },
  }

  if (!apiUrl) return <main className={`crm-page ${darkMode ? 'crm-theme-dark' : ''}`}><section className="crm-login"><h1>CRM Brubar</h1><p>Configure a URL da API em VITE_API_URL para abrir o CRM.</p></section></main>
  if (mfaMode) return <main className={`crm-page ${darkMode ? 'crm-theme-dark' : ''}`}><form className="crm-login" onSubmit={(event) => void confirmMfa(event)}>
    <div className="crm-brand"><span className="brand-mark">B</span><strong>BRU<span>BAR!</span></strong></div>
    <p className="eyebrow">AUTENTICAÇÃO MFA</p><h1>{mfaMode === 'SETUP' ? 'Configurar autenticador' : 'Confirmar código'}</h1>
    {mfaMode === 'SETUP' && <><p className="crm-muted">Adicione esta chave ao Microsoft/Google Authenticator. Ela será exibida somente agora.</p><input aria-label="Chave MFA" readOnly value={mfaSecret} onFocus={(event) => event.currentTarget.select()} /></>}
    <label>Código TOTP ou código de recuperação<input type="text" maxLength={10} value={mfaCode} onChange={(event) => setMfaCode(event.target.value.toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, 10))} required /></label>
    {error && <p className="crm-error">{error}</p>}
    <button className="confirm-button" disabled={busy || (mfaCode.length !== 6 && mfaCode.length !== 10)}>{busy ? 'Validando...' : 'Confirmar MFA'} <ArrowRight size={17} /></button>
  </form></main>
  if (!authChecked) return <main className={`crm-page ${darkMode ? 'crm-theme-dark' : ''}`}><section className="crm-login"><h1>Validando acesso</h1><p className="crm-muted">Verificando as permissões desta conta...</p>{error && <p className="crm-error">{error}</p>}</section></main>
  if (!crmSession) return <main className={`crm-page ${darkMode ? 'crm-theme-dark' : ''}`}><form className="crm-login" onSubmit={(event) => void login(event)}>
    <div className="crm-brand"><span className="brand-mark">B</span><strong>BRU<span>BAR!</span></strong></div>
    <p className="eyebrow">PAINEL DO PROPRIETÁRIO</p><h1>CRM de assinaturas</h1>
    <p className="crm-muted">Área administrativa separada do aplicativo Brubar. Entre com o perfil mestre ou um perfil autorizado do CRM.</p>
    <label>E-mail do perfil<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
    <label>Senha<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
    {error && <p className="crm-error">{error}</p>}
    <button className="confirm-button" disabled={busy}>{busy ? 'Entrando...' : 'Entrar no CRM'} <ArrowRight size={17} /></button>
  </form></main>
  if (crmSession.role !== 'MASTER') return <CrmStaffWorkspace token={token} session={crmSession} onLogout={logout} darkMode={darkMode} setDarkMode={setDarkMode} compactMode={compactMode} setCompactMode={setCompactMode} highContrast={highContrast} setHighContrast={setHighContrast} autoRefreshTickets={autoRefreshTickets} setAutoRefreshTickets={setAutoRefreshTickets} />

  return <main className={`crm-page crm-dashboard crm-shell ${darkMode ? 'crm-theme-dark' : ''} ${compactMode ? 'crm-compact' : ''} ${highContrast ? 'crm-high-contrast' : ''}`}>
    <CrmSidebar session={crmSession} activeView={activeView} onNavigate={setActiveView} onLogout={logout} planRequestCount={planRequests.length} />
    <div className="crm-main">
      <header className="crm-header crm-topbar">
        <div><p className="eyebrow">ADMINISTRAÇÃO BRUBAR</p><h1>{viewDetails[activeView].title}</h1><p className="crm-muted">{viewDetails[activeView].description}</p></div>
        <div className="crm-topbar-profile"><Crown size={16} /><span>{crmSession.email}</span></div>
      </header>
      {error && <p className="crm-banner error">{error}</p>}
      {notice && <p className="crm-banner success">{notice}</p>}
      {planRequests.length > 0 && activeView !== 'communications' && <section className="crm-plan-request-alert" role="alert">
        <Bell size={18} />
        <div><strong>{planRequests.length === 1 ? 'Um cliente solicitou mudança de plano' : `${planRequests.length} clientes solicitaram mudança de plano`}</strong><span>{planRequests.map((planRequest) => `${planRequest.tenant.businessName}: ${planRequest.tenant.planName} → ${planRequest.requestedPlanName}`).join(' · ')}</span></div>
        <button type="button" className="confirm-button" onClick={() => setActiveView('communications')}>Ver solicitação</button>
      </section>}
      {setupLink && <section className="crm-invitation">
        <div><strong>Convite de senha — disponível somente nesta sessão</strong><span>Não enviamos este link por e-mail. Copie-o e envie manualmente ao responsável por um canal seguro. Expira em 24 horas e só pode ser usado uma vez.</span></div>
        <input aria-label="Link seguro de definição de senha" readOnly value={setupLink} onFocus={(event) => event.currentTarget.select()} />
        <button className="secondary-action" onClick={() => void navigator.clipboard.writeText(setupLink).then(() => setNotice('Convite copiado.')).catch(() => setError('Não foi possível acessar a área de transferência.'))}><Copy size={15} /> Copiar convite</button>
        <button className="secondary-action" onClick={() => setSetupLink('')}>Fechar</button>
      </section>}
      {activeView === 'coupons' && crmSession.role === 'MASTER' && <>
        <section className="crm-panel crm-coupon-create">
          <div className="crm-section-title"><div><h2><Crown size={18} /> Criar cupom comercial</h2><p>Cupons podem ser percentuais, com valor fixo ou vinculados a um cliente.</p></div></div>
          <form className="crm-form" onSubmit={(event) => void createCoupon(event)}>
            <label>Código<input name="code" placeholder="LANÇAMENTO20" maxLength={40} required /></label>
            <label>Nome<input name="name" placeholder="Campanha de lançamento" maxLength={120} required /></label>
            <label>Tipo<select name="kind" defaultValue="PERCENT"><option value="PERCENT">Percentual</option><option value="FIXED">Valor fixo</option></select></label>
            <label>Valor<input name="value" type="number" min="0.01" step="0.01" required /></label>
            <label>Limite de usos<input name="maxRedemptions" type="number" min="0" max="1000000" defaultValue="0" required /><small>0 significa ilimitado.</small></label>
            <label>Expira em<input name="expiresAt" type="datetime-local" /></label>
            <label>Cliente específico<select name="tenantId" defaultValue=""><option value="">Todos os estabelecimentos</option>{tenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.businessName}</option>)}</select></label>
            <button className="confirm-button crm-full" disabled={busy}>Criar cupom <Plus size={16} /></button>
          </form>
        </section>
        <section className="crm-panel">
          <div className="crm-section-title"><div><h2><ShieldCheck size={18} /> Cupons cadastrados</h2><p>{coupons.length} cupom(ns)</p></div></div>
          {!coupons.length && <div className="crm-empty"><ShieldCheck size={24} /><strong>Nenhum cupom cadastrado</strong><span>Crie uma campanha comercial acima.</span></div>}
          {coupons.map((coupon) => <article className="crm-coupon-row" key={coupon.id}>
            <div><strong>{coupon.code}</strong><span>{coupon.name}</span></div>
            <div><span>{coupon.kind === 'PERCENT' ? `${(coupon.percentBps / 100).toFixed(2)}%` : money(coupon.amountCents)}</span><small>{coupon.maxRedemptions ? `${coupon.redemptionCount}/${coupon.maxRedemptions} usos` : `${coupon.redemptionCount} usos · ilimitado`}</small></div>
            <div><span>{coupon.expiresAt ? `Expira ${dateLabel(coupon.expiresAt)}` : 'Sem expiração'}</span><small>{coupon.active ? 'Ativo' : 'Inativo'}</small></div>
            <button className="secondary-action" disabled={busy} onClick={() => void updateCoupon(coupon, !coupon.active)}>{coupon.active ? 'Desativar' : 'Ativar'}</button>
          </article>)}
        </section>
      </>}
      {activeView === 'monitoring' && crmSession.role === 'MASTER' && <>
        <section className="crm-monitoring-grid">
          {tenants.map((tenant) => {
            const status = tenant.subscriptionStatus
            const healthy = tenant.databaseStatus === 'ACTIVE' && !tenant.archivedAt
            return <article className={`crm-monitor-card ${healthy ? 'is-healthy' : 'is-at-risk'}`} key={tenant.id}>
              <div><span className="crm-status">{tenant.databaseStatus === 'ACTIVE' ? 'Sistema disponível' : 'Banco indisponível'}</span><h3>{tenant.businessName}</h3></div>
              <dl><div><dt>Plano</dt><dd>{tenant.planName}</dd></div><div><dt>Assinatura</dt><dd>{statusNames[status]}</dd></div><div><dt>Vencimento</dt><dd>{dateLabel(tenant.nextDueAt ?? tenant.trialEndsAt)}</dd></div><div><dt>Banco</dt><dd>{tenant.databaseStatus}</dd></div></dl>
              <button className="secondary-action" onClick={() => { setActiveView('clients'); setExpanded(tenant.id) }}>Gerenciar estabelecimento</button>
            </article>
          })}
        </section>
        {!tenants.length && <div className="crm-empty"><Activity size={26} /><strong>Nenhum estabelecimento monitorado</strong><span>Cadastre o primeiro cliente na aba Clientes.</span></div>}
      </>}
      {profileInviteLink && <section className="crm-invitation crm-profile-invitation">
        <div><strong>Convite para o novo perfil do CRM</strong><span>Não enviamos este link por e-mail. Copie-o e envie manualmente por um canal seguro. Expira em 24 horas e só pode ser usado uma vez.</span></div>
        <input aria-label="Convite de perfil do CRM" readOnly value={profileInviteLink} onFocus={(event) => event.currentTarget.select()} />
        <button className="secondary-action" onClick={() => void navigator.clipboard.writeText(profileInviteLink).then(() => setNotice('Convite do CRM copiado.')).catch(() => setError('Não foi possível acessar a área de transferência.'))}><Copy size={15} /> Copiar convite</button>
        <button className="secondary-action" onClick={() => setProfileInviteLink('')}>Fechar</button>
      </section>}
      {recoveryCodes.length > 0 && <section className="crm-invitation crm-recovery-codes">
        <div><strong>Códigos de recuperação MFA</strong><span>Guarde estes códigos em local seguro. Eles são exibidos somente agora e cada código só pode ser usado uma vez.</span></div>
        <div className="crm-recovery-grid">{recoveryCodes.map((code) => <code key={code}>{code}</code>)}</div>
        <button className="secondary-action" onClick={() => void navigator.clipboard.writeText(recoveryCodes.join('\n')).then(() => setNotice('Códigos de recuperação copiados.')).catch(() => setError('Não foi possível copiar os códigos.'))}>Copiar códigos</button>
        <button className="secondary-action" onClick={() => setRecoveryCodes([])}>Fechar</button>
      </section>}

      {activeView === 'home' && <CrmOverview dashboard={dashboard} />}
      {activeView === 'tickets' && <CrmSupportTickets token={token} autoRefresh={autoRefreshTickets} />}
      {activeView === 'communications' && crmSession.role === 'MASTER' && <section className="crm-communications-grid">
        <section className="crm-panel crm-announcement-panel">
          <div className="crm-section-title"><div><h2><Bell size={18} /> Enviar notificação</h2><p>O comunicado aparece na central de notificações do Brubar, não como cobrança.</p></div></div>
          <form className="crm-announcement-form" onSubmit={(event) => void sendAnnouncement(event)}>
            <label>Destinatários<select name="audience" value={announcementAudience} onChange={(event) => setAnnouncementAudience(event.target.value as 'all' | 'tenant')}><option value="all">Todos os clientes ativos</option><option value="tenant">Um cliente específico</option></select></label>
            {announcementAudience === 'tenant' && <label>Cliente<select name="tenantId" required defaultValue=""><option value="" disabled>Selecione um cliente</option>{tenants.filter((tenant) => !tenant.archivedAt && tenant.databaseStatus === 'ACTIVE').map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.businessName} · {tenant.email}</option>)}</select></label>}
            <label>Título<input name="title" maxLength={100} required /></label>
            <label>Mensagem<textarea name="message" rows={5} maxLength={2000} required /></label>
            <button className="confirm-button" disabled={busy || !tenants.some((tenant) => !tenant.archivedAt && tenant.databaseStatus === 'ACTIVE')}>{busy ? 'Enviando...' : 'Enviar comunicado'} <Bell size={16} /></button>
          </form>
        </section>
        <section className="crm-panel crm-upgrade-requests">
          <div className="crm-section-title"><div><h2><ArrowRight size={18} /> Solicitações de upgrade</h2><p>A aprovação atualiza o plano e o valor mensal; não processa pagamentos.</p></div></div>
          {!planRequests.length && <div className="crm-empty"><ShieldCheck size={24} /><strong>Nenhuma solicitação pendente</strong><span>Novos pedidos de upgrade aparecerão aqui.</span></div>}
          {planRequests.map((planRequest) => <article className="crm-upgrade-request" key={planRequest.id}>
            <div><strong>{planRequest.tenant.businessName}</strong><span>{planRequest.tenant.contactName} · {planRequest.tenant.email}</span><small>{planRequest.tenant.planName} ({money(planRequest.tenant.monthlyAmountCents)}/mês) → {planRequest.requestedPlanName} ({money(planRequest.requestedMonthlyAmountCents)}/mês)</small><small>Solicitado em {new Date(planRequest.requestedAt).toLocaleString('pt-BR')}</small></div>
            <div><button className="confirm-button" disabled={busy} onClick={() => void resolvePlanRequest(planRequest, 'APPROVE')}>Aprovar</button><button className="secondary-action" disabled={busy} onClick={() => void resolvePlanRequest(planRequest, 'REJECT')}>Recusar</button></div>
          </article>)}
        </section>
      </section>}
      {activeView === 'clients' && <>
        <section className="crm-panel">
          <div className="crm-section-title"><div><h2><Plus size={18} /> Novo cliente</h2><p>Crie o acesso do estabelecimento. O responsável define a senha pelo convite; o banco é vinculado após a preparação de um projeto Neon exclusivo para a loja.</p></div></div>
          <form className="crm-form" onSubmit={(event) => void createTenant(event)}>
            <label>Estabelecimento<input name="businessName" maxLength={120} required /></label><label>Responsável<input name="contactName" maxLength={120} required /></label>
            <label>E-mail de acesso<input name="email" type="email" maxLength={254} required /></label><label>Telefone<input name="phone" type="tel" maxLength={40} required /></label>
            <label>Plano<select name="planName" defaultValue="Essencial" onChange={updatePlanAmount}>{planOptions.map((plan) => <option key={plan.value} value={plan.value}>{plan.label}</option>)}</select></label>
            <label>Valor mensal (R$)<input name="monthlyAmount" type="number" min="0" step="0.01" defaultValue="49.90" required /></label><label>Dias de teste<input name="trialDays" type="number" min="0" max="90" defaultValue="14" required /></label>
            <label className="crm-full">Observações<textarea name="notes" rows={2} maxLength={2000} /></label>
            <button className="confirm-button crm-full" disabled={busy}>{busy ? 'Salvando...' : 'Cadastrar cliente'} <Plus size={17} /></button>
          </form>
          <p className="crm-plan-note">Os planos Essencial, Pro e Premium usam os valores da tabela de assinatura. Recursos identificados como “em breve” ainda não estão disponíveis no produto.</p>
        </section>
        <section className="crm-client-list">
          <div className="crm-section-title crm-client-list-heading"><div><h2><Store size={18} /> Carteira de clientes</h2><p>{tenants.length} cadastro(s)</p></div>
            <label className="crm-search"><Search size={16} /><input type="search" aria-label="Buscar clientes" placeholder="Buscar por nome, contato ou e-mail" value={clientSearch} onChange={(event) => setClientSearch(event.target.value)} /></label>
          </div>
          {!visibleTenants.length && <div className="crm-empty"><ShieldCheck size={26} /><strong>{tenants.length ? 'Nenhum resultado' : 'CRM pronto para começar'}</strong><span>{tenants.length ? 'Tente outro nome ou e-mail.' : 'Cadastre o primeiro estabelecimento acima.'}</span></div>}
          {visibleTenants.map((tenant) => {
            const status = tenant.subscriptionStatus as SubscriptionStatus
            const isOpen = expanded === tenant.id
            const canLinkDatabase = tenant.databaseStatus === 'PENDING_DATABASE' || tenant.databaseStatus === 'FAILED'
            const legacyOwner = tenants.find((item) => item.legacyImportKey === 'legacy-data')
            const canImportLegacy = !legacyOwner || legacyOwner.id === tenant.id
            return <article className="crm-client" key={tenant.id}>
              <div className="crm-client-summary">
                <div className="crm-client-name"><span className={`crm-status status-${status.toLowerCase()}`}>{tenant.archivedAt ? 'Arquivada' : statusNames[status] ?? status}</span><h3>{tenant.businessName}</h3><span>{tenant.contactName} · {tenant.email} · {tenant.phone}</span></div>
                <div className="crm-client-plan"><strong>{tenant.planName}</strong><span>{money(tenant.monthlyAmountCents)}/mês</span></div>
                <div className="crm-client-due"><span>Próximo vencimento</span><strong>{dateLabel(tenant.nextDueAt ?? tenant.trialEndsAt)}</strong></div>
                <div className={`crm-db-state db-${tenant.databaseStatus.toLowerCase()}`}><Database size={16} /><span>{tenant.databaseStatus === 'ACTIVE' ? 'Banco vinculado' : tenant.databaseStatus === 'FAILED' ? 'Falha no vínculo' : tenant.databaseStatus === 'LINKING' ? 'Vinculando...' : 'Aguardando banco'}</span></div>
                <div className="crm-onboarding-state"><span>Onboarding</span><strong>{tenant.onboardingStatus === 'COMPLETED' ? 'Concluído' : tenant.onboardingStatus === 'FAILED' ? 'Falha no provisionamento' : `Etapa ${tenant.onboardingStep ?? 1}/11`}</strong>{tenant.onboardingError && <small>{tenant.onboardingError}</small>}</div>
                <button className="secondary-action" onClick={() => setExpanded(isOpen ? undefined : tenant.id)}>{isOpen ? 'Fechar' : 'Gerenciar'}</button>
              </div>
              {isOpen && <div className="crm-client-details">
                <form className="crm-contact-form" onSubmit={(event) => void saveContact(tenant, event)}>
                  <h4>Cadastro do cliente</h4>
                  <label>Estabelecimento<input name="businessName" defaultValue={tenant.businessName} maxLength={120} required /></label>
                  <label>Responsável<input name="contactName" defaultValue={tenant.contactName} maxLength={120} required /></label>
                  <label>E-mail de acesso<input name="email" type="email" defaultValue={tenant.email} maxLength={254} required /></label>
                  <label>Telefone<input name="phone" type="tel" defaultValue={tenant.phone} maxLength={40} required /></label>
                  <button className="secondary-action crm-full" disabled={busy}>Salvar cadastro</button>
                </form>
                <section className="crm-admin-actions">
                  <h4><UserRoundKey size={16} /> Acesso do cliente</h4>
                  <p>O reset encerra as sessões atuais e gera uma <strong>senha temporária aleatória</strong>, válida por 24 horas e mostrada uma única vez aqui. Ao entrar com ela, o cliente define a própria senha. O Brubar nunca mostra a senha existente.</p>
                  <button className="secondary-action" disabled={busy || Boolean(tenant.archivedAt)} onClick={() => void resetPassword(tenant)}><UserRoundKey size={15} /> Resetar senha</button>
                  <p>O acesso temporário ao painel só pode ser iniciado pela conversa de um ticket autorizado pelo cliente.</p>
                  <button className="secondary-action" disabled={busy} onClick={() => void loadAudit(tenant)}><Activity size={15} /> {auditTenant === tenant.id ? 'Fechar histórico' : 'Histórico administrativo'}</button>
                  <button className="secondary-action" disabled={busy} onClick={() => void loadSystemLogs(tenant)}><Activity size={15} /> {systemLogTenant === tenant.id ? 'Fechar logs' : 'Logs do sistema (7 dias)'}</button>
                  <button className="secondary-action" disabled={busy} onClick={() => void setArchived(tenant, !tenant.archivedAt)}>
                    {tenant.archivedAt ? <><RotateCcw size={15} /> Restaurar cadastro</> : <><Archive size={15} /> Arquivar e cancelar</>}
                  </button>
                </section>
                {auditTenant === tenant.id && <section className="crm-audit-list">
                  <h4>Ações recentes</h4>
                  {!auditLogs[tenant.id]?.length && <p>Nenhuma ação registrada.</p>}
                  {auditLogs[tenant.id]?.map((event) => <article key={event.id}>
                    <strong>{event.action.replace(/\./g, ' · ')}</strong>
                    <span>{new Date(event.createdAt).toLocaleString('pt-BR')} · {event.actorEmail}</span>
                    {event.details !== null && event.details !== undefined && <small>{JSON.stringify(event.details)}</small>}
                  </article>)}
                </section>}
                {systemLogTenant === tenant.id && <section className="crm-audit-list">
                  <h4>Logs do sistema do cliente (últimos 7 dias)</h4>
                  {!systemLogs[tenant.id]?.length && <p>Nenhum log recebido ainda. O painel do cliente envia automaticamente ao abrir e a cada 5 minutos.</p>}
                  {systemLogs[tenant.id]?.map((log) => <article key={log.id}>
                    <strong>{log.level === 'ERROR' ? 'Erro' : log.level === 'WARN' ? 'Aviso' : 'Info'} · {log.category} · {log.message}</strong>
                    <span>{new Date(log.createdAt).toLocaleString('pt-BR')}</span>
                    {log.details && <small>{log.details}</small>}
                  </article>)}
                </section>}
                <section className="crm-public-menu">
                  <h4>Cardápio digital e QR Code</h4>
                  <QRCodeSVG value={`${window.location.origin}/menu/${tenant.publicSlug}`} size={152} level="M" />
                  <a href={`/menu/${tenant.publicSlug}`} target="_blank" rel="noreferrer">Abrir cardápio público</a>
                  <button className="secondary-action" onClick={() => void navigator.clipboard.writeText(`${window.location.origin}/menu/${tenant.publicSlug}`).then(() => setNotice('Link do cardápio copiado.')).catch(() => setError('Não foi possível acessar a área de transferência.'))}><Copy size={15} /> Copiar link</button>
                  {tenant.databaseStatus !== 'ACTIVE' && <p>O link ficará disponível ao público depois que o banco do cliente estiver vinculado e a assinatura ativa.</p>}
                </section>
                <form className="crm-subscription-form" onSubmit={(event) => void updateSubscription(tenant, event)}>
                  <h4>Assinatura e controle de acesso</h4>
                  <label>Plano<select name="planName" defaultValue={tenant.planName} onChange={updatePlanAmount}>{!planOptions.some((plan) => plan.value === tenant.planName) && <option value={tenant.planName}>{tenant.planName} (legado)</option>}{planOptions.map((plan) => <option key={plan.value} value={plan.value}>{plan.label}</option>)}</select></label><label>Valor mensal (R$)<input name="monthlyAmount" type="number" min="0" step="0.01" defaultValue={(tenant.monthlyAmountCents / 100).toFixed(2)} required /></label>
                  <label>Status<select name="subscriptionStatus" defaultValue={status}>{Object.entries(statusNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
                  <label>Fim do teste<input name="trialEndsAt" type="datetime-local" defaultValue={dateInput(tenant.trialEndsAt)} /></label>
                  <label>Próximo vencimento<input name="nextDueAt" type="datetime-local" defaultValue={dateInput(tenant.nextDueAt)} /></label>
                  <label className="crm-full">Observações<textarea name="notes" rows={2} defaultValue={tenant.notes ?? ''} maxLength={2000} /></label>
                  <button className="secondary-action crm-full" disabled={busy}>Salvar assinatura</button>
                </form>
                <form className="crm-subscription-form" onSubmit={(event) => void setTenantDiscount(tenant, event)}>
                  <h4>Desconto comercial</h4>
                  <label>Desconto percentual (%)<input name="discountPercent" type="number" min="0" max="100" step="0.01" defaultValue={((tenant.discountPercentBps ?? 0) / 100).toFixed(2)} required /></label>
                  <label>Desconto fixo (R$)<input name="discountAmount" type="number" min="0" step="0.01" defaultValue={((tenant.discountAmountCents ?? 0) / 100).toFixed(2)} required /></label>
                  <label className="crm-full">Código de cupom<input name="couponCode" maxLength={40} defaultValue={tenant.couponCode ?? ''} placeholder="Opcional" /></label>
                  <button className="secondary-action crm-full" disabled={busy}>Salvar desconto</button>
                </form>
                <section className="crm-billing-alert">
                  <h4>Aviso de cobrança no Brubar</h4>
                  <p>Este aviso aparece fixo na tela do cliente, separado da central de notificações, até ser resolvido.</p>
                  {tenant.billingAlertMessage && <div className="crm-billing-alert-preview"><strong>Ativo desde {dateLabel(tenant.billingAlertCreatedAt)}</strong><span>{tenant.billingAlertMessage}</span><button type="button" className="secondary-action" disabled={busy} onClick={() => void resolveBillingAlert(tenant)}>Marcar como resolvido</button></div>}
                  <form onSubmit={(event) => void sendBillingAlert(tenant, event)}>
                    <label>Mensagem de cobrança<textarea name="message" rows={3} maxLength={1000} defaultValue={tenant.billingAlertMessage ?? ''} required /></label>
                    <button className="secondary-action" disabled={busy || Boolean(tenant.archivedAt)}>{tenant.billingAlertMessage ? 'Atualizar aviso' : 'Enviar aviso de cobrança'}</button>
                  </form>
                </section>
                <form className="crm-database-form" onSubmit={(event) => void linkDatabase(tenant, event)}>
                  <h4><Database size={16} /> Banco PostgreSQL do cliente</h4>
                  <p>No Neon, prepare o banco com as migrations e a identidade deste estabelecimento. Informe apenas a conexão de aplicação com permissões restritas. A API armazena a conexão criptografada. Bancos existentes no Render também são aceitos.</p>
                  <label>Conexão PostgreSQL da loja<input name="databaseUrl" type="password" autoComplete="new-password" placeholder="Conexão de aplicação" minLength={30} maxLength={2000} required /></label>
                  {tenant.databaseStatus === 'FAILED' && <p>O vínculo falhou. Confira a identidade, as migrations e as permissões do banco antes de tentar novamente.</p>}
                  {canLinkDatabase && canImportLegacy && <label className="crm-checkbox"><input type="checkbox" name="copyLegacyData" defaultChecked={tenant.legacyImportKey === 'legacy-data'} /> Importar dados antigos do banco compartilhado para meu estabelecimento (use somente na conta Brubar antiga)</label>}
                  {!canImportLegacy && <p>Os dados antigos já foram reservados para {legacyOwner?.businessName}.</p>}
                  <button className="secondary-action" disabled={busy || !canLinkDatabase}>{tenant.databaseStatus === 'ACTIVE' ? 'Banco vinculado' : tenant.databaseStatus === 'LINKING' ? 'Vinculando...' : 'Vincular banco e aplicar migrations'} <ArrowRight size={15} /></button>
                  {sharedProvisioningEnabled && canLinkDatabase && <button type="button" className="secondary-action" disabled={busy} onClick={() => void provisionSharedStagingDatabase(tenant)}>Provisionar banco separado em staging</button>}
                </form>
                <form className="crm-payment-form" onSubmit={(event) => void addPayment(tenant, event)}>
                  <h4>Registrar pagamento manual</h4>
                  <label>Valor (R$)<input name="amount" type="number" min="0.01" step="0.01" defaultValue={(tenant.monthlyAmountCents / 100).toFixed(2)} required /></label>
                  <label>Meio<select name="method"><option value="PIX">PIX</option><option value="CARD">Cartão de crédito</option><option value="TRANSFER">Transferência</option><option value="CASH">Dinheiro</option><option value="OTHER">Outro</option></select></label>
                  <label>Pago em<input name="paidAt" type="datetime-local" defaultValue={dateInput(new Date().toISOString())} required /></label>
                  <label>Válido até<input name="periodEndsAt" type="datetime-local" defaultValue={dateInput(tenant.nextDueAt)} required /></label>
                  <label>Referência<input name="reference" maxLength={120} placeholder="Comprovante/identificador" /></label>
                  <label>Observação<input name="note" maxLength={1000} /></label>
                  <label>Tipo da cobrança<select name="paymentKind"><option value="SUBSCRIPTION">Assinatura recorrente</option><option value="UPGRADE">Upgrade</option><option value="DOWNGRADE">Downgrade</option><option value="PRORATION">Cobrança proporcional</option></select></label>
                  <label>Valor proporcional (R$)<input name="prorationAmount" type="number" min="0" step="0.01" defaultValue="0" /></label>
                  <label className="crm-full">Chave de idempotência<input name="idempotencyKey" maxLength={120} placeholder="Opcional — evita registro duplicado" /></label>
                  <button className="secondary-action" disabled={busy}>Registrar e ativar até o vencimento</button>
                  {!!tenant.payments?.length && <div className="crm-payment-history"><strong>Últimos pagamentos</strong>{tenant.payments.map((payment) => <span key={payment.id}>{dateLabel(payment.paidAt)} · {money(payment.amountCents)} · até {dateLabel(payment.periodEndsAt)} · {payment.provider ?? 'MANUAL'} · {payment.status ?? 'CONFIRMED'}{payment.paymentKind ? ` · ${payment.paymentKind}` : ''}</span>)}</div>}
                </form>
              </div>}
            </article>
          })}
        </section>
      </>}
      {activeView === 'team' && <section className="crm-panel crm-profiles-panel">
        <div className="crm-section-title"><div><h2><Crown size={18} /> Acessos da equipe</h2><p>Somente o perfil mestre cria e gerencia funcionários. A API valida cada permissão.</p></div></div>
        <div className="crm-profile-master"><Crown size={17} /><div><span>Perfil mestre</span><strong>{crmSession.email}</strong></div><span className="crm-profile-badge">Mestre</span></div>
        <form className="crm-profile-form" onSubmit={(event) => void createCrmProfile(event)}>
          <label>Nome do funcionário<input name="name" maxLength={120} required /></label>
          <label>E-mail<input name="email" type="email" maxLength={254} required /></label>
          <label>Permissão<select name="role" defaultValue="OPERATIONS"><option value="OPERATIONS">Cadastro e suporte</option><option value="SUPPORT">Somente suporte</option></select></label>
          <button className="confirm-button" disabled={busy}>{busy ? 'Criando...' : 'Criar acesso de funcionário'} <UserPlus size={17} /></button>
        </form>
        <div className="crm-profile-list">
          {!crmProfiles.length && <p>Nenhum funcionário adicional criado.</p>}
          {crmProfiles.map((profile) => <article key={profile.id}>
            <div><strong>{profile.name}</strong><span>{profile.email}</span></div>
            <span className={`crm-profile-badge ${profile.active ? '' : 'is-inactive'}`}>{!profile.active ? 'Desativado' : profile.setupTokenExpiresAt ? 'Senha pendente' : profile.role === 'OPERATIONS' ? 'Cadastro e suporte' : 'Somente suporte'}</span>
            <select className="crm-profile-role-select" aria-label={`Permissão de ${profile.name}`} value={profile.role} disabled={busy || !profile.active} onChange={(event) => void updateCrmProfile(profile, { role: event.target.value as CrmProfile['role'] })}><option value="OPERATIONS">Cadastro e suporte</option><option value="SUPPORT">Somente suporte</option></select>
            <button className="crm-profile-reset" disabled={busy} onClick={() => void resetCrmProfilePassword(profile)}><UserRoundKey size={14} /> Redefinir senha</button>
            <button className="crm-profile-reset" disabled={busy} onClick={() => void updateCrmProfile(profile, { active: !profile.active })}>{profile.active ? 'Desativar' : 'Reativar'}</button>
          </article>)}
        </div>
      </section>}
      {activeView === 'settings' && <CrmSettingsPanel darkMode={darkMode} setDarkMode={setDarkMode} compactMode={compactMode} setCompactMode={setCompactMode} highContrast={highContrast} setHighContrast={setHighContrast} autoRefreshTickets={autoRefreshTickets} setAutoRefreshTickets={setAutoRefreshTickets} plans={plans} isMaster={crmSession.role === 'MASTER'} busy={busy} onSavePlan={savePlan} />}
    </div>
  </main>
}

function CrmSidebar({ session, activeView, onNavigate, onLogout, planRequestCount = 0 }: { session: CrmSession; activeView: CrmView; onNavigate: (view: CrmView) => void; onLogout: () => void; planRequestCount?: number }) {
  const groups = [
    { caption: 'VISÃO GERAL', entries: [
      { id: 'home' as const, label: 'Início', icon: <LayoutDashboard size={18} />, visible: session.role === 'MASTER' },
      { id: 'monitoring' as const, label: 'Monitoramento', icon: <Activity size={18} />, visible: session.role === 'MASTER' },
    ] },
    { caption: 'CLIENTES', entries: [
      { id: 'clients' as const, label: 'Estabelecimentos', icon: <Store size={18} />, visible: session.role !== 'SUPPORT' },
      { id: 'coupons' as const, label: 'Cupons', icon: <Crown size={18} />, visible: session.role === 'MASTER' },
      { id: 'communications' as const, label: 'Comunicados', icon: <Bell size={18} />, visible: session.role === 'MASTER' },
    ] },
    { caption: 'SUPORTE', entries: [
      { id: 'tickets' as const, label: 'Tickets', icon: <MessageCircle size={18} />, visible: true },
    ] },
    { caption: 'ADMINISTRAÇÃO', entries: [
      { id: 'team' as const, label: 'Funcionários', icon: <Users size={18} />, visible: session.role === 'MASTER' },
      { id: 'settings' as const, label: 'Configurações', icon: <Settings size={18} />, visible: true },
    ] },
  ]
  return <aside className="crm-sidebar">
    <a className="crm-sidebar-brand" href="/crm" aria-label="Brubar CRM início"><span className="crm-sidebar-mark">B</span><span>BRU<b>BAR!</b><small>PAINEL DE GESTÃO</small></span></a>
    <nav className="crm-sidebar-nav" aria-label="Navegação do CRM">
      {groups.map((group) => {
        const visible = group.entries.filter((entry) => entry.visible)
        if (!visible.length) return null
        return <div className="crm-sidebar-group" key={group.caption}>
          <div className="crm-sidebar-caption">{group.caption}</div>
          {visible.map((entry) => <button type="button" className={activeView === entry.id ? 'is-active' : ''} key={entry.id} onClick={() => onNavigate(entry.id)}>{entry.icon}<span>{entry.label}</span>{entry.id === 'communications' && planRequestCount > 0 && <span className="crm-nav-badge" aria-label={`${planRequestCount} solicitação(ões) de plano aguardando`}>{planRequestCount}</span>}</button>)}
        </div>
      })}
    </nav>
    <div className="crm-sidebar-bottom">
      <div className="crm-sidebar-identity"><span className="crm-sidebar-avatar">{session.name.slice(0, 1).toUpperCase()}</span><div><strong>{session.name}</strong><small>{session.role === 'MASTER' ? 'Perfil mestre' : session.role === 'OPERATIONS' ? 'Cadastro e suporte' : 'Somente suporte'}</small></div></div>
      <button className="crm-sidebar-logout" type="button" onClick={onLogout}><LogOut size={17} /><span>Sair da conta</span></button>
    </div>
  </aside>
}

function CrmOverview({ dashboard }: { dashboard?: CrmDashboard }) {
  if (!dashboard) return <section className="crm-panel crm-dashboard-loading"><Activity size={20} /><span>Carregando os indicadores...</span></section>
  return <>
    <section className="crm-overview-metrics">
      <article><span>Assinaturas ativas</span><strong>{dashboard.metrics.activeTenants}</strong><small>Com acesso vigente</small></article>
      <article><span>MRR</span><strong>{money(dashboard.metrics.monthlyRecurringRevenueCents)}</strong><small>Receita recorrente mensal ativa</small></article>
      <article><span>ARR</span><strong>{money(dashboard.metrics.annualRecurringRevenueCents)}</strong><small>MRR projetado em 12 meses</small></article>
      <article><span>Ticket médio</span><strong>{money(dashboard.metrics.averageTicketCents)}</strong><small>Pagamentos registrados no CRM</small></article>
      <article><span>Inadimplentes</span><strong>{dashboard.metrics.delinquentTenants}</strong><small>Em atraso ou vencidas</small></article>
      <article><span>Em período de teste</span><strong>{dashboard.metrics.trialTenants}</strong><small>Com teste ainda vigente</small></article>
      <article><span>Churn em 12 meses</span><strong>{dashboard.metrics.churnRatePercent.toFixed(2).replace('.', ',')}%</strong><small>{dashboard.metrics.cancellations} cancelamento(s)</small></article>
      <article><span>Novos clientes</span><strong>{dashboard.metrics.newClients}</strong><small>Nos últimos 12 meses</small></article>
      <article><span>Faturamento acumulado</span><strong>{money(dashboard.metrics.cumulativeRevenueCents)}</strong><small>Todos os pagamentos registrados</small></article>
      <article><span>Tickets em aberto</span><strong>{dashboard.metrics.openTickets}</strong><small>Abertos, em atendimento ou aguardando</small></article>
    </section>
    <div className="crm-dashboard-section-heading"><div><p className="eyebrow">ACOMPANHAMENTO</p><h2>Indicadores dos últimos 12 meses</h2></div><span>Atualiza automaticamente</span></div>
    <section className="crm-dashboard-charts">
      <CrmMonthlyChart title="Recebimentos de assinaturas" description="Valores pagos e registrados no CRM" months={dashboard.months} valueKey="subscriptionRevenueCents" tone="revenue" />
      <CrmMonthlyChart title="Atividade de tickets" description="Novos tickets recebidos por mês" months={dashboard.months} valueKey="tickets" tone="tickets" />
      <CrmMonthlyChart title="Cancelamentos" description={`${dashboard.metrics.cancellations} cancelamento(s) de assinatura no período`} months={dashboard.months} valueKey="cancellations" tone="cancellations" />
      <CrmMonthlyChart title="Novos clientes" description="Cadastros realizados por mês" months={dashboard.months} valueKey="newClients" tone="tickets" />
    </section>
    <section className="crm-plan-revenue">
      <div className="crm-dashboard-section-heading"><div><p className="eyebrow">COMERCIAL</p><h2>Receita por plano</h2></div></div>
      <div className="crm-plan-revenue-grid">
        {dashboard.metrics.planRevenue.map((item) => <article key={item.planName}><span>{item.planName}</span><strong>{money(item.revenueCents)}</strong><small>Recebido nos últimos 12 meses</small></article>)}
        {!dashboard.metrics.planRevenue.length && <p>Nenhum pagamento registrado no período.</p>}
      </div>
    </section>
    <p className="crm-dashboard-disclaimer"><ChartNoAxesColumnIncreasing size={16} /> Este painel mostra a receita de assinaturas do Brubar, não lucro líquido. As vendas dos estabelecimentos ficam em bancos separados e não são agregadas aqui.</p>
  </>
}

function CrmMonthlyChart({ title, description, months, valueKey, tone }: { title: string; description: string; months: DashboardMonth[]; valueKey: 'subscriptionRevenueCents' | 'tickets' | 'cancellations' | 'newClients'; tone: 'revenue' | 'tickets' | 'cancellations' }) {
  const maximum = Math.max(1, ...months.map((month) => month[valueKey]))
  const formatValue = (value: number) => valueKey === 'subscriptionRevenueCents'
    ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1 }).format(value / 100)
    : String(value)
  return <article className={`crm-chart-card crm-chart-${tone}`}>
    <div className="crm-chart-heading"><div><h3>{title}</h3><p>{description}</p></div></div>
    <div className="crm-chart-plot" role="img" aria-label={`${title}, por mês`}>
      {months.map((month) => {
        const value = month[valueKey]
        const height = value ? Math.max(8, value / maximum * 100) : 2
        return <div className="crm-chart-column" key={month.key} title={`${month.label}: ${valueKey === 'subscriptionRevenueCents' ? money(value) : value}`}>
          <span className="crm-chart-value">{formatValue(value)}</span>
          <div className="crm-chart-track">{value > 0 && <span className="crm-chart-bar" style={{ height: `${height}%` }} />}</div>
          <span className="crm-chart-month">{month.label}</span>
        </div>
      })}
    </div>
  </article>
}

function CrmSettingsPanel({ darkMode, setDarkMode, compactMode, setCompactMode, highContrast, setHighContrast, autoRefreshTickets, setAutoRefreshTickets, plans = [], isMaster = false, busy = false, onSavePlan }: { darkMode: boolean; setDarkMode: (value: boolean) => void; compactMode: boolean; setCompactMode: (value: boolean) => void; highContrast: boolean; setHighContrast: (value: boolean) => void; autoRefreshTickets: boolean; setAutoRefreshTickets: (value: boolean) => void; plans?: SubscriptionPlan[]; isMaster?: boolean; busy?: boolean; onSavePlan?: (plan: SubscriptionPlan, event: SubmitEvent<HTMLFormElement>) => void }) {
  function resetPreferences() {
    setDarkMode(false)
    setCompactMode(false)
    setHighContrast(false)
    setAutoRefreshTickets(true)
  }
  return <div className="crm-settings-grid">
    <section className="crm-panel crm-settings-panel">
      <div className="crm-section-title"><div><h2><Settings size={18} /> Preferências de visualização</h2><p>As preferências ficam salvas neste navegador para a sua conta.</p></div></div>
      <div className="crm-theme-control"><div><strong>Tema do CRM</strong><span>Escolha uma aparência confortável para trabalhar.</span></div><div className="crm-theme-options"><button type="button" className={!darkMode ? 'is-selected' : ''} onClick={() => setDarkMode(false)}>Claro</button><button type="button" className={darkMode ? 'is-selected' : ''} onClick={() => setDarkMode(true)}>Noturno</button></div></div>
      <label className="crm-setting-toggle"><span><strong>Modo compacto</strong><small>Reduz os espaços para mostrar mais conteúdo.</small></span><input type="checkbox" checked={compactMode} onChange={(event) => setCompactMode(event.target.checked)} /></label>
      <label className="crm-setting-toggle"><span><strong>Alto contraste</strong><small>Realça textos, bordas e estados importantes.</small></span><input type="checkbox" checked={highContrast} onChange={(event) => setHighContrast(event.target.checked)} /></label>
      <label className="crm-setting-toggle"><span><strong>Atualização automática dos tickets</strong><small>Busca novas mensagens a cada 10 segundos.</small></span><input type="checkbox" checked={autoRefreshTickets} onChange={(event) => setAutoRefreshTickets(event.target.checked)} /></label>
      <button type="button" className="secondary-action crm-reset-preferences" onClick={resetPreferences}>Restaurar preferências padrão</button>
    </section>
    <section className="crm-panel crm-settings-help">
      <div className="crm-section-title"><div><h2><ShieldCheck size={18} /> Ajuda e segurança</h2><p>Atalhos operacionais para manter o suporte organizado.</p></div></div>
      <ul>
        <li>Use a busca na aba <strong>Clientes</strong> para localizar estabelecimentos por nome, responsável ou e-mail.</li>
        <li>Atenda as solicitações pela conversa na aba <strong>Tickets</strong>; não envie senhas por mensagem.</li>
        <li>O acesso ao painel do cliente só pode ser iniciado após autorização em um ticket e expira em até 30 minutos.</li>
        <li>Convites de acesso são de uso único e expiram em 24 horas. Copie-os somente para o responsável correto.</li>
      </ul>
    </section>
    {isMaster && <section className="crm-panel crm-plan-settings crm-full">
      <div className="crm-section-title"><div><h2><Crown size={18} /> Catálogo comercial de planos</h2><p>Altere preços, limites e funcionalidades sem modificar o código-fonte.</p></div></div>
      <div className="crm-plan-settings-grid">
        {plans.map((plan) => <form className="crm-plan-editor" key={plan.id} onSubmit={(event) => onSavePlan?.(plan, event)}>
          <label>Nome<input name="name" defaultValue={plan.name} maxLength={80} required /></label>
          <label>Identificador<input name="slug" defaultValue={plan.slug} pattern="[a-z0-9-]+" maxLength={80} required /></label>
          <label className="crm-full">Descrição<input name="description" defaultValue={plan.description} maxLength={500} required /></label>
          <label>Preço mensal (R$)<input name="monthlyAmount" type="number" min="0" step="0.01" defaultValue={(plan.monthlyAmountCents / 100).toFixed(2)} required /></label>
          <label>Limite de usuários<input name="maxUsers" type="number" min="0" max="100000" defaultValue={plan.maxUsers} /><small>Use 0 para usuários ilimitados.</small></label>
          <label>Ordem<input name="sortOrder" type="number" min="0" max="1000" defaultValue={plan.sortOrder} required /></label>
          <label className="crm-checkbox"><input type="checkbox" name="active" defaultChecked={plan.active} /> Plano ativo para venda</label>
          <label className="crm-full">Funcionalidades (JSON)<textarea name="features" rows={10} defaultValue={JSON.stringify(plan.features, null, 2)} maxLength={20000} required /></label>
          <button className="secondary-action crm-full" disabled={busy}>Salvar plano</button>
          <p className="crm-plan-future-note">Use <code>AVAILABLE</code> para recursos disponíveis, <code>FUTURE</code> para “em breve” e <code>DISABLED</code> para indisponível. Não marque como disponível uma integração ainda não implementada.</p>
        </form>)}
        {!plans.length && <p>Nenhum plano configurado.</p>}
      </div>
    </section>}
  </div>
}

function CrmStaffWorkspace({ token, session, onLogout, darkMode, setDarkMode, compactMode, setCompactMode, highContrast, setHighContrast, autoRefreshTickets, setAutoRefreshTickets }: { token: string; session: CrmSession; onLogout: () => void; darkMode: boolean; setDarkMode: (value: boolean) => void; compactMode: boolean; setCompactMode: (value: boolean) => void; highContrast: boolean; setHighContrast: (value: boolean) => void; autoRefreshTickets: boolean; setAutoRefreshTickets: (value: boolean) => void }) {
  const [tenants, setTenants] = useState<OperationalTenant[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [setupLink, setSetupLink] = useState('')
  const [activeView, setActiveView] = useState<CrmView>(session.role === 'OPERATIONS' ? 'clients' : 'tickets')
  const [clientSearch, setClientSearch] = useState('')

  async function loadTenants() {
    if (session.role !== 'OPERATIONS') return
    const data = await request<{ tenants: OperationalTenant[] }>('/api/crm/tenants', token)
    setTenants(data.tenants)
  }

  useEffect(() => {
    if (session.role !== 'OPERATIONS' || activeView !== 'clients') return
    let active = true
    const refresh = async () => {
      try {
        const data = await request<{ tenants: OperationalTenant[] }>('/api/crm/tenants', token)
        if (active) setTenants(data.tenants)
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível carregar os cadastros.')
      }
    }
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 30000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [activeView, session.role, token])

  async function createTenant(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await request<{ setupToken: string }>('/api/crm/tenants', token, {
        method: 'POST',
        body: JSON.stringify({
          businessName: String(values.get('businessName') ?? ''),
          contactName: String(values.get('contactName') ?? ''),
          email: String(values.get('email') ?? ''),
          phone: String(values.get('phone') ?? ''),
        }),
      })
      setSetupLink(invitationUrl(result.setupToken))
      setNotice('Cadastro criado com plano Básico e período de teste padrão. O convite aparece somente agora e não é enviado por e-mail; copie-o e envie manualmente após vincular o banco.')
      form.reset()
      await loadTenants()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível cadastrar o cliente.')
    } finally {
      setBusy(false)
    }
  }

  const visibleTenants = tenants.filter((tenant) => `${tenant.businessName} ${tenant.contactName} ${tenant.email} ${tenant.phone}`.toLowerCase().includes(clientSearch.trim().toLowerCase()))
  const title = activeView === 'clients' ? 'Clientes' : activeView === 'settings' ? 'Configurações' : 'Tickets'
  const description = activeView === 'clients' ? 'Cadastre clientes e encontre rapidamente os estabelecimentos atendidos.' : activeView === 'settings' ? 'Personalize a aparência e os recursos de uso do CRM.' : 'Atenda os clientes e acompanhe cada conversa em um só lugar.'

  return <main className={`crm-page crm-dashboard crm-shell ${darkMode ? 'crm-theme-dark' : ''} ${compactMode ? 'crm-compact' : ''} ${highContrast ? 'crm-high-contrast' : ''}`}>
    <CrmSidebar session={session} activeView={activeView} onNavigate={setActiveView} onLogout={onLogout} />
    <div className="crm-main">
      <header className="crm-header crm-topbar"><div><p className="eyebrow">EQUIPE BRUBAR</p><h1>{title}</h1><p className="crm-muted">{description}</p></div><div className="crm-topbar-profile"><Users size={16} /><span>{session.name}</span></div></header>
      {error && <p className="crm-banner error">{error}</p>}
      {notice && <p className="crm-banner success">{notice}</p>}
      {setupLink && <section className="crm-invitation">
        <div><strong>Convite para definir senha</strong><span>Não enviamos este link por e-mail. Copie-o e envie manualmente por um canal seguro. Expira em 24 horas e só pode ser usado uma vez.</span></div>
        <input aria-label="Link seguro de definição de senha" readOnly value={setupLink} onFocus={(event) => event.currentTarget.select()} />
        <button className="secondary-action" onClick={() => void navigator.clipboard.writeText(setupLink).then(() => setNotice('Convite copiado.')).catch(() => setError('Não foi possível copiar o convite.'))}><Copy size={15} /> Copiar</button>
        <button className="secondary-action" onClick={() => setSetupLink('')}>Fechar</button>
      </section>}
      {activeView === 'tickets' && <CrmSupportTickets token={token} autoRefresh={autoRefreshTickets} />}
      {activeView === 'clients' && session.role === 'OPERATIONS' && <>
        <section className="crm-panel crm-staff-registration">
          <div className="crm-section-title"><div><h2><Plus size={18} /> Cadastrar estabelecimento</h2><p>Planos, pagamentos, banco e cancelamento ficam restritos ao perfil mestre.</p></div></div>
          <form className="crm-form" onSubmit={(event) => void createTenant(event)}>
            <label>Estabelecimento<input name="businessName" maxLength={120} required /></label>
            <label>Responsável<input name="contactName" maxLength={120} required /></label>
            <label>E-mail de acesso<input name="email" type="email" maxLength={254} required /></label>
            <label>Telefone<input name="phone" type="tel" maxLength={40} required /></label>
            <button className="confirm-button crm-full" disabled={busy}>{busy ? 'Salvando...' : 'Cadastrar e gerar convite'} <UserPlus size={17} /></button>
          </form>
        </section>
        <section className="crm-client-list crm-staff-client-list">
          <div className="crm-section-title crm-client-list-heading"><div><h2>Cadastros atribuídos à equipe</h2><p>{tenants.length} estabelecimento(s) · dados de contato essenciais</p></div><label className="crm-search"><Search size={16} /><input type="search" aria-label="Buscar clientes" placeholder="Buscar por nome, contato ou e-mail" value={clientSearch} onChange={(event) => setClientSearch(event.target.value)} /></label></div>
          {!visibleTenants.length && <div className="crm-empty"><ShieldCheck size={26} /><strong>{tenants.length ? 'Nenhum resultado' : 'Nenhum cadastro ainda'}</strong><span>{tenants.length ? 'Tente outro nome ou e-mail.' : 'Os clientes cadastrados aparecerão aqui.'}</span></div>}
          {visibleTenants.map((tenant) => <article className="crm-staff-tenant" key={tenant.id}><div><strong>{tenant.businessName}</strong><span>{tenant.contactName} · {tenant.email} · {tenant.phone}</span></div><small>Cadastrado em {dateLabel(tenant.createdAt)}</small></article>)}
        </section>
        <p className="crm-staff-privacy">Use os dados somente para atendimento e cadastro. Não copie informações pessoais para canais externos nem registre senhas em tickets. Os acessos são auditados.</p>
      </>}
      {activeView === 'settings' && <CrmSettingsPanel darkMode={darkMode} setDarkMode={setDarkMode} compactMode={compactMode} setCompactMode={setCompactMode} highContrast={highContrast} setHighContrast={setHighContrast} autoRefreshTickets={autoRefreshTickets} setAutoRefreshTickets={setAutoRefreshTickets} />}
    </div>
  </main>
}
