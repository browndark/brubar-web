import { useEffect, useMemo, useState, type SubmitEvent } from 'react'
import { Check, Clock3, Plus, Utensils } from 'lucide-react'
import { formatCurrency } from './domain/finance'
import './public-menu.css'

const apiUrl = ((import.meta.env.VITE_API_URL as string | undefined) || (import.meta.env.DEV ? 'http://localhost:8787' : '')).replace(/\/$/, '')
type MenuProduct = { id: string; section: 'FOOD' | 'DRINK'; category: string; name: string; description: string; priceCents: number }
type PublicMenu = { establishment: { name: string; phone: string; address?: string; serviceChargeRate: number }; products: MenuProduct[] }
type PublicOrderItem = { id: string; name: string; quantity: number; priceCents: number }
type PublicOrderStatus = 'RECEIVED' | 'PREPARING' | 'READY' | 'COMPLETED' | 'CANCELED'
const statusLabels: Record<PublicOrderStatus, string> = { RECEIVED: 'Pedido recebido', PREPARING: 'Preparando seu pedido', READY: 'Pronto', COMPLETED: 'Finalizado', CANCELED: 'Cancelado' }

export default function PublicMenuApp({ slug, orderId }: { slug: string; orderId?: string }) {
  const [menu, setMenu] = useState<PublicMenu>()
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [customerName, setCustomerName] = useState('')
  const [orderStatus, setOrderStatus] = useState<PublicOrderStatus>()
  const [orderTotal, setOrderTotal] = useState(0)
  const [orderItems, setOrderItems] = useState<PublicOrderItem[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    fetch(`${apiUrl}/api/public/${encodeURIComponent(slug)}/menu`)
      .then(async (response) => {
        const result = await response.json() as PublicMenu & { error?: string }
        if (!response.ok) throw new Error(result.error ?? 'Não foi possível carregar o cardápio.')
        if (active) setMenu(result)
      })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível carregar o cardápio.') })
    return () => { active = false }
  }, [slug])

  useEffect(() => {
    if (!orderId) return
    let active = true
    const loadStatus = async () => {
      try {
        const response = await fetch(`${apiUrl}/api/public/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderId)}`)
        const result = await response.json() as { status?: PublicOrderStatus; totalCents?: number; items?: PublicOrderItem[]; error?: string }
        if (!response.ok) throw new Error(result.error ?? 'Não foi possível consultar o pedido.')
        if (active && result.status) {
          setOrderStatus(result.status)
          setOrderTotal(result.totalCents ?? 0)
          setOrderItems(result.items ?? [])
          setError('')
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível consultar o pedido.')
      }
    }
    void loadStatus()
    const timer = window.setInterval(() => { if (!document.hidden && !['COMPLETED', 'CANCELED'].includes(orderStatus ?? '')) void loadStatus() }, 10000)
    return () => { active = false; window.clearInterval(timer) }
  }, [slug, orderId, orderStatus])

  const cart = useMemo(() => menu?.products.flatMap((product) => {
    const quantity = quantities[product.id] ?? 0
    return quantity > 0 ? [{ product, quantity }] : []
  }) ?? [], [menu, quantities])
  const totalCents = useMemo(() => {
    const subtotal = cart.reduce((total, item) => total + item.product.priceCents * item.quantity, 0)
    return Math.round(subtotal * (1 + (menu?.establishment.serviceChargeRate ?? 0)))
  }, [cart, menu])

  async function submitOrder(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!cart.length || busy) return
    setBusy(true); setError('')
    try {
      const requestId = crypto.randomUUID()
      const tableId = new URLSearchParams(window.location.search).get('mesa')?.trim() || undefined
      const response = await fetch(`${apiUrl}/api/public/${encodeURIComponent(slug)}/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, customerName, tableId, items: cart.map(({ product, quantity }) => ({ productId: product.id, quantity })) }),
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

  if (orderId) return <main className="public-page">
    <section className="public-card public-status-card">
      <div className="public-brand"><span className="brand-mark">B</span><strong>BRU<span>BAR!</span></strong></div>
      <p className="eyebrow">ACOMPANHAMENTO DO PEDIDO</p>
      <h1>{menu?.establishment.name ?? 'Seu pedido'}</h1>
      {error && <p className="public-error">{error}</p>}
      <div className={`public-status status-${(orderStatus ?? 'RECEIVED').toLowerCase()}`}><Clock3 size={22} /><strong>{orderStatus ? statusLabels[orderStatus] : 'Consultando pedido...'}</strong></div>
      {!!orderItems.length && <div className="public-order-items">{orderItems.map((item) => <div key={item.id}><span>{item.quantity}x {item.name}</span><strong>{formatCurrency(item.priceCents * item.quantity)}</strong></div>)}</div>}
      {orderStatus && <p className="public-total">Total: <strong>{formatCurrency(orderTotal)}</strong></p>}
      {orderStatus === 'READY' && <button className="confirm-button" type="button" disabled={busy} onClick={() => void completePublicOrder()}>{busy ? 'Concluindo...' : 'Recebi meu pedido'}</button>}
      {orderStatus === 'COMPLETED' && <p className="public-hint">Pedido concluído e enviado ao histórico.</p>}
      <p className="public-hint">Esta página atualiza automaticamente. O pagamento e a entrega são combinados com o estabelecimento.</p>
    </section>
  </main>

  return <main className="public-page">
    <section className="public-card">
      <div className="public-brand"><span className="brand-mark">B</span><strong>BRU<span>BAR!</span></strong></div>
      <p className="eyebrow">CARDÁPIO DIGITAL</p>
      <h1>{menu?.establishment.name ?? 'Carregando cardápio...'}</h1>
      {menu?.establishment.address && <p className="public-hint">{menu.establishment.address}</p>}
      {menu?.establishment.phone && <p className="public-hint">{menu.establishment.phone}</p>}
      {error && <p className="public-error">{error}</p>}
      {!menu && !error && <p className="public-hint">Aguarde enquanto carregamos os produtos.</p>}
      {menu && <form onSubmit={(event) => void submitOrder(event)}>
        <div className="public-products">
          {!menu.products.length && <p className="public-hint">Este estabelecimento ainda não publicou produtos.</p>}
          {menu.products.map((product) => <article className="public-product" key={product.id}>
            <div className="public-product-icon"><Utensils size={18} /></div>
            <div className="public-product-info"><span>{product.category}</span><strong>{product.name}</strong>{product.description && <small>{product.description}</small>}</div>
            <b>{formatCurrency(product.priceCents)}</b>
            <button type="button" className="public-add" aria-label={`Adicionar ${product.name}`} onClick={() => setQuantities((current) => ({ ...current, [product.id]: (current[product.id] ?? 0) + 1 }))}><Plus size={18} />{quantities[product.id] ? <span>{quantities[product.id]}</span> : null}</button>
          </article>)}
        </div>
        <div className="public-checkout">
          <label>Seu nome<input value={customerName} onChange={(event) => setCustomerName(event.target.value)} maxLength={120} required /></label>
          <div className="public-total"><span>Total estimado</span><strong>{formatCurrency(totalCents)}</strong></div>
          {menu.establishment.serviceChargeRate > 0 && <small>Inclui taxa de serviço de {(menu.establishment.serviceChargeRate * 100).toLocaleString('pt-BR')}%.</small>}
          <button className="confirm-button" disabled={!cart.length || busy}>{busy ? 'Enviando...' : 'Enviar pedido'} <Check size={18} /></button>
          <p>O estabelecimento confirmará o pedido e o pagamento.</p>
        </div>
      </form>}
    </section>
  </main>
}
