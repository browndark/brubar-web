import { useCallback, useEffect, useState, type SubmitEvent } from 'react'
import { ExternalLink, MessageCircle, Send, ShieldCheck } from 'lucide-react'
import './support-tickets.css'

const apiUrl = ((import.meta.env.VITE_API_URL as string | undefined) || (import.meta.env.DEV ? 'http://localhost:8787' : '')).replace(/\/$/, '')
type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'WAITING_CUSTOMER' | 'RESOLVED' | 'CLOSED'
type TicketMessage = { id: string; authorType: 'TENANT' | 'CRM'; authorName: string; body: string; createdAt: string }
type Ticket = {
  id: string
  subject: string
  category: string
  status: TicketStatus
  createdAt: string
  updatedAt: string
  supportApproved: boolean
  supportSessionActive: boolean
  tenant: { businessName: string; contactName: string }
  messages: TicketMessage[]
}

const statusLabels: Record<TicketStatus, string> = {
  OPEN: 'Aberto',
  IN_PROGRESS: 'Em atendimento',
  WAITING_CUSTOMER: 'Aguardando cliente',
  RESOLVED: 'Resolvido',
  CLOSED: 'Encerrado',
}

export default function CrmSupportTickets({ token, autoRefresh = true }: { token: string; autoRefresh?: boolean }) {
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [selectedTicketId, setSelectedTicketId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [supportLink, setSupportLink] = useState<{ ticketId: string; url: string }>()

  const fetchTickets = useCallback(async () => {
    const response = await fetch(`${apiUrl}/api/crm/tickets`, { credentials: 'include' })
    const data = await response.json() as { tickets?: Ticket[]; error?: string }
    if (!response.ok) throw new Error(data.error ?? 'Não foi possível carregar os tickets.')
    return data.tickets ?? []
  }, [])

  async function loadTickets() {
    setTickets(await fetchTickets())
    setError('')
  }

  useEffect(() => {
    let active = true
    const refresh = async () => {
      try {
        const nextTickets = await fetchTickets()
        if (active) {
          setTickets(nextTickets)
          setError('')
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível carregar os tickets.')
      }
    }
    void refresh()
    const timer = autoRefresh ? window.setInterval(() => { if (!document.hidden) void refresh() }, 30000) : undefined
    return () => {
      active = false
      if (timer !== undefined) window.clearInterval(timer)
    }
  }, [autoRefresh, fetchTickets])

  async function reply(ticket: Ticket, event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch(`${apiUrl}/api/crm/tickets/${ticket.id}/messages`, {
        method: 'POST',
        headers: { 'x-csrf-token': token, 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ message: String(values.get('message') ?? '') }),
      })
      const data = await response.json() as { error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Não foi possível enviar a resposta.')
      form.reset()
      setNotice('Resposta enviada ao cliente.')
      await loadTickets()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível enviar a resposta.')
    } finally {
      setBusy(false)
    }
  }

  async function changeStatus(ticket: Ticket, status: TicketStatus) {
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch(`${apiUrl}/api/crm/tickets/${ticket.id}`, {
        method: 'PATCH',
        headers: { 'x-csrf-token': token, 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status }),
      })
      const data = await response.json() as { error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Não foi possível atualizar o ticket.')
      setNotice(`Ticket atualizado: ${statusLabels[status].toLowerCase()}.`)
      await loadTickets()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível atualizar o ticket.')
    } finally {
      setBusy(false)
    }
  }

  async function startSupport(ticket: Ticket) {
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch(`${apiUrl}/api/crm/tickets/${ticket.id}/support-session`, {
        method: 'POST',
        headers: { 'x-csrf-token': token, 'content-type': 'application/json' },
        credentials: 'include',
        body: '{}',
      })
      const data = await response.json() as { supportToken?: string; error?: string }
      if (!response.ok || !data.supportToken) throw new Error(data.error ?? 'Não foi possível iniciar o suporte.')
      const url = new URL('/acesso-suporte', window.location.origin)
      url.searchParams.set('token', data.supportToken)
      setSupportLink({ ticketId: ticket.id, url: url.toString() })
      setNotice('Acesso autorizado por 30 minutos. O link é temporário e não deve ser compartilhado.')
      await loadTickets()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível iniciar o suporte.')
    } finally {
      setBusy(false)
    }
  }

  const activeTicket = tickets.find((ticket) => ticket.id === selectedTicketId) ?? tickets[0]

  return <section className="crm-support-tickets">
    <div className="crm-section-title">
      <div><h2><MessageCircle size={18} /> Tickets de suporte</h2><p>Atendimento com histórico. O acesso ao painel exige autorização explícita do cliente.</p><span className="crm-auto-refresh-note">{autoRefresh ? 'Atualização automática a cada 10 segundos' : 'Atualização automática pausada nas configurações'}</span></div>
    </div>
    {error && <p className="support-ticket-notice error">{error}</p>}
    {notice && <p className="support-ticket-notice success">{notice}</p>}
    <div className="crm-support-chat">
      <aside className="crm-support-inbox">
        {!tickets.length && <p className="support-ticket-empty">Nenhum ticket recebido ainda.</p>}
        {tickets.map((ticket) => {
          const lastMessage = ticket.messages[ticket.messages.length - 1]
          return <button type="button" className={`crm-support-thread ${activeTicket?.id === ticket.id ? 'is-selected' : ''}`} key={ticket.id} onClick={() => setSelectedTicketId(ticket.id)}>
            <span className={`support-ticket-status status-${ticket.status.toLowerCase()}`}>{statusLabels[ticket.status]}</span>
            <strong>{ticket.subject}</strong>
            <small>{ticket.tenant.businessName} · {ticket.tenant.contactName}</small>
            <span className="crm-support-preview">{lastMessage?.body ?? 'Sem mensagens'}</span>
          </button>
        })}
      </aside>
      {activeTicket ? <article className="crm-support-chat-panel">
        <header className="crm-support-chat-header">
          <div><span className={`support-ticket-status status-${activeTicket.status.toLowerCase()}`}>{statusLabels[activeTicket.status]}</span><h3>{activeTicket.subject}</h3><span>{activeTicket.tenant.businessName} · {activeTicket.tenant.contactName} · {new Date(activeTicket.createdAt).toLocaleString('pt-BR')}</span></div>
          <label>Status<select value={activeTicket.status} disabled={busy} onChange={(event) => void changeStatus(activeTicket, event.target.value as TicketStatus)}>{Object.entries(statusLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        </header>
        <div className="support-ticket-messages">
          {activeTicket.messages.map((message) => <div className={`support-ticket-message ${message.authorType === 'CRM' ? 'from-crm' : ''}`} key={message.id}>
            <strong>{message.authorType === 'CRM' ? message.authorName : activeTicket.tenant.contactName}</strong><p>{message.body}</p><small>{new Date(message.createdAt).toLocaleString('pt-BR')}</small>
          </div>)}
        </div>
        <div className="crm-support-access">
          <span><ShieldCheck size={16} /> {activeTicket.supportSessionActive ? 'Sessão de suporte ativa (expira em até 30 min).' : activeTicket.supportApproved ? 'Cliente autorizou uma sessão para este ticket.' : 'Acesso ao painel não autorizado.'}</span>
          {activeTicket.supportApproved && !activeTicket.supportSessionActive && activeTicket.status !== 'RESOLVED' && activeTicket.status !== 'CLOSED' && <button className="secondary-action" disabled={busy} onClick={() => void startSupport(activeTicket)}><ExternalLink size={15} /> Abrir painel autorizado</button>}
          {supportLink?.ticketId === activeTicket.id && <a className="crm-support-open-link" href={supportLink.url} target="_blank" rel="noopener noreferrer">Abrir sessão <ExternalLink size={14} /></a>}
        </div>
        {activeTicket.status !== 'RESOLVED' && activeTicket.status !== 'CLOSED' ? <form className="crm-support-reply" onSubmit={(event) => void reply(activeTicket, event)}>
          <textarea name="message" maxLength={4000} rows={2} placeholder="Escreva uma mensagem..." required />
          <button className="secondary-action" disabled={busy}><Send size={15} /> Enviar</button>
        </form> : <p className="support-ticket-closed">Esta conversa foi encerrada.</p>}
      </article> : <div className="crm-support-chat-empty"><MessageCircle size={30} /><strong>Selecione um ticket</strong><span>As mensagens do cliente aparecerão aqui.</span></div>}
    </div>
    <p className="support-ticket-retention">Tickets encerrados permanecem para revisão manual; não há exclusão automática.</p>
  </section>
}
