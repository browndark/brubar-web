export type VigilanceAlert = {
  severity: 'alta' | 'media' | 'baixa'
  title: string
  evidence: string
  recommendation: string
  // Vigilância proativa: o que disparou, em que janela e quando foi visto.
  // Tudo sai do log/auditoria real — sem evidência, sem alerta.
  kind?: 'acesso' | 'erro' | 'suspeito' | 'atendimento' | 'operacao'
  count?: number
  windowLabel?: string
  firstSeen?: string
  lastSeen?: string
}

type LogLike = { level: string; category: string; message: string; createdAt: string }
type AuditLike = { actorEmail: string; action: string; createdAt: string }
type TicketLike = { subject: string; status: string; tenant: { businessName: string }; messages: { authorType: string; authorName: string; body: string }[] }

const ABUSE_WORDS = ['idiota', 'burro', 'imbecil', 'cala a boca', 'você é um lixo', 'seu lixo', 'ameaço', 'vou te bater', 'vou te matar', 'xinga', 'xingou', 'maltrat', 'humilh', 'gritou comigo', 'gritando comigo', 'grosseiro', 'grosseria', 'mal educado', 'mal-educado', 'desrespeit']

const HOUR = 3_600_000
const time = (iso: string) => new Date(iso).getTime()
const inWindow = (logs: LogLike[], now: number, ms: number) => logs.filter((log) => now - time(log.createdAt) <= ms && time(log.createdAt) <= now)
const span = (logs: LogLike[]) => {
  if (!logs.length) return {}
  const sorted = [...logs].sort((a, b) => time(a.createdAt) - time(b.createdAt))
  return { firstSeen: sorted[0].createdAt, lastSeen: sorted[sorted.length - 1].createdAt }
}

// Vigilância proativa dos logs: ele olha sozinho (o CRM busca logs,
// auditoria e tickets a cada 30s com o painel mestre aberto; a loja sobe
// log ao abrir e a cada 5 min) e classifica pico, repetição e combinação
// suspeita por janela de tempo e severidade. Alerta é preparado pra
// aprovação do Bruno: nunca acusa cliente sem evidência e nunca executa
// ação em conta sozinho.
export function analyzeDoutorLogWatch(businessName: string, logs: LogLike[], audit: AuditLike[], tickets: TicketLike[], now = Date.now()): VigilanceAlert[] {
  const alerts: VigilanceAlert[] = []
  const text = (log: LogLike) => `${log.category} ${log.message}`.toLowerCase()
  const matching = (pattern: RegExp) => logs.filter((log) => pattern.test(text(log)))

  // Acesso: pico em 1h é diferente de falha espalhada em 7 dias.
  const authFails = matching(/senha|login|autentica|401|acesso negado|credencial/)
  const authSpike = inWindow(authFails, now, HOUR)
  if (authSpike.length >= 5) {
    alerts.push({ severity: 'alta', kind: 'acesso', count: authSpike.length, windowLabel: 'última 1h', ...span(authSpike), title: 'Pico de tentativas de acesso', evidence: `${authSpike.length} falhas de acesso/senha na última 1h em ${businessName} (${authFails.length} no período todo). Pico concentrado não parece esquecimento comum.`, recommendation: 'Confirmar com o responsável se reconhece as tentativas. Se não reconhecer, resetar a senha pelo CRM e conferir quem tem acesso. Não acusar ninguém antes dessa confirmação.' })
  } else if (authFails.length >= 5) {
    alerts.push({ severity: 'media', kind: 'acesso', count: authFails.length, windowLabel: 'período dos logs', ...span(authFails), title: 'Tentativas de acesso repetidas', evidence: `${authFails.length} registros de falha de acesso/senha nos logs de ${businessName}, sem pico na última 1h.`, recommendation: 'Confirmar com o responsável se foi esquecimento de senha ou tentativa de invasão. Se não reconhecer, resetar a senha pelo CRM.' })
  }

  // Erro: pico recente, erro novo e erro recorrente são sinais diferentes.
  const errors = logs.filter((log) => /error|erro|falha|exception|500/.test(`${log.level} ${text(log)}`.toLowerCase()))
  const errorSpike = inWindow(errors, now, HOUR)
  if (errorSpike.length >= 10) {
    alerts.push({ severity: 'alta', kind: 'erro', count: errorSpike.length, windowLabel: 'última 1h', ...span(errorSpike), title: 'Pico de erros nos logs', evidence: `${errorSpike.length} erros na última 1h em ${businessName}. Exemplo real: "${errorSpike[errorSpike.length - 1].message}".`, recommendation: 'Olhar o diagnóstico do Doutor e o prompt de correção preparado. Pico assim em horário de movimento é o que gera reclamação.' })
  } else if (errorSpike.length >= 5) {
    alerts.push({ severity: 'media', kind: 'erro', count: errorSpike.length, windowLabel: 'última 1h', ...span(errorSpike), title: 'Erros se repetindo na última hora', evidence: `${errorSpike.length} erros na última 1h em ${businessName}. Exemplo real: "${errorSpike[errorSpike.length - 1].message}".`, recommendation: 'Acompanhar a próxima varredura: se continuar subindo, tratar como pico e atacar a causa.' })
  }
  const byMessage = new Map<string, LogLike[]>()
  for (const log of errors) {
    const key = log.message.trim().toLowerCase().slice(0, 120)
    byMessage.set(key, [...(byMessage.get(key) ?? []), log])
  }
  for (const group of byMessage.values()) {
    const first = Math.min(...group.map((log) => time(log.createdAt)))
    if (group.length === 1 && now - first < 24 * HOUR && errorSpike.length < 5) {
      alerts.push({ severity: 'baixa', kind: 'erro', count: 1, windowLabel: 'últimas 24h', ...span(group), title: 'Erro novo nos logs', evidence: `Primeira vez que vejo "${group[0].message}" em ${businessName}. Ainda não dá pra saber se é caso isolado.`, recommendation: 'Só observar a próxima varredura. Se repetir, vira recorrente e eu subo a severidade.' })
    } else if (group.length >= 5 && errorSpike.length < 5) {
      alerts.push({ severity: 'media', kind: 'erro', count: group.length, windowLabel: 'período dos logs', ...span(group), title: 'Erro recorrente nos logs', evidence: `"${group[0].message}" já apareceu ${group.length}x em ${businessName} — padrão, não acidente.`, recommendation: 'Usar o prompt de correção preparado no diagnóstico e confirmar a recuperação nos logs.' })
    }
  }
  // Aceleração: última hora muito acima do ritmo das 23h anteriores.
  const previousErrors = errors.filter((log) => now - time(log.createdAt) > HOUR && now - time(log.createdAt) <= 24 * HOUR)
  if (errorSpike.length >= 5 && previousErrors.length > 0 && errorSpike.length >= previousErrors.length) {
    alerts.push({ severity: 'alta', kind: 'erro', count: errorSpike.length, windowLabel: 'última 1h vs 23h anteriores', ...span(errorSpike), title: 'Erros acelerando', evidence: `${errorSpike.length} erros na última 1h contra ${previousErrors.length} nas 23h anteriores em ${businessName}. O ritmo piorou agora, não é histórico velho.`, recommendation: 'Tratar como problema ativo: diagnóstico, prompt de correção e aviso ao suporte antes do cliente reclamar.' })
  }

  const resets = audit.filter((event) => /reset|password|senha/i.test(event.action)).length + matching(/reset.*senha|senha.*reset|senha tempor/).length
  if (resets >= 2) alerts.push({ severity: 'media', kind: 'acesso', count: resets, title: 'Resets de senha frequentes', evidence: `${resets} resets de senha registrados.`, recommendation: 'Perguntar ao dono se a equipe está compartilhando a conta. Cada funcionário deve ter o próprio acesso.' })

  // Pix: troca repetida sozinha já é alta; combinada com falha de acesso, é
  // o padrão clássico de desvio — severidade sobe e a evidência diz por quê.
  const pixChanges = matching(/pix.*(alterad|trocad|atualizad|mudou)|chave pix/)
  if (pixChanges.length >= 2) {
    const combined = authFails.length >= 3
    alerts.push({ severity: 'alta', kind: 'suspeito', count: pixChanges.length, ...span(pixChanges), title: combined ? 'Troca de Pix combinada com falhas de acesso' : 'Chave Pix alterada mais de uma vez', evidence: `${pixChanges.length} registros envolvendo a chave Pix${combined ? ` e ${authFails.length} falhas de acesso na mesma conta` : ''}.`, recommendation: 'Confirmar pessoalmente com o dono se as trocas foram dele. Troca de Pix é o golpe clássico de desvio de recebimento. Sem confirmação, não acusar funcionário nenhum.' })
  }

  const cancellations = matching(/cancel|exclu|apag|delet|remov/)
  const cancellationSpike = inWindow(cancellations, now, HOUR)
  if (cancellationSpike.length >= 5) {
    alerts.push({ severity: 'alta', kind: 'operacao', count: cancellationSpike.length, windowLabel: 'última 1h', ...span(cancellationSpike), title: 'Pico de cancelamentos/exclusões', evidence: `${cancellationSpike.length} cancelamentos ou exclusões na última 1h em ${businessName} (${cancellations.length} no período).`, recommendation: 'Comparar com faturamento e com quem estava no turno. Pico concentrado pode ser erro de operação ou desvio; evidência primeiro, conclusão depois.' })
  } else if (cancellations.length >= 8) {
    alerts.push({ severity: 'media', kind: 'operacao', count: cancellations.length, title: 'Muitos cancelamentos/exclusões', evidence: `${cancellations.length} registros de cancelamento ou exclusão.`, recommendation: 'Olhar o histórico: cancelamento em excesso pode ser erro de operação ou desvio de venda. Comparar com o faturamento do período.' })
  }

  const discounts = matching(/cupom|desconto|fidelidade.*resgat|pontos/)
  const discountSpike = inWindow(discounts, now, HOUR)
  if (discountSpike.length >= 8) {
    alerts.push({ severity: 'media', kind: 'operacao', count: discountSpike.length, windowLabel: 'última 1h', ...span(discountSpike), title: 'Pico de cupons/descontos', evidence: `${discountSpike.length} registros de cupom, desconto ou resgate na última 1h em ${businessName}.`, recommendation: 'Conferir se os cupons são os que o dono criou e se houve campanha. Sem campanha, desconto em pico merece pergunta ao dono.' })
  } else if (discounts.length >= 10) {
    alerts.push({ severity: 'baixa', kind: 'operacao', count: discounts.length, title: 'Uso intenso de cupons/descontos', evidence: `${discounts.length} registros de cupom, desconto ou resgate de pontos.`, recommendation: 'Conferir se os cupons usados são os que o dono criou. Cupom inventado pela equipe é desconto sem autorização.' })
  }

  const night = logs.filter((log) => { const hour = new Date(log.createdAt).getHours(); return hour >= 2 && hour < 5 })
  const nightSensitive = night.filter((log) => /pix|senha|login|cancel|exclu|desconto|cupom|reset/.test(text(log)))
  if (nightSensitive.length >= 3) {
    alerts.push({ severity: 'alta', kind: 'suspeito', count: nightSensitive.length, windowLabel: '2h às 5h', ...span(nightSensitive), title: 'Ação sensível de madrugada', evidence: `${nightSensitive.length} registros sensíveis (Pix, senha, cancelamento ou desconto) entre 2h e 5h em ${businessName}.`, recommendation: 'Confirmar com o dono se o estabelecimento funciona nesse horário e quem estava com acesso. Não concluir desvio sem essa confirmação.' })
  } else if (night.length >= 10) {
    alerts.push({ severity: 'media', kind: 'suspeito', count: night.length, windowLabel: '2h às 5h', ...span(night), title: 'Atividade intensa de madrugada', evidence: `${night.length} registros entre 2h e 5h da manhã.`, recommendation: 'Se o estabelecimento não funciona nesse horário, alguém está mexendo no sistema fora do expediente. Confirmar com o dono.' })
  }

  // Auditoria: um mesmo ator fazendo muita ação sensível em pouco tempo.
  const sensitiveAudit = audit.filter((event) => /reset|password|senha|pix|cancel|exclu|delete|remov|desconto|cupom|role|permiss/i.test(event.action))
  const byActor = new Map<string, AuditLike[]>()
  for (const event of sensitiveAudit) byActor.set(event.actorEmail, [...(byActor.get(event.actorEmail) ?? []), event])
  for (const [actor, events] of byActor) {
    const recent = events.filter((event) => now - time(event.createdAt) <= HOUR)
    if (recent.length >= 5) {
      alerts.push({ severity: 'media', kind: 'suspeito', count: recent.length, windowLabel: 'última 1h', title: 'Muitas ações sensíveis do mesmo acesso', evidence: `${recent.length} ações sensíveis de ${actor} na última 1h em ${businessName} (${[...new Set(recent.map((event) => event.action))].join(', ')}).`, recommendation: 'Conferir com o dono se esse acesso estava trabalhando nesse horário. Padrão concentrado pede pergunta, não acusação.' })
    }
  }

  for (const ticket of tickets) {
    for (const message of ticket.messages) {
      const body = message.body.toLowerCase()
      const hit = ABUSE_WORDS.find((word) => body.includes(word))
      if (hit) {
        alerts.push({ severity: 'alta', kind: 'atendimento', title: 'Possível mau atendimento relatado', evidence: `No ticket "${ticket.subject}" de ${ticket.tenant.businessName}, ${message.authorName} escreveu algo com "${hit}".`, recommendation: 'Ler a conversa inteira antes de concluir. Se houve grosseria com cliente, falar com o dono: mau atendimento derruba avaliação e churn.' })
        break
      }
    }
  }

  // Sem duplicar o mesmo título: fica a maior severidade de cada sinal.
  const order = { alta: 0, media: 1, baixa: 2 }
  const deduped = new Map<string, VigilanceAlert>()
  for (const alert of alerts.sort((a, b) => order[a.severity] - order[b.severity])) {
    if (!deduped.has(alert.title)) deduped.set(alert.title, alert)
  }
  return [...deduped.values()].sort((a, b) => order[a.severity] - order[b.severity])
}

export function analyzeVigilance(businessName: string, logs: LogLike[], audit: AuditLike[], tickets: TicketLike[], now = Date.now()): VigilanceAlert[] {
  return analyzeDoutorLogWatch(businessName, logs, audit, tickets, now)
}

export function draftTicketReply(contactName: string, businessName: string, subject: string, diagnosisHeadline: string) {
  const first = contactName.trim().split(/\s+/)[0] || 'tudo bem'
  return `Oi, ${first}! Aqui é o suporte do Brubar, obrigado por chamar sobre "${subject}". Já olhei o sistema do ${businessName} por aqui: ${diagnosisHeadline} Vou acompanhar até ficar tudo certo e te aviso por aqui. Se acontecer de novo, me manda um print que eu confiro na hora.`
}
