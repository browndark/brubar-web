export type VigilanceAlert = {
  severity: 'alta' | 'media' | 'baixa'
  title: string
  evidence: string
  recommendation: string
}

type LogLike = { level: string; category: string; message: string; createdAt: string }
type AuditLike = { actorEmail: string; action: string; createdAt: string }
type TicketLike = { subject: string; status: string; tenant: { businessName: string }; messages: { authorType: string; authorName: string; body: string }[] }

const ABUSE_WORDS = ['idiota', 'burro', 'imbecil', 'cala a boca', 'você é um lixo', 'seu lixo', 'ameaço', 'vou te bater', 'vou te matar', 'xinga', 'xingou', 'maltrat', 'humilh', 'gritou comigo', 'gritando comigo', 'grosseiro', 'grosseria', 'mal educado', 'mal-educado', 'desrespeit']

export function analyzeVigilance(businessName: string, logs: LogLike[], audit: AuditLike[], tickets: TicketLike[]): VigilanceAlert[] {
  const alerts: VigilanceAlert[] = []
  const text = (log: LogLike) => `${log.category} ${log.message}`.toLowerCase()
  const count = (pattern: RegExp) => logs.filter((log) => pattern.test(text(log))).length

  const authFails = count(/senha|login|autentica|401|acesso negado|credencial/)
  if (authFails >= 5) alerts.push({ severity: 'alta', title: 'Tentativas de acesso repetidas', evidence: `${authFails} registros de falha de acesso/senha nos logs de ${businessName}.`, recommendation: 'Confirmar com o responsável se foi esquecimento de senha ou tentativa de invasão. Se não reconhecer, resetar a senha pelo CRM.' })

  const resets = audit.filter((event) => /reset|password|senha/i.test(event.action)).length + count(/reset.*senha|senha.*reset|senha tempor/)
  if (resets >= 2) alerts.push({ severity: 'media', title: 'Resets de senha frequentes', evidence: `${resets} resets de senha registrados.`, recommendation: 'Perguntar ao dono se a equipe está compartilhando a conta. Cada funcionário deve ter o próprio acesso.' })

  const pixChanges = count(/pix.*(alterad|trocad|atualizad|mudou)|chave pix/)
  if (pixChanges >= 2) alerts.push({ severity: 'alta', title: 'Chave Pix alterada mais de uma vez', evidence: `${pixChanges} registros envolvendo a chave Pix.`, recommendation: 'Confirmar pessoalmente com o dono se as trocas foram dele. Troca de Pix é o golpe clássico de desvio de recebimento.' })

  const cancellations = count(/cancel|exclu|apag|delet|remov/)
  if (cancellations >= 8) alerts.push({ severity: 'media', title: 'Muitos cancelamentos/exclusões', evidence: `${cancellations} registros de cancelamento ou exclusão.`, recommendation: 'Olhar o histórico: cancelamento em excesso pode ser erro de operação ou desvio de venda. Comparar com o faturamento do período.' })

  const discounts = count(/cupom|desconto|fidelidade.*resgat|pontos/)
  if (discounts >= 10) alerts.push({ severity: 'baixa', title: 'Uso intenso de cupons/descontos', evidence: `${discounts} registros de cupom, desconto ou resgate de pontos.`, recommendation: 'Conferir se os cupons usados são os que o dono criou. Cupom inventado pela equipe é desconto sem autorização.' })

  const night = logs.filter((log) => { const hour = new Date(log.createdAt).getHours(); return hour >= 2 && hour < 5 })
  if (night.length >= 10) alerts.push({ severity: 'media', title: 'Atividade intensa de madrugada', evidence: `${night.length} registros entre 2h e 5h da manhã.`, recommendation: 'Se o estabelecimento não funciona nesse horário, alguém está mexendo no sistema fora do expediente. Confirmar com o dono.' })

  for (const ticket of tickets) {
    for (const message of ticket.messages) {
      const body = message.body.toLowerCase()
      const hit = ABUSE_WORDS.find((word) => body.includes(word))
      if (hit) {
        alerts.push({ severity: 'alta', title: 'Possível mau atendimento relatado', evidence: `No ticket "${ticket.subject}" de ${ticket.tenant.businessName}, ${message.authorName} escreveu algo com "${hit}".`, recommendation: 'Ler a conversa inteira antes de concluir. Se houve grosseria com cliente, falar com o dono: mau atendimento derruba avaliação e churn.' })
        break
      }
    }
  }

  const order = { alta: 0, media: 1, baixa: 2 }
  return alerts.sort((a, b) => order[a.severity] - order[b.severity])
}

export function draftTicketReply(contactName: string, businessName: string, subject: string, diagnosisHeadline: string) {
  const first = contactName.trim().split(/\s+/)[0] || 'tudo bem'
  return `Oi, ${first}! Aqui é o suporte do Brubar, obrigado por chamar sobre "${subject}". Já olhei o sistema do ${businessName} por aqui: ${diagnosisHeadline} Vou acompanhar até ficar tudo certo e te aviso por aqui. Se acontecer de novo, me manda um print que eu confiro na hora.`
}
