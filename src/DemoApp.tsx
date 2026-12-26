import { useEffect, useRef, useState } from 'react'
import { ArrowRight, BarChart3, Check, ChevronRight, ClipboardList, CreditCard, Grid2X2, LayoutDashboard, Minus, Plus, QrCode, RotateCcw, ShoppingBag, UsersRound, UtensilsCrossed, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { addDemoOrder, createDemoSeed, DEMO_ORDER_LIMIT, DEMO_PRODUCTS, DEMO_STORAGE_KEY, demoOrderTotal, parseDemoState, type DemoOrder, type DemoState } from './domain/demo'
import { formatCurrency } from './domain/finance'
import { SUBSCRIPTION_PLANS } from './domain/subscription-plans'
import './demo.css'

type DemoView = 'overview' | 'tables' | 'menu' | 'kitchen' | 'reports' | 'team' | 'plans' | 'qr' | 'customer'
const views = [
  { id: 'overview', label: 'Visão geral', icon: LayoutDashboard },
  { id: 'tables', label: 'Mesas e comandas', icon: Grid2X2 },
  { id: 'menu', label: 'Cardápio', icon: ShoppingBag },
  { id: 'kitchen', label: 'Cozinha', icon: UtensilsCrossed },
  { id: 'reports', label: 'Vendas', icon: BarChart3 },
  { id: 'team', label: 'Equipe', icon: UsersRound },
  { id: 'plans', label: 'Planos', icon: CreditCard },
  { id: 'qr', label: 'Cardápio QR', icon: QrCode },
] as const
const statusNames: Record<DemoOrder['status'], string> = { RECEIVED: 'Recebido', PREPARING: 'Em preparo', READY: 'Pronto', COMPLETED: 'Concluído' }
const statusNext: Partial<Record<DemoOrder['status'], DemoOrder['status']>> = { RECEIVED: 'PREPARING', PREPARING: 'READY', READY: 'COMPLETED' }
const statusAction: Partial<Record<DemoOrder['status'], string>> = { RECEIVED: 'Iniciar preparo', PREPARING: 'Marcar pronto', READY: 'Concluir pedido' }
const employeeNames = ['Lia Martins', 'Caio Oliveira', 'Nina Costa']

function readDemo(): DemoState {
  try {
    const stored = parseDemoState(localStorage.getItem(DEMO_STORAGE_KEY))
    if (stored) return stored
    const seed = createDemoSeed()
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(seed))
    return seed
  } catch { return createDemoSeed() }
}

function demoUrl() {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin)
  url.hash = 'demo-menu'
  return url.href
}

export default function DemoApp() {
  const [state, setState] = useState(readDemo)
  const [view, setView] = useState<DemoView>(() => window.location.hash === '#demo-menu' ? 'customer' : 'overview')
  const [cart, setCart] = useState<Record<string, number>>({})
  const [table, setTable] = useState(1)
  const [lastOrderId, setLastOrderId] = useState<string>()
  const [error, setError] = useState('')
  const lastSubmission = useRef(0)
  const paidOrders = state.orders.filter((order) => order.paid)
  const revenue = paidOrders.reduce((sum, order) => sum + demoOrderTotal(order), 0)
  const openOrders = state.orders.filter((order) => !order.paid)
  const qrUrl = demoUrl()

  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === DEMO_STORAGE_KEY) setState(parseDemoState(event.newValue) ?? createDemoSeed())
    }
    window.addEventListener('storage', update)
    return () => window.removeEventListener('storage', update)
  }, [])
  useEffect(() => {
    const updateView = () => { if (window.location.hash === '#demo-menu') setView('customer') }
    window.addEventListener('hashchange', updateView)
    return () => window.removeEventListener('hashchange', updateView)
  }, [])

  function updateState(next: DemoState) {
    try { localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(next)) } catch { setError('Não foi possível salvar a demonstração neste navegador.') }
    setState(next)
  }
  function restore() {
    if (!window.confirm('Restaurar apenas os dados desta demonstração neste navegador?')) return
    setError('')
    updateState(createDemoSeed())
    setCart({})
    setLastOrderId(undefined)
    setView('overview')
  }
  function changeQuantity(productId: string, delta: number) {
    setCart((current) => ({ ...current, [productId]: Math.max(0, Math.min(10, (current[productId] ?? 0) + delta)) }))
  }
  function submitOrder() {
    const items = DEMO_PRODUCTS.flatMap((product) => cart[product.id] ? [{ productId: product.id, quantity: cart[product.id] }] : [])
    if (!items.length) return
    if (Date.now() - lastSubmission.current < 2000) { setError('Aguarde alguns segundos antes de enviar outro pedido.'); return }
    try {
      const next = addDemoOrder(state, table, items)
      lastSubmission.current = Date.now()
      setError('')
      updateState(next)
      setLastOrderId(next.orders[0].id)
      setCart({})
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível criar o pedido.') }
  }
  function advance(order: DemoOrder) {
    const next = statusNext[order.status]
    if (next) updateState({ ...state, orders: state.orders.map((item) => item.id === order.id ? { ...item, status: next } : item) })
  }
  function pay(order: DemoOrder) {
    updateState({ ...state, orders: state.orders.map((item) => item.id === order.id ? { ...item, status: 'COMPLETED', paid: true } : item) })
  }
  const chosenItems = DEMO_PRODUCTS.filter((product) => cart[product.id])
  const cartTotal = chosenItems.reduce((sum, product) => sum + product.priceCents * cart[product.id], 0)
  const selectedOrder = state.orders.find((order) => order.id === lastOrderId)

  return <div className="demo-shell">
    <aside className="demo-sidebar">
      <div className="demo-brand"><span className="demo-mark">B</span><strong>BRU<span>BAR!</span></strong><small>DEMO</small></div>
      <div className="demo-location"><span className="demo-live" /> AMBIENTE DEMONSTRATIVO<strong>Bar da Esquina</strong><small>Dados fictícios neste navegador</small></div>
      <nav aria-label="Navegação da demonstração">{views.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={view === id ? 'active' : ''} onClick={() => { setView(id); setError('') }}><Icon size={18} /><span>{label}</span></button>)}</nav>
      <div className="demo-sidebar-bottom"><button type="button" onClick={restore}><RotateCcw size={17} /> Restaurar demonstração</button><div className="demo-person"><span>LM</span><div><strong>Lia Martins</strong><small>Gerente demonstrativa</small></div></div></div>
    </aside>
    <main className="demo-main">
      <header className="demo-topbar"><div><span className="demo-overline">BAR DA ESQUINA / DEMO</span><h1>{views.find((item) => item.id === view)?.label ?? 'Cardápio digital'}</h1></div><div className="demo-top-actions"><span className="demo-simulation"><span /> Simulação local</span><button className="demo-primary" type="button" onClick={() => { setView('customer'); setLastOrderId(undefined) }}><QrCode size={16} /> Abrir cardápio</button></div></header>
      {error && <div className="demo-error" role="alert">{error}<button type="button" onClick={() => setError('')} aria-label="Fechar aviso"><X size={15} /></button></div>}
      {view === 'overview' && <>
        <div className="demo-heading"><div><p className="demo-overline">OPERAÇÃO DE HOJE</p><h2>O salão está em movimento.</h2><p>Bar da Esquina <span>•</span> Turno demonstrativo</p></div><button className="demo-text-action" type="button" onClick={() => setView('reports')}>Ver vendas <ArrowRight size={16} /></button></div>
        <div className="demo-metrics"><Metric label="Vendas registradas" value={formatCurrency(revenue)} note="Pagamentos simulados" accent="orange" /><Metric label="Pedidos abertos" value={String(openOrders.length).padStart(2, '0')} note="Em atendimento" accent="green" /><Metric label="Mesas ocupadas" value={String(new Set(openOrders.map((order) => order.table)).size).padStart(2, '0')} note="De 8 mesas" accent="blue" /><Metric label="Ticket médio" value={formatCurrency(paidOrders.length ? Math.round(revenue / paidOrders.length) : 0)} note="Por comanda concluída" accent="yellow" /></div>
        <div className="demo-overview-grid"><section className="demo-section"><div className="demo-section-head"><div><p className="demo-overline">SALÃO</p><h3>Mapa de mesas</h3></div><button type="button" onClick={() => setView('tables')}>Ver todas <ChevronRight size={15} /></button></div><div className="demo-mini-tables">{[1, 2, 3, 4, 5, 6, 7, 8].map((number) => { const occupied = openOrders.some((order) => order.table === number); return <button type="button" key={number} className={occupied ? 'occupied' : ''} onClick={() => setView('tables')}><span>MESA</span><strong>{String(number).padStart(2, '0')}</strong><small>{occupied ? 'Ocupada' : 'Disponível'}</small></button> })}</div></section><section className="demo-section demo-activity"><div className="demo-section-head"><div><p className="demo-overline">ACOMPANHAMENTO</p><h3>Pedidos recentes</h3></div><ClipboardList size={19} /></div>{state.orders.slice(0, 4).map((order) => <div className="demo-activity-row" key={order.id}><div><strong>Mesa {String(order.table).padStart(2, '0')}</strong><small>{order.items.length} item(ns) • {formatCurrency(demoOrderTotal(order))}</small></div><Status order={order} /></div>)}<button className="demo-activity-link" type="button" onClick={() => setView('kitchen')}>Abrir cozinha <ArrowRight size={15} /></button></section></div>
      </>}
      {view === 'tables' && <section className="demo-section demo-full"><div className="demo-section-head"><div><p className="demo-overline">ATENDIMENTO</p><h2>Mesas e comandas</h2></div><span className="demo-subtle">8 mesas</span></div><div className="demo-table-grid">{[1, 2, 3, 4, 5, 6, 7, 8].map((number) => { const orders = openOrders.filter((order) => order.table === number); return <article className="demo-table" key={number}><div><span>MESA {String(number).padStart(2, '0')}</span><span className={orders.length ? 'demo-dot busy' : 'demo-dot'} /></div><strong>{orders.length ? 'Ocupada' : 'Disponível'}</strong><small>{orders.length ? `${orders.length} comanda(s) • ${formatCurrency(orders.reduce((sum, order) => sum + demoOrderTotal(order), 0))}` : 'Salão principal'}</small>{orders.map((order) => <div className="demo-table-order" key={order.id}><span>{statusNames[order.status]}</span><button type="button" onClick={() => pay(order)}>Fechar conta</button></div>)}</article> })}</div></section>}
      {view === 'menu' && <MenuList />}
      {view === 'kitchen' && <section className="demo-section demo-full"><div className="demo-section-head"><div><p className="demo-overline">PAINEL DE PRODUÇÃO</p><h2>Cozinha</h2></div><span className="demo-subtle">{openOrders.length} pedidos abertos</span></div><div className="demo-board">{(['RECEIVED', 'PREPARING', 'READY', 'COMPLETED'] as const).map((status) => <div className="demo-column" key={status}><div className="demo-column-head"><strong>{statusNames[status]}</strong><span>{state.orders.filter((order) => order.status === status && !order.paid).length}</span></div>{state.orders.filter((order) => order.status === status && !order.paid).map((order) => <article className="demo-order" key={order.id}><div className="demo-order-head"><strong>Mesa {String(order.table).padStart(2, '0')}</strong><span>{new Date(order.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span></div><ul>{order.items.map((item) => <li key={item.productId}>{item.quantity}× {DEMO_PRODUCTS.find((product) => product.id === item.productId)?.name}</li>)}</ul>{statusAction[status] && <button type="button" onClick={() => advance(order)}>{statusAction[status]} <ArrowRight size={14} /></button>}</article>)}</div>)}</div></section>}
      {view === 'reports' && <section className="demo-section demo-full"><div className="demo-section-head"><div><p className="demo-overline">FINANCEIRO DEMONSTRATIVO</p><h2>Vendas do turno</h2></div><span className="demo-subtle">Valores simulados</span></div><div className="demo-metrics demo-report-metrics"><Metric label="Total recebido" value={formatCurrency(revenue)} note="Inclui serviço simulado" accent="orange" /><Metric label="Comandas fechadas" value={String(paidOrders.length)} note="Pagamentos fictícios" accent="green" /><Metric label="Ticket médio" value={formatCurrency(paidOrders.length ? Math.round(revenue / paidOrders.length) : 0)} note="Por comanda" accent="blue" /></div><div className="demo-list-header"><span>COMANDA</span><span>STATUS</span><span>TOTAL</span></div>{paidOrders.map((order) => <div className="demo-sale-row" key={order.id}><strong>Mesa {String(order.table).padStart(2, '0')}</strong><span>Pago • simulado</span><strong>{formatCurrency(demoOrderTotal(order))}</strong></div>)}</section>}
      {view === 'team' && <section className="demo-section demo-full"><div className="demo-section-head"><div><p className="demo-overline">TIME DO SALÃO</p><h2>Equipe</h2></div><span className="demo-subtle">3 perfis fictícios</span></div>{employeeNames.map((name, index) => <div className="demo-team-row" key={name}><span className="demo-avatar">{name.split(' ').map((part) => part[0]).join('')}</span><div><strong>{name}</strong><small>{['Gerente', 'Atendimento', 'Cozinha'][index]}</small></div><span className="demo-team-status">No turno</span></div>)}</section>}
      {view === 'plans' && <section className="demo-section demo-full"><div className="demo-section-head"><div><p className="demo-overline">PLANOS BRUBAR!</p><h2>Para cada momento do negócio</h2></div><span className="demo-subtle">Valores de referência • sem contratação ou cobrança</span></div><div className="demo-plans">{SUBSCRIPTION_PLANS.map((plan) => <article key={plan.name} className={plan.name === 'Pro' ? 'featured' : ''}><div className="demo-plan-top"><span>{plan.name}</span>{plan.name === 'Pro' && <small>DESTAQUE</small>}</div><strong>{formatCurrency(plan.monthlyAmountCents)}<small> / mês</small></strong><p>{plan.description}</p><ul>{plan.features.map((feature) => <li key={feature.key}><Check size={14} /> {feature.name}{feature.status !== 'AVAILABLE' && <span>{feature.status === 'FUTURE' ? 'Em breve' : 'Indisponível'}</span>}</li>)}</ul></article>)}</div></section>}
      {view === 'qr' && <section className="demo-section demo-full"><div className="demo-section-head"><div><p className="demo-overline">CARDÁPIO DIGITAL</p><h2>Experiência por QR Code</h2></div></div><div className="demo-qr-layout"><div className="demo-qr-code"><QRCodeSVG value={qrUrl} size={190} level="M" title="QR Code do Brubar Demo" /></div><div><span className="demo-overline">BAR DA ESQUINA</span><h3>Cardápio demonstrativo</h3><p>Pedidos e pagamentos são fictícios. Cada navegador mantém sua própria demonstração.</p><button className="demo-primary" type="button" onClick={() => { setLastOrderId(undefined); setView('customer') }}>Abrir cardápio <ArrowRight size={15} /></button></div></div></section>}
      {view === 'customer' && <section className="demo-section demo-full"><div className="demo-section-head"><div><p className="demo-overline">CARDÁPIO DIGITAL • DEMONSTRAÇÃO</p><h2>Bar da Esquina</h2><p className="demo-subtle">Um bom encontro começa à mesa.</p></div><button type="button" onClick={() => setView('overview')}>Voltar à operação <ArrowRight size={15} /></button></div>{selectedOrder ? <div className="demo-success"><span><Check size={22} /></span><div><h3>Pedido enviado à cozinha</h3><p>Mesa {String(selectedOrder.table).padStart(2, '0')} • {statusNames[selectedOrder.status]} • {formatCurrency(demoOrderTotal(selectedOrder))}</p><button className="demo-primary" type="button" onClick={() => setView('kitchen')}>Acompanhar na cozinha <ArrowRight size={15} /></button><button className="demo-secondary" type="button" onClick={() => setLastOrderId(undefined)}>Novo pedido</button></div></div> : <div className="demo-customer-layout"><div><div className="demo-product-grid">{DEMO_PRODUCTS.map((product) => <article className="demo-product" key={product.id}><div className="demo-product-icon"><UtensilsCrossed size={19} /></div><div><span>{product.category}</span><strong>{product.name}</strong><small>{product.description}</small><b>{formatCurrency(product.priceCents)}</b></div><div className="demo-quantity"><button type="button" aria-label={`Remover ${product.name}`} disabled={!cart[product.id]} onClick={() => changeQuantity(product.id, -1)}><Minus size={15} /></button><span>{cart[product.id] ?? 0}</span><button type="button" aria-label={`Adicionar ${product.name}`} onClick={() => changeQuantity(product.id, 1)}><Plus size={15} /></button></div></article>)}</div></div><aside className="demo-cart"><p className="demo-overline">SEU PEDIDO</p><h3>À mesa</h3><label>Mesa<select value={table} onChange={(event) => setTable(Number(event.target.value))}>{Array.from({ length: 8 }, (_, index) => <option value={index + 1} key={index}>Mesa {String(index + 1).padStart(2, '0')}</option>)}</select></label><div className="demo-cart-lines">{chosenItems.length ? chosenItems.map((product) => <div key={product.id}><span>{cart[product.id]}× {product.name}</span><strong>{formatCurrency(cart[product.id] * product.priceCents)}</strong></div>) : <p>Seu pedido está vazio.</p>}</div><div className="demo-cart-total"><span>Total com serviço</span><strong>{formatCurrency(Math.round(cartTotal * 1.1))}</strong></div><button className="demo-primary" type="button" onClick={submitOrder} disabled={!chosenItems.length || state.orders.length >= DEMO_ORDER_LIMIT}>Enviar pedido <ArrowRight size={15} /></button><small>Pedido fictício • nenhum pagamento real</small></aside></div>}</section>}
      <footer className="demo-footer"><span>BRUBAR! DEMO</span><span>Experiência demonstrativa • dados fictícios</span><span>{state.orders.length}/{DEMO_ORDER_LIMIT} pedidos</span></footer>
    </main>
  </div>
}

function Metric({ label, value, note, accent }: { label: string; value: string; note: string; accent: string }) {
  return <div className={`demo-metric ${accent}`}><span>{label}</span><strong>{value}</strong><small>{note}</small></div>
}

function Status({ order }: { order: DemoOrder }) {
  return <span className={`demo-status ${order.status.toLowerCase()}`}>{order.paid ? 'Pago' : statusNames[order.status]}</span>
}

function MenuList() {
  return <section className="demo-section demo-full"><div className="demo-section-head"><div><p className="demo-overline">PRODUTOS DO ESTABELECIMENTO</p><h2>Cardápio</h2></div><span className="demo-subtle">{DEMO_PRODUCTS.length} produtos</span></div>{(['Cozinha', 'Bar'] as const).map((category) => <div className="demo-menu-category" key={category}><h3>{category}</h3>{DEMO_PRODUCTS.filter((product) => product.category === category).map((product) => <div className="demo-menu-row" key={product.id}><span className="demo-menu-icon"><UtensilsCrossed size={17} /></span><div><strong>{product.name}</strong><small>{product.description}</small></div><strong>{formatCurrency(product.priceCents)}</strong></div>)}</div>)}</section>
}