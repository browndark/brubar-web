import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode, type SubmitEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Bell, Building2, Check, Database, Palette, ScrollText, ShieldCheck, Users, Wallet, ChevronLeft, Clock3, Coffee, Copy, CreditCard, Crown, History, LayoutGrid, MessageCircle, PackagePlus, Pencil, Plus, Printer, QrCode, ReceiptText, Search, Settings2, ShoppingBag, Utensils, UserRound, WifiOff, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { calculateCheckout, formatCurrency } from './domain/finance'
import { buildPixPayload, normalizePixKey } from './domain/pix'
import { comandaLabel, effectiveTableId, isKitchenVisible, isOrderOpenForCheckout, isQrOrder, orderSubtotalCents } from './domain/order-display'
import { groupMenuProducts } from './domain/menu-grouping'
import { buildDailyHistorySummary, buildHistoryCsv, buildMonthlyHistoryComparison, buildPeriodHistorySummary, createFinancialLedgerSnapshot, historyDate, isHistoricalOrder, isSaleHistoryOrder, localDateKey, normalizeRetentionPolicy, paginateHistory } from './domain/order-history'
import { SUBSCRIPTION_PLANS } from './domain/subscription-plans'
import { buildAdvancedReport } from './domain/advanced-reports'
import { evaluateCoupon, normalizeCouponCode, registerCouponUse, type CustomerCoupon } from './domain/customer-coupons'
import { applyRedemption, earnPoints, effectiveRedemption, normalizePhone, redeemDiscount, type LoyaltyAccount } from './domain/loyalty'
import { addStock, applySaleToInventory, type InventoryItem, type ProductRecipe } from './domain/inventory'
import { db, enqueueSync, type AdminUser, type AppearanceSettings, type Employee, type Establishment, type FinancialLedger, type Order, type Payment, type PaymentMethod, type Product, type ProductionStatus, type RetentionPolicy, type SyncQueueItem, type TableStatus, type VenueTable } from './db'
import { authenticateTenant, cacheEntitlements, changeTemporaryPassword, confirmTenantMfa, getCachedEntitlements, getTenantCsrfToken, hasRestrictedSubscription, hasTenantSession, isSyncConfigured, logoutTenant, requestPasswordReset, synchronize, tenantAccountRequest, TENANT_SESSION_EXPIRED_EVENT, type TenantMfaChallenge, type TenantPasswordChangeChallenge } from './sync'
import SupportTickets from './SupportTickets'
import { EquipeApp } from './EquipeApp'
import { resolveEquipeAccess } from './domain/equipe-acesso'
import { getLanguage, getLocale, initI18n, setLanguage, type AppLanguage } from './i18n'
import { formatSystemLogs, installSystemLogCapture, logEvent, startSystemLogUpload, SYSTEM_LOG_RETENTION_DAYS } from './system-log'
import './App.css'
import './kitchen-drag.css'
import './settings.css'
import './order-status.css'
import './brand-splash.css'
import './history.css'
import './sync-offline.css'
import './customer-account.css'

initI18n()

type View = 'tables' | 'orders' | 'menu' | 'kitchen' | 'history' | 'equipe' | 'support' | 'profile' | 'settings'
type AccountProfile = {
  tenant: {
    businessName: string
    planName: string
    monthlyAmountCents: number
    subscriptionStatus: string
    trialEndsAt: string | null
    nextDueAt: string | null
    billingAlertMessage: string | null
    billingAlertCreatedAt: string | null
    cancellationRequestedAt: string | null
    cancellationReason: string | null
    onboardingStatus: string
    onboardingStep: number
    onboardingError: string | null
    onboardingCompletedAt: string | null
    plan?: {
      maxUsers: number
      features: Array<{ key: string; name: string; status: 'AVAILABLE' | 'FUTURE' | 'DISABLED' }>
    } | null
  }
  availablePlans?: Array<{
    id: string
    name: string
    description: string
    monthlyAmountCents: number
    maxUsers: number
    sortOrder: number
    features: Array<{ key: string; name: string; status: 'AVAILABLE' | 'FUTURE' | 'DISABLED' }>
  }>
  entitlements: {
    maxUsers: number
    currentUsers: number
    features: Record<string, 'AVAILABLE' | 'FUTURE' | 'DISABLED'>
    premiumFeatures: string[]
  }
  pendingPlanChangeRequest: { id: string; requestedPlanName: string; requestedAt: string } | null
  payments: Array<{
    id: string
    amountCents: number
    method: string
    paidAt: string
    periodStartsAt: string | null
    periodEndsAt: string | null
    reference: string | null
    status: string
    provider: string
    paymentKind: string
    prorationCents: number
  }>
}
type AppNotification = { id: string; title: string; message: string; senderEmail: string; createdAt: string; readAt: string | null }
const statusLabel: Record<TableStatus, string> = { FREE: 'Livre', OCCUPIED: 'Ocupada', WAITING_PAYMENT: 'Conta solicitada', CLOSED: 'Fechada' }
const productionLabel: Record<ProductionStatus, string> = { RECEIVED: 'Recebido', PREPARING: 'Preparando', READY: 'Pronto', COMPLETED: 'Finalizado', CANCELED: 'Cancelado' }
const makeId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`
const stampOrder = <T extends Order>(order: T): T & { updatedAt: string } => ({ ...order, updatedAt: new Date().toISOString() })
const toOrderLines = (items: Order['items']) => items.map((item) => ({ quantity: item.quantity, unitPriceCents: item.priceCents }))
const parsePriceCents = (value: string) => Math.round(Number(value.replace(',', '.')) * 100)
const formatTime = (iso?: string | Date | null) => iso ? new Date(iso).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' }) : ''
function elapsedLabel(openedAt: string | undefined, now: number) {
  if (!openedAt) return ''
  const minutes = Math.max(0, Math.floor(((now || Date.now()) - Date.parse(openedAt)) / 60000))
  if (minutes < 1) return 'agora'
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`
}
const starsLabel = (rating: number) => '★'.repeat(rating) + '☆'.repeat(Math.max(0, 5 - rating))
const authUserKey = 'brubar-authenticated-user'
import { apiUrl as accountApiUrl } from './api-url'

// Foto do produto: arquivo local no servidor, fora do banco de dados.
// O painel só guarda imageUpdatedAt para saber que existe foto e furar cache.
// Foto de perfil do estabelecimento: arquivo local no servidor, fora do banco.
function establishmentImageUrl(establishment: Establishment) {
  const slug = localStorage.getItem('brubar-public-slug')
  if (!slug) return undefined
  // Sem depender do marcador local: outro dispositivo/navegador pode não ter
  // logoUpdatedAt ainda, mas a foto está no servidor. Se não houver foto, o
  // avatar cai para a letra inicial no onError.
  const version = establishment.appearance?.logoUpdatedAt ?? 'atual'
  return `${accountApiUrl}/api/public/${encodeURIComponent(slug)}/image?v=${encodeURIComponent(version)}`
}

function EstablishmentAvatar({ establishment, fallback, className }: { establishment: Establishment; fallback: string; className: string }) {
  const url = establishmentImageUrl(establishment)
  const [failedUrl, setFailedUrl] = useState<string | undefined>(undefined)
  return <div className={className}>{url && failedUrl !== url ? <img src={url} alt="" onError={() => setFailedUrl(url)} /> : fallback}</div>
}

function productImageUrl(product: Product) {
  const slug = localStorage.getItem('brubar-public-slug')
  if (!slug || !product.imageUpdatedAt) return undefined
  return `${accountApiUrl}/api/public/${encodeURIComponent(slug)}/products/${encodeURIComponent(product.id)}/image?v=${encodeURIComponent(product.imageUpdatedAt)}`
}

async function compressProductImage(file: File) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Não foi possível preparar a foto.')
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82))
  if (!blob) throw new Error('Não foi possível preparar a foto.')
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  return btoa(binary)
}
const dayInMilliseconds = 24 * 60 * 60 * 1000
const featureLabels: Record<string, string> = {
  kitchen: 'Painel da cozinha',
  sales_reports: 'Relatórios de vendas',
  whatsapp: 'Integração com WhatsApp',
  loyalty: 'Programa de fidelidade',
  coupons: 'Cupons promocionais',
  inventory: 'Controle de estoque',
  advanced_reports: 'Relatórios avançados',
  team_permissions: 'Gestão de funcionários e permissões',
  brubar_equipe: 'Brubar Equipe: cargos, permissões, ponto e escalas',
}

function storedUser(): AdminUser | undefined {
  try {
    const value = localStorage.getItem(authUserKey)
    if (!value) return undefined
    const stored = JSON.parse(value) as Partial<AdminUser>
    if (!stored.id || !stored.name || !stored.email || !stored.role) return undefined
    return { id: stored.id, establishmentId: stored.establishmentId ?? '', name: stored.name, email: stored.email, role: stored.role, createdAt: stored.createdAt ?? '', passwordHash: '' }
  } catch {
    localStorage.removeItem(authUserKey)
    return undefined
  }
}
async function hashPassword(password: string) { const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(password)); return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('') }

async function purgeExpiredLocalHistory(now = Date.now()) {
  const savedPolicy = await db.retentionPolicies.get('establishment')
  const policy = normalizeRetentionPolicy(savedPolicy ? { operationalDays: savedPolicy.operationalDays, archiveDays: savedPolicy.archiveDays, financialDays: savedPolicy.financialDays } : undefined)
  const cutoff = now - policy.operationalDays * dayInMilliseconds
  const expiredOrders = (await db.orders.toArray()).filter((order) => {
    if (!isHistoricalOrder(order)) return false
    const timestamp = Date.parse(historyDate(order) instanceof Date ? (historyDate(order) as Date).toISOString() : String(historyDate(order)))
    return Number.isFinite(timestamp) && timestamp < cutoff
  })
  if (!expiredOrders.length) return 0

  const createdAt = new Date(now).toISOString()
  const changes: SyncQueueItem[] = []
  await db.transaction('rw', db.orders, db.payments, db.reviews, db.financialLedger, db.syncQueue, async () => {
    for (const order of expiredOrders) {
      const existingLedger = await db.financialLedger.where('orderId').equals(order.id).first()
      const snapshot = createFinancialLedgerSnapshot(order)
      const payment = await db.payments.where('orderId').equals(order.id).first()
      const ledger: FinancialLedger = existingLedger ?? {
        id: crypto.randomUUID(),
        orderId: order.id,
        establishmentId: 'establishment',
        closedAt: snapshot.closedAt instanceof Date ? snapshot.closedAt.toISOString() : String(snapshot.closedAt),
        status: snapshot.status,
        paymentMethod: payment?.method ?? order.paymentMethod ?? null,
        subtotalCents: snapshot.subtotalCents,
        discountCents: snapshot.discountCents,
        serviceChargeCents: snapshot.serviceChargeCents,
        totalCents: snapshot.totalCents,
        itemCount: snapshot.itemCount,
        archivedAt: createdAt,
      }
      if (!existingLedger) await db.financialLedger.put(ledger)
      await db.orders.update(order.id, { attendantName: 'Cliente anonimizado' })
      await db.reviews.where('orderId').equals(order.id).modify((review) => { review.attendantName = 'Atendente anonimizado'; review.comment = undefined })
      if (!existingLedger) changes.push({ id: crypto.randomUUID(), entityType: 'FinancialLedger', entityId: ledger.id, operation: 'CREATE', payload: JSON.stringify(ledger), attempts: 0, createdAt })
      changes.push({ id: crypto.randomUUID(), entityType: 'Order', entityId: order.id, operation: 'UPDATE', payload: JSON.stringify({ ...order, attendantName: 'Cliente anonimizado' }), attempts: 0, createdAt })
    }
    await db.syncQueue.bulkAdd(changes)
  })
  return expiredOrders.length
}

function App() {
  const establishment = useLiveQuery(() => db.settings.get('establishment'), [])
  const users = useLiveQuery(() => db.users.toArray(), []) ?? []
  const tables = useLiveQuery(() => db.venueTables.orderBy('id').toArray(), []) ?? []
  const products = [...(useLiveQuery(() => db.products.toArray(), []) ?? [])].sort((left, right) => left.name.localeCompare(right.name))
  const orders = useLiveQuery(() => db.orders.orderBy('openedAt').reverse().toArray(), []) ?? []
  const payments = useLiveQuery(() => db.payments.orderBy('createdAt').reverse().toArray(), []) ?? []
  const pendingSyncCount = useLiveQuery(() => db.syncQueue.filter((item) => !item.syncedAt).count(), []) ?? 0
  const conflictCount = useLiveQuery(() => db.syncConflicts.filter((item) => !item.resolvedAt).count(), []) ?? 0
  const blockedSyncCount = useLiveQuery(() => db.syncQueue.filter((item) => !item.syncedAt && item.status === 'BLOCKED').count(), []) ?? 0
  const [view, setView] = useState<View>(() => hasRestrictedSubscription() ? 'profile' : 'tables')
  const [clock, setClock] = useState(0)
  const [selectedTableId, setSelectedTableId] = useState<string>()
  const [selectedOrderId, setSelectedOrderId] = useState<string>()
  const [qrTable, setQrTable] = useState<VenueTable>()
  const [checkoutOpen, setCheckoutOpen] = useState(false)
  const [tableFormOpen, setTableFormOpen] = useState(false)
  const [productFormOpen, setProductFormOpen] = useState(false)
  const [editingProduct, setEditingProduct] = useState<Product>()
  const [newProductCategory, setNewProductCategory] = useState<string>()
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState('')
  const [authenticatedUser, setAuthenticatedUser] = useState<AdminUser | undefined>(storedUser)
  const [syncState, setSyncState] = useState<'offline' | 'syncing' | 'synced'>('offline')
  const syncFailureLoggedRef = useRef(false)
  const [hasSyncSession, setHasSyncSession] = useState(hasTenantSession)
  const [subscriptionRestricted, setSubscriptionRestricted] = useState(hasRestrictedSubscription)
  const [accountProfile, setAccountProfile] = useState<AccountProfile>()
  const [notifications, setNotifications] = useState<AppNotification[]>([])
  const [notificationPanelOpen, setNotificationPanelOpen] = useState(false)
  const [notificationError, setNotificationError] = useState('')
  const [upgradeFeatureModal, setUpgradeFeatureModal] = useState<{ feature: string; name: string }>()
  const [pixPasswordPrompt, setPixPasswordPrompt] = useState<Array<[string, string]> | null>(null)
  const [pixPasswordError, setPixPasswordError] = useState('')
  const [pixPasswordBusy, setPixPasswordBusy] = useState(false)
  const [profileBusy, setProfileBusy] = useState(false)
  const [tenantMfaChallenge, setTenantMfaChallenge] = useState<TenantMfaChallenge>()
  const [passwordChangeChallenge, setPasswordChangeChallenge] = useState<TenantPasswordChangeChallenge>()
  const supportMode = localStorage.getItem('brubar-support-mode') === 'true'
  const activeOrders = orders.filter((order) => isKitchenVisible(order, clock))
  const checkoutOrders = orders.filter(isOrderOpenForCheckout)
  const tableComandas = checkoutOrders
    .filter((order) => effectiveTableId(order) === selectedTableId)
    .sort((left, right) => Date.parse(left.openedAt) - Date.parse(right.openedAt))
  const activeOrder = tableComandas.find((order) => order.id === selectedOrderId) ?? tableComandas[0]
  const selectedTable = tables.find((table) => table.id === selectedTableId)
  const totals = activeOrder ? { subtotalCents: orderSubtotalCents(activeOrder), totalCents: orderSubtotalCents(activeOrder) } : undefined

  useEffect(() => { if (authenticatedUser) void db.users.put(authenticatedUser) }, [authenticatedUser])
  useEffect(() => {
    const entered = Boolean(establishment && authenticatedUser)
    if (entered) localStorage.setItem('brubar-app-entered', 'true')
    else localStorage.removeItem('brubar-app-entered')
    window.dispatchEvent(new Event('brubar-tenant-session'))
  }, [establishment, authenticatedUser])
  useEffect(() => {
    const appearance = establishment?.appearance
    if (!appearance) return
    document.documentElement.dataset.brubarTheme = appearance.theme
    document.documentElement.dataset.brubarContrast = appearance.contrast
    document.documentElement.style.setProperty('--brubar-brightness', String(Math.min(100, Math.max(50, appearance.brightness)) / 100))
  }, [establishment?.appearance])
  useEffect(() => {
    if (!accountApiUrl || authenticatedUser) return
    let active = true
    void fetch(`${accountApiUrl}/api/auth/session`, { credentials: 'include' })
      .then(async (response) => {
        if (!response.ok) return
        const session = await response.json() as {
          tenantId: string
          publicSlug: string
          support?: boolean
          user: AdminUser
          csrfToken?: string
          language?: AppLanguage
        }
        if (!active) return
        localStorage.setItem('brubar-tenant-id', session.tenantId)
        localStorage.setItem('brubar-public-slug', session.publicSlug)
        localStorage.setItem('brubar-subscription-restricted', 'false')
        localStorage.setItem(authUserKey, JSON.stringify({ id: session.user.id, establishmentId: session.user.establishmentId, name: session.user.name, email: session.user.email, role: session.user.role, createdAt: session.user.createdAt }))
        if (session.language) setLanguage(session.language)
        setAuthenticatedUser(session.user)
        setHasSyncSession(true)
        setSubscriptionRestricted(false)
        window.dispatchEvent(new Event('brubar-tenant-session'))
      })
      .catch(() => undefined)
    return () => { active = false }
  }, [authenticatedUser])
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 15000); return () => window.clearInterval(timer) }, [])
  useEffect(() => { installSystemLogCapture(); logEvent('INFO', 'sistema', 'Brubar aberto neste dispositivo'); startSystemLogUpload() }, [])
  useEffect(() => {
    // Sessão vencida/recusada (401): volta pra tela de login SEM apagar
    // dados locais, fila de sincronização nem o vínculo com o tenant.
    // Ao entrar de novo, a sincronização retoma de onde parou.
    const onSessionExpired = () => {
      logEvent('WARN', 'sessao', 'Sessão expirada: novo login pedido, dados locais preservados')
      localStorage.removeItem(authUserKey)
      localStorage.removeItem('brubar-support-mode')
      setAuthenticatedUser(undefined)
      setAccountProfile(undefined)
      setHasSyncSession(false)
      setSyncState('offline')
    }
    window.addEventListener(TENANT_SESSION_EXPIRED_EVENT, onSessionExpired)
    return () => window.removeEventListener(TENANT_SESSION_EXPIRED_EVENT, onSessionExpired)
  }, [])
  useEffect(() => {
    if (!isSyncConfigured() || !hasSyncSession) return
    const runSync = async () => { if (!navigator.onLine) { setSyncState('offline'); return }; setSyncState('syncing'); try { await synchronize(); setSyncState('synced'); if (syncFailureLoggedRef.current) { syncFailureLoggedRef.current = false; logEvent('INFO', 'sync', 'Sincronização voltou a funcionar') } } catch (cause) { setSyncState('offline'); if (!syncFailureLoggedRef.current) { syncFailureLoggedRef.current = true; logEvent('ERROR', 'sync', 'Falha ao sincronizar com o servidor', cause instanceof Error ? cause.message : undefined) } } }
    void runSync(); window.addEventListener('online', runSync); const timer = window.setInterval(() => { if (!document.hidden) void runSync() }, 30000)
    return () => { window.removeEventListener('online', runSync); window.clearInterval(timer) }
  }, [hasSyncSession, subscriptionRestricted])
  useEffect(() => {
    const currentUserId = authenticatedUser?.id
    if (!currentUserId) return
    let active = true
    const runRetention = async () => {
      const removed = await purgeExpiredLocalHistory()
      if (!removed || !hasSyncSession || subscriptionRestricted || !navigator.onLine) return
      setSyncState('syncing')
      try {
        await synchronize()
        if (active) setSyncState('synced')
      } catch {
        if (active) {
          setSyncState('offline')
          setNotice('A limpeza do histórico aguarda a conexão.')
        }
      }
    }
    const reportFailure = (cause: unknown) => {
      if (active) setNotice(cause instanceof Error ? `Falha ao limpar o histórico: ${cause.message}` : 'Falha ao limpar o histórico.')
    }
    void runRetention().catch(reportFailure)
    const timer = window.setInterval(() => { void runRetention().catch(reportFailure) }, dayInMilliseconds)
    return () => { active = false; window.clearInterval(timer) }
  }, [authenticatedUser?.id, hasSyncSession, subscriptionRestricted])
  async function fetchAccountData() {
    if (!accountApiUrl) throw new Error('A API online não está configurada.')
    const fallbackToken = sessionStorage.getItem('brubar-access-token')
    const headers = fallbackToken ? { authorization: `Bearer ${fallbackToken}` } : undefined
    const [profileResponse, notificationResponse] = await Promise.all([
      fetch(`${accountApiUrl}/api/auth/profile`, { headers, credentials: 'include' }),
      fetch(`${accountApiUrl}/api/auth/notifications`, { headers, credentials: 'include' }),
    ])
    if (profileResponse.status === 401 || notificationResponse.status === 401) {
      window.dispatchEvent(new Event(TENANT_SESSION_EXPIRED_EVENT))
      throw new Error('Tenant authentication required.')
    }
    if (!profileResponse.ok) {
      const profileError = await profileResponse.json() as { error?: string }
      throw new Error(profileError.error ?? 'Não foi possível carregar o perfil.')
    }
    if (!notificationResponse.ok) {
      const notificationError = await notificationResponse.json() as { error?: string }
      throw new Error(notificationError.error ?? 'Não foi possível carregar as notificações.')
    }
    const profile = await profileResponse.json() as AccountProfile
    const notificationData = await notificationResponse.json() as { notifications: AppNotification[] }
    return { profile, notifications: notificationData.notifications }
  }
  function applyAccountData(profile: AccountProfile, nextNotifications: AppNotification[]) {
    setAccountProfile(profile)
    setNotifications(nextNotifications)
    cacheEntitlements(profile.entitlements)
    const subscriptionActive = profile.tenant.subscriptionStatus === 'ACTIVE'
      ? !profile.tenant.nextDueAt || new Date(profile.tenant.nextDueAt).getTime() > Date.now()
      : profile.tenant.subscriptionStatus === 'TRIAL' && Boolean(profile.tenant.trialEndsAt && new Date(profile.tenant.trialEndsAt).getTime() > Date.now())
    if (!subscriptionActive && !hasRestrictedSubscription()) {
      localStorage.setItem('brubar-subscription-restricted', 'true')
      setSubscriptionRestricted(true)
      // Keep the local session and queue active. New server mutations remain blocked
      // by the API, but current orders and history stay available offline.
      setHasSyncSession(true)
      setView('profile')
    } else if (subscriptionActive && hasRestrictedSubscription()) {
      localStorage.setItem('brubar-subscription-restricted', 'false')
      setSubscriptionRestricted(false)
      setHasSyncSession(true)
    }
  }
  async function refreshAccountData() {
    const data = await fetchAccountData()
    applyAccountData(data.profile, data.notifications)
  }
  const accountUserId = authenticatedUser?.id
  useEffect(() => {
    if (view !== 'profile' || supportMode) return
    let active = true
    void fetchAccountData()
      .then(({ profile, notifications }) => {
        if (active) applyAccountData(profile, notifications)
      })
      .catch((cause) => {
        if (active) setNotificationError(cause instanceof Error ? cause.message : 'Não foi possível carregar sua assinatura.')
      })
    return () => { active = false }
  }, [view, supportMode])
  useEffect(() => {
    if (!accountUserId || !isSyncConfigured() || supportMode) return
    let active = true
    const refresh = async () => {
      try {
        const data = await fetchAccountData()
        if (!active) return
        applyAccountData(data.profile, data.notifications)
        setNotificationError('')
      } catch (cause) {
        if (!active) return
        const message = cause instanceof Error ? cause.message : 'Não foi possível carregar as notificações.'
        if (message.includes('Tenant authentication required') || message.includes('Esta sessão foi encerrada')) {
          setAccountProfile(undefined)
          setNotificationError('')
          return
        }
        setNotificationError(message)
      }
    }
    void refresh()
    const timer = window.setInterval(() => { if (!document.hidden) void refresh() }, 60000)
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [accountUserId, hasSyncSession, subscriptionRestricted, supportMode])
  async function requestPlanUpgrade(planName: string) {
    setProfileBusy(true)
    setNotificationError('')
    try {
      await tenantAccountRequest('/api/auth/subscription/change-request', { method: 'POST', body: JSON.stringify({ planName }) })
      await refreshAccountData()
      showNotice(`Solicitação para o plano ${planName} enviada. Aguarde a aprovação da equipe Brubar.`)
    } catch (cause) {
      setNotificationError(cause instanceof Error ? cause.message : 'Não foi possível solicitar o upgrade.')
    } finally {
      setProfileBusy(false)
    }
  }
  async function requestCancellation(reason: string) {
    setProfileBusy(true)
    setNotificationError('')
    try {
      await tenantAccountRequest('/api/auth/subscription/cancellation-request', { method: 'POST', body: JSON.stringify({ reason }) })
      await refreshAccountData()
      showNotice('Solicitação de cancelamento enviada ao Brubar.')
    } catch (cause) {
      setNotificationError(cause instanceof Error ? cause.message : 'Não foi possível solicitar o cancelamento.')
    } finally {
      setProfileBusy(false)
    }
  }
  async function markNotificationRead(notification: AppNotification) {
    if (notification.readAt) return
    setNotificationError('')
    try {
      await tenantAccountRequest(`/api/auth/notifications/${notification.id}/read`, { method: 'PATCH' })
      setNotifications((current) => current.map((item) => item.id === notification.id ? { ...item, readAt: new Date().toISOString() } : item))
    } catch (cause) {
      setNotificationError(cause instanceof Error ? cause.message : 'Não foi possível atualizar a notificação.')
    }
  }
  async function clearNotifications() {
    setNotificationError('')
    try {
      await tenantAccountRequest('/api/auth/notifications', { method: 'DELETE' })
      setNotifications([])
    } catch (cause) {
      setNotificationError(cause instanceof Error ? cause.message : 'Não foi possível limpar as notificações.')
    }
  }

  function toggleNotificationPanel() {
    // Abrir a central marca tudo como lido: o número do sino some.
    if (!notificationPanelOpen && notifications.some((notification) => !notification.readAt)) void markAllNotificationsRead()
    setNotificationPanelOpen(!notificationPanelOpen)
  }

  async function markAllNotificationsRead() {
    setNotificationError('')
    try {
      await tenantAccountRequest('/api/auth/notifications/read-all', { method: 'POST' })
      const readAt = new Date().toISOString()
      setNotifications((current) => current.map((item) => item.readAt ? item : { ...item, readAt }))
    } catch (cause) {
      setNotificationError(cause instanceof Error ? cause.message : 'Não foi possível marcar as notificações como lidas.')
    }
  }
  function showNotice(message: string) { setNotice(message); logEvent(/falha|inválid|não foi|erro/i.test(message) ? 'WARN' : 'INFO', 'operacao', message); window.setTimeout(() => setNotice(''), 2500) }

  async function finishSetup(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault(); const data = new FormData(event.currentTarget); const name = String(data.get('name') ?? '').trim(); const phone = String(data.get('phone') ?? '').trim(); const adminName = String(data.get('adminName') ?? '').trim(); const email = String(data.get('email') ?? '').trim(); const password = String(data.get('password') ?? '')
    if (!name || !phone || !adminName || !email || password.length < 6) return
    const record: Establishment = { id: 'establishment', name, phone, address: String(data.get('address') ?? '').trim() || undefined, serviceChargeRate: Number(data.get('serviceChargeRate') ?? 10) / 100, currency: 'BRL', appearance: { theme: 'light', contrast: 'standard', brightness: 100 }, createdAt: new Date().toISOString() }
    const admin: AdminUser = { id: makeId('user'), establishmentId: record.id, name: adminName, email, passwordHash: await hashPassword(password), role: 'ADMIN', createdAt: new Date().toISOString() }
    await db.transaction('rw', db.settings, db.users, async () => { await db.settings.put(record); await db.users.put(admin) })
    await enqueueSync('Establishment', record.id, 'CREATE', record)
    showNotice('Estabelecimento criado. Cadastre seu primeiro produto e mesa.')
  }

  async function openTable(table: VenueTable, orderId?: string) {
    const comandas = checkoutOrders.filter((item) => effectiveTableId(item) === table.id)
    if (!comandas.length) {
      const order = stampOrder({ id: makeId('order'), tableId: table.id, attendantName: 'Administrador', items: [], openedAt: new Date().toISOString(), discountCents: 0, serviceChargeRate: establishment?.serviceChargeRate ?? 0.1, status: 'OPEN', productionStatus: 'RECEIVED' } as Order)
      await db.transaction('rw', db.orders, db.venueTables, db.syncQueue, async () => {
        await db.orders.add(order)
        await db.venueTables.update(table.id, { status: 'OCCUPIED', attendantName: 'Administrador', openedAt: order.openedAt, totalCents: 0 })
        await enqueueSync('Order', order.id, 'CREATE', order)
        await enqueueSync('VenueTable', table.id, 'UPDATE', { ...table, status: 'OCCUPIED', attendantName: 'Administrador', openedAt: order.openedAt, totalCents: 0 })
      })
      setSelectedOrderId(order.id)
    } else {
      // Atendimento já em andamento (salão e/ou QR): mantém a hora de abertura da sessão.
      const sessionOpenedAt = table.openedAt ?? comandas.map((item) => item.openedAt).sort()[0]
      if (table.status === 'FREE' || table.status === 'CLOSED' || !table.openedAt) {
        const totalCents = comandas.reduce((sum, item) => sum + orderSubtotalCents(item), 0)
        await db.venueTables.update(table.id, { status: 'OCCUPIED', openedAt: sessionOpenedAt, totalCents })
        await enqueueSync('VenueTable', table.id, 'UPDATE', { ...table, status: 'OCCUPIED', openedAt: sessionOpenedAt, totalCents })
      }
      setSelectedOrderId(orderId && comandas.some((item) => item.id === orderId) ? orderId : comandas[0].id)
    }
    setSelectedTableId(table.id); setCheckoutOpen(false); setView('tables')
  }

  async function assignServer(serverName: string) {
    if (!selectedTable) return
    const name = serverName.trim() || undefined
    const updatedTable = { ...selectedTable, attendantName: name }
    await db.venueTables.put(updatedTable)
    await enqueueSync('VenueTable', updatedTable.id, 'UPDATE', updatedTable)
    for (const order of tableComandas) {
      const changed = stampOrder({ ...order, serverName: name })
      await db.orders.put(changed)
      await enqueueSync('Order', order.id, 'UPDATE', changed)
    }
    showNotice(name ? `${name} está atendendo a ${selectedTable.name}.` : `Funcionário removido da ${selectedTable.name}.`)
  }

  async function newSalonComanda() {
    if (!selectedTable) return
    const existing = tableComandas.find((item) => !isQrOrder(item))
    if (existing) { setSelectedOrderId(existing.id); return }
    const openedAt = selectedTable.openedAt ?? new Date().toISOString()
    const order = stampOrder({ id: makeId('order'), tableId: selectedTable.id, attendantName: 'Administrador', serverName: selectedTable.attendantName && selectedTable.attendantName !== 'Administrador' ? selectedTable.attendantName : undefined, items: [], openedAt: new Date().toISOString(), discountCents: 0, serviceChargeRate: establishment?.serviceChargeRate ?? 0.1, status: 'OPEN', productionStatus: 'RECEIVED' } as Order)
    await db.transaction('rw', db.orders, db.venueTables, db.syncQueue, async () => {
      await db.orders.add(order)
      await db.venueTables.update(selectedTable.id, { status: 'OCCUPIED', openedAt })
      await enqueueSync('Order', order.id, 'CREATE', order)
      await enqueueSync('VenueTable', selectedTable.id, 'UPDATE', { ...selectedTable, status: 'OCCUPIED', openedAt })
    })
    setSelectedOrderId(order.id)
  }

  async function addTable(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); const name = String(data.get('name') ?? '').trim(); if (!name) return
    const table: VenueTable = { id: makeId('table'), name, sector: String(data.get('sector') ?? '').trim() || 'Salão', status: 'FREE', totalCents: 0 }
    await db.venueTables.add(table); await enqueueSync('VenueTable', table.id, 'CREATE', table); form.reset(); setTableFormOpen(false); showNotice(`${name} cadastrada. QR de atendimento criado.`); setQrTable(table)
  }

  async function saveProduct(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); const name = String(data.get('name') ?? '').trim(); const priceCents = parsePriceCents(String(data.get('price') ?? '')); if (!name || !priceCents) return
    const now = new Date().toISOString()
    const imageFile = data.get('image')
    const removeImage = data.get('removeImage') === 'on'
    const product: Product = { id: editingProduct?.id ?? makeId('product'), section: editingProduct?.section ?? 'FOOD', category: String(data.get('category') ?? '').trim() || 'Geral', name, description: String(data.get('description') ?? '').trim(), priceCents, favorite: editingProduct?.favorite ?? false, active: editingProduct?.active ?? true, createdAt: editingProduct?.createdAt ?? now, updatedAt: now, imageUpdatedAt: removeImage ? undefined : editingProduct?.imageUpdatedAt }
    await db.products.put(product); await enqueueSync('Product', product.id, editingProduct ? 'UPDATE' : 'CREATE', product)
    if (establishment && !(establishment.appearance?.menuCategories ?? []).some((category) => category.toLocaleLowerCase('pt-BR') === product.category.toLocaleLowerCase('pt-BR'))) {
      await saveMenuCategories([...(establishment.appearance?.menuCategories ?? []), product.category])
    }
    form.reset(); setEditingProduct(undefined); setNewProductCategory(undefined); setProductFormOpen(false)
    const hasNewImage = imageFile instanceof File && imageFile.size > 0
    if ((hasNewImage || removeImage) && isSyncConfigured() && hasSyncSession) {
      try {
        await synchronize()
        if (hasNewImage) {
          const imageBase64 = await compressProductImage(imageFile as File)
          await tenantAccountRequest(`/api/products/${encodeURIComponent(product.id)}/image`, { method: 'PUT', body: JSON.stringify({ imageBase64 }) })
          const withImage = { ...product, imageUpdatedAt: new Date().toISOString() }
          await db.products.put(withImage); await enqueueSync('Product', product.id, 'UPDATE', withImage); void synchronize().catch(() => undefined)
          showNotice(`${name} salvo no cardápio, com foto`)
          return
        }
        await tenantAccountRequest(`/api/products/${encodeURIComponent(product.id)}/image`, { method: 'DELETE' })
        showNotice(`${name} salvo no cardápio, sem foto`)
        return
      } catch (cause) {
        showNotice(cause instanceof Error ? `${name} salvo, mas a foto falhou: ${cause.message}` : `${name} salvo, mas a foto falhou`)
        return
      }
    }
    showNotice(hasNewImage ? `${name} salvo. Entre na conta online para enviar a foto.` : `${name} salvo no cardápio`)
  }

  async function toggleProduct(product: Product) { const updated = { ...product, active: !product.active, updatedAt: new Date().toISOString() }; await db.products.put(updated); await enqueueSync('Product', product.id, 'UPDATE', updated); showNotice(updated.active ? 'Produto ativado' : 'Produto desativado') }
  const menuCategories = establishment?.appearance?.menuCategories ?? [...new Set(products.map((item) => item.category.trim()).filter(Boolean))]
  async function saveMenuCategories(categories: string[]) {
    if (!establishment) return
    const updated = { ...establishment, appearance: { theme: 'light' as const, contrast: 'standard' as const, brightness: 100, ...establishment.appearance, menuCategories: categories } }
    await db.settings.put(updated); await enqueueSync('Establishment', updated.id, 'UPDATE', updated)
  }
  async function addMenuCategory(name: string) {
    const category = name.trim()
    if (!category) return
    if (menuCategories.some((item) => item.toLocaleLowerCase('pt-BR') === category.toLocaleLowerCase('pt-BR'))) { showNotice(`A categoria ${category} já existe`); return }
    await saveMenuCategories([...menuCategories, category]); showNotice(`Categoria ${category} criada. Cadastre os itens nela.`)
  }
  async function renameMenuCategory(current: string, next: string) {
    const category = next.trim()
    if (!category || category === current) return
    if (menuCategories.some((item) => item !== current && item.toLocaleLowerCase('pt-BR') === category.toLocaleLowerCase('pt-BR'))) { showNotice(`A categoria ${category} já existe`); return }
    for (const product of products.filter((item) => item.category.trim().toLocaleLowerCase('pt-BR') === current.toLocaleLowerCase('pt-BR'))) {
      const updated = { ...product, category, updatedAt: new Date().toISOString() }
      await db.products.put(updated); await enqueueSync('Product', product.id, 'UPDATE', updated)
    }
    await saveMenuCategories(menuCategories.map((item) => item === current ? category : item)); showNotice(`Categoria renomeada para ${category}`)
  }
  async function deleteMenuCategory(category: string) {
    if (products.some((item) => item.category.trim().toLocaleLowerCase('pt-BR') === category.toLocaleLowerCase('pt-BR'))) { showNotice(`A categoria ${category} tem itens. Mova ou desative os itens antes de excluir.`); return }
    await saveMenuCategories(menuCategories.filter((item) => item !== category)); showNotice(`Categoria ${category} excluída`)
  }
  async function moveMenuCategory(category: string, direction: -1 | 1) {
    const index = menuCategories.indexOf(category); const target = index + direction
    if (index < 0 || target < 0 || target >= menuCategories.length) return
    const next = [...menuCategories]; [next[index], next[target]] = [next[target], next[index]]
    await saveMenuCategories(next)
  }
  async function updateComandaItems(items: Order['items']) {
    if (!activeOrder) return
    const updatedOrder = stampOrder({ ...activeOrder, tableId: effectiveTableId(activeOrder), items, totalCents: orderSubtotalCents({ items, discountCents: activeOrder.discountCents }), productionStatus: activeOrder.productionStatus === 'COMPLETED' ? 'RECEIVED' as const : activeOrder.productionStatus, closedAt: undefined })
    const tableTotal = tableComandas.reduce((sum, item) => sum + (item.id === activeOrder.id ? orderSubtotalCents(updatedOrder) : orderSubtotalCents(item)), 0)
    await db.transaction('rw', db.orders, db.venueTables, db.syncQueue, async () => {
      await db.orders.put(updatedOrder)
      await db.venueTables.update(effectiveTableId(activeOrder), { totalCents: tableTotal })
      await enqueueSync('Order', activeOrder.id, 'UPDATE', updatedOrder)
    })
  }
  async function addProduct(product: Product) { if (!activeOrder) return; const found = activeOrder.items.find((item) => item.id === product.id); const items = found ? activeOrder.items.map((item) => item.id === product.id ? { ...item, quantity: item.quantity + 1 } : item) : [...activeOrder.items, { ...product, quantity: 1 }]; await updateComandaItems(items); showNotice(`${product.name} adicionado à comanda de ${comandaLabel(activeOrder)}`) }
  async function changeQuantity(productId: string, delta: number) { if (!activeOrder) return; const items = activeOrder.items.map((item) => item.id === productId ? { ...item, quantity: item.quantity + delta } : item).filter((item) => item.quantity > 0); await updateComandaItems(items) }
  async function updateProduction(order: Order, productionStatus: ProductionStatus) {
    const closedAt = ['COMPLETED', 'CANCELED'].includes(productionStatus) ? new Date().toISOString() : order.closedAt
    const updated = stampOrder({ ...order, productionStatus, status: productionStatus === 'CANCELED' ? 'CANCELED' as const : order.status, closedAt })
    await db.orders.put(updated)
    await enqueueSync('Order', order.id, 'UPDATE', updated)
    if (!hasSyncSession || !navigator.onLine) {
      if (hasSyncSession) setSyncState('offline')
      return
    }
    setSyncState('syncing')
    try {
      await synchronize()
      setSyncState('synced')
    } catch {
      setSyncState('offline')
    }
  }
  async function archiveKitchenOrder(order: Order) {
    const archivedAt = new Date().toISOString()
    const updated = stampOrder({ ...order, closedAt: order.closedAt ?? archivedAt, kanbanHiddenAt: archivedAt })
    await db.orders.put(updated)
    await enqueueSync('Order', order.id, 'UPDATE', updated)
    if (!hasSyncSession || !navigator.onLine) {
      if (hasSyncSession) setSyncState('offline')
      return
    }
    setSyncState('syncing')
    try {
      await synchronize()
      setSyncState('synced')
      showNotice('Pedido arquivado no histórico.')
    } catch {
      setSyncState('offline')
    }
  }
  async function closeOrder(paymentInput: { method: PaymentMethod; receivedCents?: number; serviceChargeRate?: number; couponId?: string; discountCents?: number; loyaltyPhone?: string; loyaltyPointsUsed?: number }) {
    if (!activeOrder) return
    const tableId = effectiveTableId(activeOrder)
    const rate = paymentInput.serviceChargeRate ?? 0
    const checkoutLines = toOrderLines(activeOrder.items)
    const subtotalCents = calculateCheckout({ lines: checkoutLines, discountCents: 0, serviceChargeRate: 0 }).subtotalCents
    const discountCents = Math.min(subtotalCents, Math.max(0, paymentInput.discountCents ?? activeOrder.discountCents))
    const amountCents = calculateCheckout({ lines: checkoutLines, discountCents, serviceChargeRate: rate }).totalCents
    const payment: Payment = {
      id: makeId('payment'),
      orderId: activeOrder.id,
      method: paymentInput.method,
      amountCents,
      receivedCents: paymentInput.receivedCents,
      changeCents: paymentInput.receivedCents === undefined ? 0 : paymentInput.receivedCents - amountCents,
      createdAt: new Date().toISOString(),
    }
    const paidOrder = stampOrder({ ...activeOrder, tableId, discountCents, status: 'PAID' as const, productionStatus: 'COMPLETED' as const, closedAt: payment.createdAt, totalCents: amountCents, serviceChargeRate: rate, paymentMethod: payment.method })
    const table = tables.find((item) => item.id === tableId)
    const remaining = tableComandas.filter((item) => item.id !== activeOrder.id)
    const remainingTotal = remaining.reduce((sum, item) => sum + orderSubtotalCents(item), 0)
    // A mesa só encerra o atendimento quando a última comanda é paga.
    const nextTable = table ? (remaining.length
      ? { ...table, status: 'OCCUPIED' as const, totalCents: remainingTotal, openedAt: table.openedAt ?? remaining.map((item) => item.openedAt).sort()[0] }
      : { ...table, status: 'CLOSED' as const, totalCents: 0, attendantName: undefined, openedAt: undefined }) : undefined
    const saved = await db.transaction('rw', [db.orders, db.payments, db.venueTables, db.syncQueue], async () => {
      const current = await db.orders.get(activeOrder.id)
      if (current?.status !== 'OPEN' || current.updatedAt !== activeOrder.updatedAt) return false
      await db.payments.add(payment)
      await db.orders.put(paidOrder)
      if (nextTable) await db.venueTables.put(nextTable)
      await enqueueSync('Payment', payment.id, 'CREATE', payment, payment.id)
      await enqueueSync('Order', activeOrder.id, 'UPDATE', paidOrder, payment.id)
      if (nextTable) await enqueueSync('VenueTable', nextTable.id, 'UPDATE', nextTable, payment.id)
      return true
    })
    if (!saved) {
      showNotice('Comanda alterada. Confira o pagamento antes de fechar.')
      return
    }
    if (establishment?.appearance) {
      let appearance = { ...establishment.appearance }
      if (paymentInput.couponId && appearance.customerCoupons) {
        appearance = { ...appearance, customerCoupons: registerCouponUse(appearance.customerCoupons, paymentInput.couponId) }
      }
      if (paymentInput.loyaltyPhone && normalizePhone(paymentInput.loyaltyPhone).length >= 10) {
        let accounts = appearance.loyaltyAccounts ?? []
        if (paymentInput.loyaltyPointsUsed) accounts = applyRedemption(accounts, paymentInput.loyaltyPhone, paymentInput.loyaltyPointsUsed)
        accounts = earnPoints(accounts, paymentInput.loyaltyPhone, activeOrder.attendantName, activeOrder.id, amountCents).accounts
        appearance = { ...appearance, loyaltyAccounts: accounts }
      }
      if (appearance.inventoryItems?.length) {
        const result = applySaleToInventory(appearance.inventoryItems, appearance.productRecipes ?? [], activeOrder.items, appearance.inventoryProcessedOrderIds ?? [], activeOrder.id)
        appearance = { ...appearance, inventoryItems: result.items, inventoryProcessedOrderIds: result.processedOrderIds }
        if (result.lowStock.length) showNotice(`Estoque baixo: ${result.lowStock.map((item) => item.name).join(', ')}`)
      }
      const updatedEstablishment = { ...establishment, appearance }
      await db.settings.put(updatedEstablishment)
      await enqueueSync('Establishment', updatedEstablishment.id, 'UPDATE', updatedEstablishment)
    }
    if (hasSyncSession && navigator.onLine) {
      setSyncState('syncing')
      try {
        await synchronize()
        setSyncState('synced')
      } catch {
        setSyncState('offline')
      }
    }
    setCheckoutOpen(false)
    if (remaining.length) {
      setSelectedOrderId(remaining[0].id)
      showNotice(`Comanda de ${comandaLabel(activeOrder)} paga. ${table?.name ?? 'Mesa'} segue em atendimento com ${remaining.length} comanda(s).`)
    } else {
      setSelectedTableId(undefined)
      setSelectedOrderId(undefined)
      showNotice(isQrOrder(activeOrder)
        ? `Pagamento registrado. Atendimento da ${table?.name ?? 'mesa'} encerrado; a avaliação aparece no celular do cliente.`
        : `Pagamento registrado. Atendimento da ${table?.name ?? 'mesa'} encerrado.`)
    }
  }
  async function login(email: string, password: string) {
    if (isSyncConfigured()) {
      if (!navigator.onLine) return 'Você está offline. Reconecte-se para acessar sua conta.'
      try {
        const result = await authenticateTenant(email, password)
        if ('passwordChangeRequired' in result) {
          setPasswordChangeChallenge(result)
          return 'PASSWORD_CHANGE_REQUIRED'
        }
        if ('mfaRequired' in result) {
          setTenantMfaChallenge(result)
          return 'MFA_REQUIRED'
        }
        const user: AdminUser = { ...result.user, passwordHash: '' }
        setAccountProfile(undefined)
        setNotifications([])
        setNotificationError('')
        localStorage.setItem(authUserKey, JSON.stringify({ id: user.id, establishmentId: user.establishmentId, name: user.name, email: user.email, role: user.role, createdAt: user.createdAt }))
        if (result.databaseSwitched) {
          window.location.reload()
          return true
        }
        await db.users.put(user)
        setSubscriptionRestricted(!result.subscriptionActive)
        if (!result.subscriptionActive) {
          setAuthenticatedUser(user)
          setView('profile')
          setSyncState('offline')
          return true
        }
        await synchronize()
        setHasSyncSession(true)
        setAuthenticatedUser(user)
        return true
      } catch (cause) {
        return cause instanceof Error ? cause.message : false
      }
    }
    const user = users.find((candidate) => candidate.email.toLowerCase() === email.toLowerCase())
    if (!user || user.passwordHash !== await hashPassword(password)) return false
    localStorage.setItem(authUserKey, JSON.stringify({ id: user.id, establishmentId: user.establishmentId, name: user.name, email: user.email, role: user.role, createdAt: user.createdAt }))
    setAuthenticatedUser(user)
    return true
  }
  async function saveSettings(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const entries = Array.from(new FormData(event.currentTarget).entries()).map(([key, value]) => [key, String(value)] as [string, string])
    await attemptSaveSettings(entries, false)
  }
  async function attemptSaveSettings(entries: Array<[string, string]>, pixPasswordConfirmed: boolean) {
    if (!establishment) return
    const data = new FormData()
    for (const [key, value] of entries) data.append(key, value)
    const pixKeyRaw = String(data.get('pixKey') ?? '').trim()
    const pixKey = pixKeyRaw ? normalizePixKey(pixKeyRaw) : undefined
    if (pixKeyRaw && !pixKey) { showNotice('Chave Pix inválida. Use CPF, CNPJ, e-mail, telefone com DDD ou chave aleatória.'); return }
    const employeeNames = data.getAll('employeeName').map((value) => String(value).trim())
    const employeeRoles = data.getAll('employeeRole').map((value) => String(value).trim())
    const savedEmployees: Employee[] = employeeNames.flatMap((name, index) => name ? [{ id: establishment.appearance?.employees?.find((employee) => employee.name.toLowerCase() === name.toLowerCase())?.id ?? makeId('employee'), name, role: employeeRoles[index] || undefined, active: true }] : [])
    const appearance: AppearanceSettings = { theme: String(data.get('theme')) as AppearanceSettings['theme'], contrast: String(data.get('contrast')) as AppearanceSettings['contrast'], brightness: Math.min(100, Math.max(50, Number(data.get('brightness')) || 100)), pixKey: pixKey ?? undefined, pixReceiverName: String(data.get('pixReceiverName') ?? '').trim() || undefined, pixCity: String(data.get('pixCity') ?? '').trim() || undefined, employees: data.has('employeeSection') ? savedEmployees : establishment.appearance?.employees, menuCategories: establishment.appearance?.menuCategories, logoUpdatedAt: establishment.appearance?.logoUpdatedAt, customerCoupons: establishment.appearance?.customerCoupons, loyaltyAccounts: establishment.appearance?.loyaltyAccounts, inventoryItems: establishment.appearance?.inventoryItems, productRecipes: establishment.appearance?.productRecipes, inventoryProcessedOrderIds: establishment.appearance?.inventoryProcessedOrderIds }
    const currentPix = establishment.appearance
    const pixChanged = (appearance.pixKey ?? '') !== (currentPix?.pixKey ?? '') || (appearance.pixReceiverName ?? '') !== (currentPix?.pixReceiverName ?? '') || (appearance.pixCity ?? '') !== (currentPix?.pixCity ?? '')
    if (pixChanged && !pixPasswordConfirmed) { setPixPasswordError(''); setPixPasswordPrompt(entries); return }
    const startupSoundEnabled = data.get('startupSound') === 'on'
    localStorage.setItem('brubar-startup-sound', startupSoundEnabled ? 'on' : 'off')
    document.documentElement.dataset.brubarTheme = appearance.theme
    document.documentElement.dataset.brubarContrast = appearance.contrast
    document.documentElement.style.setProperty('--brubar-brightness', String(appearance.brightness / 100))
    const ratePercent = Number(String(data.get('serviceChargeRate') ?? '').replace(',', '.'))
    if (!Number.isFinite(ratePercent) || ratePercent < 0 || ratePercent > 100) { showNotice('Taxa de serviço inválida. Use um valor entre 0% e 100%.'); return }
    const updated = { ...establishment, name: String(data.get('name') ?? '').trim(), phone: String(data.get('phone') ?? '').trim(), address: String(data.get('address') ?? '').trim() || undefined, serviceChargeRate: ratePercent / 100, appearance }
    await db.settings.put(updated)
    await enqueueSync('Establishment', updated.id, 'UPDATE', updated)
    // A taxa nova vale para as comandas abertas e para as próximas; comandas pagas não mudam.
    const openComandas = checkoutOrders.filter((order) => order.serviceChargeRate !== updated.serviceChargeRate)
    for (const order of openComandas) {
      const changed = stampOrder({ ...order, serviceChargeRate: updated.serviceChargeRate })
      await db.orders.put(changed)
      await enqueueSync('Order', order.id, 'UPDATE', changed)
    }
    const operationalDays = Number(data.get('operationalRetention'))
    const policy: RetentionPolicy = {
      establishmentId: 'establishment',
      operationalDays: normalizeRetentionPolicy({ operationalDays, archiveDays: Number(data.get('archiveRetention')), financialDays: Number(data.get('financialRetention')) }).operationalDays,
      archiveDays: normalizeRetentionPolicy({ operationalDays, archiveDays: Number(data.get('archiveRetention')), financialDays: Number(data.get('financialRetention')) }).archiveDays,
      financialDays: normalizeRetentionPolicy({ operationalDays, archiveDays: Number(data.get('archiveRetention')), financialDays: Number(data.get('financialRetention')) }).financialDays,
      updatedAt: new Date().toISOString(),
    }
    await db.retentionPolicies.put(policy)
    await enqueueSync('RetentionPolicy', policy.establishmentId, 'UPDATE', policy)
    showNotice(openComandas.length ? `Configurações salvas. Taxa de ${ratePercent.toLocaleString(getLocale())}% aplicada a ${openComandas.length} comanda(s) aberta(s).` : 'Configurações e retenção salvas')
  }
  async function confirmPixPassword(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!pixPasswordPrompt || pixPasswordBusy) return
    const password = String(new FormData(event.currentTarget).get('accountPassword') ?? '')
    if (!password) { setPixPasswordError('Digite a senha da conta para continuar.'); return }
    if (supportMode) { setPixPasswordError('Os dados Pix não podem ser alterados em sessão de suporte.'); return }
    setPixPasswordBusy(true); setPixPasswordError('')
    try {
      const pending = new Map(pixPasswordPrompt)
      const pixKeyRaw = String(pending.get('pixKey') ?? '').trim()
      if (isSyncConfigured() && hasSyncSession) {
        const result = await tenantAccountRequest<{ pixChangeToken: string }>('/api/auth/verify-password', { method: 'POST', body: JSON.stringify({ password, pixKey: pixKeyRaw ? normalizePixKey(pixKeyRaw) ?? undefined : undefined, pixReceiverName: String(pending.get('pixReceiverName') ?? '').trim() || undefined, pixCity: String(pending.get('pixCity') ?? '').trim() || undefined }) })
        sessionStorage.setItem('brubar-pix-change-token', result.pixChangeToken)
      } else {
        const localUser = authenticatedUser ? await db.users.get(authenticatedUser.id) : undefined
        if (!localUser?.passwordHash || localUser.passwordHash !== await hashPassword(password)) throw new Error('Senha incorreta. A chave Pix não foi alterada.')
      }
      const entries = pixPasswordPrompt
      setPixPasswordPrompt(null)
      await attemptSaveSettings(entries, true)
      if (isSyncConfigured() && hasSyncSession) void synchronize().catch(() => undefined)
    } catch (cause) {
      setPixPasswordError(cause instanceof Error ? cause.message : 'Não foi possível confirmar a senha.')
    } finally { setPixPasswordBusy(false) }
  }
  async function resolveLocalConflicts() {
    const conflicts = await db.syncConflicts.filter((item) => !item.resolvedAt).toArray()
    await db.transaction('rw', db.syncConflicts, db.syncQueue, async () => {
      for (const conflict of conflicts) {
        await db.syncConflicts.update(conflict.id, { resolvedAt: new Date().toISOString() })
        const pending = await db.syncQueue.where('entityId').equals(conflict.entityId).filter((item) => !item.syncedAt).first()
        if (pending) await db.syncQueue.update(pending.id, { status: 'PENDING', httpStatus: undefined, nextRetryAt: undefined, lastError: 'Conflito encerrado mantendo a operação local.' })
      }
    })
    showNotice(conflicts.length ? 'Conflitos encerrados mantendo os dados locais.' : 'Não há conflitos para resolver.')
  }

  async function clearAppCache() { const cacheKeys = await caches.keys(); await Promise.all(cacheKeys.map((key) => caches.delete(key))); if ('serviceWorker' in navigator) { const registrations = await navigator.serviceWorker.getRegistrations(); await Promise.all(registrations.map((registration) => registration.update())) } showNotice('Cache do app limpo. Seus dados foram preservados.') }
  async function retryPendingSync() {
    const items = (await db.syncQueue.toArray()).filter((item) => !item.syncedAt)
    await db.syncQueue.bulkPut(items.map((item) => ({ ...item, status: 'PENDING' as const, httpStatus: undefined, nextRetryAt: undefined, lastError: undefined })))
    setSyncState('syncing')
    try { await synchronize(); setSyncState('synced'); showNotice('Operações pendentes reprocessadas.') } catch { setSyncState('offline'); showNotice('Ainda não foi possível sincronizar. Operações preservadas.') }
  }
  async function resetLocalData() { if (!window.confirm('Isso apagará mesas, produtos, pedidos, pagamentos e configurações deste dispositivo. Continuar?')) return; await db.delete(); localStorage.clear(); if ('serviceWorker' in navigator) { const registrations = await navigator.serviceWorker.getRegistrations(); await Promise.all(registrations.map((registration) => registration.unregister())) } window.location.reload() }

  async function confirmPasswordChange(password: string) {
    if (!passwordChangeChallenge) return 'Sessão de troca de senha inválida. Entre novamente com a senha temporária.'
    try {
      await changeTemporaryPassword(passwordChangeChallenge.passwordChangeToken, password)
      setPasswordChangeChallenge(undefined)
      return true
    } catch (cause) {
      return cause instanceof Error ? cause.message : 'Falha ao redefinir a senha.'
    }
  }

  async function confirmMfa(code: string) {
    if (!tenantMfaChallenge) return 'Desafio MFA inválido.'
    try {
      const result = await confirmTenantMfa(tenantMfaChallenge.mfaToken, code, tenantMfaChallenge.mfaSetupRequired, tenantMfaChallenge.mfaSecret)
      const existing = await db.users.get(result.user.id)
      const user: AdminUser = existing ? { ...existing, name: result.user.name, email: result.user.email } : { ...result.user, passwordHash: '' }
      await db.users.put(user)
      localStorage.setItem(authUserKey, JSON.stringify({ id: user.id, establishmentId: user.establishmentId, name: user.name, email: user.email, role: user.role, createdAt: user.createdAt }))
      if (result.databaseSwitched) {
        window.location.reload()
        return true
      }
      setAuthenticatedUser(user)
      setTenantMfaChallenge(undefined)
      setHasSyncSession(true)
      if (!result.subscriptionActive) { setSubscriptionRestricted(true); setView('profile') }
      await synchronize()
      return true
    } catch (cause) {
      return cause instanceof Error ? cause.message : 'Falha ao validar MFA.'
    }
  }

  const profileAvailable = !supportMode
  const unreadNotifications = notifications.filter((notification) => !notification.readAt).length
  if (!establishment) {
    if (!isSyncConfigured()) return <SetupScreen onSubmit={finishSetup} />
    return <LoginScreen onLogin={login} allowWorkspaceReset={false} mfaChallenge={tenantMfaChallenge} onConfirmMfa={confirmMfa} passwordChangeChallenge={passwordChangeChallenge} onConfirmPasswordChange={confirmPasswordChange} onResetWorkspace={async () => { await db.delete(); localStorage.clear(); window.location.reload() }} />
  }
  if (!authenticatedUser) return <LoginScreen onLogin={login} allowWorkspaceReset={!isSyncConfigured()} mfaChallenge={tenantMfaChallenge} onConfirmMfa={confirmMfa} passwordChangeChallenge={passwordChangeChallenge} onConfirmPasswordChange={confirmPasswordChange} onResetWorkspace={async () => { await db.delete(); localStorage.clear(); const cacheKeys = await caches.keys(); await Promise.all(cacheKeys.map((key) => caches.delete(key))); window.location.reload() }} />
  const activeProducts = products.filter((product) => product.active)
  const cachedEntitlements = getCachedEntitlements()
  const kitchenAvailable = accountProfile?.tenant.plan
    ? accountProfile.tenant.plan.features.some((feature) => feature.key === 'kitchen' && feature.status === 'AVAILABLE')
    : cachedEntitlements?.features.kitchen === 'AVAILABLE'
      || ['Pro', 'Premium'].includes(accountProfile?.tenant.planName ?? '')
  const historyAvailable = accountProfile?.entitlements.features.sales_reports === 'AVAILABLE'
    || cachedEntitlements?.features.sales_reports === 'AVAILABLE'
    || accountProfile?.tenant.planName === 'Pro'
    || accountProfile?.tenant.planName === 'Premium'
  const advancedReportsAvailable = accountProfile?.entitlements.features.advanced_reports === 'AVAILABLE'
    || cachedEntitlements?.features.advanced_reports === 'AVAILABLE'
    || accountProfile?.tenant.planName === 'Premium'
  const couponsAvailable = accountProfile?.entitlements.features.coupons === 'AVAILABLE'
    || cachedEntitlements?.features.coupons === 'AVAILABLE'
    || accountProfile?.tenant.planName === 'Premium'
  const loyaltyAvailable = accountProfile?.entitlements.features.loyalty === 'AVAILABLE' || cachedEntitlements?.features.loyalty === 'AVAILABLE' || accountProfile?.tenant.planName === 'Premium'
  const teamAvailable = accountProfile?.entitlements.features.team_permissions === 'AVAILABLE'
    || cachedEntitlements?.features.team_permissions === 'AVAILABLE'
    || accountProfile?.tenant.planName === 'Pro'
    || accountProfile?.tenant.planName === 'Premium'
  // Brubar Equipe: feature FUTURE/desligada por padrão. Sem status conhecido
  // dos entitlements, assume FUTURE; a tela bloqueia (upgrade/em breve), sem
  // requisição, até o backend e a homologação liberarem. Liberada (Premium +
  // AVAILABLE), a própria tela sonda a sessão e carrega /api/equipe/*. 
  const equipePlanName = accountProfile?.tenant.planName ?? null
  const equipeFeatureStatus = accountProfile?.entitlements.features.brubar_equipe
    ?? cachedEntitlements?.features.brubar_equipe
    ?? accountProfile?.tenant.plan?.features.find((feature) => feature.key === 'brubar_equipe')?.status
    ?? 'FUTURE'
  const equipeAccess = resolveEquipeAccess(equipePlanName, equipeFeatureStatus)
  const equipeBadge = equipeAccess === 'upgrade' ? 'Premium' : equipeAccess === 'em_breve' ? 'Em breve' : equipeAccess === 'indisponivel' ? 'Indisponível' : null
  const employees = (establishment.appearance?.employees ?? []).filter((employee) => employee.active)
  return <div className={`app-shell theme-${establishment.appearance?.theme ?? 'light'} contrast-${establishment.appearance?.contrast ?? 'standard'}`} style={{ '--ui-brightness': `${Math.min(100, Math.max(50, establishment.appearance?.brightness ?? 100)) / 100}` } as CSSProperties}>
    <Sidebar view={view} setView={setView} establishment={establishment} user={authenticatedUser} activeOrders={activeOrders.length} supportAvailable={isSyncConfigured() && hasSyncSession && !supportMode} profileAvailable={profileAvailable} kitchenAvailable={kitchenAvailable} historyAvailable={historyAvailable} equipeBadge={equipeBadge} onLockedFeature={(feature) => setUpgradeFeatureModal({ feature, name: featureLabels[feature] ?? feature })} restricted={subscriptionRestricted} onLogout={() => { logoutTenant(); localStorage.removeItem(authUserKey); setAuthenticatedUser(undefined); setHasSyncSession(false); setSubscriptionRestricted(false); setView('tables') }} />
    <main className="main-content">
      <header className="topbar"><div><p className="eyebrow">OPERAÇÃO DE HOJE</p><h1>{view === 'tables' ? 'Mesas' : view === 'orders' ? 'Pedidos' : view === 'menu' ? 'Cardápio' : view === 'kitchen' ? 'Cozinha' : view === 'history' ? 'Histórico' : view === 'equipe' ? 'Equipe' : view === 'support' ? 'Suporte' : view === 'profile' ? 'Minha assinatura' : 'Configurações'}</h1></div><div className="top-actions"><div className={`connection sync-${syncState}`}><span>{syncState === 'syncing' ? 'Sincronizando...' : syncState === 'synced' ? 'Sincronizado' : <><WifiOff size={15} /> {isSyncConfigured() ? 'Offline' : 'Local'} <span>•</span> Dados locais</>}</span>{pendingSyncCount > 0 && <strong className="sync-pending-count">{pendingSyncCount} pendente(s)</strong>}{blockedSyncCount > 0 && <strong className="sync-pending-count sync-blocked">{blockedSyncCount} bloqueada(s)</strong>}{conflictCount > 0 && <button type="button" className="sync-pending-count sync-conflict sync-recovery-button" onClick={() => void resolveLocalConflicts()}>{conflictCount} conflito(s) · manter local</button>}</div>
        {profileAvailable && <div className="notification-control">
          <button type="button" className="notification-trigger" aria-label={`Notificações${unreadNotifications ? `: ${unreadNotifications} não lidas` : ''}`} aria-expanded={notificationPanelOpen} onClick={toggleNotificationPanel}><Bell size={19} />{unreadNotifications > 0 && <span className="notification-count">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>}</button>
          {notificationPanelOpen && <section className="notification-panel" aria-label="Central de notificações">
            <header><div><strong>Notificações</strong><span>{unreadNotifications} não lida(s)</span></div>{notifications.length > 0 && <button type="button" onClick={() => void clearNotifications()}>Limpar todas</button>}</header>
            {notificationError && <p className="notification-error" role="alert">{notificationError}</p>}
            {!notifications.length && !notificationError && <p className="notification-empty">Você não tem notificações.</p>}
            <div className="notification-list">{notifications.map((notification) => <article className={!notification.readAt ? 'is-unread' : ''} key={notification.id}>
              <div><strong>{notification.title}</strong><time>{new Date(notification.createdAt).toLocaleString(getLocale())}</time></div>
              <p>{notification.message}</p>
              {!notification.readAt && <button type="button" onClick={() => void markNotificationRead(notification)}>Marcar como lida</button>}
            </article>)}</div>
          </section>}
        </div>}
        <EstablishmentAvatar className="mini-avatar" establishment={establishment} fallback={authenticatedUser.name.slice(0, 1).toUpperCase()} /></div></header>
      {accountProfile?.tenant.billingAlertMessage && <section className="billing-alert-banner" role="alert"><div><strong>Aviso de cobrança</strong><span>{accountProfile.tenant.billingAlertMessage}</span></div><small>Enviado em {accountProfile.tenant.billingAlertCreatedAt ? new Date(accountProfile.tenant.billingAlertCreatedAt).toLocaleString(getLocale()) : 'data não informada'} · Para dúvidas, fale com o Brubar.</small></section>}
      {view === 'tables' && <TablesView tables={tables} activeOrders={activeOrders} orders={orders} checkoutOrders={checkoutOrders} clock={clock} onNew={() => setTableFormOpen(true)} onOpen={openTable} onQr={setQrTable} />}
      {view === 'orders' && <OrdersView orders={orders} tables={tables} payments={payments} onOpen={openTable} />}
      {view === 'menu' && <MenuView products={products} categories={menuCategories} query={query} onQuery={setQuery} onNew={(category) => { setEditingProduct(undefined); setNewProductCategory(category); setProductFormOpen(true) }} onEdit={(product) => { setEditingProduct(product); setProductFormOpen(true) }} onToggle={toggleProduct} onAddCategory={(name) => void addMenuCategory(name)} onRenameCategory={(current, next) => void renameMenuCategory(current, next)} onDeleteCategory={(category) => void deleteMenuCategory(category)} onMoveCategory={(category, direction) => void moveMenuCategory(category, direction)} />}
      {kitchenAvailable && view === 'kitchen' && <KitchenView orders={activeOrders} tables={tables} onStatus={updateProduction} onArchive={archiveKitchenOrder} />}
      {historyAvailable && view === 'history' && <HistoryView establishment={establishment} orders={orders} tables={tables} payments={payments} advancedReportsAvailable={advancedReportsAvailable} onLockedFeature={() => setUpgradeFeatureModal({ feature: 'advanced_reports', name: featureLabels.advanced_reports ?? 'Relatórios avançados' })} />}
      {view === 'equipe' && <EquipeApp planName={equipePlanName} featureStatus={equipeFeatureStatus} tenantSlug={localStorage.getItem('brubar-public-slug') ?? undefined} hostCsrfToken={getTenantCsrfToken} onUpgrade={() => setView('profile')} />}
      {view === 'support' && <SupportTickets />}
      {view === 'profile' && profileAvailable && <SubscriptionProfile profile={accountProfile} busy={profileBusy} error={notificationError} onPlanChange={(planName) => void requestPlanUpgrade(planName)} onCancel={(reason) => void requestCancellation(reason)} />}
      {view === 'settings' && <SettingsViewBase key={JSON.stringify(establishment.appearance)} products={products} establishment={establishment} teamAvailable={teamAvailable} onSubmit={saveSettings} onClearCache={() => void clearAppCache()} onResetData={() => void resetLocalData()} onRetrySync={() => void retryPendingSync()} />}
    </main>
    {activeOrder && selectedTable && view === 'tables' && <OrderDrawer table={selectedTable} comandas={tableComandas} activeOrder={activeOrder} employees={employees} teamAvailable={teamAvailable} onAssignServer={(name) => void assignServer(name)} products={activeProducts} totalCents={totals?.totalCents ?? 0} clock={clock} onSelectOrder={setSelectedOrderId} onNewSalon={() => void newSalonComanda()} onQr={() => setQrTable(selectedTable)} onQuery={setQuery} query={query} onAdd={addProduct} onQuantity={changeQuantity} onClose={() => { setSelectedTableId(undefined); setSelectedOrderId(undefined) }} onCheckout={() => setCheckoutOpen(true)} />}
    {tableFormOpen && <TableModal onClose={() => setTableFormOpen(false)} onSubmit={addTable} />}
    {productFormOpen && <ProductModal product={editingProduct} categories={menuCategories} defaultCategory={newProductCategory} onClose={() => { setProductFormOpen(false); setEditingProduct(undefined); setNewProductCategory(undefined) }} onSubmit={saveProduct} />}
    {checkoutOpen && activeOrder && <CheckoutModal order={activeOrder} establishment={establishment} couponsAvailable={couponsAvailable} loyaltyAvailable={loyaltyAvailable} tableName={selectedTable?.name} totalCents={totals?.totalCents ?? 0} onClose={() => setCheckoutOpen(false)} onConfirm={(payment) => void closeOrder(payment)} />}
    {qrTable && <TableQrModal table={tables.find((item) => item.id === qrTable.id) ?? qrTable} comandas={checkoutOrders.filter((order) => effectiveTableId(order) === qrTable.id)} clock={clock} onClose={() => setQrTable(undefined)} />}
    {upgradeFeatureModal && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setUpgradeFeatureModal(undefined) }}>
      <section className="feature-entitlement-modal" role="dialog" aria-modal="true" aria-labelledby="feature-entitlement-title">
        <button className="icon-button feature-modal-close" type="button" onClick={() => setUpgradeFeatureModal(undefined)} aria-label="Fechar"><X size={18} /></button>
        <span className="feature-modal-icon"><Crown size={22} /></span>
        <p className="eyebrow">FUNCIONALIDADE PREMIUM</p>
        <h2 id="feature-entitlement-title">{upgradeFeatureModal.name}</h2>
        <p>Este recurso não está disponível no plano contratado. Solicite um upgrade para continuar. O acesso só será liberado após aprovação do Brubar.</p>
        <div className="feature-modal-actions"><button type="button" className="secondary-action" onClick={() => setUpgradeFeatureModal(undefined)}>Agora não</button><button type="button" className="confirm-button" onClick={() => { setUpgradeFeatureModal(undefined); setView('profile') }}>Ver planos e solicitar upgrade</button></div>
      </section>
    </div>}
    {pixPasswordPrompt && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !pixPasswordBusy) setPixPasswordPrompt(null) }}>
      <section className="small-modal pix-password-modal" role="dialog" aria-modal="true" aria-labelledby="pix-password-title">
        <div className="modal-header"><div><p className="eyebrow">SEGURANÇA DO RECEBIMENTO</p><h2 id="pix-password-title">Confirmar alteração do Pix</h2></div><button className="icon-button" type="button" onClick={() => setPixPasswordPrompt(null)} disabled={pixPasswordBusy} aria-label="Cancelar"><X size={19} /></button></div>
        <form className="table-form" onSubmit={(event) => void confirmPixPassword(event)}>
          <p className="pix-password-text">Você alterou os dados de recebimento por Pix. Digite a senha de login da conta para salvar. Sem a senha, a chave atual continua valendo.</p>
          <label>Senha da conta<input name="accountPassword" type="password" autoComplete="current-password" autoFocus required /></label>
          {pixPasswordError && <p className="login-error" role="alert">{pixPasswordError}</p>}
          <button className="confirm-button" type="submit" disabled={pixPasswordBusy}>{pixPasswordBusy ? 'Conferindo senha...' : 'Confirmar e salvar alterações'}</button>
          <button className="secondary-action" type="button" onClick={() => setPixPasswordPrompt(null)} disabled={pixPasswordBusy}>Cancelar</button>
        </form>
      </section>
    </div>}
    {notice && <div className="toast"><Check size={17} /> {notice}</div>}
  </div>
}

const SettingsViewBase = SettingsView

function Sidebar({ view, setView, establishment, user, activeOrders, supportAvailable, profileAvailable, kitchenAvailable, historyAvailable, equipeBadge, onLockedFeature, restricted, onLogout }: { view: View; setView: (view: View) => void; establishment: Establishment; user: AdminUser; activeOrders: number; supportAvailable: boolean; profileAvailable: boolean; kitchenAvailable: boolean; historyAvailable: boolean; equipeBadge: string | null; onLockedFeature: (feature: string) => void; restricted: boolean; onLogout: () => void }) {
  const item = (target: View, label: string, icon: ReactNode, count?: number) => <button className={`nav-item ${view === target ? 'active' : ''}`} onClick={() => setView(target)}>{icon} {label}{count ? <span className="nav-count">{count}</span> : null}</button>
  return <aside className="sidebar">
    <div className="brand"><span className="brand-mark">B</span><span>BRU<span>BAR!</span></span></div>
    <div className="shift-status"><span className="live-dot" /> Turno aberto<strong>{establishment.name}</strong></div>
    <nav className="main-nav" aria-label="Navegação principal">
      {!restricted && <>
        {item('tables', 'Mesas', <LayoutGrid size={19} />, activeOrders)}
        {item('orders', 'Pedidos', <ReceiptText size={19} />, activeOrders)}
        {item('menu', 'Cardápio', <ShoppingBag size={19} />)}
        {kitchenAvailable
          ? item('kitchen', 'Cozinha', <Bell size={19} />)
          : <button className="nav-item nav-item-premium" type="button" onClick={() => onLockedFeature('kitchen')}><Bell size={19} /> Cozinha <span className="premium-lock">Premium</span></button>}
        {historyAvailable
          ? item('history', 'Histórico', <History size={19} />)
          : <button className="nav-item nav-item-premium" type="button" onClick={() => onLockedFeature('sales_reports')}><History size={19} /> Histórico <span className="premium-lock">Plano</span></button>}
        <button className={`nav-item ${view === 'equipe' ? 'active' : ''} ${equipeBadge ? 'nav-item-premium' : ''}`} type="button" onClick={() => setView('equipe')}><Users size={19} /> Equipe{equipeBadge ? <span className="premium-lock">{equipeBadge}</span> : null}</button>
      </>}
      {restricted && historyAvailable && item('history', 'Histórico', <History size={19} />)}
      {supportAvailable && item('support', 'Suporte', <MessageCircle size={19} />)}
    </nav>
    <div className="sidebar-footer">
      {profileAvailable && item('profile', 'Minha assinatura', <UserRound size={19} />)}
      {!restricted && <button className={`nav-item ${view === 'settings' ? 'active' : ''}`} onClick={() => setView('settings')}><Settings2 size={19} /> Configurações</button>}
      <button className="nav-item logout-button" onClick={onLogout}><ChevronLeft size={17} /> Sair</button>
      <div className="profile"><EstablishmentAvatar className="avatar" establishment={establishment} fallback={user.name.slice(0, 1).toUpperCase()} /><div><strong>{user.name}</strong><span>{establishment.name}</span></div></div>
    </div>
  </aside>
}

function TablesView({ tables, activeOrders, orders, checkoutOrders, clock, onNew, onOpen, onQr }: { tables: VenueTable[]; activeOrders: Order[]; orders: Order[]; checkoutOrders: Order[]; clock: number; onNew: () => void; onOpen: (table: VenueTable) => void; onQr: (table: VenueTable) => void }) {
  const today = localDateKey(new Date())
  const todayOrders = orders.filter((order) => isSaleHistoryOrder(order) && localDateKey(historyDate(order)) === today)
  const sales = todayOrders.reduce((sum, order) => sum + (order.totalCents ?? 0), 0)
  return <>
    <section className="summary-row">
      <div><span>Visão do salão</span><strong>{activeOrders.length} pedido(s) ativos ou recentes · {tables.length} mesas</strong></div>
      <div className="summary-numbers">
        <div><span>Faturamento bruto hoje</span><strong>{formatCurrency(sales)}</strong></div>
        <div><span>Pedidos em andamento</span><strong>{activeOrders.filter((order) => !['COMPLETED', 'CANCELED'].includes(order.productionStatus)).length}</strong></div>
        <div><span>Ticket médio hoje</span><strong>{formatCurrency(todayOrders.length ? Math.round(sales / todayOrders.length) : 0)}</strong></div>
      </div>
      <button className="primary-button" onClick={onNew}><Plus size={18} /> Nova mesa</button>
    </section>
    <div className="content-heading">
      <div><h2>Mapa de mesas</h2><p>{tables.length ? 'Cada mesa tem seu QR de atendimento. Toque para abrir as comandas.' : 'Cadastre sua primeira mesa para começar. O QR dela é criado junto.'}</p></div>
      <div className="legend"><span><i className="legend-dot free" /> Livre</span><span><i className="legend-dot occupied" /> Em atendimento</span><span><i className="legend-dot waiting" /> Conta</span></div>
    </div>
    <section className="table-grid">
      {tables.map((table) => {
        const comandas = checkoutOrders.filter((order) => effectiveTableId(order) === table.id)
        const visibleCount = comandas.filter((order) => order.items.length > 0).length || comandas.length
        const total = comandas.reduce((sum, order) => sum + orderSubtotalCents(order), 0)
        const inService = comandas.length > 0
        return <article key={table.id} className={`table-card ${inService ? 'occupied' : table.status.toLowerCase()}`}>
          <button type="button" className="table-card-main" onClick={() => onOpen(table)} aria-label={`Abrir ${table.name}`}>
            <span className="table-card-top"><span className="table-sector">{table.sector}</span><span className="table-icon"><Coffee size={18} /></span></span>
            <strong>{table.name}</strong>
            <span className="table-total">{inService ? formatCurrency(total) : statusLabel[table.status === 'CLOSED' ? 'FREE' : table.status]}</span>
            {inService
              ? <span className="table-meta"><span><Clock3 size={12} /> desde {formatTime(table.openedAt ?? comandas.map((order) => order.openedAt).sort()[0])} · {elapsedLabel(table.openedAt ?? comandas.map((order) => order.openedAt).sort()[0], clock)}</span><span>{visibleCount} comanda(s)</span></span>
              : <span className="table-meta"><span>Sem atendimento</span><span>QR pronto</span></span>}
          </button>
          <button type="button" className="table-qr-button" onClick={() => onQr(table)} aria-label={`QR de atendimento da ${table.name}`}><QrCode size={15} /> QR da mesa</button>
        </article>
      })}
      <button className="table-card add-table" onClick={onNew}><Plus size={24} /><strong>Nova mesa</strong><span>Cria a mesa e o QR dela</span></button>
    </section>
  </>
}

function OrdersView({ orders, tables, payments, onOpen }: { orders: Order[]; tables: VenueTable[]; payments: Payment[]; onOpen: (table: VenueTable, orderId?: string) => void }) {
  const reviews = useLiveQuery(() => db.reviews.toArray(), []) ?? []
  const methodLabel: Record<PaymentMethod, string> = { PIX: 'PIX', CASH: 'Dinheiro', DEBIT: 'Débito', CREDIT: 'Crédito', OTHER: 'Outro' }
  const visibleOrders = orders.filter((order) => order.items.length > 0 || order.status === 'PAID')
  return <section className="module-page">
    <div className="module-toolbar"><div><p className="eyebrow">HISTÓRICO OPERACIONAL</p><h2>Pedidos e vendas</h2><p>Cada comanda é separada por mesa e cliente. Pedidos concluídos e cancelados continuam no histórico para conferência.</p></div></div>
    {visibleOrders.length === 0
      ? <EmptyState icon={<ReceiptText size={30} />} title="Nenhum pedido ainda" text="Abra uma mesa ou receba um pedido pelo QR da mesa." />
      : <div className="orders-list">{visibleOrders.map((order) => {
        const payment = payments.find((item) => item.orderId === order.id)
        const review = reviews.find((item) => item.orderId === order.id)
        const table = tables.find((item) => item.id === effectiveTableId(order))
        const description = order.status === 'CANCELED'
          ? 'Cancelado'
          : order.status === 'PAID'
            ? `Pago · ${methodLabel[payment?.method ?? 'OTHER']}`
            : productionLabel[order.productionStatus]
        const amount = order.status === 'PAID' ? (order.totalCents ?? 0) : orderSubtotalCents(order)
        return <article className="order-card" key={order.id}>
          <div>
            <strong>{table?.name ?? 'Pedido'} · {comandaLabel(order)}{isQrOrder(order) ? ' · QR' : ''}</strong>
            <span>{order.items.reduce((sum, item) => sum + item.quantity, 0)} itens · {description} · aberta às {formatTime(order.openedAt)}</span>
            {order.closedAt && <small>Encerrada em {new Date(order.closedAt).toLocaleString(getLocale())}</small>}
            {payment?.method === 'CASH' && <small>Recebido {formatCurrency(payment.receivedCents ?? 0)} · Troco {formatCurrency(payment.changeCents ?? 0)}</small>}
            {review && <small className="order-review">Avaliação do cliente: <b>{starsLabel(review.rating)} {review.rating}/5</b>{review.comment ? ` — “${review.comment}”` : ''}</small>}
          </div>
          <b>{formatCurrency(amount)}</b>
          {isOrderOpenForCheckout(order) && table && <button className="small-action" onClick={() => onOpen(table, order.id)}>Abrir comanda</button>}
        </article>
      })}</div>}
  </section>
}

function HistoryView({ establishment, orders, tables, payments, advancedReportsAvailable, onLockedFeature }: { establishment: Establishment; orders: Order[]; tables: VenueTable[]; payments: Payment[]; advancedReportsAvailable: boolean; onLockedFeature: () => void }) {
    const savedPolicy = useLiveQuery(() => db.retentionPolicies.get('establishment'), [])
  const reviews = useLiveQuery(() => db.reviews.toArray(), []) ?? []
  const reviewByOrder = new Map(reviews.map((review) => [review.orderId, review]))
  const retentionPolicy = normalizeRetentionPolicy(savedPolicy ? { operationalDays: savedPolicy.operationalDays, archiveDays: savedPolicy.archiveDays, financialDays: savedPolicy.financialDays } : undefined)
  const [selectedDate] = useState(() => localDateKey(new Date()))
  const [today] = useState(() => localDateKey(new Date()))
  const [minimumDate] = useState(() => localDateKey(new Date(Date.now() - retentionPolicy.operationalDays * dayInMilliseconds)))
  const [fromDate, setFromDate] = useState(() => minimumDate)
  const [toDate, setToDate] = useState(() => today)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('TODOS')
  const [paymentFilter, setPaymentFilter] = useState('TODOS')
  const [page, setPage] = useState(1)
  const [comparisonYear, setComparisonYear] = useState(new Date().getFullYear())
  const [detailOrder, setDetailOrder] = useState<Order>()
  const summary = buildDailyHistorySummary(orders, selectedDate)
  const methodLabel: Record<PaymentMethod, string> = { PIX: 'PIX', CASH: 'Dinheiro', DEBIT: 'Débito', CREDIT: 'Crédito', OTHER: 'Outro' }
  const dateLabel = selectedDate ? new Date(`${selectedDate}T12:00:00`).toLocaleDateString(getLocale(), { dateStyle: 'long' }) : ''
  const periodSummary = buildPeriodHistorySummary(orders, fromDate, toDate)
  const paymentByOrder = new Map(payments.map((payment) => [payment.orderId, payment]))
  const filteredOrders = periodSummary.orders.filter((order) => {
    const table = tables.find((item) => item.id === effectiveTableId(order))
    const payment = paymentByOrder.get(order.id)
    const review = reviewByOrder.get(order.id)
    const fullOrder = orders.find((item) => item.id === order.id)
    const haystack = `${order.attendantName} ${fullOrder?.serverName ?? ''} ${table?.name ?? ''} ${fullOrder?.items.map((item) => item.name).join(' ') ?? ''} ${review?.comment ?? ''} ${review ? `${review.rating} estrelas avaliação` : ''}`.toLowerCase()
    if (search.trim() && !haystack.includes(search.trim().toLowerCase())) return false
    if (statusFilter !== 'TODOS' && !(statusFilter === 'PAGO' ? order.status === 'PAID' : statusFilter === 'CANCELADO' ? order.status === 'CANCELED' || order.productionStatus === 'CANCELED' : order.productionStatus === statusFilter)) return false
    if (paymentFilter !== 'TODOS' && (order.paymentMethod ?? payment?.method) !== paymentFilter) return false
    return true
  })
  const paginated = paginateHistory(filteredOrders, page, 25)
  const comparison = buildMonthlyHistoryComparison(orders, comparisonYear)
  const advancedReport = buildAdvancedReport(orders, reviews, new Date(`${fromDate}T00:00:00`), new Date(new Date(`${toDate}T00:00:00`).getTime() + 24 * 60 * 60 * 1000))
  const weekdayNames = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
  const paymentNames: Record<string, string> = { PIX: 'Pix', CASH: 'Dinheiro', DEBIT: 'Débito', CREDIT: 'Crédito', OTHER: 'Outro' }
  function exportCsv() {
    const csv = buildHistoryCsv(filteredOrders, paymentByOrder, reviewByOrder, tables)
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `brubar-historico-${fromDate}-a-${toDate}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
  }
  return <section className="module-page history-page">
    <div className="module-toolbar history-controls">
      <div><p className="eyebrow">CONTROLE DO ESTABELECIMENTO</p><h2>Histórico de pedidos</h2><p>Consulte vendas, cancelamentos e o movimento por período. Registros financeiros são preservados; a retenção reduz informações em pedidos antigos.</p></div>
      <div className="history-actions">
        <label>De<input aria-label="Data inicial" type="date" min={minimumDate} max={today} value={fromDate} onChange={(event) => { setFromDate(event.target.value); setPage(1) }} /></label>
        <label>Até<input aria-label="Data final" type="date" min={minimumDate} max={today} value={toDate} onChange={(event) => { setToDate(event.target.value); setPage(1) }} /></label>
        <label>Pesquisar<input aria-label="Pesquisar histórico" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} placeholder="Mesa, cliente ou pedido" /></label>
        <label>Status<select aria-label="Filtrar status" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1) }}><option>TODOS</option><option>PAGO</option><option>CANCELADO</option><option>COMPLETED</option></select></label>
        <label>Pagamento<select aria-label="Filtrar pagamento" value={paymentFilter} onChange={(event) => { setPaymentFilter(event.target.value); setPage(1) }}><option>TODOS</option><option>PIX</option><option>CASH</option><option>DEBIT</option><option>CREDIT</option><option>OTHER</option></select></label>
        <button className="secondary-action" type="button" onClick={exportCsv}>Exportar CSV</button>
        <button className="primary-button" type="button" onClick={() => window.print()}><ReceiptText size={18} /> Gerar PDF</button>
      </div>
    </div>
    <div id="history-print-area" className="history-print-area">
      <header className="history-report-heading">
        <p>{establishment.name}</p>
        <h2>Resumo diário e histórico</h2>
        <span>{dateLabel}</span>
      </header>
      <div className="history-period-summary"><strong>Período</strong><span>{formatCurrency(periodSummary.totalSalesCents)} em vendas · {periodSummary.salesOrders.length} vendas · {periodSummary.canceledOrders.length} cancelamentos</span></div>
      <div className="history-summary-grid">
        <article><span>Faturamento bruto</span><strong>{formatCurrency(summary.totalSalesCents)}</strong></article>
        <article><span>Pedidos vendidos/finalizados</span><strong>{summary.salesOrders.length}</strong></article>
        <article><span>Ticket médio</span><strong>{formatCurrency(summary.averageTicketCents)}</strong></article>
        <article><span>Cancelamentos</span><strong>{summary.canceledOrders.length}</strong></article>
        <article><span>Avaliação média do cliente</span><strong>{(() => { const rated = periodSummary.orders.flatMap((order) => { const review = reviewByOrder.get(order.id); return review ? [review.rating] : [] }); return rated.length ? `${starsLabel(Math.round(rated.reduce((sum, rating) => sum + rating, 0) / rated.length))} ${(rated.reduce((sum, rating) => sum + rating, 0) / rated.length).toLocaleString(getLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })}/5 · ${rated.length}` : 'Sem avaliações' })()}</strong></article>
      </div>
      <div className="history-comparison">
        <div><strong>Comparação anual</strong><label>Ano<select value={comparisonYear} onChange={(event) => setComparisonYear(Number(event.target.value))}>{[comparisonYear - 2, comparisonYear - 1, comparisonYear].map((year) => <option key={year} value={year}>{year}</option>)}</select></label></div>
        <div className="history-month-grid">{comparison.months.map((month) => <article key={month.month}><span>{month.month.slice(5)}</span><strong>{formatCurrency(month.totalSalesCents)}</strong><small>{month.salesCount} venda(s)</small></article>)}</div>
        <p>{comparison.variationPercent === null ? 'Sem ano anterior para comparar.' : `${comparison.variationPercent >= 0 ? '+' : ''}${comparison.variationPercent.toFixed(2)}% contra ${comparisonYear - 1}.`}</p>
      </div>
      {advancedReportsAvailable ? <div className="advanced-report">
        <div className="advanced-report-heading"><strong>Relatórios avançados</strong><span>Premium · período selecionado, comparado ao período anterior de mesmo tamanho</span></div>
        <div className="history-summary-grid">
          <article><span>Faturamento do período</span><strong>{formatCurrency(advancedReport.revenueCents)}</strong><small>{advancedReport.revenueChangePercent === null ? 'Sem período anterior para comparar' : `${advancedReport.revenueChangePercent >= 0 ? '+' : ''}${advancedReport.revenueChangePercent.toLocaleString(getLocale())}% vs. período anterior (${formatCurrency(advancedReport.previousRevenueCents)})`}</small></article>
          <article><span>Horário de pico</span><strong>{advancedReport.peakHour === null ? 'Sem vendas' : `${String(advancedReport.peakHour).padStart(2, '0')}h`}</strong><small>{advancedReport.bestWeekday === null ? '' : `Melhor dia: ${weekdayNames[advancedReport.bestWeekday]}`}</small></article>
          <article><span>Avaliação média</span><strong>{advancedReport.averageRating === null ? 'Sem avaliações' : `${advancedReport.averageRating.toLocaleString(getLocale(), { minimumFractionDigits: 1 })}/5`}</strong><small>{advancedReport.ratingsCount} avaliação(ões) no período</small></article>
        </div>
        <div className="advanced-report-grid">
          <article><h3>Produtos mais vendidos</h3>{advancedReport.topProducts.length ? <ol>{advancedReport.topProducts.map((product) => <li key={product.name}><span>{product.name}</span><strong>{product.quantity}x · {formatCurrency(product.revenueCents)}</strong></li>)}</ol> : <p>Sem vendas no período.</p>}</article>
          <article><h3>Faturamento por categoria</h3>{advancedReport.revenueByCategory.length ? <ol>{advancedReport.revenueByCategory.map((item) => <li key={item.category}><span>{item.category}</span><strong>{formatCurrency(item.revenueCents)}</strong></li>)}</ol> : <p>Sem vendas no período.</p>}</article>
          <article><h3>Vendas por horário</h3>{advancedReport.salesByHour.length ? <ol>{advancedReport.salesByHour.map((item) => <li key={item.hour}><span>{String(item.hour).padStart(2, '0')}h</span><strong>{item.salesCount} venda(s) · {formatCurrency(item.revenueCents)}</strong></li>)}</ol> : <p>Sem vendas no período.</p>}</article>
          <article><h3>Quem mais vende</h3>{advancedReport.revenueByServer.length ? <ol>{advancedReport.revenueByServer.map((item) => <li key={item.serverName}><span>{item.serverName}</span><strong>{item.salesCount} venda(s) · {formatCurrency(item.revenueCents)}</strong></li>)}</ol> : <p>Atribua funcionários às mesas para ver este ranking.</p>}</article>
          <article><h3>Formas de pagamento</h3>{advancedReport.paymentMethods.length ? <ol>{advancedReport.paymentMethods.map((item) => <li key={item.method}><span>{paymentNames[item.method] ?? item.method}</span><strong>{item.sharePercent.toLocaleString(getLocale())}% · {formatCurrency(item.revenueCents)}</strong></li>)}</ol> : <p>Sem vendas no período.</p>}</article>
          <article><h3>Comentários recentes</h3>{advancedReport.recentComments.length ? <ol>{advancedReport.recentComments.map((item, index) => <li key={index}><span>{starsLabel(item.rating)} “{item.comment}”</span></li>)}</ol> : <p>Nenhum comentário no período.</p>}</article>
        </div>
      </div> : <div className="advanced-report advanced-report-locked">
        <div><strong>Relatórios avançados</strong><p>Produtos campeões, horário de pico, quem mais vende e comparação de faturamento fazem parte do plano Premium.</p></div>
        <button className="primary-button" type="button" onClick={onLockedFeature}>Ver o Premium</button>
      </div>}
      {paginated.items.length === 0
        ? <EmptyState icon={<ReceiptText size={30} />} title="Nenhum pedido neste período" text={`Escolha uma data dentro da janela operacional de ${retentionPolicy.operationalDays} dias.`} />
        : <div className="history-table-wrap">
          <table className="history-table">
            <thead><tr><th>Horário</th><th>Mesa/cliente</th><th>Itens</th><th>Status</th><th>Pagamento</th><th>Total</th><th>Avaliação do cliente</th><th>Detalhes</th></tr></thead>
            <tbody>{paginated.items.map((order) => {
              const payment = paymentByOrder.get(order.id)
              const table = tables.find((item) => item.id === effectiveTableId(order))
              const review = reviewByOrder.get(order.id)
              const canceled = order.status === 'CANCELED' || order.productionStatus === 'CANCELED'
              const description = canceled ? 'Cancelado' : order.productionStatus === 'COMPLETED' ? 'Finalizado' : order.status === 'PAID' ? 'Pago' : productionLabel[order.productionStatus]
              const paymentMethod = order.paymentMethod ?? payment?.method
              const amount = order.totalCents ?? 0
              return <tr key={order.id}>
                <td>{new Date(historyDate(order)).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' })}</td>
                <td>{table?.name ?? 'Pedido'} · {comandaLabel(order)}{isQrOrder(order) ? ' · QR' : ''}<br /><small>aberta às {formatTime(order.openedAt)}{order.closedAt ? ` · paga às ${formatTime(order.closedAt)}` : ''}</small></td>
                <td>{order.items.reduce((sum, item) => sum + item.quantity, 0)}</td>
                <td><span className={`history-status ${canceled ? 'is-canceled' : ''}`}>{description}</span></td>
                <td>{paymentMethod ? methodLabel[paymentMethod as PaymentMethod] ?? paymentMethod : '—'}</td>
                <td>{formatCurrency(amount)}</td>
                <td>{review ? <div className="history-review"><strong>{starsLabel(review.rating)} {review.rating}/5</strong><span>{review.comment ? `“${review.comment}”` : 'Sem comentário'}</span><small>{new Date(review.createdAt).toLocaleString(getLocale())}</small></div> : '—'}</td>
                <td><button type="button" className="secondary-action history-detail-button" onClick={() => setDetailOrder(orders.find((item) => item.id === order.id))}>Detalhes</button></td>
              </tr>
            })}</tbody>
          </table>
        </div>}
      <div className="history-pagination"><button type="button" disabled={paginated.page <= 1} onClick={() => setPage(paginated.page - 1)}>Anterior</button><span>Página {paginated.page} de {paginated.totalPages} · {paginated.total} registro(s)</span><button type="button" disabled={paginated.page >= paginated.totalPages} onClick={() => setPage(paginated.page + 1)}>Próxima</button></div>
      <p className="history-retention-note">Após {retentionPolicy.operationalDays} dias, a rotina substitui nomes e remove comentários de avaliações em pedidos elegíveis. Itens e registros financeiros permanecem preservados; outras cópias podem conter dados pessoais.</p>
    </div>
    {detailOrder && (() => {
      const table = tables.find((item) => item.id === effectiveTableId(detailOrder))
      const payment = paymentByOrder.get(detailOrder.id)
      const review = reviewByOrder.get(detailOrder.id)
      const subtotal = detailOrder.items.reduce((sum, item) => sum + item.quantity * item.priceCents, 0)
      const total = detailOrder.totalCents ?? subtotal
      const service = Math.max(0, total - subtotal + detailOrder.discountCents)
      const server = detailOrder.serverName ?? (table?.attendantName && table.attendantName !== 'Administrador' && table.attendantName !== detailOrder.attendantName ? table.attendantName : undefined)
      return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetailOrder(undefined) }}>
        <section className="history-detail-modal" role="dialog" aria-modal="true" aria-label="Detalhes do pedido">
          <div className="modal-header"><div><p className="eyebrow">DETALHES DO ATENDIMENTO</p><h2>{table?.name ?? 'Pedido'} · {comandaLabel(detailOrder)}</h2></div><button className="icon-button" type="button" onClick={() => setDetailOrder(undefined)} aria-label="Fechar detalhes"><X size={19} /></button></div>
          <dl className="history-detail-grid">
            <div><dt>Cliente</dt><dd>{isQrOrder(detailOrder) ? detailOrder.attendantName : 'Salão'}</dd></div>
            <div><dt>Funcionário que atendeu</dt><dd>{server ?? 'Não registrado'}</dd></div>
            <div><dt>Abertura</dt><dd>{new Date(detailOrder.openedAt).toLocaleString(getLocale())}</dd></div>
            <div><dt>Fechamento</dt><dd>{detailOrder.closedAt ? new Date(detailOrder.closedAt).toLocaleString(getLocale()) : '—'}</dd></div>
            <div><dt>Pagamento</dt><dd>{(detailOrder.paymentMethod ?? payment?.method) ? methodLabel[(detailOrder.paymentMethod ?? payment?.method) as PaymentMethod] ?? detailOrder.paymentMethod ?? payment?.method : '—'}</dd></div>
            <div><dt>Origem</dt><dd>{isQrOrder(detailOrder) ? 'QR Code da mesa' : 'Lançado no salão'}</dd></div>
          </dl>
          <h3>O que o cliente pediu</h3>
          {detailOrder.items.length ? <ul className="history-detail-items">{detailOrder.items.map((item) => <li key={item.id}><span>{item.quantity}x {item.name}{item.notes ? <small>{item.notes}</small> : null}</span><b>{formatCurrency(item.quantity * item.priceCents)}</b></li>)}</ul> : <p>Nenhum item registrado.</p>}
          <dl className="history-detail-totals">
            <div><dt>Subtotal</dt><dd>{formatCurrency(subtotal)}</dd></div>
            {detailOrder.discountCents > 0 && <div><dt>Desconto</dt><dd>-{formatCurrency(detailOrder.discountCents)}</dd></div>}
            <div><dt>Taxa de serviço</dt><dd>{formatCurrency(service)}</dd></div>
            <div className="grand-total"><dt>Total</dt><dd>{formatCurrency(total)}</dd></div>
          </dl>
          {review && <p className="history-detail-review">Avaliação do cliente: <b>{starsLabel(review.rating)} {review.rating}/5</b>{review.comment ? ` — “${review.comment}”` : ''}</p>}
        </section>
      </div>
    })()}
  </section>
}

function MenuView({ products, categories, query, onQuery, onNew, onEdit, onToggle, onAddCategory, onRenameCategory, onDeleteCategory, onMoveCategory }: { products: Product[]; categories: string[]; query: string; onQuery: (value: string) => void; onNew: (category?: string) => void; onEdit: (product: Product) => void; onToggle: (product: Product) => void; onAddCategory: (name: string) => void; onRenameCategory: (current: string, next: string) => void; onDeleteCategory: (category: string) => void; onMoveCategory: (category: string, direction: -1 | 1) => void }) {
  const [newCategory, setNewCategory] = useState('')
  const [renaming, setRenaming] = useState<string>()
  const [renameValue, setRenameValue] = useState('')
  const searching = query.trim().length > 0
  const shown = products.filter((product) => product.name.toLowerCase().includes(query.toLowerCase()) || product.category.toLowerCase().includes(query.toLowerCase()))
  const groups = groupMenuProducts(shown, categories).filter((group) => !searching || group.products.length > 0)
  return <section className="module-page">
    <div className="module-toolbar"><div><p className="eyebrow">CADASTRO DO CARDÁPIO</p><h2>Cardápio por categorias</h2><p>Você cria as categorias do seu estabelecimento — Petiscos, Frios, Bebidas, o que quiser — e cadastra os itens dentro de cada uma, com foto. É esse cardápio, nessa ordem, que o cliente vê ao escanear o QR da mesa.</p></div><button className="primary-button" onClick={() => onNew()}><PackagePlus size={18} /> Novo produto</button></div>
    <div className="menu-controls">
      <form className="new-category-form" onSubmit={(event) => { event.preventDefault(); onAddCategory(newCategory); setNewCategory('') }}>
        <input value={newCategory} onChange={(event) => setNewCategory(event.target.value)} placeholder="Nova categoria. Ex.: Frios" maxLength={60} aria-label="Nome da nova categoria" />
        <button type="submit" className="small-action">Criar categoria</button>
      </form>
      <div className="menu-search"><Search size={16} /><input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Buscar produto ou categoria" /></div>
    </div>
    {groups.length === 0
      ? <EmptyState icon={<PackagePlus size={30} />} title="Nenhuma categoria ainda" text="Crie a primeira categoria acima, por exemplo Petiscos, e cadastre os itens nela." />
      : groups.map((group, index) => <div className="menu-category" key={group.category}>
          <div className="menu-category-head">
            {renaming === group.category
              ? <form className="rename-category-form" onSubmit={(event) => { event.preventDefault(); onRenameCategory(group.category, renameValue); setRenaming(undefined) }}>
                  <input value={renameValue} onChange={(event) => setRenameValue(event.target.value)} maxLength={60} autoFocus aria-label="Novo nome da categoria" />
                  <button type="submit" className="small-action">Salvar</button>
                  <button type="button" className="small-action" onClick={() => setRenaming(undefined)}>Cancelar</button>
                </form>
              : <>
                  <h3 className="menu-category-title">{group.category} <span>{group.products.length}</span></h3>
                  <div className="menu-category-actions">
                    <button type="button" className="small-action" onClick={() => onNew(group.category)}>Adicionar item</button>
                    <button type="button" title="Mover categoria para cima" aria-label={`Mover ${group.category} para cima`} disabled={index === 0} onClick={() => onMoveCategory(group.category, -1)}>↑</button>
                    <button type="button" title="Mover categoria para baixo" aria-label={`Mover ${group.category} para baixo`} disabled={index === groups.length - 1} onClick={() => onMoveCategory(group.category, 1)}>↓</button>
                    <button type="button" title="Renomear categoria" aria-label={`Renomear ${group.category}`} onClick={() => { setRenaming(group.category); setRenameValue(group.category) }}><Pencil size={14} /></button>
                    <button type="button" title="Excluir categoria" aria-label={`Excluir ${group.category}`} onClick={() => onDeleteCategory(group.category)}><X size={14} /></button>
                  </div>
                </>}
          </div>
          {group.products.length === 0
            ? <p className="menu-category-empty">Nenhum item nesta categoria ainda. Use Adicionar item para cadastrar o primeiro.</p>
            : <div className="product-grid">{group.products.map((product) => {
                const imageUrl = productImageUrl(product)
                return <article className={`catalog-card ${product.active ? '' : 'inactive'}`} key={product.id}>
                  {imageUrl ? <img className="catalog-photo" src={imageUrl} alt={product.name} loading="lazy" /> : <div className="catalog-symbol"><Utensils size={21} /></div>}
                  <div className="catalog-copy"><strong>{product.name}</strong><small>{product.description || 'Sem descrição'}</small></div>
                  <b>{formatCurrency(product.priceCents)}</b>
                  <div className="catalog-actions"><button title="Editar produto" onClick={() => onEdit(product)}><Pencil size={15} /></button><button title={product.active ? 'Desativar produto' : 'Ativar produto'} onClick={() => onToggle(product)}>{product.active ? <X size={15} /> : <Check size={15} />}</button></div>
                </article>
              })}</div>}
        </div>)}
  </section>
}

function KitchenView({ orders, tables, onStatus, onArchive }: { orders: Order[]; tables: VenueTable[]; onStatus: (order: Order, status: ProductionStatus) => void; onArchive: (order: Order) => void }) {
  const draggedOrderId = useRef<string | undefined>(undefined)
  const [dropTargetStatus, setDropTargetStatus] = useState<ProductionStatus>()
  const columns: ProductionStatus[] = ['RECEIVED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELED']
  return <section className="module-page">
    <div className="module-toolbar"><div><p className="eyebrow">KDS · PRODUÇÃO</p><h2>Cozinha</h2><p>Arraste os pedidos para outra coluna para atualizar o status. Os botões também podem ser usados; pedidos concluídos ou cancelados ficam visíveis pelo tempo configurado.</p></div></div>
    <div className="kitchen-board">{columns.map((status) => <div
      className={`kitchen-column ${dropTargetStatus === status ? 'kitchen-column-drop-target' : ''}`}
      key={status}
      aria-label={`Pedidos ${productionLabel[status]}`}
      onDragOver={(event) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setDropTargetStatus((current) => current === status ? current : status)
      }}
      onDragLeave={(event) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
        setDropTargetStatus((current) => current === status ? undefined : current)
      }}
      onDrop={(event) => {
        event.preventDefault()
        const orderId = event.dataTransfer.getData('text/plain') || draggedOrderId.current
        const order = orders.find((item) => item.id === orderId)
        if (order && order.productionStatus !== status) onStatus(order, status)
        draggedOrderId.current = undefined
        setDropTargetStatus(undefined)
      }}
    >
      <div className="kitchen-column-title"><strong>{productionLabel[status]}</strong><span>{orders.filter((order) => order.productionStatus === status).length}</span></div>
      {orders.filter((order) => order.productionStatus === status).map((order) => {
        const nextStatus: ProductionStatus = status === 'RECEIVED' ? 'PREPARING' : status === 'PREPARING' ? 'READY' : 'COMPLETED'
        const canDrag = !['COMPLETED', 'CANCELED'].includes(status)
        return <article
          className="kitchen-card"
          key={order.id}
          draggable={canDrag}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', order.id)
            draggedOrderId.current = order.id
          }}
          onDragEnd={() => {
            draggedOrderId.current = undefined
            setDropTargetStatus(undefined)
          }}
        >
          <div className="kitchen-card-head"><strong>{tables.find((table) => table.id === effectiveTableId(order))?.name ?? 'Pedido'} · {comandaLabel(order)}{isQrOrder(order) ? ' · QR' : ''}</strong><span>{new Date(order.openedAt).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' })}</span></div>
          {order.items.length === 0 ? <p className="kitchen-empty">Sem itens lançados</p> : order.items.map((item) => <div className="kitchen-item" key={item.id}><span>{item.quantity}x {item.name}</span>{item.notes && <small>{item.notes}</small>}</div>)}
          {!['COMPLETED', 'CANCELED'].includes(status) && <>
            <button className="next-status" onClick={() => onStatus(order, nextStatus)}>{status === 'RECEIVED' ? 'Começar preparo' : status === 'PREPARING' ? 'Marcar pronto' : 'Finalizar pedido'} <Check size={15} /></button>
            <button className="cancel-status" onClick={() => onStatus(order, 'CANCELED')}>Cancelar pedido</button>
          </>}
          {['COMPLETED', 'CANCELED'].includes(status) && <button className="archive-order" onClick={() => onArchive(order)}>Arquivar no histórico</button>}
        </article>
      })}
    </div>)}</div>
  </section>
}

function SetupScreen({ onSubmit }: { onSubmit: (event: SubmitEvent<HTMLFormElement>) => void }) { return <main className="setup-page"><div className="setup-card"><div className="setup-brand"><span className="brand-mark">B</span><strong>BRU<span>BAR!</span></strong></div><p className="eyebrow">PRIMEIRO ACESSO</p><h1>Configure seu salão</h1><p className="setup-lead">Cadastre os dados do estabelecimento e crie o administrador. Seus números e seu cardápio começam vazios.</p><form onSubmit={onSubmit} className="setup-form"><label>Nome do estabelecimento<input name="name" placeholder="Ex.: Bar do João" required /></label><label>Telefone<input name="phone" placeholder="(00) 00000-0000" required /></label><label>Endereço <span>(opcional)</span><input name="address" placeholder="Rua, número e bairro" /></label><label>Taxa de serviço padrão (%)<input name="serviceChargeRate" type="number" min="0" max="100" step="0.1" defaultValue="10" /></label><div className="form-divider"><span>Administrador</span></div><label>Nome<input name="adminName" placeholder="Seu nome" required /></label><label>E-mail<input name="email" type="email" placeholder="voce@empresa.com" required /></label><label>Senha <span>(mínimo 6 caracteres)</span><input name="password" type="password" minLength={6} required /></label><button className="confirm-button" type="submit">Criar estabelecimento <Check size={18} /></button></form></div></main> }
function LoginScreen({ onLogin, onResetWorkspace, allowWorkspaceReset, mfaChallenge, onConfirmMfa, passwordChangeChallenge, onConfirmPasswordChange }: { onLogin: (email: string, password: string) => Promise<boolean | string>; onResetWorkspace: () => Promise<void>; allowWorkspaceReset: boolean; mfaChallenge?: TenantMfaChallenge; onConfirmMfa?: (code: string) => Promise<boolean | string>; passwordChangeChallenge?: TenantPasswordChangeChallenge; onConfirmPasswordChange?: (password: string) => Promise<boolean | string> }) {
  const [mode, setMode] = useState<'login' | 'reset'>('login')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [resetEmail, setResetEmail] = useState('')
  const [resetStep, setResetStep] = useState<'email' | 'confirm' | 'sent'>('email')
  const [resetBusy, setResetBusy] = useState(false)
  const [mfaCode, setMfaCode] = useState('')
  const [introComplete, setIntroComplete] = useState(false)

  if (!introComplete) return <BrandIntro onComplete={() => setIntroComplete(true)} />

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const result = await onLogin(String(data.get('email') ?? '').trim(), String(data.get('password') ?? ''))
    if (result === false) setError('E-mail ou senha inválidos.')
    else if (typeof result === 'string' && result !== 'MFA_REQUIRED' && result !== 'PASSWORD_CHANGE_REQUIRED') setError(result)
    else setError('')
  }

  async function confirmMfa(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!onConfirmMfa) return
    const result = await onConfirmMfa(mfaCode)
    if (result === false) setError('Código MFA inválido.')
    else if (typeof result === 'string') setError(result)
  }

  async function confirmPasswordChange(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!onConfirmPasswordChange) return
    const data = new FormData(event.currentTarget)
    const password = String(data.get('newPassword') ?? '')
    const confirmation = String(data.get('confirmPassword') ?? '')
    if (password !== confirmation) { setError('As senhas não conferem.'); return }
    const result = await onConfirmPasswordChange(password)
    if (result === true) { setError(''); setNotice('Senha redefinida. Entre com a nova senha.'); setMode('login') }
    else setError(typeof result === 'string' ? result : 'Falha ao redefinir a senha.')
  }

  function askResetConfirmation(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setResetEmail(String(data.get('email') ?? '').trim())
    setError('')
    setResetStep('confirm')
  }

  async function sendResetRequest() {
    setResetBusy(true); setError('')
    try {
      await requestPasswordReset(resetEmail)
      setResetStep('sent')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível enviar a solicitação agora.')
    } finally {
      setResetBusy(false)
    }
  }

  async function resetWorkspace() {
    if (!window.confirm('Isso apagará os dados locais deste dispositivo e abrirá o cadastro inicial novamente. Continuar?')) return
    await onResetWorkspace()
  }

  return <main className="setup-page brubar-login-page"><div className="setup-card login-card brubar-login-card">
    <div className="setup-brand"><span className="brand-mark">B</span><strong>BRU<span>BAR!</span></strong></div>
    <p className="eyebrow">{passwordChangeChallenge ? 'SENHA TEMPORÁRIA' : mode === 'login' ? 'ACESSO AO SISTEMA' : allowWorkspaceReset ? 'NOVO CADASTRO' : 'RECUPERAR ACESSO'}</p>
    <h1>{passwordChangeChallenge ? 'Defina sua nova senha' : mode === 'login' ? 'Entrar no seu Brubar' : allowWorkspaceReset ? 'Refazer cadastro local' : 'Redefinir senha'}</h1>
    <p className="setup-lead">{passwordChangeChallenge
      ? 'Você entrou com a senha temporária. Defina agora a sua própria senha para continuar.'
      : mode === 'login'
        ? 'Use o e-mail e a senha do administrador para iniciar o turno.'
        : allowWorkspaceReset
          ? 'Esse processo apaga os dados locais deste dispositivo e permite cadastrar o estabelecimento novamente.'
          : 'Informe o e-mail de acesso e confirme a solicitação. O administrador do Brubar será notificado no CRM para resetar a sua senha.'}</p>
    {notice && !passwordChangeChallenge && <p className="login-notice">{notice}</p>}
    {passwordChangeChallenge && <form onSubmit={(event) => void confirmPasswordChange(event)} className="setup-form login-form">
      <label className="full-field">Nova senha<input name="newPassword" type="password" autoComplete="new-password" placeholder="Mínimo 8 caracteres, maiúscula, número e símbolo" required /></label>
      <label className="full-field">Confirme a nova senha<input name="confirmPassword" type="password" autoComplete="new-password" placeholder="Repita a nova senha" required /></label>
      {error && <p className="login-error">{error}</p>}
      <button className="confirm-button" type="submit">Redefinir minha senha <Check size={18} /></button>
    </form>}
    {!passwordChangeChallenge && mfaChallenge && <form onSubmit={(event) => void confirmMfa(event)} className="setup-form login-form tenant-mfa-form"><p className="eyebrow">MFA</p>{mfaChallenge.mfaSetupRequired && mfaChallenge.mfaSecret && <><p className="tenant-mfa-secret">Adicione esta chave ao autenticador: <strong>{mfaChallenge.mfaSecret}</strong></p></>}<label>Código TOTP ou recuperação<input name="mfaCode" value={mfaCode} onChange={(event) => setMfaCode(event.target.value.toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, 10))} required /></label>{error && <p className="login-error">{error}</p>}<button className="confirm-button" type="submit">Confirmar MFA <Check size={18} /></button></form>}
    {!passwordChangeChallenge && !mfaChallenge && mode === 'login' && <form onSubmit={(event) => void submit(event)} className="setup-form login-form">
      <label>E-mail<input name="email" type="email" autoComplete="username" placeholder="voce@empresa.com" required /></label>
      <label className="full-field">Senha<input name="password" type="password" autoComplete="current-password" placeholder="Sua senha" required /></label>
      {error && <p className="login-error">{error}</p>}
      <button className="confirm-button" type="submit">Entrar no Brubar! <Check size={18} /></button>
    </form>}
    {!passwordChangeChallenge && mode === 'reset' && allowWorkspaceReset && <button className="danger-action reset-start" onClick={() => void resetWorkspace()}>Apagar dados locais e refazer cadastro</button>}
    {!passwordChangeChallenge && mode === 'reset' && !allowWorkspaceReset && resetStep === 'email' && <form onSubmit={askResetConfirmation} className="setup-form login-form">
      <label>E-mail de acesso<input name="email" type="email" autoComplete="username" placeholder="voce@empresa.com" required /></label>
      {error && <p className="login-error">{error}</p>}
      <button className="confirm-button" type="submit">Solicitar redefinição <Check size={18} /></button>
    </form>}
    {!passwordChangeChallenge && mode === 'reset' && !allowWorkspaceReset && resetStep === 'confirm' && <div className="setup-form login-form">
      <p className="setup-lead">Confirma a solicitação de redefinição de senha para <strong>{resetEmail}</strong>? O administrador do Brubar será notificado no CRM.</p>
      {error && <p className="login-error">{error}</p>}
      <button className="confirm-button" disabled={resetBusy} onClick={() => void sendResetRequest()}>{resetBusy ? 'Enviando...' : 'Confirmar solicitação'} <Check size={18} /></button>
      <button className="forgot-password" disabled={resetBusy} onClick={() => { setResetStep('email'); setError('') }}>Corrigir e-mail</button>
    </div>}
    {!passwordChangeChallenge && mode === 'reset' && !allowWorkspaceReset && resetStep === 'sent' && <div className="setup-form login-form">
      <p className="setup-lead">Solicitação enviada. Se o e-mail estiver cadastrado, o administrador do Brubar foi notificado no CRM e vai resetar a sua senha. Depois disso, entre com a senha temporária que ele informar e defina a sua nova senha.</p>
    </div>}
    {!passwordChangeChallenge && <button className="forgot-password" onClick={() => { setMode(mode === 'login' ? 'reset' : 'login'); setError(''); setNotice(''); setResetStep('email') }}>{mode === 'login' ? 'Esqueci minha senha' : 'Voltar para o login'}</button>}
  </div></main>
}

function BrandIntro({ onComplete }: { onComplete: () => void }) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const completionTimerRef = useRef<number | null>(null)
  const finishedRef = useRef(false)
  const [audioState, setAudioState] = useState<'starting' | 'playing' | 'blocked' | 'failed' | 'ending'>('starting')
  const [isEnding, setIsEnding] = useState(false)

  const finishIntro = useCallback(() => {
    if (finishedRef.current) return
    finishedRef.current = true
    setAudioState('ending')
    setIsEnding(true)
    const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 180 : 1450
    completionTimerRef.current = window.setTimeout(onComplete, delay)
  }, [onComplete])

  useEffect(() => {
    let active = true
    const audio = audioRef.current
    if (!audio) return
    if (localStorage.getItem('brubar-startup-sound') === 'off') {
      finishIntro()
      return
    }
    audio.muted = false
    let safetyTimer: number | undefined
    const startSafety = () => {
      const durationMs = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 + 2000 : 15000
      safetyTimer = window.setTimeout(finishIntro, durationMs)
    }
    void audio.play()
      .then(() => { if (active) { setAudioState('playing'); startSafety() } })
      .catch(() => { if (active) setAudioState('blocked') })
    const playOnUserGesture = () => {
      if (audio.paused) void audio.play().then(() => { setAudioState('playing'); startSafety() }).catch(() => setAudioState('blocked'))
    }
    window.addEventListener('pointerdown', playOnUserGesture, { once: true })
    window.addEventListener('keydown', playOnUserGesture, { once: true })
    return () => {
      active = false
      window.clearTimeout(safetyTimer)
      audio.pause()
      window.removeEventListener('pointerdown', playOnUserGesture)
      window.removeEventListener('keydown', playOnUserGesture)
      if (completionTimerRef.current !== null) window.clearTimeout(completionTimerRef.current)
    }
  }, [finishIntro])

  return <main className={`brubar-intro${isEnding ? ' is-ending' : ''}`}>
    <section className={`brubar-intro-card${isEnding ? ' is-ending' : ''}`} aria-label="Abertura do Brubar">
      <img className="brubar-intro-logo" src={`${import.meta.env.BASE_URL}brubar.svg`} alt="Logo Brubar" />
      <div className={`brubar-sound-wave ${audioState === 'playing' ? 'is-playing' : ''}`} aria-hidden="true"><i /><i /><i /><i /><i /></div>
      {audioState === 'blocked' && <button type="button" className="brubar-audio-start">▶ Toque para entrar com som</button>}
      <audio ref={audioRef} src={`${import.meta.env.BASE_URL}brubaar.mp3`} preload="auto" onEnded={finishIntro} onError={finishIntro} />
    </section>
  </main>
}

function SettingsView({ products, establishment, teamAvailable, onSubmit, onClearCache, onResetData, onRetrySync }: { products: Product[]; establishment: Establishment; teamAvailable: boolean; onSubmit: (event: SubmitEvent<HTMLFormElement>) => void; onClearCache: () => void; onResetData: () => void; onRetrySync: () => void }) {
  const appearance = establishment.appearance ?? { theme: 'light', contrast: 'standard', brightness: 100 }
  const [settingsSection, setSettingsSection] = useState<'geral' | 'pix' | 'funcionarios' | 'cupons' | 'fidelidade' | 'estoque' | 'aparencia' | 'retencao' | 'dados' | 'logs'>('geral')
  const settingsCategories = [
    { id: 'geral' as const, label: 'Geral', icon: Building2 },
    { id: 'pix' as const, label: 'Recebimento por Pix', icon: Wallet },
    { id: 'funcionarios' as const, label: 'Funcionários', icon: Users },
    { id: 'cupons' as const, label: 'Cupons do cliente', icon: ReceiptText },
    { id: 'fidelidade' as const, label: 'Fidelidade', icon: Users },
    { id: 'estoque' as const, label: 'Estoque', icon: Database },
    { id: 'aparencia' as const, label: 'Aparência', icon: Palette },
    { id: 'retencao' as const, label: 'Retenção', icon: ShieldCheck },
    { id: 'dados' as const, label: 'Dados do dispositivo', icon: Database },
    { id: 'logs' as const, label: 'Logs do sistema', icon: ScrollText },
  ]
  const [employeeRows, setEmployeeRows] = useState<Array<{ name: string; role: string }>>(() => (appearance.employees ?? []).map((employee) => ({ name: employee.name, role: employee.role ?? '' })))
  const [couponRows, setCouponRows] = useState<CustomerCoupon[]>(() => appearance.customerCoupons ?? [])
  const [couponMessage, setCouponMessage] = useState('')
  async function saveCoupons(next: CustomerCoupon[]) {
    const cleaned = next.filter((coupon) => normalizeCouponCode(coupon.code)).map((coupon) => ({ ...coupon, code: normalizeCouponCode(coupon.code) }))
    setCouponRows(cleaned)
    const updated = { ...establishment, appearance: { theme: 'light' as const, contrast: 'standard' as const, brightness: 100, ...establishment.appearance, customerCoupons: cleaned } }
    await db.settings.put(updated)
    await enqueueSync('Establishment', updated.id, 'UPDATE', updated)
    setCouponMessage('Cupons salvos. O operador já pode aplicar no fechamento da comanda.')
  }
  const [inventoryRows, setInventoryRows] = useState<InventoryItem[]>(() => appearance.inventoryItems ?? [])
  const [recipeRows, setRecipeRows] = useState<ProductRecipe[]>(() => appearance.productRecipes ?? [])
  const [inventoryMessage, setInventoryMessage] = useState('')
  async function saveInventory(next: InventoryItem[]) {
    const cleaned = next.filter((item) => item.name.trim())
    const cleanedRecipes = recipeRows.map((recipe) => ({ ...recipe, lines: recipe.lines.filter((line) => line.inventoryItemId && line.quantity > 0 && cleaned.some((item) => item.id === line.inventoryItemId)) })).filter((recipe) => recipe.productId && recipe.lines.length)
    setInventoryRows(cleaned); setRecipeRows(cleanedRecipes)
    const updated = { ...establishment, appearance: { theme: 'light' as const, contrast: 'standard' as const, brightness: 100, ...establishment.appearance, inventoryItems: cleaned, productRecipes: cleanedRecipes } }
    await db.settings.put(updated)
    await enqueueSync('Establishment', updated.id, 'UPDATE', updated)
    setInventoryMessage('Estoque salvo. A baixa automática usa a ficha técnica dos produtos.')
  }
  const [logoBusy, setLogoBusy] = useState(false)
  const [logoMessage, setLogoMessage] = useState('')
  async function saveLogoUpdatedAt(logoUpdatedAt: string | undefined) {
    const updated = { ...establishment, appearance: { theme: 'light' as const, contrast: 'standard' as const, brightness: 100, ...establishment.appearance, logoUpdatedAt } }
    await db.settings.put(updated)
    await enqueueSync('Establishment', updated.id, 'UPDATE', updated)
  }
  async function uploadLogo(file: File) {
    setLogoBusy(true); setLogoMessage('')
    try {
      const imageBase64 = await compressProductImage(file)
      const result = await tenantAccountRequest('/api/establishment/image', { method: 'PUT', body: JSON.stringify({ imageBase64 }) }) as { version?: number }
      await saveLogoUpdatedAt(String(result.version ?? Date.now()))
      setLogoMessage('Foto de perfil salva. Ela já aparece no painel e no cardápio do QR.')
    } catch (cause) {
      setLogoMessage(cause instanceof Error ? cause.message : 'Não foi possível salvar a foto. Confira a conexão e tente de novo.')
    } finally { setLogoBusy(false) }
  }
  async function removeLogo() {
    setLogoBusy(true); setLogoMessage('')
    try {
      await tenantAccountRequest('/api/establishment/image', { method: 'DELETE' })
      await saveLogoUpdatedAt(undefined)
      setLogoMessage('Foto de perfil removida.')
    } catch (cause) {
      setLogoMessage(cause instanceof Error ? cause.message : 'Não foi possível remover a foto.')
    } finally { setLogoBusy(false) }
  }
  const [logLevel, setLogLevel] = useState<'ALL' | 'INFO' | 'WARN' | 'ERROR'>('ALL')
  const [logSearch, setLogSearch] = useState('')
  const systemLogs = useLiveQuery(() => db.systemLogs.orderBy('createdAt').reverse().limit(500).toArray(), []) ?? []
  const visibleLogs = systemLogs.filter((log) => (logLevel === 'ALL' || log.level === logLevel) && (!logSearch.trim() || `${log.category} ${log.message} ${log.details ?? ''}`.toLocaleLowerCase('pt-BR').includes(logSearch.trim().toLocaleLowerCase('pt-BR'))))
  const savedPolicy = useLiveQuery(() => db.retentionPolicies.get('establishment'), [])
  const policy = normalizeRetentionPolicy(savedPolicy ? { operationalDays: savedPolicy.operationalDays, archiveDays: savedPolicy.archiveDays, financialDays: savedPolicy.financialDays } : undefined)
  return <section className="module-page settings-page">
    <div className="module-toolbar"><div><p className="eyebrow">PREFERÊNCIAS DO SISTEMA</p><h2>Configurações</h2><p>Ajuste os dados do negócio e a leitura da tela para cada ambiente.</p></div></div>
    <div className="settings-layout">
    <nav className="settings-sidebar" aria-label="Categorias de configurações">
      {settingsCategories.map((category) => { const Icon = category.icon; return <button key={category.id} type="button" className={settingsSection === category.id ? 'settings-category active' : 'settings-category'} aria-current={settingsSection === category.id || undefined} onClick={() => setSettingsSection(category.id)}><Icon size={17} />{category.label}</button> })}
    </nav>
    <div className="settings-content">
    <form className="settings-form" onSubmit={onSubmit}>
      <section className="settings-section" hidden={settingsSection !== 'geral'}>
        <div><h3>Estabelecimento</h3><p>Esses dados aparecem na operação e nos registros.</p></div>
        <div className="settings-grid">
          <label>Nome<input name="name" defaultValue={establishment.name} required /></label>
          <label>Telefone<input name="phone" defaultValue={establishment.phone} required /></label>
          <label className="full-field">Endereço<input name="address" defaultValue={establishment.address} /></label>
          <div className="profile-photo-field full-field">
            <span>Foto de perfil do estabelecimento</span>
            <div className="profile-photo-row">
              <EstablishmentAvatar className="profile-photo-preview" establishment={establishment} fallback={establishment.name.slice(0, 1).toUpperCase()} />
              <div>
                <label className="secondary-action profile-photo-button">{logoBusy ? 'Enviando...' : establishment.appearance?.logoUpdatedAt ? 'Trocar foto' : 'Enviar foto'}<input type="file" accept="image/*" hidden disabled={logoBusy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void uploadLogo(file) }} /></label>
                {establishment.appearance?.logoUpdatedAt && <button type="button" className="danger-action" disabled={logoBusy} onClick={() => void removeLogo()}>Remover foto</button>}
                <p className="settings-info">Aparece no painel e em destaque no cardápio do QR. A foto fica em arquivo local no servidor, fora do banco de dados.</p>
                {logoMessage && <p className="settings-info" role="status">{logoMessage}</p>}
              </div>
            </div>
          </div>
          <label>Taxa de serviço (%)<input name="serviceChargeRate" type="number" min="0" max="100" step="0.1" defaultValue={establishment.serviceChargeRate * 100} /></label>
          <p className="settings-info full-field">A taxa é opcional: o fechamento inicia sem ela e o operador adiciona ou retira no pagamento. Ao salvar, o percentual novo vale para as comandas abertas e para os próximos pedidos pelo QR da mesa.</p>
          <p className="settings-info full-field">Pedidos finalizados e cancelados saem da cozinha após 1 hora. Você também pode arquivá-los manualmente; eles continuam no Histórico.</p>
        </div>
      </section>
      <section className="settings-section" hidden={settingsSection !== 'pix'}>
        <div><h3>Recebimento por Pix</h3><p>Cadastre a chave Pix do estabelecimento. No fechamento, ao escolher PIX, o Brubar gera o QR Code já com o valor exato da comanda (com ou sem taxa de serviço) e o código copia e cola.</p></div>
        <div className="settings-grid">
          <label className="full-field">Chave Pix<input name="pixKey" defaultValue={appearance.pixKey} placeholder="CPF, CNPJ, e-mail, telefone com DDD ou chave aleatória" autoComplete="off" /></label>
          <label>Nome do recebedor<input name="pixReceiverName" defaultValue={appearance.pixReceiverName} placeholder={establishment.name} /></label>
          <label>Cidade<input name="pixCity" defaultValue={appearance.pixCity} placeholder="Ex.: Aparecida de Goiânia" /></label>
          <p className="settings-info full-field">Por segurança, alterar a chave Pix, o recebedor ou a cidade pede a senha de login da conta ao salvar. Confira no aplicativo do banco se o pagamento caiu antes de confirmar no Brubar: o QR é gerado no aparelho e o sistema não lê sua conta. O comprovante da comanda não tem valor fiscal; a nota ao consumidor (NFC-e, conforme o estado e o regime do CNPJ) continua sendo emitida pelo emissor fiscal do estabelecimento.</p>
        </div>
      </section>
      <section className="settings-section" hidden={settingsSection !== 'funcionarios'}>
        <div><h3>Funcionários</h3><p>{teamAvailable ? 'Cadastre quem atende as mesas. Na tela da mesa você escolhe o funcionário responsável e ele aparece nos detalhes do Histórico.' : 'O cadastro de funcionários faz parte do plano Pro. Faça upgrade para atribuir quem atende cada mesa e ver isso no Histórico.'}</p></div>
        {teamAvailable ? <div className="settings-grid">
          <input type="hidden" name="employeeSection" value="1" />
          {employeeRows.map((row, index) => <div className="employee-row full-field" key={index}>
            <label>Nome do funcionário<input name="employeeName" value={row.name} onChange={(event) => setEmployeeRows((rows) => rows.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item))} placeholder="Ex.: Carlos" /></label>
            <label>Função<input name="employeeRole" value={row.role} onChange={(event) => setEmployeeRows((rows) => rows.map((item, itemIndex) => itemIndex === index ? { ...item, role: event.target.value } : item))} placeholder="Ex.: Garçom" /></label>
            <button type="button" className="secondary-action" onClick={() => setEmployeeRows((rows) => rows.filter((_, itemIndex) => itemIndex !== index))}>Remover</button>
          </div>)}
          <button type="button" className="secondary-action" onClick={() => setEmployeeRows((rows) => [...rows, { name: '', role: '' }])}>Adicionar funcionário</button>
          <p className="settings-info full-field">Salve as alterações para o funcionário aparecer na escolha da mesa. Remover da lista não apaga o nome dos atendimentos já registrados no Histórico.</p>
        </div> : <p className="settings-info">Disponível a partir do plano Pro.</p>}
      </section>
      <section className="settings-section" hidden={settingsSection !== 'cupons'}>
        <div><h3>Cupons do cliente</h3><p>Crie cupons de desconto para divulgar aos clientes. O operador aplica o código no fechamento da comanda e o desconto aparece separado no recibo. Recurso do plano Premium.</p></div>
        <div className="settings-grid">
          {couponRows.map((coupon, index) => <div className="employee-row full-field" key={coupon.id}>
            <label>Código<input aria-label="Código do cupom" value={coupon.code} onChange={(event) => setCouponRows((rows) => rows.map((item, itemIndex) => itemIndex === index ? { ...item, code: event.target.value } : item))} placeholder="Ex.: BEMVINDO10" /></label>
            <label>Tipo<select aria-label="Tipo do cupom" value={coupon.kind} onChange={(event) => setCouponRows((rows) => rows.map((item, itemIndex) => itemIndex === index ? { ...item, kind: event.target.value as CustomerCoupon['kind'] } : item))}><option value="PERCENT">Percentual (%)</option><option value="FIXED">Valor fixo (centavos)</option></select></label>
            <label>Valor<input aria-label="Valor do cupom" type="number" min="0" value={coupon.value} onChange={(event) => setCouponRows((rows) => rows.map((item, itemIndex) => itemIndex === index ? { ...item, value: Number(event.target.value) || 0 } : item))} /></label>
            <label>Limite de usos<input aria-label="Limite de usos" type="number" min="0" value={coupon.maxUses ?? ''} onChange={(event) => setCouponRows((rows) => rows.map((item, itemIndex) => itemIndex === index ? { ...item, maxUses: event.target.value ? Number(event.target.value) : undefined } : item))} placeholder="Sem limite" /></label>
            <label>Validade<input aria-label="Validade do cupom" type="date" value={coupon.expiresAt?.slice(0, 10) ?? ''} onChange={(event) => setCouponRows((rows) => rows.map((item, itemIndex) => itemIndex === index ? { ...item, expiresAt: event.target.value || undefined } : item))} /></label>
            <label>Ativo<input aria-label="Cupom ativo" type="checkbox" checked={coupon.active} onChange={(event) => setCouponRows((rows) => rows.map((item, itemIndex) => itemIndex === index ? { ...item, active: event.target.checked } : item))} /></label>
            <span>{coupon.usedCount} uso(s)</span>
            <button type="button" className="secondary-action" onClick={() => setCouponRows((rows) => rows.filter((_, itemIndex) => itemIndex !== index))}>Remover</button>
          </div>)}
          <button type="button" className="secondary-action" onClick={() => setCouponRows((rows) => [...rows, { id: makeId('coupon'), code: '', kind: 'PERCENT', value: 10, active: true, usedCount: 0 }])}>Adicionar cupom</button>
          <button type="button" className="confirm-button" onClick={() => void saveCoupons(couponRows)}>Salvar cupons</button>
          {couponMessage && <p className="settings-info full-field" role="status">{couponMessage}</p>}
        </div>
      </section>
      <section className="settings-section" hidden={settingsSection !== 'fidelidade'}>
        <div><h3>Programa de fidelidade</h3><p>Cliente ganha 1 ponto a cada R$ 1 pago e resgata 100 pontos por R$ 5 de desconto. O operador informa o telefone do cliente no fechamento da comanda. Recurso do plano Premium.</p></div>
        <div className="settings-grid">
          {(appearance.loyaltyAccounts ?? []).length ? (appearance.loyaltyAccounts ?? []).map((account: LoyaltyAccount) => <div className="employee-row full-field" key={account.phone}><span>{account.name ?? 'Cliente'} · {account.phone}</span><strong>{account.points} ponto(s)</strong></div>) : <p className="settings-info full-field">Nenhum cliente pontuou ainda. Informe o telefone no fechamento para começar.</p>}
        </div>
      </section>
      <section className="settings-section" hidden={settingsSection !== 'estoque'}>
        <div><h3>Controle de estoque</h3><p>Cadastre os insumos e o estoque mínimo. A venda baixa automaticamente pela ficha técnica do produto e o painel avisa quando passar do mínimo. Recurso do plano Premium.</p></div>
        <div className="settings-grid">
          {inventoryRows.map((item, index) => <div className="employee-row full-field" key={item.id}>
            <label>Insumo<input aria-label="Nome do insumo" value={item.name} onChange={(event) => setInventoryRows((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, name: event.target.value } : row))} placeholder="Ex.: Pão de hambúrguer" /></label>
            <label>Unidade<input aria-label="Unidade" value={item.unit} onChange={(event) => setInventoryRows((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, unit: event.target.value } : row))} placeholder="un, kg, L" /></label>
            <label>Quantidade<input aria-label="Quantidade em estoque" type="number" step="0.01" value={item.quantity} onChange={(event) => setInventoryRows((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: Number(event.target.value) || 0 } : row))} /></label>
            <label>Estoque mínimo<input aria-label="Estoque mínimo" type="number" step="0.01" min="0" value={item.minQuantity} onChange={(event) => setInventoryRows((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, minQuantity: Number(event.target.value) || 0 } : row))} /></label>
            <span>{item.quantity <= item.minQuantity ? '⚠ Estoque baixo' : 'OK'}</span>
            <button type="button" className="secondary-action" onClick={() => setInventoryRows((rows) => rows.map((row, rowIndex) => rowIndex === index ? addStock([row], row.id, 10)[0] : row))}>+10 entrada</button>
            <button type="button" className="secondary-action" onClick={() => setInventoryRows((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}>Remover</button>
          </div>)}
          <button type="button" className="secondary-action" onClick={() => setInventoryRows((rows) => [...rows, { id: makeId('inventory'), name: '', unit: 'un', quantity: 0, minQuantity: 0 }])}>Adicionar insumo</button>
          <button type="button" className="confirm-button" onClick={() => void saveInventory(inventoryRows)}>Salvar estoque</button>
          {inventoryMessage && <p className="settings-info full-field" role="status">{inventoryMessage}</p>}
          <div className="full-field"><h4>Ficha técnica dos produtos</h4><p className="settings-info">Associe insumos aos produtos para a baixa automática acontecer na venda. Produto sem ficha não baixa estoque. Salve o estoque depois de montar as fichas.</p></div>
          {recipeRows.map((recipe, recipeIndex) => <div className="employee-row full-field" key={recipeIndex}>
            <label>Produto<select aria-label="Produto da ficha técnica" value={recipe.productId} onChange={(event) => setRecipeRows((rows) => rows.map((row, rowIndex) => rowIndex === recipeIndex ? { ...row, productId: event.target.value } : row))}><option value="">Escolha o produto</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
            {recipe.lines.map((line, lineIndex) => <span key={lineIndex} className="employee-row">
              <label>Insumo<select aria-label="Insumo da ficha técnica" value={line.inventoryItemId} onChange={(event) => setRecipeRows((rows) => rows.map((row, rowIndex) => rowIndex === recipeIndex ? { ...row, lines: row.lines.map((item, itemIndex) => itemIndex === lineIndex ? { ...item, inventoryItemId: event.target.value } : item) } : row))}><option value="">Escolha o insumo</option>{inventoryRows.filter((item) => item.name.trim()).map((item) => <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}</select></label>
              <label>Qtd por venda<input aria-label="Quantidade por venda" type="number" step="0.01" min="0" value={line.quantity} onChange={(event) => setRecipeRows((rows) => rows.map((row, rowIndex) => rowIndex === recipeIndex ? { ...row, lines: row.lines.map((item, itemIndex) => itemIndex === lineIndex ? { ...item, quantity: Number(event.target.value) || 0 } : item) } : row))} /></label>
              <button type="button" className="secondary-action" onClick={() => setRecipeRows((rows) => rows.map((row, rowIndex) => rowIndex === recipeIndex ? { ...row, lines: row.lines.filter((_, itemIndex) => itemIndex !== lineIndex) } : row))}>Remover insumo</button>
            </span>)}
            <button type="button" className="secondary-action" onClick={() => setRecipeRows((rows) => rows.map((row, rowIndex) => rowIndex === recipeIndex ? { ...row, lines: [...row.lines, { inventoryItemId: '', quantity: 1 }] } : row))}>Adicionar insumo à ficha</button>
            <button type="button" className="secondary-action" onClick={() => setRecipeRows((rows) => rows.filter((_, rowIndex) => rowIndex !== recipeIndex))}>Remover ficha</button>
          </div>)}
          <button type="button" className="secondary-action" onClick={() => setRecipeRows((rows) => [...rows, { productId: '', lines: [{ inventoryItemId: '', quantity: 1 }] }])}>Adicionar ficha técnica</button>
        </div>
      </section>
      <section className="settings-section" hidden={settingsSection !== 'aparencia'}>
        <div><h3>Aparência e acessibilidade</h3><p>Use alto contraste em telas com muita luz. O brilho afeta somente esta aplicação.</p></div>
        <div className="settings-grid">
          <label>Tema<select name="theme" defaultValue={appearance.theme} onChange={(event) => { document.documentElement.dataset.brubarTheme = event.currentTarget.value }}><option value="light">Claro</option><option value="dark">Escuro</option></select></label>
          <label>Contraste<select name="contrast" defaultValue={appearance.contrast} onChange={(event) => { document.documentElement.dataset.brubarContrast = event.currentTarget.value }}><option value="standard">Padrão</option><option value="high">Alto contraste</option></select></label>
          <label>Idioma<select name="language" defaultValue={getLanguage()} onChange={(event) => setLanguage(event.currentTarget.value as AppLanguage)}><option value="pt-BR">Português (Brasil)</option><option value="en">English</option></select></label>
          <p className="settings-info full-field">O idioma vale somente para este dispositivo e não altera a conta nem outros usuários.</p>
          <label className="full-field">Brilho <strong className="range-value">{Math.min(100, Math.max(50, appearance.brightness))}%</strong><input name="brightness" type="range" min="50" max="100" defaultValue={Math.min(100, Math.max(50, appearance.brightness))} onChange={(event) => { document.documentElement.style.setProperty('--brubar-brightness', String(Number(event.currentTarget.value) / 100)); const label = event.currentTarget.parentElement?.querySelector('.range-value'); if (label) label.textContent = `${event.currentTarget.value}%` }} /></label>
          <label className="startup-audio-setting full-field"><span><strong>Som de abertura</strong><small>Silencie a animação inicial do aplicativo.</small></span><input name="startupSound" type="checkbox" defaultChecked={localStorage.getItem('brubar-startup-sound') !== 'off'} /></label>
        </div>
      </section>
      <section className="settings-section" hidden={settingsSection !== 'retencao'}>
        <div><h3>Retenção e proteção financeira</h3><p>Os dados pessoais são retirados da operação antiga. Totais, pagamentos e relatórios financeiros são preservados em ledger.</p></div>
        <div className="settings-grid">
          <label>Operação detalhada (dias)<input key={policy.operationalDays} name="operationalRetention" type="number" min="30" max="365" defaultValue={policy.operationalDays} /></label>
          <label>Arquivo operacional (dias)<input key={policy.archiveDays} name="archiveRetention" type="number" min="30" max="2555" defaultValue={policy.archiveDays} /></label>
          <label className="full-field">Retenção financeira (dias)<input key={policy.financialDays} name="financialRetention" type="number" min="365" max="2555" defaultValue={policy.financialDays} /></label>
          <p className="settings-info full-field">Padrão seguro: 90 dias de operação detalhada e 2555 dias de registros financeiros. Ajustes não apagam histórico automaticamente nem migram dados existentes.</p>
        </div>
      </section>
      <div className="settings-save-bar" hidden={settingsSection === 'dados' || settingsSection === 'logs'}><span>Confira os dados antes de salvar.</span><button className="confirm-button settings-save" type="submit">Salvar alterações</button></div>
    </form>
    <section className="settings-section data-actions" hidden={settingsSection !== 'dados'}>
      <div><h3>Dados deste dispositivo</h3><p>O Brubar salva a operação localmente para funcionar sem internet.</p></div>
      <div className="settings-actions">
        <button type="button" className="secondary-action" onClick={onClearCache}>Limpar cache do app</button>
        <button type="button" className="secondary-action" onClick={onRetrySync}>Reprocessar operações pendentes</button>
        {!isSyncConfigured() && <button type="button" className="danger-action" onClick={onResetData}>Apagar dados e refazer cadastro</button>}
      </div>
    </section>
    <section className="settings-section logs-section" hidden={settingsSection !== 'logs'}>
      <div><h3>Logs do sistema</h3><p>O Brubar registra os acontecimentos deste dispositivo por {SYSTEM_LOG_RETENTION_DAYS} dias: abertura, operações, quedas de internet, falhas de sincronização e erros. Serve para o suporte encontrar onde falhou. Senhas, tokens e chaves nunca entram no log.</p></div>
      <div className="logs-panel">
        <div className="logs-toolbar">
          <select aria-label="Filtrar logs por nível" value={logLevel} onChange={(event) => setLogLevel(event.target.value as typeof logLevel)}>
            <option value="ALL">Todos os níveis</option><option value="INFO">Informações</option><option value="WARN">Avisos</option><option value="ERROR">Erros</option>
          </select>
          <input aria-label="Buscar nos logs" placeholder="Buscar nos logs" value={logSearch} onChange={(event) => setLogSearch(event.target.value)} />
          <button type="button" className="secondary-action" onClick={() => { void navigator.clipboard?.writeText(formatSystemLogs([...visibleLogs].reverse())) }}>Copiar logs</button>
          <button type="button" className="secondary-action" onClick={() => { const blob = new Blob([formatSystemLogs([...visibleLogs].reverse())], { type: 'text/plain;charset=utf-8' }); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = 'brubar-logs.txt'; link.click(); URL.revokeObjectURL(url) }}>Baixar logs</button>
          <button type="button" className="danger-action" onClick={() => { void db.systemLogs.clear() }}>Limpar logs</button>
        </div>
        <p className="settings-info">{visibleLogs.length} registro(s) nos últimos {SYSTEM_LOG_RETENTION_DAYS} dias. Registros mais antigos são apagados automaticamente.</p>
        <div className="logs-list">
          {visibleLogs.length ? visibleLogs.map((log) => <article className={`log-entry log-${log.level.toLocaleLowerCase()}`} key={log.id}>
            <span className="log-level">{log.level === 'ERROR' ? 'Erro' : log.level === 'WARN' ? 'Aviso' : 'Info'}</span>
            <div><strong>{log.message}</strong>{log.details && <small>{log.details}</small>}<small>{new Date(log.createdAt).toLocaleString(getLocale())} · {log.category}</small></div>
          </article>) : <p className="settings-info">Nenhum log neste filtro ainda. Os acontecimentos aparecem aqui conforme o sistema é usado.</p>}
        </div>
      </div>
    </section>
    </div>
    </div>
  </section>
}

function SubscriptionProfile({ profile, busy, error, onPlanChange, onCancel }: { profile?: AccountProfile; busy: boolean; error: string; onPlanChange: (planName: string) => void; onCancel: (reason: string) => void }) {
  if (!profile) return <section className="module-page subscription-page"><header className="subscription-heading"><div><p className="eyebrow">MINHA ASSINATURA</p><h2>Minha assinatura</h2><p>Planos disponíveis neste dispositivo.</p></div><div className="subscription-status-chip status-trial"><span>Situação</span><strong>Local</strong></div></header>{error && <p className="account-action-error" role="alert">{error}</p>}<div className="subscription-cards">{SUBSCRIPTION_PLANS.map((plan, index) => <article className={`subscription-card${plan.name === 'Essencial' ? ' is-current' : ''}`} key={plan.name}>{plan.name === 'Essencial' && <span className="subscription-ribbon">Plano atual</span>}<div className="subscription-plan-title"><span>{index === 0 ? '✦' : index === 1 ? '↗' : '♛'}</span><h3>{plan.name}</h3></div><p>{plan.description}</p><div className="subscription-price">{new Intl.NumberFormat(getLocale(), { style: 'currency', currency: 'BRL' }).format(plan.monthlyAmountCents / 100)}<small>/mês</small></div><ul>{plan.features.map((feature) => <li key={feature.key}>{feature.status === 'AVAILABLE' ? <Check size={16} /> : <span aria-hidden="true">◯</span>}<span>{feature.name}</span></li>)}</ul></article>)}</div></section>
  const tenant = profile.tenant
  const currentDate = tenant.nextDueAt ?? tenant.trialEndsAt
  const currentStatus = tenant.subscriptionStatus === 'ACTIVE' ? 'Ativa' : tenant.subscriptionStatus === 'TRIAL' ? 'Em período de teste' : tenant.subscriptionStatus === 'PAST_DUE' ? 'Pagamento pendente' : tenant.subscriptionStatus === 'SUSPENDED' ? 'Suspensa' : tenant.subscriptionStatus === 'CANCELED' ? 'Cancelada' : tenant.subscriptionStatus
  const plans = profile.availablePlans?.length ? profile.availablePlans : SUBSCRIPTION_PLANS
  const currentPlan = plans.find((plan) => plan.name === tenant.planName)
  const currentSortOrder = 'sortOrder' in (currentPlan ?? {}) ? (currentPlan as { sortOrder: number }).sortOrder : plans.findIndex((plan) => plan.name === tenant.planName)
  const recommendedName = tenant.planName === 'Essencial' ? 'Pro' : tenant.planName === 'Pro' ? 'Premium' : 'Premium'
  const availableFeatures = tenant.plan?.features.filter((feature) => feature.status === 'AVAILABLE') ?? []
  const trialActive = tenant.subscriptionStatus === 'TRIAL' && Boolean(tenant.trialEndsAt && new Date(tenant.trialEndsAt).getTime() > new Date().getTime())
  const trialDaysRemaining = trialActive && tenant.trialEndsAt ? Math.max(0, Math.ceil((new Date(tenant.trialEndsAt).getTime() - new Date().getTime()) / (24 * 60 * 60 * 1000))) : 0

  function submitCancellation(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const reason = String(data.get('reason') ?? '').trim()
    if (!reason) return
    if (!window.confirm('Enviar solicitação de cancelamento ao Brubar? O acesso continuará ativo até a equipe confirmar o cancelamento.')) return
    onCancel(reason)
  }

  return <section className="module-page subscription-page">
    <header className="subscription-heading">
      <div><p className="eyebrow">MINHA ASSINATURA</p><h2>Minha assinatura</h2><p>Gerencie seu plano, cobrança e recursos disponíveis.</p></div>
      <div className={`subscription-status-chip status-${tenant.subscriptionStatus.toLowerCase()}`}><span>Situação</span><strong>{currentStatus}</strong></div>
    </header>
    {profile.pendingPlanChangeRequest && <div className="subscription-notice" role="status"><strong>Alteração registrada</strong><span>Seu plano solicitado está registrado no CRM e será atualizado pela equipe.</span></div>}
    {tenant.cancellationRequestedAt && <div className="subscription-notice cancellation-pending" role="status"><strong>Cancelamento solicitado</strong><span>Solicitado em {new Date(tenant.cancellationRequestedAt).toLocaleDateString(getLocale())}. O acesso permanece ativo até o Brubar confirmar.</span></div>}
    {error && <p className="account-action-error" role="alert">{error}</p>}
    <section className="subscription-access">
      <div className="subscription-detail-heading"><div><p className="eyebrow">SEU PLANO</p><h3>Acesso disponível neste plano</h3></div><span>{tenant.planName}</span></div>
      {tenant.plan?.features?.length ? <div className="subscription-access-grid">
        {tenant.plan.features.map((feature) => {
          const available = feature.status === 'AVAILABLE'
          return <article className={available ? 'is-available' : 'is-unavailable'} key={feature.key}>
            <span>{available ? <Check size={15} /> : <span aria-hidden="true">◷</span>}</span>
            <div><strong>{feature.name}</strong><small>{available ? 'Incluído no seu plano' : feature.status === 'FUTURE' ? 'Em breve — não disponível' : 'Não incluído neste plano'}</small></div>
          </article>
        })}
      </div> : <p>Não há funcionalidades configuradas para este plano.</p>}
    </section>

    <div className="subscription-overview">
      <article className="subscription-current-card">
        <span>Plano contratado</span>
        <h3>{tenant.planName}</h3>
        <strong>{new Intl.NumberFormat(getLocale(), { style: 'currency', currency: 'BRL' }).format(tenant.monthlyAmountCents / 100)}<small>/mês</small></strong>
        <div className="subscription-overview-grid">
          <div><span>Renovação</span><b>{currentDate ? new Date(currentDate).toLocaleDateString(getLocale()) : 'Não definida'}</b></div>
          <div><span>Situação</span><b>{currentStatus}</b></div>
          <div><span>Limite de usuários</span><b>{tenant.plan?.maxUsers === 0 ? 'Ilimitado' : tenant.plan?.maxUsers ? `Até ${tenant.plan.maxUsers}` : 'Não definido'}</b></div>
        </div>
      </article>
      <article className="subscription-trial-card">
        <span>{trialActive ? 'Período de teste ativo' : tenant.subscriptionStatus === 'TRIAL' ? 'Período de teste encerrado' : 'Cobrança da assinatura'}</span>
        {trialActive ? <h3>{trialDaysRemaining} dia{trialDaysRemaining === 1 ? '' : 's'} restante{trialDaysRemaining === 1 ? '' : 's'}</h3> : <h3>{tenant.subscriptionStatus === 'TRIAL' ? 'Sem período ativo' : currentStatus}</h3>}
        <p>{tenant.trialEndsAt ? `Término em ${new Date(tenant.trialEndsAt).toLocaleDateString(getLocale())}.` : 'Não há período de teste configurado.'} Durante o teste não é necessário criar cobrança automática.</p>
      </article>
    </div>

    <div className="subscription-section-heading"><div><p className="eyebrow">COMPARAÇÃO</p><h3>Escolha seu plano</h3></div><span>O Plano recomendado está destacado</span></div>
    <div className="subscription-cards">
      {plans.map((plan, index) => {
        const isCurrent = tenant.planName === plan.name
        const planSortOrder = 'sortOrder' in plan ? plan.sortOrder : index
        const isHigher = planSortOrder > currentSortOrder
        const isLower = planSortOrder < currentSortOrder
        const isRecommended = plan.name === recommendedName && !isCurrent
        return <article className={`subscription-card${isCurrent ? ' is-current' : ''}${isRecommended ? ' is-featured' : ''}`} key={plan.name}>
          {isCurrent && <span className="subscription-ribbon">Seu plano atual</span>}
          {isRecommended && <span className="subscription-ribbon is-popular">Plano recomendado</span>}
          <div className="subscription-plan-title"><span>{index === 0 ? '✦' : index === 1 ? '↗' : '♛'}</span><h3>{plan.name}</h3></div>
          <p>{plan.description}</p>
          <div className="subscription-price">{new Intl.NumberFormat(getLocale(), { style: 'currency', currency: 'BRL' }).format(plan.monthlyAmountCents / 100)}<small>/mês</small></div>
          <p className="subscription-user-limit">{plan.maxUsers === 0 ? 'Usuários ilimitados' : `Até ${plan.maxUsers} usuário${plan.maxUsers === 1 ? '' : 's'}`}</p>
          <ul>{plan.features.map((feature) => <li key={feature.key} className={feature.status !== 'AVAILABLE' ? 'future-feature' : ''}>{feature.status === 'AVAILABLE' ? <Check size={16} /> : <span aria-hidden="true">◷</span>}<span>{feature.name}{feature.status === 'FUTURE' ? ' — em breve' : feature.status === 'DISABLED' ? ' — indisponível' : ''}</span></li>)}</ul>
          <button type="button" className={isRecommended ? 'subscription-upgrade primary' : 'subscription-upgrade'} disabled={busy || isCurrent || Boolean(profile.pendingPlanChangeRequest)} onClick={() => onPlanChange(plan.name)}>
            {isCurrent ? 'Plano atual' : profile.pendingPlanChangeRequest ? 'Aguardando análise' : isHigher ? `Solicitar upgrade para ${plan.name}` : isLower ? `Solicitar downgrade para ${plan.name}` : 'Selecionar plano'}
          </button>
        </article>
      })}
    </div>

    <div className="subscription-details-grid">
      <section className="subscription-detail-card">
        <div className="subscription-detail-heading"><div><p className="eyebrow">INCLUÍDO</p><h3>Funcionalidades disponíveis</h3></div><span>{availableFeatures.length} recurso(s)</span></div>
        {availableFeatures.length ? <ul className="subscription-feature-list">{availableFeatures.map((feature) => <li key={feature.key}><Check size={15} /><span>{feature.name}</span></li>)}</ul> : <p>Nenhuma funcionalidade disponível foi configurada para este plano.</p>}
      </section>
      <section className="subscription-detail-card">
        <div className="subscription-detail-heading"><div><p className="eyebrow">UTILIZAÇÃO</p><h3>Limites do plano</h3></div></div>
        <div className="subscription-limit-list">
          <div><span>Usuários</span><strong>{tenant.plan?.maxUsers === 0 ? 'Ilimitados' : tenant.plan?.maxUsers ? `Máximo de ${tenant.plan.maxUsers}` : 'Consulte o plano'}</strong></div>
          <div><span>Mesas</span><strong>{tenant.planName === 'Essencial' ? 'Gestão básica' : 'Gestão completa'}</strong></div>
          <div><span>Pedidos digitais</span><strong>Disponível</strong></div>
          <div><span>Cozinha</span><strong>{tenant.planName === 'Essencial' ? 'Não incluído' : 'Disponível'}</strong></div>
        </div>
      </section>
    </div>

    <section className="subscription-detail-card subscription-payments">
      <div className="subscription-detail-heading"><div><p className="eyebrow">FINANCEIRO</p><h3>Histórico de pagamentos</h3></div><span>{profile.payments.length} registro(s)</span></div>
      {profile.payments.length ? <div className="subscription-payment-list">{profile.payments.map((payment) => <article key={payment.id}>
        <div><strong>{new Intl.NumberFormat(getLocale(), { style: 'currency', currency: 'BRL' }).format(payment.amountCents / 100)}</strong><span>{payment.method} · {payment.provider} · {payment.status}</span></div>
        <div><span>Pago em</span><strong>{new Date(payment.paidAt).toLocaleDateString(getLocale())}</strong></div>
        <div><span>Período válido até</span><strong>{payment.periodEndsAt ? new Date(payment.periodEndsAt).toLocaleDateString(getLocale()) : 'Não informado'}</strong></div>
        {payment.reference && <small>Ref.: {payment.reference}</small>}
        {payment.prorationCents > 0 && <small>Proporcional: {new Intl.NumberFormat(getLocale(), { style: 'currency', currency: 'BRL' }).format(payment.prorationCents / 100)}</small>}
      </article>)}</div> : <p className="subscription-empty-payment">Nenhum pagamento registrado pela equipe Brubar.</p>}
    </section>

    <section className="subscription-cancellation">
      <div><p className="eyebrow">CANCELAMENTO</p><h3>Solicitar cancelamento</h3><p>O cancelamento só é confirmado pelo Brubar. A assinatura permanece ativa até a equipe concluir o atendimento.</p></div>
      {tenant.cancellationRequestedAt ? <button type="button" className="subscription-cancel-button" disabled>Cancelamento solicitado</button> : <form onSubmit={submitCancellation}>
        <label>Motivo<textarea name="reason" rows={3} maxLength={1000} minLength={3} placeholder="Conte-nos brevemente o motivo do cancelamento" required /></label>
        <button type="submit" className="subscription-cancel-button" disabled={busy}>Solicitar cancelamento</button>
      </form>}
    </section>

    <div className="subscription-footnotes"><span><strong>Alteração acompanhada</strong>Upgrade e downgrade dependem da aprovação do CRM.</span><span><strong>Pagamento manual</strong>O Brubar registra cada pagamento recebido.</span><span><strong>Suporte Brubar</strong>Abra um ticket pela aba Suporte.</span></div>
  </section>
}

function EmptyState({ icon, title, text }: { icon: ReactNode; title: string; text: string }) { return <div className="empty-module">{icon}<strong>{title}</strong><span>{text}</span></div> }
function TableModal({ onClose, onSubmit }: { onClose: () => void; onSubmit: (event: SubmitEvent<HTMLFormElement>) => void }) { return <div className="modal-backdrop"><div className="small-modal"><div className="modal-header"><div><p className="eyebrow">CADASTRO</p><h2>Nova mesa</h2></div><button className="icon-button" onClick={onClose} title="Fechar"><X size={19} /></button></div><form onSubmit={onSubmit} className="table-form"><label>Nome da mesa<input name="name" placeholder="Ex.: Mesa 01" autoFocus required /></label><label>Setor <span>(opcional)</span><input name="sector" placeholder="Salão, Varanda ou Balcão" /></label><p className="settings-info">Ao salvar, o QR de atendimento desta mesa é criado automaticamente para imprimir e deixar na mesa.</p><button className="confirm-button" type="submit">Salvar mesa e criar QR <Check size={18} /></button></form></div></div> }
function ProductModal({ product, categories, defaultCategory, onClose, onSubmit }: { product?: Product; categories: string[]; defaultCategory?: string; onClose: () => void; onSubmit: (event: SubmitEvent<HTMLFormElement>) => void }) {
  const categoryOptions = [...new Set([...categories, ...(product?.category ? [product.category] : [])])]
  const [preview, setPreview] = useState<string>()
  const currentImage = product ? productImageUrl(product) : undefined
  return <div className="modal-backdrop"><div className="small-modal product-modal"><div className="modal-header"><div><p className="eyebrow">CARDÁPIO</p><h2>{product ? 'Editar produto' : 'Novo produto'}</h2></div><button className="icon-button" onClick={onClose} title="Fechar"><X size={19} /></button></div>
    <form onSubmit={onSubmit} className="table-form">
      <label>Categoria do cardápio<select name="category" defaultValue={product?.category ?? defaultCategory ?? categoryOptions[0] ?? 'Geral'} required>{(categoryOptions.length ? categoryOptions : ['Geral']).map((category) => <option key={category} value={category}>{category}</option>)}</select></label>
      <label>Nome do produto<input name="name" defaultValue={product?.name} placeholder="Ex.: X-Bacon" autoFocus required /></label>
      <label>Descrição <span>(opcional)</span><input name="description" defaultValue={product?.description} placeholder="Ingredientes ou detalhes" /></label>
      <label>Preço (R$)<input name="price" defaultValue={product ? (product.priceCents / 100).toFixed(2).replace('.', ',') : ''} placeholder="0,00" inputMode="decimal" required /></label>
      <label>Foto do prato <span>(opcional, aparece no QR do cliente)</span>
        <span className="product-photo-field">
          {(preview || currentImage) && <img src={preview ?? currentImage} alt="Foto do produto" />}
          <input name="image" type="file" accept="image/*" onChange={(event) => { const file = event.target.files?.[0]; setPreview(file ? URL.createObjectURL(file) : undefined) }} />
        </span>
      </label>
      {currentImage && !preview && <label className="product-photo-remove"><input name="removeImage" type="checkbox" /> Remover a foto atual</label>}
      <button className="confirm-button" type="submit">Salvar produto <Check size={18} /></button>
    </form></div></div>
}
function OrderDrawer({ table, comandas, activeOrder, employees, teamAvailable, onAssignServer, products, totalCents, clock, onSelectOrder, onNewSalon, onQr, query, onQuery, onAdd, onQuantity, onClose, onCheckout }: { table: VenueTable; comandas: Order[]; activeOrder: Order; employees: Employee[]; teamAvailable: boolean; onAssignServer: (name: string) => void; products: Product[]; totalCents: number; clock: number; onSelectOrder: (orderId: string) => void; onNewSalon: () => void; onQr: () => void; query: string; onQuery: (value: string) => void; onAdd: (product: Product) => void; onQuantity: (productId: string, delta: number) => void; onClose: () => void; onCheckout: () => void }) {
  const sessionOpenedAt = table.openedAt ?? comandas.map((order) => order.openedAt).sort()[0]
  const tableTotal = comandas.reduce((sum, order) => sum + orderSubtotalCents(order), 0)
  // Comanda vazia não vira aba: só aparece quando é a selecionada (lançando pelo salão).
  const visibleComandas = comandas.filter((order) => order.items.length > 0 || order.id === activeOrder.id)
  const hasHiddenSalon = comandas.some((order) => !isQrOrder(order) && order.items.length === 0 && order.id !== activeOrder.id)
  return <section className="order-drawer">
    <div className="drawer-header">
      <div>
        <p className="eyebrow">ATENDIMENTO · DESDE {formatTime(sessionOpenedAt)} · {elapsedLabel(sessionOpenedAt, clock)}</p>
        <h2>{table.name}</h2>
        <span className="drawer-subtitle">{visibleComandas.length} comanda(s) separada(s) · total da mesa {formatCurrency(tableTotal)} sem taxa</span>
        {teamAvailable && <label className="drawer-server">Funcionário atendendo<select aria-label="Funcionário atendendo esta mesa" value={employees.some((employee) => employee.name === table.attendantName) ? table.attendantName : ''} onChange={(event) => onAssignServer(event.target.value)}><option value="">{employees.length ? 'Selecionar funcionário' : 'Cadastre em Configurações'}</option>{employees.map((employee) => <option key={employee.id} value={employee.name}>{employee.name}{employee.role ? ` · ${employee.role}` : ''}</option>)}</select></label>}
      </div>
      <div className="drawer-header-actions">
        <button className="icon-button" onClick={onQr} title={`QR de atendimento da ${table.name}`} aria-label={`QR de atendimento da ${table.name}`}><QrCode size={18} /></button>
        <button className="icon-button" onClick={onClose} title="Fechar atendimento" aria-label="Fechar atendimento"><X size={19} /></button>
      </div>
    </div>
    <div className="comanda-list" role="tablist" aria-label="Comandas da mesa">
      {visibleComandas.map((order) => <button key={order.id} type="button" role="tab" aria-selected={order.id === activeOrder.id} className={`comanda-chip ${order.id === activeOrder.id ? 'selected' : ''}`} onClick={() => onSelectOrder(order.id)}>
        <strong>{comandaLabel(order)}{isQrOrder(order) ? ' · QR' : ''}</strong>
        <span>desde {formatTime(order.openedAt)} · {formatCurrency(orderSubtotalCents(order))}</span>
      </button>)}
      {(!comandas.some((order) => !isQrOrder(order)) || hasHiddenSalon) && <button type="button" className="comanda-chip comanda-new" onClick={onNewSalon}><Plus size={14} /> Comanda do salão</button>}
    </div>
    <div className="drawer-search"><Search size={17} /><input value={query} onChange={(event) => onQuery(event.target.value)} placeholder={`Buscar no cardápio para ${comandaLabel(activeOrder)}`} /></div>
    <div className="product-list">{products.length ? products.filter((product) => product.name.toLowerCase().includes(query.toLowerCase())).map((product) => <button className="product-row" key={product.id} onClick={() => onAdd(product)}>{productImageUrl(product) ? <img className="product-thumb-photo" src={productImageUrl(product)} alt="" loading="lazy" /> : <div className="product-thumb">{product.name.slice(0, 1)}</div>}<div className="product-info"><strong>{product.name}</strong><span>{product.description}</span></div><b>{formatCurrency(product.priceCents)}</b><Plus size={17} /></button>) : <EmptyState icon={<PackagePlus size={25} />} title="Cardápio vazio" text="Cadastre produtos no Cardápio." />}</div>
    <div className="order-summary">
      <div className="order-summary-head"><span>Comanda de {comandaLabel(activeOrder)}</span><span>{activeOrder.items.reduce((sum, item) => sum + item.quantity, 0)} itens</span></div>
      {activeOrder.items.length === 0 ? <div className="empty-order"><ReceiptText size={27} /><span>Comanda vazia</span><small>Toque em um produto para adicionar</small></div> : activeOrder.items.map((item) => <div className="order-line" key={item.id}><div><strong>{item.quantity}x {item.name}</strong><span>{formatCurrency(item.priceCents * item.quantity)}</span></div><div className="quantity-control"><button onClick={() => onQuantity(item.id, -1)} aria-label={`Diminuir ${item.name}`}>−</button><span>{item.quantity}</span><button onClick={() => onQuantity(item.id, 1)} aria-label={`Aumentar ${item.name}`}>+</button></div></div>)}
      <div className="total-line"><span>Total sem taxa</span><strong>{formatCurrency(totalCents)}</strong></div>
      <p className="drawer-tax-note">Taxa de serviço de {(activeOrder.serviceChargeRate * 100).toLocaleString(getLocale())}% é opcional e decidida no fechamento desta comanda.</p>
      <button className="checkout-button" disabled={!activeOrder.items.length} onClick={onCheckout}><CreditCard size={18} /> Fechar comanda de {comandaLabel(activeOrder)}</button>
    </div>
  </section>
}

function TableQrModal({ table, comandas, clock, onClose }: { table: VenueTable; comandas: Order[]; clock: number; onClose: () => void }) {
  const slug = localStorage.getItem('brubar-public-slug')
  const menuUrl = slug ? `${window.location.origin}/menu/${encodeURIComponent(slug)}?mesa=${encodeURIComponent(table.id)}` : ''
  const sessionOpenedAt = table.openedAt ?? comandas.map((order) => order.openedAt).sort()[0]
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="table-qr-modal qr-print-area" role="dialog" aria-modal="true" aria-label={`QR de atendimento da ${table.name}`}>
      <div className="modal-header"><div><p className="eyebrow">QR DE ATENDIMENTO</p><h2>{table.name} · {table.sector}</h2></div><button className="icon-button" onClick={onClose} title="Fechar" aria-label="Fechar"><X size={19} /></button></div>
      <div className="table-qr-body">
        {comandas.length
          ? <p className="table-qr-session"><Clock3 size={15} /> Atendimento em andamento desde {formatTime(sessionOpenedAt)} · {elapsedLabel(sessionOpenedAt, clock)} · {comandas.length} comanda(s). Termina quando a última comanda for paga.</p>
          : <p className="table-qr-session">QR pronto para deixar na mesa. O atendimento começa na abertura da mesa ou no primeiro pedido do cliente e termina quando a última comanda for paga.</p>}
        {menuUrl ? <>
          <QRCodeSVG value={menuUrl} size={240} level="M" />
          <strong className="table-qr-name">{table.name}</strong>
          <span className="table-qr-hint">Escaneie para ver o cardápio, pedir e acompanhar seu atendimento.</span>
          <a href={menuUrl} target="_blank" rel="noreferrer">{menuUrl}</a>
          <div className="table-qr-actions">
            <button type="button" onClick={() => void navigator.clipboard.writeText(menuUrl).then(() => window.alert('Link copiado.')).catch(() => window.alert('Não foi possível acessar a área de transferência.'))}><Copy size={16} /> Copiar link</button>
            <button type="button" onClick={() => window.print()}><Printer size={16} /> Imprimir QR</button>
          </div>
        </> : <p>Entre no painel do Brubar online para carregar o link exclusivo deste estabelecimento.</p>}
      </div>
    </section>
  </div>
}

function CheckoutModal({ order, establishment, tableName, couponsAvailable, loyaltyAvailable, onClose, onConfirm }: { order: Order; establishment: Establishment; tableName?: string; totalCents: number; couponsAvailable: boolean; loyaltyAvailable: boolean; onClose: () => void; onConfirm: (payment: { method: PaymentMethod; receivedCents?: number; serviceChargeRate: number; couponId?: string; discountCents?: number; loyaltyPhone?: string; loyaltyPointsUsed?: number }) => void }) { const [method, setMethod] = useState<PaymentMethod>('PIX'); const [received, setReceived] = useState(''); const [includeService, setIncludeService] = useState(false); const rate = includeService ? order.serviceChargeRate : 0; const [couponCode, setCouponCode] = useState(''); const [appliedCoupon, setAppliedCoupon] = useState<{ id: string; code: string; discountCents: number } | undefined>(); const [couponError, setCouponError] = useState(''); const subtotal = calculateCheckout({ lines: toOrderLines(order.items), discountCents: 0, serviceChargeRate: 0 }); const [loyaltyPhone, setLoyaltyPhone] = useState(''); const [loyaltyApplied, setLoyaltyApplied] = useState<{ pointsUsed: number; discountCents: number } | undefined>(); const [loyaltyMessage, setLoyaltyMessage] = useState(''); const baseDiscountCents = Math.min(subtotal.subtotalCents, appliedCoupon?.discountCents ?? order.discountCents); const loyalty = effectiveRedemption(loyaltyApplied, subtotal.subtotalCents - baseDiscountCents); const discountCents = baseDiscountCents + loyalty.discountCents; function applyLoyalty() { const result = redeemDiscount(establishment.appearance?.loyaltyAccounts ?? [], loyaltyPhone, subtotal.subtotalCents - baseDiscountCents); if (!result.ok) { setLoyaltyMessage(result.reason); setLoyaltyApplied(undefined); return } setLoyaltyApplied({ pointsUsed: result.pointsUsed, discountCents: result.discountCents }); setLoyaltyMessage(`Resgate aplicado: ${result.pointsUsed} pontos = -${formatCurrency(result.discountCents)}`) } const service = calculateCheckout({ lines: toOrderLines(order.items), discountCents, serviceChargeRate: rate }); function applyCoupon() { const result = evaluateCoupon(establishment.appearance?.customerCoupons ?? [], couponCode, subtotal.subtotalCents); if (!result.ok) { setCouponError(result.reason); setAppliedCoupon(undefined); return } setCouponError(''); setAppliedCoupon({ id: result.coupon.id, code: result.coupon.code, discountCents: result.discountCents }) } const total = service.totalCents; const receivedCents = parsePriceCents(received || '0'); const changeCents = receivedCents - total; const canConfirm = method !== 'CASH' || receivedCents >= total; const pixPayload = method === 'PIX' && establishment.appearance?.pixKey ? buildPixPayload({ key: establishment.appearance.pixKey, receiverName: establishment.appearance.pixReceiverName || establishment.name, city: establishment.appearance.pixCity || 'Brasil', amountCents: total, txid: `BRUBAR${order.id}` }) : null; const [pixCopied, setPixCopied] = useState(false); return <div className="modal-backdrop"><div className="checkout-modal"><div className="modal-header"><div><p className="eyebrow">FECHAMENTO · {tableName ?? 'Mesa'} · {comandaLabel(order)}</p><h2>Conferir e receber</h2></div><button className="icon-button" onClick={onClose} title="Voltar"><X size={19} /></button></div><div className="receipt-preview">{order.items.map((item) => <div key={item.id}><span>{item.quantity}x {item.name}</span><b>{formatCurrency(item.quantity * item.priceCents)}</b></div>)}<hr /><div><span>Subtotal</span><b>{formatCurrency(subtotal.subtotalCents)}</b></div>{discountCents > 0 && <div><span>Desconto{appliedCoupon ? ` (cupom ${appliedCoupon.code})` : ''}</span><b>-{formatCurrency(discountCents)}</b></div>}<div><span>Taxa de serviço opcional ({(order.serviceChargeRate * 100).toLocaleString(getLocale())}%)</span><b>{formatCurrency(service.serviceChargeCents)}</b></div><div className="grand-total"><span>Total a pagar</span><b>{formatCurrency(total)}</b></div></div>{loyaltyAvailable && <div className="coupon-apply"><label>Telefone do cliente (fidelidade)<input aria-label="Telefone fidelidade" value={loyaltyPhone} onChange={(event) => setLoyaltyPhone(event.target.value)} placeholder="(62) 99999-0000" inputMode="tel" /></label><button type="button" className="small-action" onClick={applyLoyalty}>Resgatar pontos</button>{loyaltyMessage && <span className={loyaltyApplied ? 'coupon-ok' : 'coupon-error'} role="status">{loyaltyMessage}</span>}<span className="coupon-ok">1 ponto por R$ 1 pago · 100 pontos = R$ 5</span></div>}{couponsAvailable && <div className="coupon-apply"><label>Cupom do cliente<input aria-label="Código do cupom" value={couponCode} onChange={(event) => setCouponCode(event.target.value)} placeholder="Ex.: BEMVINDO10" /></label><button type="button" className="small-action" onClick={applyCoupon}>Aplicar cupom</button>{couponError && <span className="coupon-error" role="alert">{couponError}</span>}{appliedCoupon && <span className="coupon-ok">Cupom {appliedCoupon.code} aplicado: -{formatCurrency(appliedCoupon.discountCents)}</span>}</div>}<button type="button" className="service-toggle" onClick={() => setIncludeService(!includeService)}>{includeService ? 'Retirar taxa de serviço' : 'Adicionar taxa de serviço (opcional)'}</button><p className="payment-label">Forma de pagamento</p><div className="payment-options"><button className={`payment-option ${method === 'PIX' ? 'selected' : ''}`} onClick={() => setMethod('PIX')}><span>PIX</span><small>Pagamento instantâneo</small></button><button className={`payment-option ${method === 'CASH' ? 'selected' : ''}`} onClick={() => setMethod('CASH')}><span>Dinheiro</span><small>Registrar troco</small></button><button className={`payment-option ${method === 'DEBIT' ? 'selected' : ''}`} onClick={() => setMethod('DEBIT')}><span>Débito</span><small>Sem dados de cartão</small></button><button className={`payment-option ${method === 'CREDIT' ? 'selected' : ''}`} onClick={() => setMethod('CREDIT')}><span>Crédito</span><small>Sem dados de cartão</small></button><button className={`payment-option ${method === 'OTHER' ? 'selected' : ''}`} onClick={() => setMethod('OTHER')}><span>Outro</span><small>Registro manual</small></button></div>{method === 'PIX' && (pixPayload ? <div className="pix-checkout"><QRCodeSVG value={pixPayload} size={190} includeMargin /><div><strong>Pix de {formatCurrency(total)}</strong><span>Cliente escaneia e paga o valor exato desta comanda. Confira o recebimento no banco antes de confirmar.</span><button type="button" className="small-action" onClick={() => { void navigator.clipboard?.writeText(pixPayload); setPixCopied(true) }}><Copy size={14} /> {pixCopied ? 'Código copiado' : 'Copiar código Pix (copia e cola)'}</button></div></div> : <p className="pix-missing">Nenhuma chave Pix cadastrada. Cadastre em Configurações &gt; Recebimento por Pix para gerar o QR Code com o valor da comanda.</p>)}{method === 'CASH' && <div className="cash-fields"><label>Valor recebido (R$)<input value={received} onChange={(event) => setReceived(event.target.value)} placeholder="0,00" inputMode="decimal" autoFocus /></label><strong className={changeCents < 0 ? 'missing-cash' : ''}>{changeCents < 0 ? `Faltam ${formatCurrency(Math.abs(changeCents))}` : `Troco: ${formatCurrency(changeCents)}`}</strong></div>}<button className="confirm-button" disabled={!canConfirm} onClick={() => onConfirm({ method, serviceChargeRate: rate, receivedCents: method === 'CASH' ? receivedCents : undefined, couponId: appliedCoupon?.id, discountCents, loyaltyPhone: loyaltyPhone || undefined, loyaltyPointsUsed: loyaltyApplied ? loyalty.pointsUsed : undefined })}><Check size={18} /> Confirmar pagamento</button><p className="secure-note">Pagamento registrado no Brubar. Este comprovante de comanda não tem valor fiscal; emita a NFC-e pelo emissor fiscal quando exigida. Dados de cartão não são armazenados.</p></div></div> }

export default App