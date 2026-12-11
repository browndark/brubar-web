import { useCallback, useEffect, useState, type SubmitEvent } from 'react'
import { Check, LifeBuoy, MessageCircle, Plus, RefreshCw, Send, ShieldCheck } from 'lucide-react'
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
  messages: TicketMessage[]
}

const statusLabels: Record<TicketStatus, string> = {
  OPEN: 'Aberto',
  IN_PROGRESS: 'Em atendimento',
  WAITING_CUSTOMER: 'Aguardando você',
  RESOLVED: 'Resolvido',
  CLOSED: 'Encerrado',
}

export default function SupportTickets({ token }: { token: string }) {
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [selectedTicketId, setSelectedTicketId] = useState('')
  const [newTicketOpen, setNewTicketOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const fetchTickets = useCallback(async () => {
    if (!apiUrl || !token) return []
    const response = await fetch(`${apiUrl}/api/support/tickets`, { headers: { authorization: `Bearer ${token}` } })
    const data = await response.json() as { tickets?: Ticket[]; error?: string }
    if (!response.ok) throw new Error(data.error ?? 'Não foi possível carregar os tickets.')
    return data.tickets ?? []
  }, [token])

  async function loadTickets() {
    setTickets(await fetchTickets())
  }

  useEffect(() => {
    let active = true
    const refresh = async () => {
      try {
        const nextTickets = await fetchTickets()
        if (active) setTickets(nextTickets)
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível carregar os tickets.')
      }
    }
    void refresh()
    const timer = window.setInterval(() => {
      void refresh()
    }, 10000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [fetchTickets])

  async function createTicket(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch(`${apiUrl}/api/support/tickets`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          subject: String(values.get('subject') ?? ''),
          category: String(values.get('category') ?? 'QUESTION'),
          message: String(values.get('message') ?? ''),
          privacyNoticeAcknowledged: values.get('privacyNotice') === 'on',
          authorizeSupport: values.get('authorizeSupport') === 'on',
        }),
      })
      const data = await response.json() as { ticketId?: string; error?: string }
      if (!response.ok || !data.ticketId) throw new Error(data.error ?? 'Não foi possível abrir o ticket.')
      form.reset()
      setSelectedTicketId(data.ticketId)
      setNewTicketOpen(false)
      setNotice('Ticket enviado. A equipe Brubar responderá por aqui.')
      await loadTickets()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível abrir o ticket.')
    } finally {
      setBusy(false)
    }
  }

  async function sendMessage(ticket: Ticket, event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch(`${apiUrl}/api/support/tickets/${ticket.id}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message: String(values.get('message') ?? '') }),
      })
      const data = await response.json() as { error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Não foi possível enviar a resposta.')
      form.reset()
      setNotice('Sua resposta foi enviada.')
      await loadTickets()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível enviar a resposta.')
    } finally {
      setBusy(false)
    }
  }

  async function setSupportApproval(ticket: Ticket, approved: boolean) {
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch(`${apiUrl}/api/support/tickets/${ticket.id}/access-approval`, {
        method: 'PATCH',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ approved }),
      })
      const data = await response.json() as { error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Não foi possível atualizar a autorização.')
      setNotice(approved ? 'A equipe pode iniciar uma sessão de suporte de até 30 minutos.' : 'A autorização foi revogada.')
      await loadTickets()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível atualizar a autorização.')
    } finally {
      setBusy(false)
    }
  }

  const activeTicket = tickets.find((ticket) => ticket.id === selectedTicketId) ?? tickets[0]

  return <section className="support-tickets">
    <div className="module-toolbar">
      <div><p className="eyebrow">AJUDA E PRIVACIDADE</p><h2>Suporte Brubar</h2><p>Abra um ticket e acompanhe as respostas da equipe.</p></div>
      <div className="support-ticket-toolbar-actions">
        <button className="secondary-action" onClick={() => setNewTicketOpen((open) => !open)}><Plus size={15} /> {newTicketOpen ? 'Fechar' : 'Novo ticket'}</button>
        <button className="secondary-action" onClick={() => void loadTickets().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Não foi possível atualizar os tickets.'))} disabled={busy}><RefreshCw size={15} /> Atualizar</button>
      </div>
    </div>
    {error && <p className="support-ticket-notice error">{error}</p>}
    {notice && <p className="support-ticket-notice success">{notice}</p>}
    {newTicketOpen && <form className="support-ticket-form" onSubmit={(event) => void createTicket(event)}>
      <h3><LifeBuoy size={18} /> Novo ticket</h3>
      <label>Assunto<input name="subject" minLength={4} maxLength={120} required /></label>
      <label>Tipo<select name="category"><option value="QUESTION">Dúvida</option><option value="ACCESS">Acesso à conta</option><option value="BUG">Problema no sistema</option><option value="DATA_REQUEST">Privacidade ou dados</option></select></label>
      <label className="support-ticket-full">Descreva como podemos ajudar<textarea name="message" minLength={10} maxLength={4000} rows={4} required /></label>
      <label className="support-ticket-check support-ticket-full"><input name="privacyNotice" type="checkbox" required /> Entendi que as informações do ticket serão usadas para atendimento e mantidas no histórico de suporte. Não inclua senhas ou dados de cartão.</label>
      <label className="support-ticket-check support-ticket-full"><input name="authorizeSupport" type="checkbox" /> Autorizo, opcionalmente, o acesso temporário ao meu painel por até 30 minutos, somente para este ticket. Posso revogar a autorização a qualquer momento.</label>
      <button className="confirm-button support-ticket-full" disabled={busy}>{busy ? 'Enviando...' : 'Iniciar conversa'} <Send size={16} /></button>
    </form>}
    <div className="support-ticket-chat">
      <aside className="support-ticket-inbox">
        <h3><MessageCircle size={18} /> Conversas</h3>
        {!tickets.length && <p className="support-ticket-empty">Você ainda não abriu nenhum ticket.</p>}
        {tickets.map((ticket) => {
          const lastMessage = ticket.messages[ticket.messages.length - 1]
          const category = ticket.category === 'DATA_REQUEST' ? 'Privacidade' : ticket.category === 'ACCESS' ? 'Acesso' : ticket.category === 'BUG' ? 'Problema' : 'Dúvida'
          return <button type="button" className={`support-ticket-thread ${activeTicket?.id === ticket.id ? 'is-selected' : ''}`} key={ticket.id} onClick={() => setSelectedTicketId(ticket.id)}>
            <span className={`support-ticket-status status-${ticket.status.toLowerCase()}`}>{statusLabels[ticket.status]}</span>
            <strong>{ticket.subject}</strong>
            <small>{category} · {lastMessage ? new Date(lastMessage.createdAt).toLocaleDateString('pt-BR') : ''}</small>
            <span className="support-ticket-preview">{lastMessage?.body ?? 'Sem mensagens'}</span>
          </button>
        })}
      </aside>
      {activeTicket ? <article className="support-ticket-chat-panel">
        <header className="support-ticket-chat-header">
          <div><span className={`support-ticket-status status-${activeTicket.status.toLowerCase()}`}>{statusLabels[activeTicket.status]}</span><h3>{activeTicket.subject}</h3></div>
          <span>{activeTicket.category === 'DATA_REQUEST' ? 'Privacidade' : activeTicket.category === 'ACCESS' ? 'Acesso' : activeTicket.category === 'BUG' ? 'Problema' : 'Dúvida'}</span>
        </header>
        <div className="support-ticket-messages">
          {activeTicket.messages.map((message) => <div className={`support-ticket-message ${message.authorType === 'CRM' ? 'from-crm' : ''}`} key={message.id}>
            <strong>{message.authorType === 'CRM' ? 'Equipe Brubar' : 'Você'}</strong><p>{message.body}</p><small>{new Date(message.createdAt).toLocaleString('pt-BR')}</small>
          </div>)}
        </div>
        {activeTicket.status !== 'RESOLVED' && activeTicket.status !== 'CLOSED' ? <>
          <div className="support-ticket-access">
            <ShieldCheck size={17} />
            <span>{activeTicket.supportSessionActive ? 'Há uma sessão de suporte ativa.' : activeTicket.supportApproved ? 'Autorização concedida para este ticket.' : 'O acesso ao seu painel está desativado.'}</span>
            <button type="button" className="secondary-action" disabled={busy || activeTicket.supportSessionActive} onClick={() => void setSupportApproval(activeTicket, !activeTicket.supportApproved)}>
              {activeTicket.supportApproved ? 'Revogar autorização' : 'Autorizar suporte'}
            </button>
          </div>
          <form className="support-ticket-reply" onSubmit={(event) => void sendMessage(activeTicket, event)}>
            <textarea name="message" maxLength={4000} rows={2} placeholder="Escreva uma mensagem..." required />
            <button className="secondary-action" disabled={busy}><Check size={15} /> Enviar</button>
          </form>
        </> : <p className="support-ticket-closed">Esta conversa foi encerrada.</p>}
      </article> : <div className="support-ticket-chat-empty"><MessageCircle size={30} /><strong>Escolha uma conversa</strong><span>As respostas da equipe aparecerão aqui.</span></div>}
    </div>
    <p className="support-ticket-retention">Tickets encerrados não são apagados automaticamente. O histórico é acessível somente à equipe autorizada.</p>
  </section>
}
