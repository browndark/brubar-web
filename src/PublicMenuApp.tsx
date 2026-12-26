import { useEffect, useMemo, useState, type SubmitEvent } from 'react'
import { Check, Clock3, Minus, Plus, Star, Utensils } from 'lucide-react'
import { formatCurrency } from './domain/finance'
import { groupMenuProducts } from './domain/menu-grouping'
import './public-menu.css'

const apiUrl = ((import.meta.env.VITE_API_URL as string | undefined) || (import.meta.env.DEV ? 'http://localhost:8787' : '')).replace(/\/$/, '')
type MenuProduct = { id: string; section: 'FOOD' | 'DRINK'; category: string; name: string; description: string; priceCents: number; imageUrl?: string | null }
type PublicTable = { id: string; name: string; sector: string; status?: string; openedAt: string | null }
type PublicMenu = { establishment: { name: string; phone: string; address?: string; serviceChargeRate: number; imageUrl?: string | null }; table: PublicTable | null; categories?: string[]; products: MenuProduct[] }
type PublicOrderItem = { id: string; name: string; quantity: number; priceCents: number }
type PublicOrderStatus = 'RECEIVED' | 'PREPARING' | 'READY' | 'COMPLETED' | 'CANCELED'
type PublicReview = { rating: number; comment: string | null; createdAt: string }
const statusLabels: Record<PublicOrderStatus, string> = { RECEIVED: 'Pedido recebido', PREPARING: 'Preparando seu pedido', READY: 'Pronto', COMPLETED: 'Pedido entregue', CANCELED: 'Cancelado' }
const formatTime = (iso?: string | Date | null) => iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''

export default function PublicMenuApp({ slug, orderId }: { slug: string; orderId?: string }) {
  const tableId = new URLSearchParams(window.location.search).get('mesa')?.trim() || undefined
  const [menu, setMenu] = useState<PublicMenu>()
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [selectedCategory, setSelectedCategory] = useState<string>()
  const [customerName, setCustomerName] = useState('')
  const [nameError, setNameError] = useState('')
  const [orderStatus, setOrderStatus] = useState<PublicOrderStatus>()
  const [paymentStatus, setPaymentStatus] = useState<string>()
  const [orderTotal, setOrderTotal] = useState(0)
  const [orderItems, setOrderItems] = useState<PublicOrderItem[]>([])
  const [orderTable, setOrderTable] = useState<PublicTable | null>(null)
  const [orderCustomer, setOrderCustomer] = useState('')
  const [orderOpenedAt, setOrderOpenedAt] = useState<string>()
  const [review, setReview] = useState<PublicReview | null>(null)
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const query = tableId ? `?mesa=${encodeURIComponent(tableId)}` : ''
    fetch(`${apiUrl}/api/public/${encodeURIComponent(slug)}/menu${query}`)
      .then(async (response) => {
        const result = await response.json() as PublicMenu & { error?: string }
        if (!response.ok) throw new Error(result.error ?? 'Não foi possível carregar o cardápio.')
        if (active) setMenu(result)
      })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível carregar o cardápio.') })
    return () => { active = false }
  }, [slug, tableId])

  useEffect(() => {
    if (!orderId) return
    let active = true
    const loadStatus = async () => {
      try {
        const response = await fetch(`${apiUrl}/api/public/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderId)}`)
        const result = await response.json() as {
          status?: PublicOrderStatus; paymentStatus?: string; totalCents?: number; serviceChargeRate?: number
          items?: PublicOrderItem[]; table?: PublicTable | null; customerName?: string; openedAt?: string
          review?: PublicReview | null; error?: string
        }
        if (!response.ok) throw new Error(result.error ?? 'Não foi possível consultar o pedido.')
        if (active && result.status) {
          setOrderStatus(result.status)
          setPaymentStatus(result.paymentStatus)
          setOrderTotal(result.totalCents ?? 0)
          setOrderItems(result.items ?? [])
          setOrderTable(result.table ?? null)
          setOrderCustomer(result.customerName ?? '')
          setOrderOpenedAt(result.openedAt)
          setReview(result.review ?? null)
          setError('')
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível consultar o pedido.')
      }
    }
    void loadStatus()
    const timer = window.setInterval(() => { if (!document.hidden) void loadStatus() }, 8000)
    return () => { active = false; window.clearInterval(timer) }
  }, [slug, orderId])

  const cart = useMemo(() => menu?.products.flatMap((product) => {
    const quantity = quantities[product.id] ?? 0
    return quantity > 0 ? [{ product, quantity }] : []
  }) ?? [], [menu, quantities])
  const totalCents = useMemo(() => cart.reduce((total, item) => total + item.product.priceCents * item.quantity, 0), [cart])

  async function submitOrder(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!cart.length || busy) return
    if (!tableId) { setError('Leia o QR Code da sua mesa para fazer o pedido.'); return }
    if (!customerName.trim()) { setNameError('Coloque seu nome para enviar o pedido.'); return }
    setBusy(true); setError('')
    try {
      const requestId = crypto.randomUUID()
      const response = await fetch(`${apiUrl}/api/public/${encodeURIComponent(slug)}/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, customerName: customerName.trim(), tableId, items: cart.map(({ product, quantity }) => ({ productId: product.id, quantity })) }),
      })
      const result = await response.json() as { orderId?: string; error?: string }
      if (!response.ok || !result.orderId) throw new Error(result.error ?? 'Não foi possível enviar o pedido.')
      window.location.assign(`/pedido/${encodeURIComponent(slug)}/${encodeURIComponent(result.orderId)}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível enviar o pedido.')
    } finally {
      setBusy(false)
    }
  }

  async function completePublicOrder() {
    if (!orderId || busy) return
    setBusy(true); setError('')
    try {
      const response = await fetch(`${apiUrl}/api/public/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderId)}/complete`, { method: 'POST' })
      const result = await response.json() as { status?: PublicOrderStatus; error?: string }
      if (!response.ok) throw new Error(result.error ?? 'Não foi possível concluir o pedido.')
      setOrderStatus(result.status ?? 'COMPLETED')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível concluir o pedido.')
    } finally {
      setBusy(false)
    }
  }

  async function submitReview(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!orderId || !rating || busy) return
    setBusy(true); setError('')
    try {
      const response = await fetch(`${apiUrl}/api/public/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderId)}/review`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rating, comment: comment.trim() || undefined }),
      })
      const result = await response.json() as { review?: PublicReview; error?: string }
      if (!response.ok || !result.review) throw new Error(result.error ?? 'Não foi possível enviar a avaliação.')
      setReview(result.review)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível enviar a avaliação.')
    } finally {
      setBusy(false)
    }
  }

  const menuGroups = menu ? groupMenuProducts(menu.products, menu.categories).filter((category) => category.products.length) : []
  const activeCategory = menuGroups.find((category) => category.category === selectedCategory) ?? menuGroups[0]

  if (orderId) {
    const paid = paymentStatus === 'PAID'
  return <main className="public-page">
      <section className="public-card public-status-card">
        <div className="public-brand"><span className="brand-mark">B</span><strong>BRU<span>BAR!</span></strong></div>
        {menu?.establishment.imageUrl && <img className="public-establishment-photo" src={`${apiUrl}${menu.establishment.imageUrl}`} alt="" />}
        <p className="eyebrow">ACOMPANHAMENTO DO ATENDIMENTO</p>
        <h1>{menu?.establishment.name ?? 'Seu pedido'}</h1>
        {(orderTable || orderCustomer) && <p className="public-table-chip">
          {orderTable ? `${orderTable.name} · ${orderTable.sector}` : 'Sua mesa'}
          {orderCustomer ? ` · Comanda de ${orderCustomer}` : ''}
          {orderOpenedAt ? ` · desde ${formatTime(orderOpenedAt)}` : ''}
        </p>}
        {error && <p className="public-error">{error}</p>}
        <div className={`public-status status-${paid ? 'completed' : (orderStatus ?? 'RECEIVED').toLowerCase()}`}>
          <Clock3 size={22} />
          <strong>{paid ? 'Comanda paga. Atendimento encerrado.' : orderStatus ? statusLabels[orderStatus] : 'Consultando pedido...'}</strong>
        </div>
        {!!orderItems.length && <div className="public-order-items">{orderItems.map((item) => <div key={item.id}><span>{item.quantity}x {item.name}</span><strong>{formatCurrency(item.priceCents * item.quantity)}</strong></div>)}</div>}
        {orderStatus && <p className="public-total"><span>{paid ? 'Total pago' : 'Total da sua comanda'}</span><strong>{formatCurrency(orderTotal)}</strong></p>}
        {!paid && orderStatus === 'READY' && <button className="confirm-button public-confirm" type="button" disabled={busy} onClick={() => void completePublicOrder()}>{busy ? 'Concluindo...' : 'Recebi meu pedido'}</button>}
        {!paid && <p className="public-hint">Esta página atualiza automaticamente. Você pode pedir mais itens pelo QR da mesa; eles entram na sua comanda separada.</p>}
        {paid && !review && <form className="public-review" onSubmit={(event) => void submitReview(event)}>
          <p className="eyebrow">ATENDIMENTO ENCERRADO</p>
          <h2>Como foi seu atendimento?</h2>
          <p>Sua nota e seu comentário ficam anexados a este atendimento no histórico do estabelecimento.</p>
          <div className="public-stars" role="radiogroup" aria-label="Nota do atendimento">
            {[1, 2, 3, 4, 5].map((star) => <button key={star} type="button" role="radio" aria-checked={rating === star} aria-label={`${star} estrela${star > 1 ? 's' : ''}`} className={star <= rating ? 'filled' : ''} onClick={() => setRating(star)}><Star size={34} fill={star <= rating ? 'currentColor' : 'none'} /></button>)}
          </div>
          <label>Conte como foi <span>(opcional)</span>
            <textarea value={comment} onChange={(event) => setComment(event.target.value)} maxLength={1000} rows={4} placeholder="O que você achou do atendimento, da comida e do tempo de espera?" />
          </label>
          <button className="confirm-button public-confirm" disabled={!rating || busy}>{busy ? 'Enviando...' : 'Enviar avaliação'} <Check size={18} /></button>
        </form>}
        {paid && review && <section className="public-review public-review-done">
          <p className="eyebrow">AVALIAÇÃO REGISTRADA</p>
          <h2>Obrigado pelo feedback!</h2>
          <div className="public-stars" aria-label={`Nota ${review.rating} de 5`}>
            {[1, 2, 3, 4, 5].map((star) => <span key={star} className={star <= review.rating ? 'filled' : ''}><Star size={30} fill={star <= review.rating ? 'currentColor' : 'none'} /></span>)}
          </div>
          {review.comment && <blockquote>“{review.comment}”</blockquote>}
          <p>Sua avaliação foi anexada a este atendimento no histórico do estabelecimento.</p>
        </section>}
      </section>
    </main>
  }

  return <main className="public-page">
    <section className="public-card">
      <div className="public-brand"><span className="brand-mark">B</span><strong>BRU<span>BAR!</span></strong></div>
      {menu?.establishment.imageUrl && <img className="public-establishment-photo" src={`${apiUrl}${menu.establishment.imageUrl}`} alt="" />}
      <p className="eyebrow">CARDÁPIO DIGITAL</p>
      <h1>{menu?.establishment.name ?? 'Carregando cardápio...'}</h1>
      {menu?.table && <p className="public-table-chip">
        {menu.table.name} · {menu.table.sector}
        {menu.table.openedAt ? ` · Atendimento desde ${formatTime(menu.table.openedAt)}` : ' · O atendimento começa no seu primeiro pedido'}
      </p>}
      {!tableId && menu && <p className="public-error">Leia o QR Code da sua mesa para fazer o pedido. Cada mesa tem seu QR de atendimento.</p>}
      {menu?.establishment.address && <p className="public-hint">{menu.establishment.address}</p>}
      {menu?.establishment.phone && <p className="public-hint">{menu.establishment.phone}</p>}
      {error && <p className="public-error">{error}</p>}
      {!menu && !error && <p className="public-hint">Aguarde enquanto carregamos os produtos.</p>}
      {menu && <form onSubmit={(event) => void submitOrder(event)}>
        {!menu.products.length && <p className="public-hint">Este estabelecimento ainda não publicou produtos.</p>}
        {!!menuGroups.length && <nav className="public-category-nav" aria-label="Categorias do cardápio">
          {menuGroups.map((category) => <button type="button" key={category.category} className={category.category === activeCategory?.category ? 'active' : ''} aria-pressed={category.category === activeCategory?.category} onClick={() => setSelectedCategory(category.category)}>{category.category}</button>)}
        </nav>}
        {activeCategory && [activeCategory].map((category) => <section className="public-menu-section" key={category.category}>
          <div className="public-category" id={`categoria-${encodeURIComponent(category.category)}`}>
            <h2 className="public-category-title">{category.category}</h2>
            <div className="public-products">
              {category.products.map((product) => {
                const quantity = quantities[product.id] ?? 0
                return <article className="public-product" key={product.id}>
                  {product.imageUrl
                    ? <img className="public-product-photo" src={`${apiUrl}${product.imageUrl}`} alt={product.name} loading="lazy" />
                    : <div className="public-product-icon"><Utensils size={18} /></div>}
                  <div className="public-product-info"><strong>{product.name}</strong>{product.description && <small>{product.description}</small>}<b>{formatCurrency(product.priceCents)}</b></div>
                  <div className="public-quantity">
                    {quantity > 0 && <button type="button" className="public-add" aria-label={`Diminuir ${product.name}`} onClick={() => setQuantities((current) => ({ ...current, [product.id]: Math.max(0, (current[product.id] ?? 0) - 1) }))}><Minus size={16} /></button>}
                    {quantity > 0 && <span>{quantity}</span>}
                    <button type="button" className="public-add" aria-label={`Adicionar ${product.name}`} onClick={() => setQuantities((current) => ({ ...current, [product.id]: (current[product.id] ?? 0) + 1 }))}><Plus size={18} /></button>
                  </div>
                </article>
              })}
            </div>
          </div>
        </section>)}
        <div className="public-checkout">
          <label>Seu nome<input value={customerName} onChange={(event) => { setCustomerName(event.target.value); setNameError('') }} maxLength={120} aria-invalid={!!nameError} placeholder="Como podemos te chamar?" /></label>
          {nameError && <p className="public-error" role="alert">{nameError}</p>}
          <div className="public-total"><span>Total da sua comanda</span><strong>{formatCurrency(totalCents)}</strong></div>
          <button className="confirm-button" disabled={!cart.length || busy || !tableId}>{busy ? 'Enviando...' : 'Enviar pedido'}</button>
          <p>Depois de enviar, acompanhe a cozinha nesta tela. Ao pagar, a avaliação do atendimento aparece aqui.</p>
        </div>
      </form>}
    </section>
  </main>
}
