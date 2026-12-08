import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Database, LogOut, Plus, RefreshCw, ShieldCheck } from 'lucide-react'
import './crm.css'

const apiUrl = ((import.meta.env.VITE_API_URL as string | undefined) || (import.meta.env.DEV ? 'http://localhost:8787' : '')).replace(/\/$/, '')
const tokenKey = 'brubar-crm-token'
type SubscriptionStatus = 'TRIAL' | 'ACTIVE' | 'PAST_DUE' | 'SUSPENDED' | 'CANCELED'
type TenantPayment = { id: string; amountCents: number; method: string; paidAt: string; periodStartsAt: string | null; periodEndsAt: string | null; reference: string | null; note: string | null }
type Tenant = {
  id: string
  businessName: string
  contactName: string
  email: string
  phone: string
  planName: string
  monthlyAmountCents: number
  subscriptionStatus: SubscriptionStatus
  trialEndsAt: string | null
  nextDueAt: string | null
  databaseStatus: string
  databaseResourceId: string | null
  legacyImportKey: string | null
  notes: string | null
  createdAt: string
  payments?: TenantPayment[]
}

const statusNames: Record<SubscriptionStatus, string> = { TRIAL: 'Período de teste', ACTIVE: 'Ativa', PAST_DUE: 'Em atraso', SUSPENDED: 'Suspensa', CANCELED: 'Cancelada' }
const dateInput = (value?: string | null) => value ? new Date(value).toISOString().slice(0, 16) : ''
const dateLabel = (value?: string | null) => value ? new Date(value).toLocaleDateString('pt-BR') : 'Não definido'
const money = (cents: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100)

async function request<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers: { ...(init?.headers ?? {}), authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  })
  const data = await response.json() as T & { error?: string }
  if (!response.ok) throw new Error(data.error ?? `Falha na API (${response.status}).`)
  return data
}

export default function CrmApp() {
  const [token, setToken] = useState(() => localStorage.getItem(tokenKey) ?? '')
  const [tenants, setTenants] = useState<Tenant[]>([])
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [databaseIds, setDatabaseIds] = useState<Record<string, string>>({})
  const [expanded, setExpanded] = useState<string>()

  async function loadTenants(currentToken = token) {
    const data = await request<{ tenants: Tenant[] }>('/api/crm/tenants', currentToken)
    setTenants(data.tenants)
  }

  useEffect(() => {
    if (!token) return
    let active = true
    request<{ tenants: Tenant[] }>('/api/crm/tenants', token)
      .then((data) => { if (active) setTenants(data.tenants) })
      .catch((cause: unknown) => {
        if (!active) return
        localStorage.removeItem(tokenKey)
        setToken('')
        setError(cause instanceof Error ? cause.message : 'Não foi possível validar o acesso ao CRM.')
      })
    return () => { active = false }
  }, [token])

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const response = await fetch(`${apiUrl}/api/crm/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })
      const data = await response.json() as { token?: string; error?: string }
      if (!response.ok || !data.token) throw new Error(data.error ?? 'Não foi possível entrar.')
      localStorage.setItem(tokenKey, data.token)
      setToken(data.token)
      setPassword('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Erro ao acessar o CRM.')
    } finally {
      setBusy(false)
    }
  }

  async function createTenant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token) return
    const form = event.currentTarget
    const data = new FormData(form)
    setBusy(true); setError(''); setNotice('')
    try {
      await request('/api/crm/tenants', token, { method: 'POST', body: JSON.stringify({
        businessName: String(data.get('businessName') ?? ''),
        contactName: String(data.get('contactName') ?? ''),
        email: String(data.get('email') ?? ''),
        phone: String(data.get('phone') ?? ''),
        password: String(data.get('password') ?? ''),
        planName: String(data.get('planName') ?? ''),
        monthlyAmountCents: Math.round(Number(data.get('monthlyAmount') ?? 0) * 100),
        trialDays: Number(data.get('trialDays') ?? 14),
        notes: String(data.get('notes') ?? '') || undefined,
      }) })
      form.reset()
      setNotice('Cliente cadastrado. Crie o PostgreSQL no Render e vincule o ID abaixo.')
      await loadTenants()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível cadastrar o cliente.')
    } finally {
      setBusy(false)
    }
  }

  async function linkDatabase(tenant: Tenant, event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const renderDatabaseId = String(data.get('renderDatabaseId') ?? '').trim()
    const copyLegacyData = data.get('copyLegacyData') === 'on'
    if (copyLegacyData && !window.confirm('Importar para este cliente os dados antigos do banco compartilhado? Faça isso somente para o seu estabelecimento, não para um novo cliente.')) return
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/tenants/${tenant.id}/link-database`, token, { method: 'POST', body: JSON.stringify({ renderDatabaseId, copyLegacyData }) })
      setNotice('Banco vinculado e migrations aplicadas. O cliente já pode entrar no aplicativo.')
      await loadTenants()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível vincular o banco.')
      await loadTenants().catch(() => undefined)
    } finally {
      setBusy(false)
    }
  }

  async function updateSubscription(tenant: Tenant, event: FormEvent<HTMLFormElement>) {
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
      await loadTenants()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível atualizar a assinatura.')
    } finally {
      setBusy(false)
    }
  }

  async function addPayment(tenant: Tenant, event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true); setError(''); setNotice('')
    try {
      await request(`/api/crm/tenants/${tenant.id}/payments`, token, { method: 'POST', body: JSON.stringify({
        amountCents: Math.round(Number(data.get('amount') ?? 0) * 100),
        method: String(data.get('method') ?? 'PIX'),
        paidAt: new Date(String(data.get('paidAt'))).toISOString(),
        periodStartsAt: data.get('periodStartsAt') ? new Date(String(data.get('periodStartsAt'))).toISOString() : undefined,
        periodEndsAt: new Date(String(data.get('periodEndsAt'))).toISOString(),
        reference: String(data.get('reference') ?? '') || undefined,
        note: String(data.get('note') ?? '') || undefined,
      }) })
      setNotice('Pagamento registrado e vencimento atualizado.')
      await loadTenants()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível registrar o pagamento.')
    } finally {
      setBusy(false)
    }
  }

  function logout() {
    localStorage.removeItem(tokenKey)
    setToken('')
    setTenants([])
  }

  if (!apiUrl) return <main className="crm-page"><section className="crm-login"><h1>CRM Brubar</h1><p>Configure a URL da API em VITE_API_URL para abrir o CRM.</p></section></main>
  if (!token) return <main className="crm-page"><form className="crm-login" onSubmit={(event) => void login(event)}>
    <div className="crm-brand"><span className="brand-mark">B</span><strong>BRU<span>BAR!</span></strong></div>
    <p className="eyebrow">PAINEL DO PROPRIETÁRIO</p><h1>CRM de assinaturas</h1>
    <p className="crm-muted">Acesse para cadastrar clientes, controlar vencimentos e vincular os bancos dedicados do Render.</p>
    <label>E-mail administrativo<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
    <label>Senha<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
    {error && <p className="crm-error">{error}</p>}
    <button className="confirm-button" disabled={busy}>{busy ? 'Entrando...' : 'Entrar no CRM'} <ArrowRight size={17} /></button>
  </form></main>

  const activeCount = tenants.filter((tenant) => tenant.subscriptionStatus === 'ACTIVE').length
  const trialCount = tenants.filter((tenant) => tenant.subscriptionStatus === 'TRIAL').length
  const overdueCount = tenants.filter((tenant) => tenant.subscriptionStatus === 'PAST_DUE').length
  const monthlyRevenue = tenants.filter((tenant) => tenant.subscriptionStatus === 'ACTIVE').reduce((total, tenant) => total + tenant.monthlyAmountCents, 0)

  return <main className="crm-page crm-dashboard">
    <header className="crm-header"><div><p className="eyebrow">ADMINISTRAÇÃO BRUBAR</p><h1>Clientes e assinaturas</h1><p className="crm-muted">CRM manual: acompanhe os clientes e mantenha cada banco isolado no Render.</p></div><div className="crm-header-actions"><button className="secondary-action" onClick={() => void loadTenants()} disabled={busy}><RefreshCw size={15} /> Atualizar</button><button className="secondary-action" onClick={logout}><LogOut size={15} /> Sair</button></div></header>
    {error && <p className="crm-banner error">{error}</p>}{notice && <p className="crm-banner success">{notice}</p>}
    <section className="crm-metrics"><article><span>Clientes cadastrados</span><strong>{tenants.length}</strong></article><article><span>Assinaturas ativas</span><strong>{activeCount}</strong></article><article><span>Em teste</span><strong>{trialCount}</strong></article><article><span>Em atraso</span><strong>{overdueCount}</strong></article><article><span>Receita mensal ativa</span><strong>{money(monthlyRevenue)}</strong></article></section>
    <section className="crm-panel"><div className="crm-section-title"><div><h2><Plus size={18} /> Novo cliente</h2><p>Crie o cadastro e as credenciais de acesso. O banco será vinculado após a criação manual no Render.</p></div></div>
      <form className="crm-form" onSubmit={(event) => void createTenant(event)}>
        <label>Estabelecimento<input name="businessName" maxLength={120} required /></label><label>Responsável<input name="contactName" maxLength={120} required /></label>
        <label>E-mail de acesso<input name="email" type="email" maxLength={254} required /></label><label>Telefone<input name="phone" type="tel" maxLength={40} required /></label>
        <label>Senha inicial (10+ caracteres)<input name="password" type="password" minLength={10} maxLength={128} required /></label><label>Plano<input name="planName" defaultValue="Mensal" maxLength={80} required /></label>
        <label>Valor mensal (R$)<input name="monthlyAmount" type="number" min="0" step="0.01" defaultValue="0" required /></label><label>Dias de teste<input name="trialDays" type="number" min="0" max="90" defaultValue="14" required /></label>
        <label className="crm-full">Observações<textarea name="notes" rows={2} maxLength={2000} /></label>
        <button className="confirm-button crm-full" disabled={busy}>{busy ? 'Salvando...' : 'Cadastrar cliente'} <Plus size={17} /></button>
      </form>
    </section>
    <section className="crm-client-list"><div className="crm-section-title"><div><h2>Carteira de clientes</h2><p>{tenants.length} cadastro(s)</p></div></div>
      {!tenants.length && <div className="crm-empty"><ShieldCheck size={26} /><strong>CRM pronto para começar</strong><span>Cadastre o primeiro estabelecimento acima.</span></div>}
      {tenants.map((tenant) => {
        const status = tenant.subscriptionStatus as SubscriptionStatus
        const isOpen = expanded === tenant.id
        const canLinkDatabase = tenant.databaseStatus === 'PENDING_DATABASE' || tenant.databaseStatus === 'FAILED'
        const legacyOwner = tenants.find((item) => item.legacyImportKey === 'legacy-data')
        const canImportLegacy = !legacyOwner || legacyOwner.id === tenant.id
        return <article className="crm-client" key={tenant.id}>
          <div className="crm-client-summary">
            <div className="crm-client-name"><span className={`crm-status status-${status.toLowerCase()}`}>{statusNames[status] ?? status}</span><h3>{tenant.businessName}</h3><span>{tenant.contactName} · {tenant.email} · {tenant.phone}</span></div>
            <div className="crm-client-plan"><strong>{tenant.planName}</strong><span>{money(tenant.monthlyAmountCents)}/mês</span></div>
            <div className="crm-client-due"><span>Próximo vencimento</span><strong>{dateLabel(tenant.nextDueAt ?? tenant.trialEndsAt)}</strong></div>
            <div className={`crm-db-state db-${tenant.databaseStatus.toLowerCase()}`}><Database size={16} /><span>{tenant.databaseStatus === 'ACTIVE' ? 'Banco vinculado' : tenant.databaseStatus === 'FAILED' ? 'Falha no vínculo' : tenant.databaseStatus === 'LINKING' ? 'Vinculando...' : 'Aguardando banco'}</span></div>
            <button className="secondary-action" onClick={() => setExpanded(isOpen ? undefined : tenant.id)}>{isOpen ? 'Fechar' : 'Gerenciar'}</button>
          </div>
          {isOpen && <div className="crm-client-details">
            <form className="crm-subscription-form" onSubmit={(event) => void updateSubscription(tenant, event)}>
              <h4>Assinatura e controle de acesso</h4>
              <label>Plano<input name="planName" defaultValue={tenant.planName} required /></label><label>Valor mensal (R$)<input name="monthlyAmount" type="number" min="0" step="0.01" defaultValue={(tenant.monthlyAmountCents / 100).toFixed(2)} required /></label>
              <label>Status<select name="subscriptionStatus" defaultValue={status}>{Object.entries(statusNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
              <label>Fim do teste<input name="trialEndsAt" type="datetime-local" defaultValue={dateInput(tenant.trialEndsAt)} /></label>
              <label>Próximo vencimento<input name="nextDueAt" type="datetime-local" defaultValue={dateInput(tenant.nextDueAt)} /></label>
              <label className="crm-full">Observações<textarea name="notes" rows={2} defaultValue={tenant.notes ?? ''} maxLength={2000} /></label>
              <button className="secondary-action crm-full" disabled={busy}>Salvar assinatura</button>
            </form>
            <form className="crm-database-form" onSubmit={(event) => void linkDatabase(tenant, event)}>
              <h4><Database size={16} /> Banco PostgreSQL do cliente</h4>
              <p>Crie o PostgreSQL no Render, aguarde ficar disponível e informe aqui o ID do recurso. A API buscará as credenciais pelo Render e as guardará criptografadas.</p>
              <label>ID do PostgreSQL no Render<input name="renderDatabaseId" value={databaseIds[tenant.id] ?? tenant.databaseResourceId ?? ''} onChange={(event) => setDatabaseIds((current) => ({ ...current, [tenant.id]: event.target.value }))} placeholder="dpg-..." readOnly={Boolean(tenant.databaseResourceId)} required /></label>
              {tenant.databaseStatus === 'FAILED' && <p>O vínculo falhou. Corrija a causa no Render e tente novamente com o mesmo ID reservado.</p>}
              {canLinkDatabase && canImportLegacy && <label className="crm-checkbox"><input type="checkbox" name="copyLegacyData" defaultChecked={tenant.legacyImportKey === 'legacy-data'} /> Importar dados antigos do banco compartilhado para meu estabelecimento (use somente na conta Brubar antiga)</label>}
              {!canImportLegacy && <p>Os dados antigos já foram reservados para {legacyOwner?.businessName}.</p>}
              <button className="secondary-action" disabled={busy || !canLinkDatabase}>{tenant.databaseStatus === 'ACTIVE' ? 'Banco vinculado' : tenant.databaseStatus === 'LINKING' ? 'Vinculando...' : 'Vincular banco e aplicar migrations'} <ArrowRight size={15} /></button>
            </form>
            <form className="crm-payment-form" onSubmit={(event) => void addPayment(tenant, event)}>
              <h4>Registrar pagamento manual</h4>
              <label>Valor (R$)<input name="amount" type="number" min="0.01" step="0.01" defaultValue={(tenant.monthlyAmountCents / 100).toFixed(2)} required /></label>
              <label>Meio<select name="method"><option value="PIX">PIX</option><option value="TRANSFER">Transferência</option><option value="CASH">Dinheiro</option><option value="OTHER">Outro</option></select></label>
              <label>Pago em<input name="paidAt" type="datetime-local" defaultValue={dateInput(new Date().toISOString())} required /></label>
              <label>Válido até<input name="periodEndsAt" type="datetime-local" defaultValue={dateInput(tenant.nextDueAt)} required /></label>
              <label>Referência<input name="reference" maxLength={120} placeholder="Comprovante/identificador" /></label>
              <label>Observação<input name="note" maxLength={1000} /></label>
              <button className="secondary-action" disabled={busy}>Registrar e ativar até o vencimento</button>
              {!!tenant.payments?.length && <div className="crm-payment-history"><strong>Últimos pagamentos</strong>{tenant.payments.map((payment) => <span key={payment.id}>{dateLabel(payment.paidAt)} · {money(payment.amountCents)} · até {dateLabel(payment.periodEndsAt)}</span>)}</div>}
            </form>
          </div>}
        </article>
      })}
    </section>
  </main>
}
