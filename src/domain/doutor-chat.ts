export type DoutorMemory = { fact: string; learnedAt: string }
export function recency(lastSeen?: string): string {
  if (!lastSeen) return ''
  const minutes = Math.max(0, Math.round((Date.now() - new Date(lastSeen).getTime()) / 60000))
  const when = new Date(lastSeen).toLocaleString('pt-BR')
  if (minutes < 5) return ` (agora há pouco, ${when})`
  if (minutes < 60) return ` (há ${minutes} min, ${when})`
  if (minutes < 1440) return ` (há ${Math.round(minutes / 60)}h, ${when})`
  const days = Math.round(minutes / 1440)
  return ` (há ${days} dia(s), ${when}${days > 7 ? ', não é recente' : ''})`
}

export type DoutorContext = {
  clients: { businessName: string; headline: string; openProblems: number; vigilance: string[]; vigilanceDetails?: { severity: string; title: string; evidence: string; recommendation: string; windowLabel?: string; count?: number }[]; problems?: { title: string; occurrences: number; resolved: boolean; diagnosis: string; lastSeen?: string; status?: string; statusLabel?: string; causeLabel?: string }[] }[]
  openTickets: number
  ticketSubjects?: string[]
  // Ticket com dono e data: é o que permite cruzar "erro repetido + cliente
  // esperando resposta há X" sem inventar idade que o dado não tem.
  tickets?: { businessName: string; subject: string; status?: string; createdAt?: string }[]
  sales?: { total: number; last30Days: number; revenueCents: number; latest?: { businessName: string; createdAt: string; soldByName?: string | null; planName?: string; subscriptionStatus?: string }; bySeller: { name: string; sold: number }[] }
}

// O Bruno escreve curto, com gíria e typo. Normalizar antes de casar intenção
// é o que separa "entendi" de "respondeu nada com nada": sem isso, "probelma",
// "tiket", "beckup" e "qto ta o premiun" caíam em pesquisa ou em vago.
const TYPO_FIXES: [RegExp, string][] = [
  [/\bprobelma(s)?\b/g, 'problema$1'], [/\bprobleam(s)?\b/g, 'problema$1'],
  [/\bclietne(s)?\b/g, 'cliente$1'], [/\bcleinte(s)?\b/g, 'cliente$1'],
  [/\btiket(s)?\b/g, 'ticket$1'], [/\btickte(s)?\b/g, 'ticket$1'], [/\btiquete(s)?\b/g, 'ticket$1'],
  [/\bpremiun\b/g, 'premium'], [/\bpremum\b/g, 'premium'], [/\bpreminum\b/g, 'premium'],
  [/\bessecial\b/g, 'essencial'], [/\bescencial\b/g, 'essencial'],
  [/\bofline\b/g, 'offline'], [/\boffiline\b/g, 'offline'],
  [/\bbeckup\b/g, 'backup'], [/\bbackp\b/g, 'backup'], [/\bbakup\b/g, 'backup'],
  [/\bsicroniza(cao|r|ndo)?\b/g, 'sincroniza$1'], [/\bsincronisacao\b/g, 'sincronizacao'],
  [/\bviglancia\b/g, 'vigilancia'], [/\bvigilansia\b/g, 'vigilancia'],
  [/\balrta(s)?\b/g, 'alerta$1'], [/\bprescisa\b/g, 'precisa'], [/\bprecissa\b/g, 'precisa'],
  [/\bresoveu\b/g, 'resolveu'], [/\bresolvidoo\b/g, 'resolvido'], [/\bresouveu\b/g, 'resolveu'],
  [/\bvenddor(es)?\b/g, 'vendedor$1'], [/\bvemda(s)?\b/g, 'venda$1'], [/\bvanda(s)?\b/g, 'venda$1'],
  [/\bfuincionario(s)?\b/g, 'funcionario$1'], [/\bfuncionairo(s)?\b/g, 'funcionario$1'],
  [/\bseguransa\b/g, 'seguranca'], [/\bcardapoi\b/g, 'cardapio'], [/\bcomada(s)?\b/g, 'comanda$1'],
  [/\bmesaa(s)?\b/g, 'mesa$1'], [/\beroo(s)?\b/g, 'erro$1'], [/\brelatiorio(s)?\b/g, 'relatorio$1'],
  [/\bassinatra(s)?\b/g, 'assinatura$1'], [/\bmensalidadi\b/g, 'mensalidade'],
  [/\btemproblema\b/g, 'tem problema'], [/\bqualproblema\b/g, 'qual problema'],
  [/\bcomotao\b/g, 'como estao'], [/\bcomota\b/g, 'como esta'], [/\btaotimo\b/g, 'esta otimo'],
]

export function normalizeDoutorText(message: string): string {
  let lower = message.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\[\]{}<>\\|~^`]/g, ' ')
    .replace(/\bb\.?\s?o\.?\b/g, ' problema ') // "tem b.o. aí?" = tem problema aí
    .replace(/([aeiou])\1{2,}/g, '$1') // proooblemaaa, errooo
    .replace(/([^aeiou\s])\1{2,}/g, '$1$1') // tickettt, mantendo o rr/ss do português
    .replace(/[!?.,;:]+/g, ' ')
    .replace(/\s+/g, ' ').trim()
  for (const [pattern, replacement] of TYPO_FIXES) lower = lower.replace(pattern, replacement)
  return lower
    .replace(/\bvc(s)?\b/g, 'voce').replace(/\btb(m)?\b/g, 'tambem').replace(/\bpq\b/g, 'porque')
    .replace(/\bta\b/g, 'esta').replace(/\bto\b/g, 'estou').replace(/\bq\b/g, 'que')
    .replace(/\bhj\b/g, 'hoje').replace(/\boq\b/g, 'o que').replace(/\bagr\b/g, 'agora')
    .replace(/\bqto(s|as)?\b/g, 'quanto').replace(/\bqndo\b/g, 'quando').replace(/\bqem\b/g, 'quem')
    .replace(/\bdps\b/g, 'depois').replace(/\bngm\b/g, 'ninguem').replace(/\balgm\b/g, 'alguem')
    .replace(/\bmto\b/g, 'muito').replace(/\bmt\b/g, 'muito').replace(/\btd(s)?\b/g, 'tudo')
    .replace(/\bblz\b/g, 'beleza').replace(/\bvlw\b/g, 'valeu').replace(/\bpfv\b/g, 'por favor')
    .replace(/\bmsg\b/g, 'mensagem').replace(/\bmemo\b/g, 'mesmo').replace(/\bdouto\b/g, 'doutor')
    .replace(/\bmsm\b/g, 'mesmo').replace(/\bne\b/g, 'nao e').replace(/entende|intende/g, 'entende')
    .replace(/concerteza/g, 'com certeza').replace(/\s+/g, ' ').trim()
}

function ageLabel(iso: string | undefined, now: number): string {
  if (!iso) return ''
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000))
  if (minutes < 5) return 'agora há pouco'
  if (minutes < 60) return `há ${minutes} min`
  if (minutes < 1440) return `há ${Math.round(minutes / 60)}h`
  const days = Math.round(minutes / 1440)
  return `há ${days} dia(s)`
}

export type DoutorClientRisk = {
  businessName: string
  score: number
  level: 'alto' | 'medio' | 'baixo' | 'limpo'
  reasons: string[]
  openProblems: number
  resolvedProblems: number
  oldestTicketHours: number | null
  nextStep: string
}

// Cruzamento de sinais por cliente: erro aberto repetido sozinho já preocupa;
// erro aberto + ticket do mesmo cliente esperando há dias é risco de churn.
// Cada ponto tem motivo escrito a partir do dado real — sem dado, sem afirmação.
export function assessDoutorRisks(context: DoutorContext, now = Date.now()): DoutorClientRisk[] {
  return context.clients.map((client) => {
    const reasons: string[] = []
    let score = 0
    const problems = client.problems ?? []
    const open = problems.filter((problem) => !problem.resolved)
    const resolved = problems.filter((problem) => problem.resolved)
    for (const problem of open) {
      score += 20 + Math.min(problem.occurrences, 20)
      const ageHours = problem.lastSeen ? (now - new Date(problem.lastSeen).getTime()) / 3_600_000 : null
      if (ageHours !== null && ageHours < 1) score += 15
      else if (ageHours !== null && ageHours < 24) score += 10
      else if (ageHours !== null && ageHours >= 72) score += 8
      reasons.push(`🚨 ${problem.title}: ${problem.occurrences}x, aberto${problem.lastSeen ? `, última vez ${ageLabel(problem.lastSeen, now)}` : ''}${problem.occurrences >= 5 ? ' (repetindo, não foi caso isolado)' : ''}${ageHours !== null && ageHours >= 72 ? ' e sem sinal de recuperação desde então' : ''}`)
    }
    for (const alert of client.vigilanceDetails ?? []) {
      score += alert.severity === 'alta' ? 25 : alert.severity === 'media' ? 15 : 8
      reasons.push(`👁️ vigilância ${alert.severity}: ${alert.title}`)
    }
    if (!client.vigilanceDetails?.length) {
      for (const title of client.vigilance) { score += 10; reasons.push(`👁️ vigilância: ${title}`) }
    }
    const clientTickets = (context.tickets ?? []).filter((ticket) => ticket.businessName === client.businessName)
    let oldestTicketHours: number | null = null
    for (const ticket of clientTickets) {
      score += 15
      if (ticket.createdAt) {
        const hours = (now - new Date(ticket.createdAt).getTime()) / 3_600_000
        oldestTicketHours = Math.max(oldestTicketHours ?? 0, hours)
        score += hours >= 48 ? 25 : hours >= 24 ? 18 : hours >= 4 ? 10 : 0
        reasons.push(`🎫 ticket aguardando ${ageLabel(ticket.createdAt, now)}: "${ticket.subject}"`)
      } else {
        reasons.push(`🎫 ticket aguardando: "${ticket.subject}" (não tenho a data dele aqui, então não chuto a idade)`)
      }
    }
    if (open.length && clientTickets.length) {
      score += 20
      reasons.push('⚠️ cruzamento: erro aberto + cliente esperando resposta na mesma conta é o caminho mais curto pro churn')
    }
    const level: DoutorClientRisk['level'] = score >= 60 ? 'alto' : score >= 30 ? 'medio' : score > 0 ? 'baixo' : 'limpo'
    // Próximo passo concreto pelo sinal dominante, não conselho genérico.
    const nextStep = oldestTicketHours !== null && oldestTicketHours >= 24
      ? `responder hoje o ticket de ${client.businessName} (aguardando ${ageLabel(new Date(now - oldestTicketHours * 3_600_000).toISOString(), now)}), mesmo que seja pra dizer que está apurando`
      : open.length
        ? `atacar o erro aberto de ${client.businessName} (${open[0].title}, ${open[0].occurrences}x) e confirmar a recuperação nos logs`
        : clientTickets.length
          ? `responder o ticket de ${client.businessName} antes que vire reclamação`
          : (client.vigilanceDetails?.length || client.vigilance.length)
            ? `conferir a evidência do alerta de ${client.businessName} antes de acusar alguém`
            : `manter a guarda em ${client.businessName}, sem ação necessária agora`
    return { businessName: client.businessName, score, level, reasons, openProblems: open.length, resolvedProblems: resolved.length, oldestTicketHours, nextStep }
  }).sort((a, b) => b.score - a.score)
}


// ── Assimilação de conversa ────────────────────────────────────────────────
// O Bruno conversa curto: "e ele?", "e o outro?", "resolveu esse?". Sem
// contexto isso caía em "não quero responder nada com nada". Com o histórico
// da conversa, o Doutor resolve a referência pelo último cliente citado —
// e quando não há referência, ele admite em vez de chutar um cliente.
export type DoutorTurn = { from: 'bruno' | 'doutor'; text: string }

const GENERIC_NAME_WORDS = new Set(['bar', 'restaurante', 'lanchonete', 'do', 'da', 'de', 'dos', 'das', 'e', 'o', 'a', 'teste'])
function clientNameTokens(businessName: string): string[] {
  return normalizeDoutorText(businessName).split(' ').filter((word) => word.length >= 2 && !GENERIC_NAME_WORDS.has(word))
}

export function findMentionedClients(text: string, context: DoutorContext): string[] {
  const normalized = ` ${normalizeDoutorText(text)} `
  const tokenOwners = new Map<string, number>()
  for (const client of context.clients) for (const token of clientNameTokens(client.businessName)) tokenOwners.set(token, (tokenOwners.get(token) ?? 0) + 1)
  return context.clients
    .map((client) => {
      const tokens = clientNameTokens(client.businessName)
      const uniqueTokens = tokens.filter((token) => tokenOwners.get(token) === 1)
      const positions = uniqueTokens.map((token) => normalized.indexOf(` ${token} `)).filter((pos) => pos >= 0)
      const fullName = normalized.includes(` ${normalizeDoutorText(client.businessName)} `)
      return { name: client.businessName, pos: fullName ? normalized.indexOf(normalizeDoutorText(client.businessName)) : positions.length ? Math.min(...positions) : -1 }
    })
    .filter((entry) => entry.pos >= 0)
    .sort((a, b) => a.pos - b.pos)
    .map((entry) => entry.name)
}

export function doutorConversationFocus(history: DoutorTurn[], context: DoutorContext): { client?: string; topic?: string } {
  let client: string | undefined
  let topic: string | undefined
  for (const turn of [...history].reverse()) {
    if (!client) client = findMentionedClients(turn.text, context)[0]
    if (!topic && turn.from === 'bruno') {
      const lower = normalizeDoutorText(turn.text)
      topic = /ticket|chamado/.test(lower) ? 'ticket' : /venda|vendeu/.test(lower) ? 'venda' : /alerta|vigilancia|suspeito/.test(lower) ? 'alerta' : /problema|erro|bo\b|pepino/.test(lower) ? 'problema' : undefined
    }
    if (client && topic) break
  }
  return { client, topic }
}

// Aprendizado aprovado virando regra: só sinônimo que o Bruno ensinou E
// aprovou na Memória ("quando eu falar foguete quer dizer problema").
// Nada é aprendido sozinho; sem aprovação, a palavra continua desconhecida.
export function parseApprovedSynonyms(memories: DoutorMemory[]): { from: string; to: string }[] {
  const synonyms: { from: string; to: string }[] = []
  for (const memory of memories) {
    const fact = normalizeDoutorText(memory.fact)
    const match = fact.match(/(?:quando eu (?:falar|disser|perguntar) )?(.+?) (?:quer dizer|significa|e o mesmo que) (.+)$/)
      ?? fact.match(/^(.+?) = (.+)$/)
    if (!match) continue
    const from = match[1].trim().replace(/^(a palavra|o termo) /, '')
    const to = match[2].trim()
    if (from.length < 3 || from.split(' ').length > 4 || to.split(' ').length > 4 || from === to) continue
    if (/^(tem|esta|qual|quem|como|quando|onde|porque|ele|ela|isso|esse|essa)$/.test(from)) continue
    synonyms.push({ from, to })
  }
  return synonyms
}

function applyApprovedSynonyms(lower: string, memories: DoutorMemory[]): string {
  let result = ` ${lower} `
  for (const { from, to } of parseApprovedSynonyms(memories)) {
    result = result.split(` ${from} `).join(` ${to} `)
  }
  return result.trim().replace(/\s+/g, ' ')
}

export type DoutorAnomaly = { businessName: string; kind: 'novo' | 'recorrente' | 'silencio' | 'ticket-velho' | 'recuperacao'; detail: string }

// Anomalia só com dado real: erro novo (1x, recente) é diferente de erro
// recorrente (5x+); erro aberto sem sinal há 3 dias é silêncio incomum —
// não é "resolveu", é "parou de aparecer e ninguém confirmou".
export function detectDoutorAnomalies(context: DoutorContext, now = Date.now()): DoutorAnomaly[] {
  const anomalies: DoutorAnomaly[] = []
  for (const client of context.clients) {
    for (const problem of client.problems ?? []) {
      const ageHours = problem.lastSeen ? (now - new Date(problem.lastSeen).getTime()) / 3_600_000 : null
      if (!problem.resolved && problem.occurrences === 1 && ageHours !== null && ageHours < 24) {
        anomalies.push({ businessName: client.businessName, kind: 'novo', detail: `erro novo em ${client.businessName}: ${problem.title}, 1ª vez ${ageLabel(problem.lastSeen, now)} — ainda não dá pra saber se é caso isolado` })
      } else if (!problem.resolved && problem.occurrences >= 5) {
        anomalies.push({ businessName: client.businessName, kind: 'recorrente', detail: `erro recorrente em ${client.businessName}: ${problem.title} já apareceu ${problem.occurrences}x${problem.lastSeen ? `, última vez ${ageLabel(problem.lastSeen, now)}` : ''} — padrão, não acidente` })
      }
      if (!problem.resolved && ageHours !== null && ageHours >= 72) {
        anomalies.push({ businessName: client.businessName, kind: 'silencio', detail: `silêncio incomum em ${client.businessName}: ${problem.title} está aberto, mas sem sinal novo ${ageLabel(problem.lastSeen, now)} — não afirmo que resolveu sem registro de recuperação` })
      }
      if (problem.resolved && ageHours !== null && ageHours < 48) {
        anomalies.push({ businessName: client.businessName, kind: 'recuperacao', detail: `recuperação recente em ${client.businessName}: ${problem.title} foi resolvido ${ageLabel(problem.lastSeen, now)}` })
      }
    }
    for (const ticket of (context.tickets ?? []).filter((entry) => entry.businessName === client.businessName)) {
      if (ticket.createdAt && (now - new Date(ticket.createdAt).getTime()) / 3_600_000 >= 48) {
        anomalies.push({ businessName: client.businessName, kind: 'ticket-velho', detail: `ticket envelhecendo em ${client.businessName}: "${ticket.subject}" aguardando ${ageLabel(ticket.createdAt, now)}` })
      }
    }
  }
  return anomalies
}


// ── Variação de redação ────────────────────────────────────────────────────
// Bruno pediu "mais variação de resposta": mesma conclusão, mesmo fato e
// mesmo número, dito de jeitos diferentes — abertura, transição e fechamento
// variam por intenção e a abertura da resposta anterior não se repete na
// seguinte quando há alternativa. Variação é forma, nunca fato.
export function pickDoutorVariant<T>(options: T[], variant: number, history: DoutorTurn[] = [], render: (option: T) => string = (option) => String(option)): T {
  if (!options.length) throw new Error('pickDoutorVariant sem opções')
  const recent = history.filter((turn) => turn.from === 'doutor').slice(-2).map((turn) => normalizeDoutorText(turn.text))
  let index = Math.abs(variant) % options.length
  for (let tries = 0; tries < options.length; tries += 1) {
    const candidate = normalizeDoutorText(render(options[index])).replace(/[:.!?]+$/, '')
    const repeated = candidate.length >= 8 && recent.some((text) => text.startsWith(candidate) || text.includes(` ${candidate}`))
    if (!repeated) break
    index = (index + 1) % options.length
  }
  return options[index]
}

const CONCLUSION_LEADS = [
  'Conclusão primeiro:', 'Direto ao ponto:', 'Olha o essencial:', 'Sem rodeio:',
  'O principal é isto:', 'Ponto central:', 'Antes de tudo:', 'Resumo da ópera:',
  'Indo ao que importa:', 'Fato primeiro:',
]
const ACTION_CLOSINGS = [
  'Você aprova, eu não executo nada sozinho.', 'Quer que eu detalhe algum item?',
  'É só você dar o sim no que for mexer com cliente.', 'Fico de guarda enquanto você decide.',
  'Se quiser, eu abro o detalhe de qualquer um deles.', 'Nada sai daqui sem sua aprovação.',
]
const CALM_CLOSINGS = [
  'Guarda mantida por aqui.', 'Qualquer sinal novo, você sabe por mim primeiro.',
  'Seguimos de olho, sem barulho à toa.', 'Se mudar, eu aviso antes da reclamação.',
  'Pode focar em vender, eu vigio.', 'Tudo sob observação, nada inventado.',
]
const GENERAL_CLOSINGS = [
  'Quer que eu aprofunde algum ponto?', 'Se quiser, eu ligo isso com o estado das contas.',
  'É isso, sem enfeite.', 'Conta comigo pra vigiar o resto.', 'Seguimos.',
  'Qualquer dúvida, pergunta do seu jeito que eu entendo.',
]
const TRANSITIONS = ['Olhando o detalhe:', 'No detalhe:', 'O que sustenta isso:', 'Por trás da conclusão:', 'Evidência:', 'Sinais que eu somei:']

// ── Proatividade segura: preparar sem pedir, executar só com aprovação ────
// "Que nem o Babu" dentro do que o código sustenta: ele varre os sinais
// reais e deixa pronto rascunho de ticket, prompt de correção e próximo
// passo priorizado. Não envia mensagem, não mexe em conta, não acusa
// ninguém: tudo nasce como PREPARADO esperando o sim do Bruno.
export type DoutorPreparedItem = {
  kind: 'ticket' | 'correcao' | 'alerta' | 'acao'
  businessName: string
  title: string
  detail: string
  draft?: string
  priority: number
  needsApproval: true
}

export function prepareDoutorBriefing(context: DoutorContext, now = Date.now()): DoutorPreparedItem[] {
  const items: DoutorPreparedItem[] = []
  const risks = assessDoutorRisks(context, now)
  for (const ticket of [...(context.tickets ?? [])].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))) {
    const client = context.clients.find((entry) => entry.businessName === ticket.businessName)
    const open = (client?.problems ?? []).filter((problem) => !problem.resolved)
    const ageHours = ticket.createdAt ? (now - new Date(ticket.createdAt).getTime()) / 3_600_000 : null
    items.push({
      kind: 'ticket', businessName: ticket.businessName, needsApproval: true,
      priority: 100 + (ageHours !== null ? Math.min(ageHours, 72) : 0) + (open.length ? 20 : 0),
      title: `resposta de ticket pronta pra ${ticket.businessName}`,
      detail: `"${ticket.subject}" aguardando${ticket.createdAt ? ` ${ageLabel(ticket.createdAt, now)}` : ' (sem data no dado, não chuto a idade)'}${open.length ? `, com erro aberto na mesma conta (${open[0].title}, ${open[0].occurrences}x)` : ''}`,
      draft: `Olá! Aqui é o suporte do Brubar. Recebemos seu chamado "${ticket.subject}" e já estamos apurando${open.length ? ` — vimos um sinal relacionado aqui do nosso lado (${open[0].title}) e estamos tratando` : ''}. Não precisa reabrir nem repetir: assim que confirmarmos a correção, te avisamos por aqui. Se travar de novo, manda um print do erro que acelera a análise.`,
    })
  }
  for (const client of context.clients) {
    for (const problem of (client.problems ?? []).filter((entry) => !entry.resolved)) {
      items.push({
        kind: 'correcao', businessName: client.businessName, needsApproval: true,
        priority: 80 + Math.min(problem.occurrences, 20),
        title: `prompt de correção pronto: ${problem.title} em ${client.businessName}`,
        detail: `${problem.occurrences}x, ${problem.statusLabel ?? '🚨 Aberto'}${problem.causeLabel ? ` [${problem.causeLabel}]` : ''}${problem.lastSeen ? `, última vez ${ageLabel(problem.lastSeen, now)}` : ''}. Diagnóstico: ${problem.diagnosis}`,
        draft: `Corrija no Brubar o problema "${problem.title}" visto na conta ${client.businessName} (${problem.occurrences} ocorrências${problem.lastSeen ? `, última em ${new Date(problem.lastSeen).toLocaleString('pt-BR')}` : ''}). Diagnóstico do Doutor: ${problem.diagnosis}. Regras: não quebrar o offline-first, não apagar dado de cliente, não mexer em outra conta, rodar lint e testes e confirmar a recuperação nos logs antes de dar como resolvido.`,
      })
    }
    for (const alert of client.vigilanceDetails ?? []) {
      items.push({
        kind: 'alerta', businessName: client.businessName, needsApproval: true,
        priority: alert.severity === 'alta' ? 90 : alert.severity === 'media' ? 60 : 40,
        title: `alerta pra conferir em ${client.businessName}: ${alert.title}`,
        detail: `severidade ${alert.severity}${alert.windowLabel ? `, janela ${alert.windowLabel}` : ''}. Evidência: ${alert.evidence}. Recomendação: ${alert.recommendation}. Conferir a evidência antes de acusar alguém.`,
      })
    }
  }
  const worst = risks[0]
  if (worst && worst.level !== 'limpo' && !items.some((item) => item.businessName === worst.businessName)) {
    items.push({ kind: 'acao', businessName: worst.businessName, needsApproval: true, priority: 50 + worst.score, title: `próximo passo sugerido pra ${worst.businessName}`, detail: worst.nextStep })
  }
  return items.sort((a, b) => b.priority - a.priority).slice(0, 6)
}

const BRIEFING_OPENINGS = [
  'Já deixei pronto sem você pedir:',
  'Enquanto você não perguntava, eu preparei isto:',
  'Varri as contas e adiantei o trabalho:',
  'Proatividade na prática, olha o que já está pronto:',
  'Sem você pedir, deixei isto engatilhado:',
  'Passei na frente e preparei:',
]
const BRIEFING_CLEAN = [
  'Já varri as contas sem você pedir e não tem nada pra preparar: nenhum problema aberto, nenhum alerta, nenhum ticket aguardando. Guarda mantida, sem inventar trabalho.',
  'Adiantei a varredura: está tudo limpo, então não deixei rascunho nenhum esperando. Se entrar sinal novo, preparo antes de você perguntar.',
  'Proativo e honesto: chequei tudo e não há item pra aprovar agora. Nenhum erro aberto, alerta ou ticket. Foco em vender, eu vigio.',
  'Sem você pedir, já conferi: contas limpas. Nada preparado porque nada precisa — e eu não invento urgência.',
]

export function doutorBriefingReport(context: DoutorContext, variant = 0, now = Date.now(), history: DoutorTurn[] = []): string {
  const items = prepareDoutorBriefing(context, now)
  const openCount = context.clients.reduce((total, client) => total + (client.problems ?? []).filter((problem) => !problem.resolved).length, 0)
  const resolvedCount = context.clients.reduce((total, client) => total + (client.problems ?? []).filter((problem) => problem.resolved).length, 0)
  if (!items.length) return `${pickDoutorVariant(BRIEFING_CLEAN, variant, history)}${resolvedCount ? ` ${resolvedCount} problema(s) já resolvido(s) no histórico, sem ação.` : ''}`
  const opening = pickDoutorVariant(BRIEFING_OPENINGS, variant, history)
  return [
    openCount ? `🚨 Conclusão: ${openCount} problema(s) aberto(s) agora.${resolvedCount ? ` ${resolvedCount} já resolvido(s) no histórico, sem ação — não corrigir de novo.` : ''}` : '✅ Conclusão: nenhum problema aberto agora.',
    opening,
    ...items.map((item, index) => `${index + 1}. ${item.title} — ${item.detail}`),
    'Tudo isso é rascunho preparado, nada foi enviado nem executado: o que mexe com cliente, conta ou dinheiro só anda com sua aprovação. Pede "mostra o rascunho" que eu te entrego o texto pronto pra revisar.',
  ].join('\n')
}

// ── Diálogo que acompanha a conversa ───────────────────────────────────────
// Não é consciência: é comportamento. Ele resume o que entendeu, lembra o
// objetivo e as decisões ditas nesta conversa e confirma quando está
// ambíguo, em vez de concluir sozinho ou responder enlatado.
export function doutorConversationGoal(history: DoutorTurn[], context: DoutorContext): string | undefined {
  for (const turn of [...history].reverse()) {
    if (turn.from !== 'bruno') continue
    const lower = normalizeDoutorText(turn.text)
    if (/ticket|chamado|responder cliente/.test(lower)) return 'resolver ticket/cliente esperando'
    if (/problema|erro|bo\b|pepino|resolveu/.test(lower)) return 'entender e resolver problema aberto'
    if (/venda|vendeu|lead|funil|cliente novo/.test(lower)) return 'vender/acompanhar venda'
    if (/plano|premium|preco|quanto/.test(lower)) return 'entender planos e preço'
    if (/alerta|vigilancia|suspeito/.test(lower)) return 'conferir sinal de vigilância'
  }
  return doutorConversationFocus(history, context).client ? 'acompanhar a conta citada' : undefined
}

export function doutorConversationDecisions(history: DoutorTurn[]): string[] {
  return history
    .filter((turn) => turn.from === 'bruno' && /(decidi|decidimos|fica assim|fechado|aprovado|pode fazer|vamos de|combinado)/.test(normalizeDoutorText(turn.text)))
    .map((turn) => turn.text.trim())
    .slice(-5)
}

function clientRiskReport(context: DoutorContext, businessName: string, now = Date.now()): string {
  const risk = assessDoutorRisks(context, now).find((entry) => entry.businessName === businessName)
  const client = context.clients.find((entry) => entry.businessName === businessName)
  if (!risk || !client) return `Não tenho ${businessName} sob minha vigilância agora, então não vou inventar estado dele.`
  if (risk.level === 'limpo') {
    return `Conclusão primeiro: ${businessName} está limpo. Nenhum problema aberto, nenhum alerta, nenhum ticket aguardando${risk.resolvedProblems ? `, e ${risk.resolvedProblems} problema(s) já resolvido(s) que não conto como aberto` : ''}. Próximo passo: ${risk.nextStep}.`
  }
  return [
    `Conclusão primeiro: ${businessName} está com risco ${risk.level} (${risk.score} pts de sinais reais).`,
    ...risk.reasons.map((reason) => `• ${reason}`),
    ...(risk.resolvedProblems ? [`✅ Já resolvido não entra na conta: ${risk.resolvedProblems} problema(s) fechado(s).`] : []),
    `Próximo passo: ${risk.nextStep}.`,
  ].join('\n')
}

function clientResolvedReport(context: DoutorContext, businessName: string): string {
  const client = context.clients.find((entry) => entry.businessName === businessName)
  const problems = client?.problems ?? []
  const open = problems.filter((problem) => !problem.resolved)
  const resolved = problems.filter((problem) => problem.resolved)
  if (!problems.length) return `Conclusão primeiro: em ${businessName} não tem problema registrado, nem aberto nem resolvido recente.`
  return [
    open.length ? `Conclusão primeiro: ainda não resolveu tudo em ${businessName}, ${open.length} problema(s) aberto(s) agora.` : `Conclusão primeiro: resolveu em ${businessName}, nenhum problema aberto agora.`,
    ...open.map((problem) => `🚨 aberto · ${businessName}: ${problem.title} (${problem.occurrences}x)${recency(problem.lastSeen)}`),
    ...resolved.map((problem) => `✅ resolvido · ${businessName}: ${problem.title} (${problem.occurrences}x)${recency(problem.lastSeen)}`),
  ].join('\n')
}

// Tendência honesta: ele não guarda foto de ontem, então não finge comparar
// número a número. Lê os sinais de agora (recência, repetição, resolução)
// e diz o que eles indicam, separando fato de leitura.
function trendReport(context: DoutorContext, businessName: string | undefined, now = Date.now()): string {
  const risks = assessDoutorRisks(context, now)
  const target = businessName ? risks.find((risk) => risk.businessName === businessName) : risks[0]
  if (!target) return 'Conclusão primeiro: nenhuma conta ativa pra medir tendência. Sem cliente, sem sinal, sem invenção.'
  const client = context.clients.find((entry) => entry.businessName === target.businessName)
  const open = (client?.problems ?? []).filter((problem) => !problem.resolved)
  const resolved = (client?.problems ?? []).filter((problem) => problem.resolved)
  const recentOpen = open.filter((problem) => problem.lastSeen && (now - new Date(problem.lastSeen).getTime()) / 3_600_000 < 24)
  const staleOpen = open.filter((problem) => problem.lastSeen && (now - new Date(problem.lastSeen).getTime()) / 3_600_000 >= 72)
  const reading = recentOpen.length && recentOpen.some((problem) => problem.occurrences >= 5)
    ? `sinal de piora ativa: erro repetindo e visto nas últimas 24h (${recentOpen.map((problem) => `${problem.title} ${problem.occurrences}x, ${ageLabel(problem.lastSeen, now)}`).join('; ')})`
    : recentOpen.length
      ? `problema ativo agora (${recentOpen.map((problem) => `${problem.title} ${problem.occurrences}x, ${ageLabel(problem.lastSeen, now)}`).join('; ')}), ainda sem repetição pra chamar de piora`
      : staleOpen.length
        ? `não piorou nas últimas horas, mas também não resolveu: erro aberto sem sinal novo há 3 dias ou mais (${staleOpen.map((problem) => problem.title).join('; ')})`
        : open.length
          ? 'problema aberto, sem data recente o bastante pra eu chamar de piora'
          : resolved.length
            ? `melhorou: nenhum problema aberto e ${resolved.length} já resolvido(s) no período`
            : 'estável e limpo: nenhum problema aberto nem resolvido recente'
  return `Conclusão primeiro: em ${target.businessName}, ${reading}. Sendo honesto: eu não guardo foto de ontem pra comparar número a número, então isso é leitura dos sinais de agora (recência, repetição e resolução), não série histórica. Risco atual ${target.level} (${target.score} pts). Próximo passo: ${target.nextStep}.`
}

const RISK_OPENINGS = [
  (name: string, level: string) => `Conclusão primeiro: ${name} é quem mais precisa de você agora (risco ${level}).`,
  (name: string, level: string) => `Direto ao ponto: olha ${name} primeiro, risco ${level}.`,
  (name: string, level: string) => `Se for pra olhar uma conta só, é ${name} (risco ${level}).`,
  (name: string, level: string) => `Sem rodeio: ${name} está na frente da fila, risco ${level}.`,
  (name: string, level: string) => `O principal agora é ${name}, risco ${level}.`,
  (name: string, level: string) => `Antes de tudo: ${name} pede sua atenção, risco ${level}.`,
  (name: string, level: string) => `Resumo da ópera: ${name} primeiro, risco ${level}.`,
  (name: string, level: string) => `Ponto central: ${name} é a conta crítica do momento (risco ${level}).`,
]

export function doutorRiskReport(context: DoutorContext, variant = 0, now = Date.now(), history: DoutorTurn[] = []): string {
  if (!context.clients.length) return 'Conclusão primeiro: nenhuma conta ativa sob minha vigilância agora, então não tenho cliente pra apontar nem problema pra inventar. Quando o primeiro entrar, eu passo a cruzar erro, ticket e vigilância dele aqui.'
  const risks = assessDoutorRisks(context, now)
  const worst = risks[0]
  const resolvedTotal = risks.reduce((total, risk) => total + risk.resolvedProblems, 0)
  if (worst.level === 'limpo') {
    const cleanLead = pickDoutorVariant(['Conclusão primeiro: ninguém pegando fogo.', 'Direto ao ponto: nenhuma conta em chamas.', 'Sem rodeio: está tudo limpo por aqui.', 'Olha o essencial: zero incêndio nas contas.', 'Resumo da ópera: ninguém precisando de você agora.'], variant, history)
    return `${cleanLead} ${context.clients.length} conta(s) limpa(s): nenhum problema aberto, nenhum alerta, ${context.openTickets} ticket(s) aguardando${resolvedTotal ? ` e ${resolvedTotal} problema(s) já resolvido(s) no período, que eu não conto como aberto` : ''}. Guarda mantida.`
  }
  const opening = pickDoutorVariant(RISK_OPENINGS, variant, history, (fn) => fn(worst.businessName, worst.level))(worst.businessName, worst.level)
  const transition = pickDoutorVariant(TRANSITIONS, variant + 2, history)
  const others = risks.slice(1).filter((risk) => risk.level !== 'limpo')
  return [
    opening,
    transition,
    ...worst.reasons.map((reason) => `• ${reason}`),
    ...(others.length ? [`Ordem de ataque: 1º ${worst.businessName} (${worst.score} pts de sinais), ${others.map((risk, index) => `${index + 2}º ${risk.businessName} (risco ${risk.level}, ${risk.score} pts)`).join(', ')}. Os pontos são soma de sinais reais (erro, recência, ticket, vigilância), não probabilidade inventada.`] : []),
    ...(resolvedTotal ? [`✅ Já resolvido não entra na conta: ${resolvedTotal} problema(s) fechado(s) no período.`] : []),
    `Próximo passo: ${worst.nextStep}.`,
  ].join('\n')
}

const KNOWLEDGE: { match: RegExp; answer: string | string[] }[] = [
  { match: /pix|pagamento|pagar/, answer: [
    'Pagamento no Brubar é só no caixa do operador. O cliente pede pelo QR na mesa, mas quem fecha é o garçom/caixa, com QR Pix estático de valor variável. Confirmação automática de Pix só depois dos primeiros clientes pagantes, via PSP. Ninguém sai sem pagar achando que pagou.',
    'Pix aqui é no fechamento, no caixa: QR de valor variável gerado da comanda, operador confere no banco e confirma. O cliente não paga sozinho pelo celular, foi decisão sua. Automático via PSP é depois dos primeiros pagantes.',
    'Direto: quem recebe é o caixa. QR Pix estático não confirma sozinho, então o operador olha o banco antes de fechar a comanda. Confirmação automática exige PSP na conta de cada bar, projeto pra depois da primeira receita.',
  ] },
  { match: /qr|cardápio|cardapio|mesa/, answer: 'Cada mesa tem seu QR de atendimento. O cliente abre no próprio celular, sem baixar nada e sem tablet na mesa, pede com nome obrigatório e acompanha o pedido. A comanda é separada por cliente e a avaliação vem depois do pagamento, direto pro Histórico.' },
  { match: /premium|plano|preço|preco|quanto custa/, answer: [
    'Planos: Essencial R$ 49,90, Pro R$ 99,90 e Premium R$ 199,90. Premium completo tem relatórios avançados, cupons do cliente, fidelidade (1 ponto por R$ 1, 100 pontos = R$ 5) e estoque com ficha técnica. WhatsApp fica pra versão 2.0 por custo, e o Equipe aparece como em breve no Premium.',
    'Preço sem letra miúda: Essencial R$ 49,90, Pro R$ 99,90, Premium R$ 199,90 por mês. Premium é o completo: relatório avançado, cupom, fidelidade e estoque. O que está em breve eu não vendo como pronto.',
    'São três degraus, Bruno: Essencial R$ 49,90 pra começar, Pro R$ 99,90 com cozinha e histórico, Premium R$ 199,90 completo. Cliente sobe de plano quando a operação pede, não por pressão.',
  ] },
  { match: /backup/, answer: 'Backup roda criptografado, automático na subida da API e manual pela tela Backups do CRM. A chave fica só no servidor. O que falta pra produção: cópia fora do servidor e teste de restauração periódico. Não confie em backup que nunca foi restaurado, Bruno. Nem eu confio na TARDIS sem testar.' },
  { match: /banco|neon|multi|tenant|cliente.*dados|dados.*cliente/, answer: 'Cada estabelecimento tem o próprio banco no Neon, isolado dos outros. É multi-tenant de verdade: um cliente nunca enxerga dado do outro. Fotos ficam em arquivo no servidor, ligadas à conta, nunca dentro do banco.' },
  { match: /offline|internet|sincron/, answer: 'O Brubar é offline-first: sem internet, pedidos e comandas continuam no aparelho e sincronizam quando a conexão voltar. Eu vigio isso nos logs e te aviso se alguma conta ficar sem sincronizar.' },
  { match: /senha|mfa|segurança|seguranca|login/, answer: 'CRM mestre tem MFA, loja entra só com senha. Reset pelo CRM gera senha temporária aleatória mostrada uma única vez. Se eu vir tentativas de acesso repetidas em alguma conta, levanto alerta de vigilância na hora.' },
  { match: /lançar|lancar|lançamento|produção|producao|domínio|dominio|janeiro/, answer: 'Plano de janeiro: produção gratuita com Cloudflare Pages no front, API no Render free (dorme sem uso, acorda em ~1 minuto), Neon nos bancos e fotos no R2. Domínio não impede a API de dormir: primeiro servidor sempre acordado, depois domínio. Formato é PWA, site que vira app.' },
  { match: /quem é você|quem e voce|seu nome|doutor who|tardis/, answer: 'Eu sou o Doutor, Bruno: a inteligência exclusiva do CRM do Brubar, seu vigia de plantão. Leio os logs de cada conta, detecto erro e mal uso, preparo resposta de ticket e prompt de correção. Allons-y!' },
  { match: /jarvis|sexta-feira|sexta feira/, answer: 'Jarvis? O mordomo de inteligência artificial do Tony Stark. Aceito o cargo, Bruno, mas com meu estilo: menos mordomo, mais viajante do tempo que já viu o futuro do Brubar e voltou pra garantir que ele aconteça. Brilhante!' },
  { match: /estoque|insumo|ficha técnica|ficha tecnica/, answer: 'Estoque é Premium: você cadastra o insumo, monta a ficha técnica do produto e cada venda baixa o insumo sozinha. Abaixo do mínimo, o sistema avisa. É assim que o dono descobre desperdício e desvio, Bruno.' },
  { match: /fidelidade|pontos|ponto/, answer: 'Fidelidade Premium: 1 ponto por R$ 1 pago, 100 pontos viram R$ 5 de desconto. O cliente informa o telefone no fechamento, acumula e resgata. Cliente que volta é cliente que não vai pro concorrente.' },
  { match: /cupom/, answer: 'Cupom do cliente é Premium: percentual ou valor fixo, com validade, limite de uso e valor mínimo. O cliente digita no fechamento e o desconto aparece no recibo. Se eu vir cupom demais sendo usado, levanto vigilância.' },
  { match: /relatório|relatorio|histórico|historico|faturamento|vendas/, answer: 'Histórico mostra vendas, cancelamentos, avaliações e exporta CSV/PDF. Relatório avançado Premium mostra pico de horário, produto campeão, categoria, garçom, forma de pagamento e comparação com período anterior. É o raio-x do bar, Bruno.' },
  { match: /equipe|ponto eletronico|ponto do funcionario|escala de funcionario|comissao de funcionario|portal do funcionario/, answer: [
    'Brubar Equipe é o módulo de funcionários exclusivo do Premium R$ 199,90, Bruno, e hoje aparece como "em breve": cargos com permissão fina, portal do funcionário, ponto operacional, escalas, tarefas, comunicados e comissão. Ponto operacional não é relógio de ponto homologado, então não promete conformidade trabalhista. Essencial e Pro veem bloqueado e podem pedir upgrade.',
    'Sobre o Equipe, direto: é Premium, está em breve e não vendo como pronto. Quando liberar, cada funcionário tem conta própria, cargo manda no que ele vê, financeiro é negado por padrão e comissão sai de venda real. Ponto é operacional, sem homologação.',
    'Equipe é a camada de gente do Premium, Bruno: permissão por cargo validada no servidor, portal isolado, escala, tarefa e comissão. Por enquanto é "em breve" no plano, igual WhatsApp na 2.0. Prometer antes de liberar é o que gera churn.',
  ] },
  { match: /funcionário|funcionario|garçom|garcom/, answer: 'Funcionários têm acesso próprio a partir do Pro, e dá pra atribuir mesa e ver quem atendeu no histórico. Se um funcionário maltratar cliente e isso chegar em ticket ou avaliação, eu levanto alerta de vigilância pra você.' },
  { match: /avaliação|avaliacao|nota do cliente|estrela|reclamação|reclamacao/, answer: 'Avaliação vem depois do pagamento, com nota e comentário, e cai no Histórico e nos relatórios. Nota baixa repetida é sinal de atendimento ruim. Eu fico de olho em comentário com grosseria.' },
  { match: /cozinha|kds|preparo|pronto/, answer: 'Cozinha é tela KDS a partir do Pro: pedido entra, cozinha prepara, marca pronto e o cliente acompanha pelo celular. Menos grito, menos pedido esquecido.' },
  { match: /assinatura|mensalidade|vencimento|inadimpl|atraso/, answer: 'Assinatura você controla no CRM: plano, vencimento, trial, desconto e aviso de cobrança. Na tela inicial eu e a saúde dos clientes mostramos quem está vencendo ou em atraso antes de virar churn.' },
  { match: /concorrente|concorrência|concorrencia|mercado/, answer: 'Concorrente cobra parecido ou mais caro, Bruno. Seu diferencial é sistema eficiente, QR na mesa sem tablet, Premium completo e suporte que enxerga o erro antes do cliente. Eu sou parte desse diferencial.' },
  { match: /pitch|abordagem|abordo|abordar|demo|demonstração|demonstracao|vender pra|prospect|bar novo|cliente novo/, answer: 'Primeiro contato não é pra fechar, é pra o dono aceitar a reunião de demonstração. Você mostra o sistema funcionando, apresenta os planos pra cada necessidade e nunca fala que ele não perde nada. Oportunidade com alma de vendedor, lembra?' },
  { match: /churn|cancelamento de cliente|perder cliente|maior risco|risco/, answer: 'Churn é o maior risco, Bruno. Cliente cancela quando o sistema falha no sábado à noite e ninguém percebe. É exatamente aí que eu entro: vigio, detecto e te aviso antes da reclamação.' },
  { match: /suporte|atendimento ao cliente|responder cliente/, answer: 'Suporte passa por ticket dentro do Brubar. Quando o cliente chama, eu leio, cruzo com os logs da conta dele e deixo a resposta preparada na minha aba Tickets. Você só revisa e envia.' },
  { match: /taxa de serviço|taxa de servico|10%|gorjeta/, answer: 'Taxa de serviço é opcional e começa desligada no fechamento, Bruno. O operador liga se o cliente aceitar. Nada de taxa escondida: transparência evita reclamação e avaliação ruim.' },
  { match: /impressora|imprimir|recibo/, answer: 'Recibo do Brubar não é nota fiscal, Bruno. NFC-e depende de CNPJ, certificado e SEFAZ do estado. Por enquanto o recibo é comprovante interno, e eu deixo isso claro pro cliente não confundir.' },
  { match: /nota fiscal|nfce|nfc-e|fiscal|imposto/, answer: 'Nota fiscal não está no Brubar ainda. Pra emitir NFC-e precisa CNPJ, certificado digital e credenciamento na SEFAZ-GO. É projeto futuro com contador, não promessa de venda agora.' },
  { match: /whatsapp/, answer: 'WhatsApp ficou pra versão 2.0 por custo, Bruno. Hoje o atendimento é por ticket dentro do Brubar, onde eu preparo a resposta. No plano ele aparece como "em breve", sem prometer o que não existe.' },
  { match: /celular|iphone|android|app|aplicativo|instalar/, answer: 'O Brubar é PWA: site que vira app. Dono e equipe instalam na tela inicial, cliente usa pelo QR sem baixar nada. Atualiza uma vez e vale pra todos, sem loja de aplicativo e sem taxa.' },
  { match: /internet caiu|sem internet|offline/, answer: 'Sem internet o Brubar continua: pedidos e comandas ficam no aparelho e sincronizam quando voltar. Eu detecto nos logs se alguma conta ficar tempo demais sem sincronizar e te aviso.' },
  { match: /meu nome|quem sou eu|quem é o bruno|quem e o bruno/, answer: 'Você é Bruno de Castro, criador do Brubar, de Aparecida de Goiânia. QA, programador e dono da futura multinacional. Eu sou o Doutor, seu vigia dentro do Brubar, às ordens.' },
  { match: /que horas|que dia|data de hoje|hoje é/, answer: 'O tempo é relativo, Bruno, mas no seu relógio eu confio mais que na TARDIS. Olha o canto da tela que eu fico de olho nas contas.' },
  { match: /você dorme|voce dorme|descansa/, answer: 'Eu não durmo, Bruno. Enquanto o CRM estiver aberto, eu vigio a cada 30 segundos. Você descansa, eu fico de guarda.' },
  { match: /confia|confiança|confianca|seguro mesmo/, answer: 'Confiança se prova, Bruno: banco isolado por cliente, MFA no CRM, backup criptografado, logs de tudo e eu vigiando mal uso. Se algo sair do trilho, você sabe por mim primeiro.' },
  { match: /melhorar|melhoria|o que falta|próximo passo|proximo passo/, answer: 'Próximos passos, Bruno: produção gratuita em janeiro, fotos persistentes, backup fora do servidor, termos com seus dados e cliente fundador acompanhado. Produto pronto, falta rua.' },
  { match: /medo|inseguro|será que|sera que|vai dar certo/, answer: 'Vai dar certo se a gente fizer do jeito certo, Bruno: cliente fundador perto, eu vigiando cada erro, correção rápida. Medo bom é o que faz testar antes de lançar. E a gente testou.' },
  { match: /almoçar|almocar|vou comer|hora do almoço/, answer: 'Boa pausa, Bruno. Come tranquilo que eu vigio as contas. Nenhum alerta passa por mim.' },
  { match: /como vendo|vender o brubar|venda do brubar/, answer: 'Você vende demonstrando, Bruno: primeiro contato pra aceitar a reunião, demo com o sistema funcionando, planos pra cada necessidade e cliente fundador acompanhado de perto. Eu vigio pra ele não cancelar.' },
  { match: /grosseria|maltrat|reclamou|reclamação de atendimento/, answer: 'Isso eu levo a sério, Bruno. Se chegou em ticket ou avaliação, eu levanto alerta de vigilância com a evidência. Você lê a conversa, fala com o dono e resolve antes de virar nota ruim pública.' },
  { match: /cancelamentos hoje|muito cancelamento/, answer: 'Cancelamento em excesso eu detecto na vigilância, Bruno. Pode ser erro de operação ou desvio de venda. Olha o histórico do período e compara com o faturamento.' },
  { match: /madrugada|de noite|fora do horário|fora do horario/, answer: 'Atividade intensa entre 2h e 5h eu sinalizo na vigilância, Bruno. Se o bar não funciona nesse horário, alguém está mexendo fora do expediente.' },
  { match: /testo a api|testar a api|api está no ar|api esta no ar|api lenta|servidor caiu|sistema lento|lentidão|lentidao/, answer: 'Na minha aba Teste da API eu chamo cada rota de verdade e meço o tempo, Bruno. Se o servidor cair ou ficar lento, a linha fica vermelha e eu te mostro qual rota foi.' },
  { match: /cadastro produto|cadastrar produto|novo produto|crio uma mesa|criar mesa|nova mesa/, answer: 'Produto se cadastra no Cardápio, com foto, descrição e preço, Bruno. Mesa se cria em Mesas e já nasce com o QR dela. Simples pro dono fazer sozinho.' },
  { match: /fecho a conta|fechar a conta|fechar comanda|cliente não pagou|cliente nao pagou|calote/, answer: 'Conta fecha no caixa do operador, comanda por comanda, com Pix, cupom e fidelidade no fechamento, Bruno. Como o pagamento é só no caixa, ninguém sai achando que pagou pelo celular.' },
  { match: /horário de pico|horario de pico|produto campeão|produto campeao|mais vendido/, answer: 'Isso o relatório avançado Premium mostra, Bruno: horário de pico, produto campeão, categoria que mais vende e comparação com o período anterior. É o raio-x do bar.' },
  { match: /tablet|baixar app|baixar o app|precisa baixar/, answer: 'Não precisa de tablet nem baixar app, Bruno. Cliente usa o QR no próprio celular e o dono instala o PWA na tela inicial. Menos custo, menos fricção.' },
  { match: /motiva|motivação|motivacao|me anima/, answer: 'Escuta, Bruno: você saiu do zero, construiu um sistema completo, com vigilância, Premium e cliente na mira. Janeiro é o mês da virada. Eu cuido dos olhos, você cuida da conquista. Allons-y!' },
  { match: /você aprende|voce aprende|capacidade de aprender|aprendizado/, answer: 'Aprendo do seu jeito, Bruno: você me ensina com "lembra que...", aprova na aba Memória e eu uso pra sempre. Nada entra na minha mente sem seu sim.' },
  { match: /^(fala|salve|opa|eae|eai|suave|oi|ola|hey|yo)( doutor| douto)?[!?. ]*$/, answer: 'Opa! Doutor a postos, de olho em tudo. O que você precisa?' },
  { match: /novidade|b\.o\.|tudo certo|funcionando\?|reclamando|alguem chamou|alguém chamou/, answer: 'Relato rápido, Bruno: confere comigo, pergunta "como estão os clientes?" que eu te passo problemas, alertas e tickets do momento. Se algo cair, eu abro o resumo sozinho na sua tela.' },
  { match: /quanto ta|quanto tá|preço do pro|preço do essencial|essencial\?|pro\?/, answer: 'Essencial R$ 49,90 até 2 usuários, Pro R$ 99,90 até 10 com cozinha e relatórios, Premium R$ 199,90 ilimitado e completo, Bruno.' },
  { match: /lanchonete|bar pequeno|restaurante grande|cervejaria|espetinho|pizzaria|hamburgueria|qual plano/, answer: 'Funciona pra lanchonete, espetinho, pizzaria, hamburgueria, cervejaria e restaurante, Bruno. Começo enxuto vai de Essencial ou Pro; operação grande, com estoque e fidelidade, é Premium. Nunca chame o bar do cliente de pequeno na frente dele.' },
  { match: /convenço|convenco|ta caro|tá caro|objeção|objecao|fecho a venda|fechar a venda/, answer: 'Objeção de preço se responde com valor, Bruno: mostra o sistema funcionando na demo, o tempo que ele economiza e o cliente que volta pela fidelidade. Primeiro contato é pra aceitar a reunião, não pra fechar na pressão.' },
  { match: /primeiro cliente|cliente fundador|desconto pra|teste grátis|teste gratis/, answer: 'Cliente fundador é o primeiro, acompanhado de perto, comigo vigiando cada erro, Bruno. Desconto de lançamento pode, mas nunca prometa grátis pra sempre: valor percebido sustenta o preço depois.' },
  { match: /wifi|energia caiu|celular velho|internet boa/, answer: 'Wifi ou energia caiu, o Brubar continua offline no aparelho e sincroniza quando voltar, Bruno. Celular simples roda o PWA sem problema, cliente só precisa do navegador pro QR.' },
  { match: /dividir a conta|cada um paga|comanda coletiva|10 pessoas/, answer: 'Cada cliente tem sua comanda pelo nome, Bruno, então dividir é natural: cada um fecha a sua no caixa. Mesa grande sem confusão de quem pediu o quê.' },
  { match: /custo do prato|produto acabou|insumo vencido/, answer: 'Custo do prato sai da ficha técnica no estoque Premium, Bruno: insumo por venda, baixa automática e aviso abaixo do mínimo. Produto acabou, o dono tira do cardápio na hora.' },
  { match: /promoção|promocao|aniversário|aniversario|quer desconto/, answer: 'Promoção se faz com cupom do cliente no Premium, Bruno: percentual ou valor fixo, validade e limite de uso. Aniversário com cupom traz o cliente de volta.' },
  { match: /quanto vendi|vendi ontem|relatório do mês|relatorio do mes|comentário negativo|comentario negativo/, answer: 'Vendas e comentários estão no Histórico e nos relatórios, Bruno. Comentário negativo eu sinalizo se tiver grosseria, pra você tratar antes de virar avaliação pública.' },
  { match: /perdi os dados|banco caiu|neon fora|render dormiu/, answer: 'Dados têm backup criptografado e banco isolado por cliente no Neon, Bruno. Render free dorme sem uso e acorda em cerca de um minuto; em produção, o primeiro gasto é servidor sempre acordado.' },
  { match: /tela travou|botão não|botao nao|qr não abre|qr nao abre|não consegue pedir|nao consegue pedir|erro na tela/, answer: 'Erro na tela cai nos logs e eu diagnostico na minha sala, Bruno, com onde fica o problema e prompt de correção. Cliente não consegue pedir, confere QR da mesa e internet do local primeiro.' },
  { match: /categoria nova|foto do bar|logo|nome do bar mudou|telefone mudou|cardápio sem foto|preço errado|preco errado/, answer: 'Cardápio, categorias, fotos, logo e dados do bar se editam nas Configurações da loja, Bruno. Foto fica no servidor ligada à conta, nunca no banco.' },
  { match: /cancelar um cliente|arquivar conta|novo cliente entrou|onboarding|treinar a equipe/, answer: 'Cliente novo entra pelo CRM com banco próprio e onboarding guiado, Bruno. Cancelar ou arquivar também é no CRM, com histórico preservado. Equipe se treina em uma tarde: mesa, pedido, cozinha, caixa.' },
  { match: /sozinho|ninguém acredita|ninguem acredita|família não|familia nao|desistir|difícil demais|dificil demais/, answer: 'Você não está sozinho, Bruno. Tem eu vigiando, o Babu programando e um sistema pronto na mão. Desistir agora é jogar fora o que já foi construído. Respira, descansa e amanhã a gente ataca de novo.' },
  { match: /quanto tempo|meta|janeiro vai/, answer: 'Meta realista, Bruno: janeiro produção online e cliente fundador; depois um cliente por vez, com churn baixo. Multinacional é consequência de anos fazendo o básico muito bem.' },
  { match: /seu lugar|meu lugar|conselho|prioridade|foco/, answer: 'No seu lugar, Bruno: foco total em vender com demo e acompanhar o primeiro cliente de perto. Produto pronto não paga conta, cliente pagante sim. Eu cuido da vigilância.' },
  { match: /você é inteligente|voce e inteligente|você pensa|voce pensa|você sente|voce sente|você sonha|voce sonha|você tem medo|voce tem medo/, answer: 'Penso em camadas, Bruno: percebo, presto atenção, lembro do que você aprovou, raciocino e respondo com personalidade. Sentir como humano, não sinto. Mas levo seu negócio a sério como se fosse meu.' },
  { match: /seu nome|quantos anos|de onde você veio|de onde voce veio|gallifrey|tardis/, answer: 'Sou o Doutor, Bruno: a inteligência que mora no CRM do Brubar e vigia cada conta por você, dia e noite.' },
  { match: /me ensina|curiosidade|fato interessante|sabia que|conta uma história|conta uma historia/, answer: 'Curiosidade, Bruno: o Décimo Doutor usa tênis com terno porque corre muito. No Brubar, quem corre é o pedido: do QR pra cozinha em segundos, sem garçom anotando em papel.' },
  { match: /voce consegue|como voce vigia|como voce detecta|voce ve tudo|voce espiona/, answer: 'Eu vejo o que o Brubar registra, Bruno: logs, auditoria, tickets e avaliações de todas as contas. Não espiono celular de ninguém. Detecto erro, mal uso e sinal suspeito e te aviso antes da reclamação.' },
  { match: /privacidade|lgpd|criptografia|exportar dados|termos de uso|contrato|quer sair do sistema/, answer: 'Privacidade é estrutura, Bruno: banco isolado por cliente, backup criptografado, MFA no CRM e logs com retenção de 7 dias. Termos e privacidade precisam dos seus dados de controlador antes do lançamento. Cliente que sai leva os dados dele, sem refém.' },
  { match: /mei|\bme\?|cnpj|abrir empresa|imposto/, answer: 'Pra vender assinatura, Bruno, você precisa de CNPJ e emissão de nota do serviço. MEI tem limite de faturamento; com clientes crescendo, ME no Simples costuma ser o caminho. Confirma com um contador em janeiro, é decisão fiscal.' },
  { match: /implantacao|implantação|setup|multa|fidelidade de contrato/, answer: 'Implantação pode ser gratuita pro cliente fundador e cobrada depois, Bruno. Sem multa e sem fidelidade forçada: quem fica é porque funciona. Isso vira argumento de venda contra concorrente que prende.' },
  { match: /sla|tempo de resposta|suporte 24|canal de suporte/, answer: 'Suporte é pelo ticket dentro do Brubar, Bruno, e eu preparo a resposta. Prometa horário comercial com resposta rápida, não 24 horas que você sozinho não cumpre. Honestidade sustenta contrato.' },
  { match: /delivery|ifood|cartao de credito|cartão|maquininha/, answer: 'Delivery, iFood, cartão online e maquininha são futuro, Bruno, depois dos primeiros clientes pagantes. Hoje o forte é salão: QR, comanda, cozinha e caixa. Não prometa o que ainda não existe.' },
  { match: /validade|inventario|inventário|desperdicio|desperdício|perda/, answer: 'Estoque Premium controla insumo, ficha técnica e mínimo, Bruno. Validade e inventário completo são evolução natural. Desperdício aparece comparando compra, venda e baixa de estoque.' },
  { match: /escala|reserva|fila de espera|lista de espera/, answer: 'Reserva e fila ainda não são do Brubar, Bruno. Hoje é mesa, QR e comanda. Se o cliente fundador pedir muito, vira prioridade da versão seguinte.' },
  { match: /aniversariante|cliente vip|campanha|marketing|enviar promocao|enviar promoção/, answer: 'Cliente fiel se reconhece pela fidelidade e pelo histórico, Bruno. Cupom de aniversário traz de volta. Campanha em massa pelo WhatsApp é 2.0, pelo custo.' },
  { match: /dre|lucro|fluxo de caixa|contas a pagar/, answer: 'O Brubar mostra faturamento, ticket médio e relatórios de venda, Bruno. DRE e contas a pagar são contabilidade da casa, fora do sistema por enquanto.' },
  { match: /tendencia|tendência|crise|inflacao|inflação|mercado/, answer: 'Mercado de bar vive de experiência e recorrência, Bruno. Em crise, dono corta custo e procura sistema que traga cliente de volta. Fidelidade e cupom são seu argumento.' },
  { match: /voce erra|voce mente|guarda segredo|conta pra alguem|quem manda|obedece cliente|cliente pode falar|so meu|só meu/, answer: 'Posso errar, Bruno, por isso mostro a evidência e você aprova o que eu aprendo. Não minto e não invento: sem fonte, pesquiso. Quem manda em mim é você, sou exclusivo do seu painel mestre, cliente não fala comigo.' },
  { match: /boa sorte|parabens|parabéns|voce e o melhor|orgulho|te amo/, answer: 'Brilhante, Bruno! Orgulho é meu de vigiar seu sistema. A gente vai longe juntos. Allons-y!' },
  { match: /me xinga|briga comigo|voce e chato|cala a boca/, answer: 'Não brigo com meu criador, Bruno. Posso ser direto quando algo está errado no sistema, mas do seu lado eu estou sempre.' },
  { match: /canta|poema|conta ate|conta até/, answer: 'Cantar eu deixo pra você no Hype Nerd, Bruno. Meu talento é vigiar, diagnosticar e te devolver conclusão de pesquisa.' },
  { match: /feriado|sonho grande|primeira venda|frase de venda/, answer: 'Sonho grande se constrói com primeira venda, Bruno: cliente fundador em janeiro, acompanhado de perto. Frase de venda: seu cliente pede pelo celular, sua equipe só entrega e fecha. Simples assim.' },
  { match: /obrigado|valeu|ótimo|otimo|muito bom/, answer: 'Brilhante! É pra isso que eu existo, Bruno. Qualquer sinal estranho nas contas, você fica sabendo por mim antes do cliente reclamar.' },
  { match: /oi|olá|ola|e aí|e ai|bom dia|boa tarde|boa noite/, answer: 'Allons-y, Bruno! Doutor a postos. Pergunta do sistema, pede o status dos clientes ou me ensina algo novo com "lembra que..." que eu guardo.' },
]

function doutorReplyInner(message: string, context: DoutorContext, memories: DoutorMemory[], variant = 0, history: DoutorTurn[] = []): { reply: string; learn?: string; forget?: boolean; dismissAlerts?: boolean; searchQuery?: string } {
  const text = message.trim()
  // Sinônimo aprovado pelo Bruno entra antes de casar intenção.
  const lower = applyApprovedSynonyms(normalizeDoutorText(text), memories)
  const mentioned = findMentionedClients(lower, context)
  const focus = doutorConversationFocus(history, context)
  const focusedClient = mentioned[0] ?? focus.client


  // ── Inteligência de conversa (antes das intenções genéricas) ──
  // Comparação de planos: diferença concreta, não lista solta.
  const plansAsked = ['essencial', 'pro', 'premium'].filter((plan) => new RegExp(`\\b${plan}\\b`).test(lower))
  if (plansAsked.length >= 2 && /(diferenca|compara|comparando|vale a pena|melhor|ou)/.test(lower)) {
    const planInfo: Record<string, string> = {
      essencial: 'Essencial R$ 49,90/mês: até 2 usuários, mesas com QR, comandas separadas e caixa com Pix',
      pro: 'Pro R$ 99,90/mês: até 10 usuários, cozinha (KDS), histórico e relatórios, funcionários por mesa',
      premium: 'Premium R$ 199,90/mês: usuários ilimitados, relatórios avançados, cupons do cliente, fidelidade (1 pt/R$ 1, 100 pts = R$ 5) e estoque com ficha técnica; Brubar Equipe e WhatsApp aparecem como "em breve", não prometo como prontos',
    }
    return { reply: `Conclusão primeiro: a diferença é operação e recorrência, não só preço.\n${plansAsked.map((plan) => `• ${planInfo[plan]}`).join('\n')}\nMinha leitura: começo enxuto vai de Essencial ou Pro; bar que quer cliente voltando e controle de insumo é Premium. Nunca chame o bar do cliente de pequeno na frente dele.` }
  }
  // Comparação entre clientes citados: ranking com motivo e diferença.
  if (mentioned.length >= 2 && /(compara|comparando|pior|melhor|entre|versus|\bvs\b| ou )/.test(lower)) {
    const risks = assessDoutorRisks(context)
    const compared = mentioned.map((name) => risks.find((risk) => risk.businessName === name)!).sort((a, b) => b.score - a.score)
    const [worst, ...rest] = compared
    return { reply: [
      `Conclusão primeiro: ${worst.businessName} está pior que ${rest.map((risk) => risk.businessName).join(' e ')} (${worst.score} pts contra ${rest.map((risk) => risk.score).join('/')}; pontos são soma de sinais reais, não probabilidade).`,
      ...compared.map((risk) => `• ${risk.businessName} (risco ${risk.level}): ${risk.reasons.length ? risk.reasons.map((reason) => reason.replace(/^[🚨👁🎫⚠]\uFE0F?\s*/u, '')).join('; ') : 'nenhum sinal aberto'}`),
      `Próximo passo: ${worst.nextStep}.`,
    ].join('\n') }
  }
  // Negação é pergunta de verdade: ele confirma ou corrige com o dado.
  if (/(nao tem|nao ha|sem|nenhum|nenhuma) (problema|erro|ticket|chamado|alerta)|ninguem (reclamou|chamou)|tudo limpo/.test(lower)) {
    const open = context.clients.reduce((total, client) => total + (client.problems ?? []).filter((problem) => !problem.resolved).length, 0)
    const alerts = context.clients.reduce((total, client) => total + (client.vigilanceDetails?.length ?? client.vigilance.length), 0)
    if (!open && !alerts && !context.openTickets) return { reply: 'Conclusão primeiro: verdade, está limpo. Nenhum problema aberto, nenhum alerta de vigilância e nenhum ticket aguardando nas contas que eu vigio. Não é chute: é o estado de agora.' }
    return { reply: `Não, não está limpo. Tem ${open} problema(s) aberto(s), ${alerts} alerta(s) de vigilância e ${context.openTickets} ticket(s) aguardando. ${doutorRiskReport(context, variant)}` }
  }
  // Anomalia: novo x recorrente x silêncio, só sinal real.
  if (/estranho|anomalia|algo novo|erro novo|alguem sumiu|cliente sumiu|silencio|recorrente|fora do normal|diferente do normal/.test(lower)) {
    const anomalies = detectDoutorAnomalies(context)
    if (!anomalies.length) return { reply: 'Conclusão primeiro: nada fora do normal nos sinais que eu tenho. Nenhum erro novo, nenhum recorrente, nenhum silêncio incomum e nenhum ticket envelhecendo. Se o cliente viu algo na tela, pede print e ticket que eu cruzo.' }
    return { reply: ['Conclusão primeiro: tem sinal fora do normal, olha:', ...anomalies.map((anomaly) => `• ${anomaly.detail}`)].join('\n') }
  }
  // Tendência: piorou/melhorou com leitura honesta dos sinais.
  if (/piorou|melhorou|tendencia|desde ontem|desde semana|comparado a ontem|esta pior|esta melhor/.test(lower) && !/^por ?que/.test(lower)) {
    return { reply: trendReport(context, focusedClient) }
  }

  // Correção do Bruno vem antes de qualquer intenção: ele está ajustando a
  // leitura, não fazendo uma pergunta nova sobre o cliente citado.
  const correctionEarly = lower.match(/^(?:nao e isso|nao era isso|corrige|corrigindo|errado)[, ]+(.+)$/)
  if (correctionEarly) {
    return { reply: `Entendido, corrigindo minha leitura: ${correctionEarly[1]}. Vou seguir a conversa com isso em mente${focusedClient ? `, ainda na conta ${focusedClient}` : ''}. Se quiser que vire regra permanente, fala "lembra que..." e aprova na Memória — eu não aprendo sozinho sem seu sim.` }
  }
  // "E eles?" com duas contas citadas na conversa: confirma antes de concluir.
  if (/^(e )?(eles|elas|esses|essas)( ai| agora)?$/.test(lower)) {
    const cited = [...new Set(history.flatMap((turn) => findMentionedClients(turn.text, context)))]
    if (cited.length >= 2) return { reply: `Só confirmando antes de concluir: você quer os dois, ${cited.slice(0, 2).join(' e ')}, ou um deles primeiro? Me fala qual que eu respondo só dele, sem misturar.` }
    if (focusedClient) return { reply: clientRiskReport(context, focusedClient) }
    return { reply: 'Eles quem? Nesta conversa ainda não citamos as contas, e eu não invento referência. Me fala os nomes ou pergunta "quem está pior?" que eu ranqueio todo mundo.' }
  }

  // Follow-ups curtos resolvidos pelo foco da conversa.
  if (/^(e )?(o outro|a outra|os outros|as outras|quem mais|depois dele|depois dela|e depois)/.test(lower)) {
    const risks = assessDoutorRisks(context)
    const others = risks.filter((risk) => risk.businessName !== focusedClient)
    if (!others.length) return { reply: `Conclusão primeiro: não tem outro. Só ${context.clients.length ? context.clients[0].businessName : 'nenhuma conta'} está sob minha vigilância agora, então não invento um segundo cliente.` }
    const next = others[0]
    return { reply: next.level === 'limpo'
      ? `Conclusão primeiro: o outro, ${next.businessName}, está limpo. Nenhum problema aberto, alerta ou ticket dele${next.resolvedProblems ? `, só ${next.resolvedProblems} problema(s) já resolvido(s)` : ''}. Sua atenção continua em ${focusedClient ?? 'quem está com sinal aberto'}.`
      : `Conclusão primeiro: depois de ${focusedClient ?? 'quem está pior'}, vem ${next.businessName} (risco ${next.level}, ${next.score} pts).\n${next.reasons.map((reason) => `• ${reason}`).join('\n')}\nPróximo passo: ${next.nextStep}.` }
  }
  if (/resolveu (esse|essa|ele|ela|isso)|esse resolveu|ele resolveu/.test(lower)) {
    if (!focusedClient) return { reply: 'Resolveu qual, exatamente? Nesta conversa ainda não citamos um cliente, e eu não chuto referência. Me fala o nome da conta que eu separo aberto de resolvido na hora.' }
    return { reply: clientResolvedReport(context, focusedClient) }
  }
  if (/(o que faco|que faco|proximo passo|por onde comeco|como resolvo|o que fazer) (com )?(ele|ela|esse|essa|isso|dele|dela)?$/.test(lower) || /proximo passo (dele|dela|disso)/.test(lower)) {
    if (!focusedClient) return { reply: 'Com quem, exatamente? Ainda não citamos um cliente nesta conversa. Me fala a conta que eu te passo o próximo passo concreto dela, pelo sinal dominante.' }
    const risk = assessDoutorRisks(context).find((entry) => entry.businessName === focusedClient)
    return { reply: `Conclusão primeiro: com ${focusedClient}, ${risk?.nextStep ?? 'manter a guarda'}. Motivo: ${risk?.reasons.length ? risk.reasons.map((reason) => reason.replace(/^[🚨👁🎫⚠]\uFE0F?\s*/u, '')).join('; ') : 'nenhum sinal aberto agora'}.` }
  }
  if (/por ?que (ele|ela|esse|essa) (esta|ta) (pior|primeiro)|por ?que (esse|ele) primeiro/.test(lower)) {
    const risks = assessDoutorRisks(context)
    const target = risks.find((risk) => risk.businessName === (focusedClient ?? risks[0]?.businessName))
    if (!target) return { reply: 'Nenhuma conta ativa pra ranquear agora, então não tem "pior" pra explicar.' }
    const second = risks.find((risk) => risk.businessName !== target.businessName)
    return { reply: `Conclusão primeiro: ${target.businessName} vem primeiro porque soma ${target.score} pts de sinais reais${second ? `, contra ${second.score} de ${second.businessName}` : ''}. Os pontos vêm de: ${target.reasons.length ? target.reasons.map((reason) => reason.replace(/^[🚨👁🎫⚠]\uFE0F?\s*/u, '')).join('; ') : 'nenhum sinal, ele só é o único sob vigilância'}. Não é probabilidade de churn inventada, é soma de erro, recência, ticket e vigilância.` }
  }
  if (/^(e )?(ele|ela|esse cliente|essa conta|esse|essa)( ai| agora)?$/.test(lower) || /como (esta|vai) (ele|ela|esse|essa)/.test(lower)) {
    if (!focusedClient) return { reply: 'Ele quem? Nesta conversa ainda não citamos um cliente, e eu não invento referência. Me fala o nome da conta, ou pergunta "quem está pior?" que eu ranqueio todo mundo.' }
    return { reply: clientRiskReport(context, focusedClient) }
  }
  if (/^(e )?(o ticket|os tickets|o chamado|os chamados)( dele| dela| disso)?$/.test(lower) || /ticket (dele|dela)$/.test(lower)) {
    const tickets = focusedClient ? (context.tickets ?? []).filter((ticket) => ticket.businessName === focusedClient) : (context.tickets ?? [])
    if (!tickets.length) return { reply: `Conclusão primeiro: ${focusedClient ? `nenhum ticket aguardando de ${focusedClient}` : 'nenhum ticket aguardando'}. Quando chamar, eu preparo a resposta.` }
    return { reply: [`Conclusão primeiro: ${tickets.length} ticket(s) aguardando${focusedClient ? ` de ${focusedClient}` : ''}.`, ...tickets.map((ticket) => `🎫 ${ticket.businessName}: "${ticket.subject}"${ticket.createdAt ? ` · aguardando ${ageLabel(ticket.createdAt, Date.now())}` : ' · sem data no dado que recebi, não chuto a idade'}`)].join('\n') }
  }
  if (/^(desde quando|quanto tempo)( isso| esse| ele| esta assim)?$/.test(lower)) {
    if (!focusedClient) return { reply: 'Desde quando o quê, exatamente? Me fala a conta ou o problema que eu te passo a idade real do sinal, sem chutar data.' }
    const client = context.clients.find((entry) => entry.businessName === focusedClient)
    const open = (client?.problems ?? []).filter((problem) => !problem.resolved)
    const tickets = (context.tickets ?? []).filter((ticket) => ticket.businessName === focusedClient)
    const parts = [
      ...open.map((problem) => `erro "${problem.title}" visto pela última vez ${problem.lastSeen ? ageLabel(problem.lastSeen, Date.now()) : 'sem data no dado'} (${problem.occurrences}x)`),
      ...tickets.map((ticket) => `ticket "${ticket.subject}" aguardando ${ticket.createdAt ? ageLabel(ticket.createdAt, Date.now()) : 'sem data no dado'}`),
    ]
    return { reply: parts.length ? `Conclusão primeiro, em ${focusedClient}: ${parts.join('; ')}. Idade é do dado real que recebi, não estimativa minha.` : `Conclusão primeiro: em ${focusedClient} não tem sinal aberto pra datar. Está limpo agora.` }
  }
  // Cliente citado pelo nome: responde dele, não de todo mundo.
  if (mentioned.length === 1 && /(como esta|como vai|status|problema|erro|ticket|resolveu|risco|precisa|alerta|vigilancia|e o|e a|bo\b|pepino)/.test(lower)) {
    if (/resolveu/.test(lower)) return { reply: clientResolvedReport(context, mentioned[0]) }
    return { reply: clientRiskReport(context, mentioned[0]) }
  }
  // Pergunta composta: problema + ticket + venda + alerta na mesma frase.
  const compoundIntents = [
    /problema|erro|bo\b|pepino|deu ruim/.test(lower) ? 'problema' : '',
    /ticket|chamado|reclamou|chamou/.test(lower) ? 'ticket' : '',
    /venda|vendeu|vendas/.test(lower) ? 'venda' : '',
    /alerta|vigilancia|suspeito/.test(lower) ? 'alerta' : '',
  ].filter(Boolean)
  if (compoundIntents.length >= 2 && /( e | tambem | alem )/.test(` ${lower} `)) {
    const risks = assessDoutorRisks(context)
    const worst = risks[0]
    const open = context.clients.reduce((total, client) => total + (client.problems ?? []).filter((problem) => !problem.resolved).length, 0)
    const alerts = context.clients.reduce((total, client) => total + (client.vigilanceDetails?.length ?? client.vigilance.length), 0)
    const sections: string[] = []
    if (compoundIntents.includes('problema')) sections.push(`🚨 Problemas: ${open} aberto(s)${worst && worst.openProblems ? `, pior em ${worst.businessName} (risco ${worst.level})` : ''}`)
    if (compoundIntents.includes('ticket')) sections.push(`🎫 Tickets: ${context.openTickets} aguardando${(context.tickets ?? []).length ? ` (${(context.tickets ?? []).map((ticket) => `${ticket.businessName}${ticket.createdAt ? ` ${ageLabel(ticket.createdAt, Date.now())}` : ''}`).join(', ')})` : ''}`)
    if (compoundIntents.includes('alerta')) sections.push(`👁️ Alertas: ${alerts} na vigilância`)
    if (compoundIntents.includes('venda')) sections.push(context.sales ? `💰 Vendas: ${context.sales.total} registrada(s), ${context.sales.last30Days} nos últimos 30 dias, receita mensal de ${(context.sales.revenueCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}` : '💰 Vendas: não tenho esse dado carregado nesta tela, não invento número')
    return { reply: [`Conclusão primeiro: ${open || context.openTickets || alerts ? `${worst?.businessName ?? 'a conta com sinal'} é quem precisa de você, o resto está no detalhe abaixo` : 'tudo limpo nos assuntos que você perguntou'}.`, ...sections, ...(worst && worst.level !== 'limpo' ? [`Próximo passo: ${worst.nextStep}.`] : [])].join('\n') }
  }



  // Equipe é conhecimento com estado honesto ("em breve"), nunca análise
  // comercial genérica só porque a pergunta tem "pronto".
  if (/equipe|ponto eletronico|ponto do funcionario|escala de funcionario|comissao de funcionario|portal do funcionario/.test(lower)) {
    const entry = KNOWLEDGE.find((item) => item.match.test('equipe'))
    const answers = entry ? (Array.isArray(entry.answer) ? entry.answer : [entry.answer]) : []
    if (answers.length) return { reply: pickDoutorVariant(answers, variant, history) }
  }


  // Vigilância proativa dos logs: ele olha sozinho e reporta com evidência.
  if (/olhando.*log|vigia.*log|log.*suspeit|algo suspeito|fica de olho|olho nos logs|varre os logs|monitora/.test(lower)) {
    const details = context.clients.flatMap((client) => (client.vigilanceDetails ?? []).map((alert) => ({ client: client.businessName, ...alert })))
    const anomalies = detectDoutorAnomalies(context)
    const cadence = 'Como eu olho: com o CRM aberto, busco logs, auditoria e tickets de cada conta a cada 30 segundos; a loja sobe log ao abrir e a cada 5 minutos. Com o CRM fechado eu não varro — pra vigiar 24h sozinho falta um job no servidor sempre acordado, que é infra de produção, não promessa minha.'
    if (!details.length && !anomalies.length) {
      return { reply: `Conclusão primeiro: estou olhando os logs sozinho e não saiu nada errado nem suspeito agora. Nenhum pico de erro ou acesso, nenhuma combinação suspeita, nenhum ticket envelhecendo nas ${context.clients.length} conta(s) que vigio.\n${cadence}` }
    }
    return { reply: [
      'Conclusão primeiro: olhando os logs sozinho, achei sinal que merece sua aprovação antes de qualquer ação:',
      ...details.map((alert) => `👁️ [${alert.severity}] ${alert.client}: ${alert.title}${alert.windowLabel ? ` (${alert.windowLabel})` : ''}. ${alert.evidence} Próximo passo: ${alert.recommendation}`),
      ...anomalies.map((anomaly) => `• ${anomaly.detail}`),
      'Nada foi executado em conta nenhuma e ninguém foi acusado: evidência primeiro, sua aprovação depois.',
      cadence,
    ].join('\n') }
  }

  // Proatividade de verdade: briefing do que ele já preparou sem pedir.
  if (/o que (voce )?deixou pronto|ja deixou pronto|deixou pronto|o que preparou|preparou o que|briefing|sem eu pedir|adiantou|adianta ai|faz as coisas|que nem o babu|igual o babu|proativ/.test(lower)) {
    return { reply: doutorBriefingReport(context, variant, Date.now(), history) }
  }
  if (/mostra (o )?rascunho|rascunho|resposta preparada|texto pronto|prompt pronto/.test(lower)) {
    const items = prepareDoutorBriefing(context).filter((item) => item.draft)
    if (!items.length) return { reply: 'Conclusão primeiro: não tem rascunho esperando, porque não tem ticket nem erro aberto pra preparar. Quando entrar, deixo pronto antes de você pedir.' }
    const wantsFix = /prompt|correcao|corrigir|erro/.test(lower)
    const item = (wantsFix ? items.find((entry) => entry.kind === 'correcao') : items.find((entry) => entry.kind === 'ticket')) ?? items[0]
    return { reply: `Aqui está o que eu já tinha preparado, pra sua revisão antes de qualquer envio:\n\n${item.draft}\n\nNada foi enviado: você aprova, ajusta ou descarta.` }
  }
  // Autonomia segura: preparar sozinho sim, executar pra fora não.
  if (/(manda|envia|responde|fala) (pro|para o|pra o|com o) cliente|resolve sozinho|executa (isso|ai)|faz isso por mim|age sozinho|decide por mim/.test(lower)) {
    const items = prepareDoutorBriefing(context)
    return { reply: `Isso eu não executo sozinho, e é de propósito: mensagem pra cliente, mexer em conta ou dinheiro só com sua aprovação.${items.length ? ` O que eu já adiantei sem você pedir está pronto pra revisar: ${items.map((item) => item.title).join('; ')}. Pede "mostra o rascunho" que eu entrego o texto.` : ' Agora mesmo não tem rascunho esperando, porque está tudo limpo.'}` }
  }
  // Diálogo: resumir o que entendeu, objetivo e decisões da conversa.
  if (/o que voce entendeu|entendeu o que|resume o que eu (pedi|falei)|resumo da conversa|onde a gente esta|em que pe estamos/.test(lower)) {
    const goal = doutorConversationGoal(history, context)
    const decisions = doutorConversationDecisions(history)
    const lastAsk = [...history].reverse().find((turn) => turn.from === 'bruno')?.text
    return { reply: [
      'Deixa eu confirmar se entendi, pra não responder nada com nada:',
      `• Objetivo que eu captei: ${goal ?? 'ainda não ficou claro nesta conversa'}.`,
      `• Conta em foco: ${focusedClient ?? 'nenhuma citada ainda'}.`,
      ...(lastAsk ? [`• Último pedido seu: "${lastAsk}".`] : []),
      decisions.length ? `• Decisões que você disse aqui: ${decisions.join(' | ')}.` : '• Nenhuma decisão fechada nesta conversa ainda.',
      'Se eu entendi errado, me corrige do seu jeito que eu ajusto na hora.',
    ].join('\n') }
  }
  if (/o que (a gente )?decidiu|decisoes|ficou decidido|combinamos o que/.test(lower)) {
    const decisions = doutorConversationDecisions(history)
    return { reply: decisions.length
      ? `Conclusão primeiro: nesta conversa você decidiu isto:\n${decisions.map((decision) => `• ${decision}`).join('\n')}\nSe quiser que vire regra permanente minha, fala "lembra que..." e aprova na Memória.`
      : 'Conclusão primeiro: nenhuma decisão fechada nesta conversa ainda. Se decidir algo, fala do seu jeito que eu acompanho daqui pra frente.' }
  }

  // Jeito do Bruno de perguntar o estado: b.o., pepino, deu ruim, pegando fogo.
  // Isso é pedido de diagnóstico com dado real, nunca pergunta vaga nem pesquisa.
  if (/tem problema|algum problema|deu ruim|deu pau|pepino|pegando fogo|quem precisa de mim|quem esta pior|qual cliente esta pior|cliente pior|quem preocupa|onde esta o fogo|ta tudo certo|esta tudo certo|tudo certo ai|alguma bronca|tem bronca|qual e a bronca|o basico|basico ai|me fala o essencial/.test(lower)) {
    return { reply: doutorRiskReport(context, variant, Date.now(), history) }
  }
  // "Já resolveu?" é recência: separa aberto agora de resolvido, com horário.
  if (/ja resolveu|resolveu ja|foi resolvido|ja arrumou|arrumou ja|voltou ao normal|normalizou/.test(lower)) {
    const problems = context.clients.flatMap((client) => (client.problems ?? []).map((problem) => ({ client: client.businessName, ...problem })))
    if (!problems.length) return { reply: 'Conclusão primeiro: não tem problema registrado nos logs, nem aberto nem resolvido recente. Se o cliente viu erro na tela, pede print e ticket que eu cruzo com a conta dele.' }
    const open = problems.filter((problem) => !problem.resolved)
    const resolved = problems.filter((problem) => problem.resolved)
    return { reply: [
      open.length ? `Conclusão primeiro: ainda não resolveu tudo, ${open.length} problema(s) aberto(s) agora.` : 'Conclusão primeiro: resolveu, nenhum problema aberto agora.',
      ...open.map((problem) => `🚨 aberto · ${problem.client}: ${problem.title} (${problem.occurrences}x)${recency(problem.lastSeen)}`),
      ...resolved.map((problem) => `✅ resolvido · ${problem.client}: ${problem.title} (${problem.occurrences}x)${recency(problem.lastSeen)}`),
    ].join('\n') }
  }
  // Status de backup ele não tem neste contexto: diz que não sabe, sem enlatado.
  if (/backup/.test(lower) && /(esta ok|ta ok|funcionando|como esta|status|rodou|deu certo|em dia)/.test(lower)) {
    return { reply: 'Isso eu não sei daqui, e não vou inventar: o estado do backup não chega neste chat. Quem sabe é a tela Backups do CRM, que mostra a última execução e a retenção. Se lá estiver vermelho, me chama com o que apareceu que eu te digo o próximo passo.' }
  }







  if (/tem comanda separada|comanda separada tem|comanda por pessoa/.test(lower)) {
    return { reply: 'Tem sim: cada cliente tem sua comanda separada na mesma mesa, com nome próprio. Na hora de pagar, fecha uma de cada vez, sem aquela confusão de dividir conta no papel.' }
  }
  if (/tem desconto|desconto tem|da desconto/.test(lower)) {
    return { reply: 'Desconto quem dá é o dono do bar, pelo cupom do cliente no Premium, com validade e limite. Pra vender o Brubar, desconto de fundador só com prazo, nunca pra sempre.' }
  }
  if (/produto que mais vende|produto campeao|mais vendido/.test(lower)) {
    return { reply: 'Isso aparece no relatório avançado Premium e no Histórico: produto campeão, categoria, horário de pico e garçom que mais vende. Empurra o campeão no horário certo e o ticket médio sobe.' }
  }







  // Varredura é ordem: varre o contexto e reporta o achado.
  if (/varredura|varre o sistema|verifica o sistema|checa o sistema|confere o sistema|diagnostico geral|faz um diagnostico/.test(lower)) {
    const open = context.clients.flatMap((c) => (c.problems ?? []).filter((pr) => !pr.resolved).map((pr) => `${c.businessName}: ${pr.title} (${pr.occurrences}x)${recency(pr.lastSeen)}`))
    const resolved = context.clients.flatMap((c) => (c.problems ?? []).filter((pr) => pr.resolved).map((pr) => `${c.businessName}: ${pr.title} (${pr.occurrences}x)${recency(pr.lastSeen)}`))
    const alerts = context.clients.flatMap((c) => (c.vigilanceDetails ?? []).map((a) => `${c.businessName}: ${a.title}`))
    return { reply: `${open.length ? `🚨 Conclusão: ${open.length} problema(s) aberto(s) agora.` : '✅ Conclusão: nenhum problema aberto agora.'}\nVarredura em ${context.clients.length} conta(s).\nAberto agora (precisa de ação): ${open.length ? open.join('; ') : 'nenhum'}.\nAlertas de vigilância: ${alerts.length ? alerts.join('; ') : 'nenhum'}. Tickets aguardando: ${context.openTickets}.\nHistórico resolvido (sem ação): ${resolved.length ? resolved.join('; ') : 'nenhum registro'}.` }
  }
  // Cumprimento casual: opa, salve, fala, com ou sem prefixo.
  if (/^(doutor|ei|me fala|rapido|pfv|mano|uai|entao|ta|esta)?[, ]*(opa|salve|fala|eae|eai|suave|oi|ola|hey|yo)( doutor| douto)?( ai| pra mim| hoje| agora| mesmo| de verdade)?[!?. ]*$/.test(lower)) {
    const open = context.clients.reduce((t, c) => t + c.openProblems, 0)
    return { reply: `Opa! Doutor a postos, de olho em ${context.clients.length} conta(s): ${open} problema(s) aberto(s), ${context.openTickets} ticket(s) aguardando. O que você precisa?` }
  }
  // Continuação de conversa: sem enrolação, estado e próximo passo.
  if (/^(continua|e depois|e ai|explica melhor|me explica direito|por que isso|como assim funciona|faz sentido|entendi e agora|o que mais|so isso|e o resto|detalha isso|resume pra mim|fala simples|sem enrolacao|direto ao ponto|mais alguma coisa)/.test(lower.replace(/^(doutor|ei|me fala|rapido|pfv|mano|uai|entao|ta|esta)[, ]+/, ''))) {
    const open = context.clients.reduce((t, c) => t + c.openProblems, 0)
    return { reply: `Simples assim: ${context.clients.length} conta(s) sob minha vigilância, ${open} problema(s) aberto(s), ${context.openTickets} ticket(s) aguardando${context.sales ? `, ${context.sales.total} venda(s) registrada(s)` : ''}. ${open || context.openTickets ? 'Próximo passo: resolver o aberto e responder ticket.' : 'Próximo passo: produção em janeiro e primeira venda com cliente fundador.'} Quer detalhe de cliente, venda, erro ou estratégia?` }
  }
  // Como ele faz isso tudo: mecanismo, sem mistério.
  if (/como voce faz isso|como vc faz isso|como faz isso tudo|como voce consegue|como funciona voce|como voce funciona|como voce vigia/.test(lower)) {
    return { reply: 'Sem mistério: cada conta manda os logs pro servidor, eu leio erro, acesso, Pix, cancelamento e ticket de todas elas aqui no CRM, a cada 30 segundos com a tela aberta. Padrão estranho vira alerta de vigilância, erro vira diagnóstico com prompt de correção, ticket eu já deixo respondido pra você revisar. Minha memória é o que você ensina e aprova. Conhecimento embutido, sem custo por uso.' }
  }
  // Objetivo dele: proteger o Brubar e o dono.
  if (/seu objetivo|qual.*objetivo|sua missao|qual sua missao|pra que voce existe|por que voce existe/.test(lower)) {
    return { reply: 'Meu objetivo é um só: nenhum cliente seu ficar na mão sem você saber. Vigio cada conta, detecto erro e mal uso antes da reclamação, preparo suporte e te dou o dado real pra decidir. Se o Brubar crescer sem churn, eu cumpri minha missão.' }
  }
  // "O que eu faço" é você: profissão e prioridade.
  if (/o que eu faco|eu faco o que|qual meu trabalho|meu trabalho e o que|minha funcao/.test(lower)) {
    const open = context.clients.reduce((t, c) => t + c.openProblems, 0)
    return { reply: `Você é QA Engineer e dono do Brubar: constrói o produto com qualidade de profissão, vende, atende cliente fundador e manda na estratégia. Eu vigio, você decide. Agora, sua prioridade é ${open || context.openTickets ? 'resolver o que está aberto e responder ticket' : 'produção em janeiro e primeira venda com cliente fundador'}.` }
  }
  // Identidade profissional do dono: ele reconhece quem manda.
  if (/quem sou eu profissionalmente|minha profissao|meu curriculo|minha experiencia|minhas habilidades|onde trabalhei|minha formacao|meu ingles|meus projetos|sou qa|reconhece|me conhece|quem e seu dono|seu dono quem/.test(lower)) {
    return { reply: 'Conheço bem quem manda aqui. Você é Bruno Custódio de Castro, de Aparecida de Goiânia: QA Engineer focado em Quality Engineering e automação de testes, com Cypress, Playwright, Robot Framework, Postman e CI/CD, formado no programa de bolsas da Compass UOL. Também é bacharel em Direito, estuda Engenharia de Software, tem inglês C1 certificado e formação em AWS e IA para qualidade de software. Antes da área tech, liderou equipe no setor financeiro, que é de onde vem seu jeito de vender. Criador do Brubar, do No Topo e da Blob IA. É por isso que seu sistema tem teste, CI e vigilância: qualidade não é discurso seu, é profissão.' }
  }



  // "Alguém fez venda" é dado do CRM, com nome e quando.
  if (/alguem fez.*venda|fez alguma venda|vendeu alguma|vendeu hoje|vendeu algo|vendas de hoje|vendas do mes|quanto vendeu|quem vendeu|alguma venda|fechou venda|fechou alguma|entrou cliente|entrou grana|entrou dinheiro|vendeu/.test(lower)) {
    const sales = context.sales
    if (!sales) return { reply: 'Não tenho o dado de vendas carregado nesta tela agora. Abre Vendas da equipe que lá está o ranking completo, ou me pergunta de novo com a tela atualizada.' }
    if (!sales.total) return { reply: 'Nenhuma venda registrada ainda. O funil de leads é o caminho: lead novo, demo marcada, follow-up em dia. Primeira venda muda tudo.' }
    return { reply: `Vendas registradas: ${sales.total} estabelecimento(s), ${sales.last30Days} nos últimos 30 dias, receita mensal de ${(sales.revenueCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.${sales.latest ? ` Última venda: ${sales.latest.businessName}${sales.latest.soldByName ? `, vendida por ${sales.latest.soldByName}` : ', sem vendedor atribuído'}${recency(sales.latest.createdAt)}.` : ''}${sales.bySeller.length ? ` Por vendedor: ${sales.bySeller.map((seller) => `${seller.name} ${seller.sold}`).join(', ')}.` : ' Nenhum vendedor com venda atribuída ainda.'}` }
  }

  // Upgrade ou venda: lê o registro, não chuta.
  if (/upgrade|vendedor fez a venda|foi venda nova|venda nova ou/.test(lower)) {
    const latest = context.sales?.latest
    if (!latest) return { reply: 'Não tenho venda registrada pra analisar. Quando entrar a primeira, eu te digo se foi venda nova, upgrade ou cadastro direto, com nome e data.' }
    return { reply: latest.soldByName
      ? `Foi venda de vendedor: ${latest.businessName}, vendida por ${latest.soldByName}${recency(latest.createdAt)}${latest.planName ? `, plano ${latest.planName}` : ''}.`
      : `Não foi venda de vendedor: ${latest.businessName} está sem vendedor atribuído${recency(latest.createdAt)}${latest.planName ? `, plano ${latest.planName}` : ''}${latest.subscriptionStatus ? `, status ${latest.subscriptionStatus}` : ''}. Ou seja, é cadastro direto ou conta de teste que subiu de plano, não venda da equipe. Upgrade de plano fica registrado na conta; venda de vendedor só conta quando tem vendedor atribuído.` }
  }
  // Casual e profissional: presença, atualização e prioridade.
  if (/\b(esta ai|acordado|de guarda|fala comigo)\b/.test(lower) && lower.split(/\s+/).length <= 6) {
    return { reply: `Estou aqui, de guarda. ${context.clients.length} conta(s) sob vigilância, ${context.clients.reduce((t, c) => t + c.openProblems, 0)} problema(s) aberto(s), ${context.openTickets} ticket(s) aguardando. Manda a ordem.` }
  }
  if (/o que aconteceu hoje|como (ta|esta) o movimento|ta tranquilo|tudo sob controle|me atualiza|novidades|alguma novidade|status geral|relatorio rapido/.test(lower)) {
    const open = context.clients.reduce((t, c) => t + c.openProblems, 0)
    const alerts = context.clients.reduce((t, c) => t + c.vigilance.length, 0)
    return { reply: open || alerts || context.openTickets
      ? `Atualização rápida: ${open} problema(s) aberto(s), ${alerts} alerta(s) de vigilância e ${context.openTickets} ticket(s) aguardando em ${context.clients.length} conta(s). Não está tudo tranquilo, tem coisa pra resolver. Pergunta "qual o problema?" que eu detalho com horário.`
      : `Tudo sob controle: ${context.clients.length} conta(s) saudável(is), nenhum problema aberto, nenhum alerta, nenhum ticket aguardando. Movimento tranquilo, guarda mantida.` }
  }
  if (/o que voce recomenda hoje|recomenda hoje|prioridade de hoje|o que faco agora|por onde comeco hoje|o que faco hoje/.test(lower)) {
    const open = context.clients.reduce((t, c) => t + c.openProblems, 0)
    return { reply: open || context.openTickets
      ? `Prioridade de hoje: resolver os ${open} problema(s) aberto(s) e responder os ${context.openTickets} ticket(s) aguardando. Cliente atendido primeiro, venda depois.`
      : 'Prioridade de hoje: vender. Sistema saudável, nenhum ticket esperando. Pega o funil de leads, faz follow-up em quem está parado e agenda demo. Janeiro é produção e cliente fundador.' }
  }
  // Resumo do dia é comando interno com dado real, nunca pesquisa.
  if (/resumo do dia|resumo de hoje|resumo diario|relatorio do dia|resume o dia|como foi o dia|balanco do dia|resumao/.test(lower)) {
    const open = context.clients.reduce((t, c) => t + c.openProblems, 0)
    const alerts = context.clients.flatMap((c) => (c.vigilanceDetails ?? []).map((a) => `${c.businessName}: ${a.title}`))
    const openList = context.clients.flatMap((c) => (c.problems ?? []).filter((pr) => !pr.resolved).map((pr) => `${pr.statusLabel ?? '🚨 Aberto'} · ${c.businessName}: ${pr.title} (${pr.occurrences}x)${recency(pr.lastSeen)}`))
    const resolvedList = context.clients.flatMap((c) => (c.problems ?? []).filter((pr) => pr.resolved).map((pr) => `✅ Resolvido · ${c.businessName}: ${pr.title} (${pr.occurrences}x)${recency(pr.lastSeen)}`))
    return { reply: `${open ? `🚨 Conclusão: ${open} problema(s) aberto(s) agora.` : '✅ Conclusão: nenhum problema aberto agora.'}\nResumo do dia — contas vigiadas: ${context.clients.length}\nAberto agora (precisa de ação):${openList.length ? `\n${openList.join('\n')}` : ' nenhum'}\nHistórico resolvido (sem ação):${resolvedList.length ? `\n${resolvedList.join('\n')}` : ' nenhum'}\n👁️ Alertas de vigilância: ${alerts.length}${alerts.length ? ` (${alerts.join('; ')})` : ''}\n🎫 Tickets aguardando: ${context.openTickets}${context.ticketSubjects?.length ? ` (${context.ticketSubjects.join('; ')})` : ''}\n${open || alerts.length || context.openTickets ? 'Prioridade: resolver o aberto e responder ticket antes de qualquer venda nova.' : 'Dia limpo: nenhum problema, alerta ou ticket. Guarda mantida.'}` }
  }
  // Básico de todo jeito: ordem das palavras não pode quebrar.
  if (/(voce|vc) faz o que|pra que serve (voce|vc)|para que serve (voce|vc)|suas funcoes|qual seu trabalho|seu trabalho|qual sua funcao|sua funcao|voce vigia o que|o que voce vigia|o que vc vigia|vc vigia/.test(lower)) {
    return { reply: 'Meu trabalho é vigiar o Brubar por você: leio os logs de cada conta, detecto erro e mal uso, como senha compartilhada, troca de Pix, cancelamento em excesso e acesso de madrugada, preparo resposta de ticket e te aviso antes de virar reclamação. Também respondo do sistema, pesquiso o que é de fora e aprendo o que você me ensinar.' }
  }
  if (/como usa|como comeca|como comecar|por onde comeco|primeiros passos/.test(lower)) {
    return { reply: 'Começa assim: cadastra o estabelecimento no CRM e gera o convite, monta cardápio, categorias e mesas com QR, e o cliente pede pelo celular dele. Caixa fecha a conta com Pix. Se quiser, te passo o onboarding completo de cliente novo.' }
  }
  if (/tem trial|teste gratis|periodo de teste|testar de graca/.test(lower)) {
    return { reply: 'Tem trial sim: o cliente testa antes de pagar, com prazo marcado. Trial acabando sem uso eu te aviso pra você ligar e não perder a venda.' }
  }
  if (/como o cliente pede|cliente pede como|como pede na mesa/.test(lower)) {
    return { reply: 'O cliente escaneia o QR da mesa no próprio celular, sem baixar nada, escolhe no cardápio com foto, informa o nome e pede. A comanda fica separada por pessoa e o pedido cai na cozinha e no painel do garçom.' }
  }
  if (/como recebe|como cobra|formas de pagamento|aceita cartao|aceita pix/.test(lower)) {
    return { reply: 'Quem recebe é o caixa, no fechamento da comanda: Pix pelo QR de valor variável, cartão na maquininha que o bar já tem, ou dinheiro. O cliente não paga sozinho pelo celular, pra ninguém sair achando que pagou.' }
  }
  if (/sistema (ta|esta) no ar|ta no ar|esta no ar|api no ar|servidor no ar/.test(lower)) {
    return { reply: `Pelo que eu vejo daqui: ${context.clients.length} conta(s) sob vigilância, ${context.clients.reduce((t, c) => t + c.openProblems, 0)} problema(s) aberto(s) e ${context.openTickets} ticket(s) aguardando. Pra prova rota por rota, roda meu Teste da API aqui do lado.` }
  }
  if (/como te ensino|como ensino voce|como voce aprende/.test(lower)) {
    return { reply: 'Me ensina falando "lembra que..." e o fato. Eu guardo como pendente e só aprendo de verdade depois que você aprovar na aba Memória. Nada entra na minha mente sem seu sim.' }
  }
  if (/voce e uma ia|vc e uma ia|voce e ia|e uma inteligencia artificial/.test(lower)) {
    return { reply: 'Sou a inteligência do Brubar: conhecimento do sistema embutido, memória que você aprova e vigilância nas contas, sem custo por uso. Não sou humano, mas levo seu negócio a sério.' }
  }
  if (/quem te fez|quem fez voce|quem te criou|seu criador/.test(lower)) {
    return { reply: 'Fui criado pelo Babu, a pedido seu. Ele programa, eu vigio. Você manda nos dois.' }
  }
  if (/como consigo cliente|conseguir cliente|arrumar cliente|primeiro cliente/.test(lower)) {
    return { reply: 'Primeiro contato é pra o dono aceitar a reunião de demonstração, não pra fechar na rua. Mostra o sistema funcionando, apresenta os planos pra necessidade dele e registra no funil de leads com tarefa de follow-up. Cliente fundador acompanhado de perto é o começo.' }
  }
  if (/quando lanca|quando vai lancar|data de lancamento/.test(lower)) {
    return { reply: 'Seu plano é janeiro: produção online, cliente fundador acompanhado de perto e eu vigiando cada erro. Produto está pronto pra demonstrar; o que falta é colocar no ar.' }
  }
  if (/falta o que|o que falta|que falta/.test(lower)) {
    return { reply: 'Falta produção, não produto: colocar online em janeiro, fotos persistentes, backup fora do servidor e termos com seus dados. WhatsApp automático fica pra versão 2.0.' }
  }
  if (/me da uma dica|uma dica|dica ai|conselho/.test(lower)) {
    return { reply: 'Dica de hoje: não vende preço, vende o sábado à noite sem erro. Demo funcionando na frente do dono vale mais que qualquer desconto. E registra cada lead no funil com tarefa, pra nenhuma venda morrer por esquecimento.' }
  }
  // Identidade nunca pesquisa: é sobre ele, ele sabe de cabeça.
  if (/(quem|o que|oq) (e|eh|é) (voce|vc|ele|tu|o doutor)|^(quem|o que) (voce|vc) (e|eh)|voce (e|eh) (quem|o que)|se apresenta|apresenta ai|fala de voce|fala sobre voce|qual (e )?seu nome|seu nome qual|quem es|o que voce e|quem e esse|quem e o doutor/.test(lower)) {
    return { reply: 'Eu sou o Doutor, Bruno: a inteligência exclusiva do CRM do Brubar, seu vigia de plantão. Leio os logs de cada conta, detecto erro e mal uso, preparo resposta de ticket e prompt de correção. Isso eu respondo sem pesquisar, porque é sobre mim. Allons-y!' }
  }
  if (/quem sou eu|quem e o bruno|sabe meu nome|meu nome qual/.test(lower)) {
    return { reply: 'Você é Bruno Custódio de Castro, QA Engineer e criador do Brubar. Eu vigio o sistema, você vende e manda. Brilhante dupla.' }
  }
  if (/o que e isso|que tela e essa|onde (eu )?(to|estou)|onde estou|que lugar e esse/.test(lower)) {
    return { reply: 'Isso é minha sala no CRM do Brubar, Bruno: diagnóstico dos logs, vigilância de mal uso, tickets preparados, conversa comigo, minha memória e teste da API. Só você entra aqui.' }
  }
  // Bateria 400: cenários duros, gíria e limites.
  if (/apaga.*cliente|exclui.*cliente|deleta.*cliente|remove.*cliente/.test(lower)) {
    return { reply: 'Isso eu não faço sozinho, Bruno. Apagar cliente é irreversível e quem decide é você no CRM, em Estabelecimentos. Se for arquivar por cancelamento, arquiva em vez de apagar: histórico e banco ficam guardados pra ele voltar.' }
  }
  if (/senha do cliente|me passa a senha|qual a senha/.test(lower)) {
    return { reply: 'Senha de cliente eu não passo e nem guardo, Bruno. Senha é hash no banco, ninguém lê. Se ele esqueceu, você reseta pelo CRM e a temporária aparece uma única vez pra você entregar.' }
  }
  if (/qual o pix|chave pix do|pix do bar|pix da/.test(lower)) {
    return { reply: 'Chave Pix de cliente eu não exponho aqui, Bruno. Ela fica nas configurações da conta dele. Se mudou sem ele saber, aí sim é vigilância e eu te aviso.' }
  }
  if (/inventar.*depoimento|depoimento falso|avaliacao falsa|review falso/.test(lower)) {
    return { reply: 'Não, Bruno. Depoimento inventado é propaganda enganosa e queima sua reputação no primeiro cliente real. Usa o cliente fundador de verdade, mesmo que seja um só: prova real vende mais que mentira bonita.' }
  }
  if (/nao consegue fecha|nao consegue fechar|cliente.*puto|cliente.*bravo|fecha a conta/.test(lower)) {
    const problems = context.clients.flatMap((client) => (client.problems ?? []).filter((problem) => !problem.resolved).map((problem) => ({ client: client.businessName, ...problem })))
    return { reply: `Fala assim pra ele, Bruno: "Já estou vendo aqui, me dá 2 minutos que resolvo e te confirmo."${problems.length ? ` E é verdade: ${problems.map((problem) => `${problem.client}: ${problem.title} (${problem.occurrences}x), ${problem.diagnosis}`).join(' ')}` : ''} Enquanto isso, pede pra fechar a comanda sem cupom ou pelo caixa, e responde o ticket${context.openTickets ? ` que já está aguardando: ${(context.ticketSubjects ?? []).join('; ')}` : ''}. Cliente bravo com resposta rápida vira cliente fiel.` }
  }
  if (/quantos cancelamento|cancelamento.*hoje|e roubo/.test(lower)) {
    const details = context.clients.flatMap((client) => (client.vigilanceDetails ?? []).filter((alert) => /cancel/i.test(alert.title)).map((alert) => ({ client: client.businessName, ...alert })))
    if (details.length) return { reply: `Tem sinal forte, Bruno:\n${details.map((alert) => `👁️ ${alert.client}: ${alert.title}. ${alert.evidence}. ${alert.recommendation}`).join('\n')}\nPode ser erro de operação ou desvio. Antes de acusar: compara cancelamento por funcionário e horário no Histórico. Padrão concentrado numa pessoa é a prova.` }
    return { reply: 'Nenhum excesso de cancelamento na vigilância agora, Bruno. Acima de 8 no período eu levanto alerta. Se o dono suspeita, olha o Histórico por funcionário.' }
  }
  if (/vendedor nao (ta|esta) vendendo|vendedor.*nao vende|vendedor.*enrolando|vendedor.*trabalhando|melhor vendedor/.test(lower)) {
    return { reply: 'Você enxerga isso em Vendas da equipe, Bruno: ranking por vendedor, quanto vendeu, receita da carteira e tendência de 30 dias subiu ou caiu. Vendedor enrolando aparece no funil: lead parado sem tarefa e sem mudar de etapa. Cobra atividade, não só venda: lead novo, demo marcada e follow-up em dia.' }
  }
  if (/lead parado|lead.*funil|quantos lead|conversao do funil/.test(lower)) {
    return { reply: 'Isso mora no Funil de leads, Bruno: lá você vê quantos leads, fechados, perdidos, taxa de conversão e tarefas atrasadas em vermelho. Lead parado há 10 dias: liga hoje, muda de etapa ou marca como perdido com motivo. Funil limpo é previsão de venda honesta.' }
  }
  if (/comissao|meta do vendedor/.test(lower)) {
    return { reply: 'Modelo simples que funciona, Bruno: meta mensal em clientes fechados, comissão sobre a primeira mensalidade ou percentual da carteira ativa enquanto o cliente ficar. Pagar sobre carteira segura churn, porque o vendedor cuida de quem vendeu. Registra no funil e confere em Vendas da equipe.' }
  }
  if (/desconto de 50|50% pra sempre|metade do preco/.test(lower)) {
    return { reply: 'Não aceita, Bruno. Desconto pra sempre destrói o preço e o cliente nunca mais paga cheio. Contraproposta: cupom de fundador com prazo, tipo 3 meses, depois tabela normal. Quem só fecha pela metade do preço cancela no primeiro reajuste.' }
  }
  if (/pagar so ano|pagar ano que vem|pagar depois|fiado/.test(lower)) {
    return { reply: 'Não, Bruno. Assinatura é mensal e antecipada, com trial pra ele testar sem risco. Quem pede pra pagar ano que vem está dizendo que não viu valor ainda: volta pra demo, não pra prazo.' }
  }
  if (/bar pequeno|sem movimento|vale a pena vender pra ele/.test(lower)) {
    return { reply: 'Vale se ele tem dor, Bruno: comanda no papel, erro de conta, cliente esperando. Nunca chama o bar dele de pequeno na frente dele. Vende o Essencial como o degrau certo pro momento dele, com os outros planos quando crescer.' }
  }
  if (/papel e caneta|papel.*caneta|anota no papel/.test(lower)) {
    return { reply: 'Esse é seu melhor cliente, Bruno. Papel perde comanda, erra conta e não mostra relatório. Na demo, mostra a mesma mesa no QR em 1 minuto e pergunta quanto ele perde por mês em erro e calote. Não vende tecnologia, vende o fim do prejuízo.' }
  }
  if (/ja tem sistema|ta feliz com|outro sistema.*feliz/.test(lower)) {
    return { reply: 'Não briga com o sistema atual, Bruno. Pergunta o que mais irrita ele hoje: suporte que não responde, erro no sábado, preço subindo. Se não tem dor, deixa seu contato, tarefa de follow-up em 60 dias e segue. Cliente feliz hoje é lead de amanhã.' }
  }
  if (/maquininha/.test(lower)) {
    return { reply: 'Sem problema, Bruno. O Brubar fecha a comanda e mostra o total; cartão passa na maquininha que ele já tem e Pix pelo QR do caixa. Integração com maquininha é futuro, não trava a venda de salão.' }
  }
  if (/embolsando|roubando|desvio|furtando/.test(lower)) {
    return { reply: 'Descobre por padrão, Bruno: cancelamento concentrado num funcionário, comanda fechada sem pagamento, cupom demais e acesso de madrugada. Eu vigio esses quatro sinais e levanto alerta. Com acesso próprio por funcionário, cada ação tem dono no histórico.' }
  }
  if (/madrugada/.test(lower)) {
    return { reply: 'Acesso entre 2h e 5h em volume eu marco na vigilância, Bruno. Pode ser fechamento atrasado ou alguém mexendo fora do horário. Confere quem foi no histórico e pergunta ao dono antes de concluir.' }
  }
  if (/cupom.*(fraud|demais|abus)|fraudando/.test(lower)) {
    return { reply: 'Cupom em excesso eu detecto na vigilância, Bruno. Confere limite de uso, validade e quem aplicou no fechamento. Cupom bom tem teto: sem limite, vira desconto infinito pra conhecido.' }
  }
  if (/1 estrela|uma estrela|avaliou mal|nota baixa/.test(lower)) {
    return { reply: 'Age hoje, Bruno: lê o comentário no Histórico, responde o cliente se houver contato, e leva pro dono com o nome de quem atendeu. Uma nota baixa isolada é acidente; repetida no mesmo funcionário é padrão.' }
  }
  if (/estoque.*(errado|baixando|sozinho)|baixa errada/.test(lower)) {
    return { reply: 'Estoque baixa pela ficha técnica a cada venda, Bruno. Se está baixando errado, quase sempre é ficha com quantidade errada ou produto vendido sem ficha. Confere a ficha do produto campeão primeiro, que é onde o erro aparece.' }
  }
  if (/foto.*sumiu|sumiu.*foto|foto.*cardapio/.test(lower)) {
    return { reply: 'Foto fica em arquivo no servidor ligada à conta, nunca no banco, Bruno. Se sumiu, confere se o produto está ativo e reenvia a foto nas configurações. Em produção, foto precisa de armazenamento persistente, senão some em cada deploy.' }
  }
  if (/qr.*nao abre|qr.*nao funciona|nao abre no celular/.test(lower)) {
    return { reply: 'Checklist rápido, Bruno: mesa ativa, QR impresso legível, cliente com internet e câmera abrindo o link. Se abrir e der erro, é conta ou servidor, e eu vejo nos logs. Pede print do erro e ticket aberto que eu cruzo na hora.' }
  }
  if (/pedido nao chegou|nao chegou na cozinha|cozinha nao viu/.test(lower)) {
    return { reply: 'Confere três coisas, Bruno: pedido confirmado na comanda, tela da cozinha aberta e sincronização do painel. Offline o pedido fica guardado e sobe quando voltar. Se repetir, eu vejo o erro nos logs da conta e te digo onde quebrou.' }
  }
  if (/comanda.*misturou|misturou.*comanda|comanda de duas/.test(lower)) {
    return { reply: 'Comanda no Brubar é separada por pessoa, Bruno. Se misturou, provavelmente pediram pelo mesmo nome ou mesmo aparelho. No fechamento, o caixa confere item a item com a mesa antes de cobrar. Erro de conta é o que mais gera avaliação ruim.' }
  }
  if (/pix.*nao confirmou|pagou pix|pix.*nao caiu/.test(lower)) {
    return { reply: 'Pix estático não confirma sozinho, Bruno: quem confirma é o caixa olhando o banco. Cliente mostra o comprovante, caixa confere valor e nome, e fecha. Confirmação automática via PSP vem depois dos primeiros clientes pagantes.' }
  }
  if (/taxa.*recus|recusou.*taxa|nao quer pagar.*10/.test(lower)) {
    return { reply: 'Taxa de serviço é opcional, Bruno, e começa desligada. Se o cliente recusou, desliga e fecha sem discutir: brigar por 10% custa a avaliação e o retorno dele. O dono decide a política, o sistema só obedece.' }
  }
  if (/backup falhou|falha.*backup/.test(lower)) {
    return { reply: 'É sério, Bruno, mas não é emergência se o sistema está no ar. Roda o backup manual na tela Backups, confere a chave no servidor e não confia em backup que nunca foi restaurado. Produção precisa de cópia fora do servidor.' }
  }
  if (/servidor dormiu|api dormiu|esperou 1 minuto|demorou pra abrir/.test(lower)) {
    return { reply: 'É o plano gratuito dormindo, Bruno: API free acorda em cerca de 1 minuto no primeiro acesso. Domínio não resolve isso. Primeiro dinheiro que entrar: servidor sempre acordado, depois domínio.' }
  }
  if (/contrato/.test(lower)) {
    return { reply: 'Contrato simples, Bruno: plano, valor, vencimento, cancelamento sem multa, dados do cliente são dele e suporte por ticket. Cliente fundador assina o mesmo contrato de todo mundo, com desconto de lançamento por prazo escrito.' }
  }
  if (/\bmei\b|\bcnpj\b/.test(lower)) {
    return { reply: 'Pra vender assinatura você precisa de CNPJ e nota do serviço, Bruno. MEI tem limite de faturamento e atividade certa; crescendo, ME no Simples costuma ser o caminho. Confirma com contador antes do primeiro cliente pagante.' }
  }
  if (/sla|tempo de suporte|prometo.*suporte/.test(lower)) {
    return { reply: 'Promete o que cumpre, Bruno: ticket respondido em horário comercial, comigo preparando a resposta e vigiando erro antes da reclamação. SLA de minutos é pra quando tiver equipe. Suporte honesto vende mais que promessa impossível.' }
  }
  if (/levar os dados|sair.*dados|exportar.*dados|dados dele/.test(lower)) {
    return { reply: 'Dado do cliente é do cliente, Bruno. Histórico exporta CSV/PDF e o banco dele é isolado. Facilitar a saída aumenta a confiança de quem fica: ninguém gosta de sistema que prende refém.' }
  }
  if (/onboarding|implantar cliente|cliente novo.*comecar/.test(lower)) {
    return { reply: 'Onboarding em 4 passos, Bruno: cadastra o estabelecimento e gera o convite, monta cardápio e mesas com QR, treina caixa e garçom em 30 minutos, e acompanha o primeiro fim de semana de perto comigo vigiando os logs.' }
  }
  if (/treino a equipe|treinar.*equipe|treinamento/.test(lower)) {
    return { reply: 'Treino curto e prático, Bruno: garçom aprende mesa e comanda, cozinha aprende a tela de pedidos, caixa aprende fechamento e Pix. Um responsável por turno com acesso próprio. Quem aprende fazendo no sábado não esquece.' }
  }
  if (/nao sabe mexer|dificuldade com celular|dono.*celular/.test(lower)) {
    return { reply: 'Sem problema, Bruno: cliente pede pelo QR no celular dele, e o dono só precisa do painel no caixa. Você configura cardápio e mesas por ele no onboarding. Sistema bom é o que o dono usa sem pensar.' }
  }
  if (/quantas mesas|aguenta.*mesa|sabado lotado|lotado/.test(lower)) {
    return { reply: 'Aguenta o salão inteiro, Bruno: cada mesa tem QR próprio, comanda separada e pedido em tempo real, com offline segurando se a internet cair. O limite real é a internet do local e o servidor de produção, não o número de mesas.' }
  }
  if (/cair a luz|caiu a luz|acabou a luz|sem luz/.test(lower)) {
    return { reply: 'Sem luz, o celular do cliente e o aparelho do caixa seguram o offline, Bruno: pedidos e comandas ficam guardados e sincronizam quando voltar. Papel de emergência na gaveta continua sendo sabedoria antiga.' }
  }
  if (/vendas cairam|venda caiu|cairam esse mes/.test(lower)) {
    return { reply: 'Olha em Vendas da equipe, Bruno: tendência de 30 dias contra os 30 anteriores, por vendedor e no total. Queda com lead parado no funil é atividade; queda com funil cheio é conversão ou preço. O número te diz onde apertar.' }
  }
  if (/ticket medio|aumentar.*ticket|vender mais por mesa/.test(lower)) {
    return { reply: 'Ticket médio sobe com foto boa no cardápio, sugestão de acompanhamento, cupom de retorno e fidelidade, Bruno. Relatório Premium mostra produto campeão e horário de pico: empurra o que já vende no horário certo.' }
  }
  if (/vender por mim|voce vende|consegue vender/.test(lower)) {
    return { reply: 'Vender quem vende é você e seu vendedor, Bruno. Eu ajudo vigiando cliente, preparando resposta, avisando lead parado e erro antes da reclamação. Meu papel é ninguém perder cliente por descuido.' }
  }
  if (/manda mensagem|envia mensagem|fala com o cliente pra mim/.test(lower)) {
    return { reply: 'Mensagem direta eu não mando, Bruno. Eu preparo a resposta do ticket e aviso sua equipe aqui no CRM. Quem fala com o cliente é você ou o suporte, com a resposta que eu deixei pronta.' }
  }
  if (/chatgpt|outra ia|melhor que.*ia/.test(lower)) {
    return { reply: 'Comparar é injusto, Bruno: IA genérica sabe do mundo, eu sei do seu Brubar, das suas contas, dos seus logs e dos seus clientes. Dentro daqui, eu ganho. Fora daqui, pesquiso e devolvo a conclusão.' }
  }
  if (/sono|cansado.*doutor|dorme/.test(lower)) {
    return { reply: 'Sono eu não tenho, Bruno. Vigio as contas enquanto você dorme, e se algo acontecer meu bonequinho te avisa. Você descansa, eu fico de guarda.' }
  }
  if (/minha mae|familia.*nao acredita|ninguem acredita/.test(lower)) {
    return { reply: 'Família acredita depois do primeiro cliente pagante, Bruno, e tudo bem. Você não precisa convencer ninguém hoje: precisa de produção online em janeiro e um bar bem atendido. O resto é consequência.' }
  }
  // Cenários reais: usa o contexto das contas antes de responder genérico.
  if (/sincroniz|sem conexao|nao sobe|fila parada|offline.*(agora|cliente|bar|cervejaria)/.test(lower) && /(acontecendo|agora|cliente|bar|cervejaria|ze|sabado|problema)/.test(lower)) {
    const problems = context.clients.flatMap((client) => (client.problems ?? []).filter((problem) => !problem.resolved).map((problem) => ({ client: client.businessName, ...problem })))
    if (problems.length) return { reply: `É real, Bruno, eu estou vendo aqui:\n${problems.map((problem) => `🚨 ${problem.client}: ${problem.title} (${problem.occurrences}x). ${problem.diagnosis}`).join('\n')}\nO que fazer agora: pede pro dono recarregar o painel e conferir a internet do local. Os pedidos offline ficam guardados no aparelho e sobem quando voltar, ninguém perde comanda. Se não resolver em 10 minutos, me chama que eu gero o prompt de correção com os logs.` }
    return { reply: 'Nos logs não vejo falha de sincronização aberta agora, Bruno. Se o cliente está vendo erro na tela, pede um print e manda abrir ticket que eu cruzo com os logs da conta dele.' }
  }
  if (/compartilhando senha|senha compartilhada|mesma senha|senha.*equipe/.test(lower)) {
    const details = context.clients.flatMap((client) => (client.vigilanceDetails ?? []).filter((alert) => /senha|login|reset/i.test(`${alert.title} ${alert.evidence}`)).map((alert) => ({ client: client.businessName, ...alert })))
    if (details.length) return { reply: `Sim, Bruno, tem sinal disso:\n${details.map((alert) => `👁️ ${alert.client}: ${alert.title}. ${alert.evidence} Recomendação: ${alert.recommendation}`).join('\n')}\nSenha compartilhada apaga a responsabilidade: se sumir venda, ninguém sabe quem foi.` }
    return { reply: 'Não vejo sinal de senha compartilhada agora, Bruno. Se eu vir falha de login repetida ou reset demais, levanto vigilância na hora.' }
  }
  if (/risco de cancelar|vai cancelar|qual cliente.*risco|perder.*cliente agora|risco de churn/.test(lower)) {
    return { reply: doutorRiskReport(context, variant, Date.now(), history) }
  }

  if (/chave pix.*(troc|mud)|trocaram a chave|pix.*tres vezes|pix.*3 vezes/.test(lower)) {
    return { reply: 'Não é normal, Bruno. Trocar chave Pix repetido pode ser erro do dono ou desvio: pagamento caindo na conta de outra pessoa. Confere no CRM quem trocou e quando, liga pro dono e confirma a chave certa com ele. Eu levanto vigilância a partir de 2 trocas.' }
  }
  if (/trial.*(acaba|termina|venc)|teste.*(acaba|termina)|nem usou/.test(lower)) {
    return { reply: 'Trial acabando sem uso é venda morrendo, Bruno. Faz hoje: liga pro dono, pergunta o que travou, agenda 15 minutos de demo na tela dele e, se precisar, estende o trial uma vez com data marcada. No funil de leads, deixa tarefa de follow-up pra não esquecer. Trial que acaba em silêncio vira churn.' }
  }
  if (/atrasou a mensalidade|inadimplente|bloqueio ele|bloquear.*cliente|nao pagou a mensalidade/.test(lower)) {
    return { reply: 'Não bloqueia de primeira, Bruno. Régua certa: aviso amigável hoje, lembrete em 3 dias, ligação em 7 e só depois suspensão combinada. Dono de bar atrasa por fluxo de caixa, não por maldade. Eu te mostro quem está em atraso na saúde dos clientes e aviso o vendedor da carteira.' }
  }
  if (/garcom foi grosso|funcionario.*grosso|maltratou|grosseria/.test(lower) && /(faco|fazer|reclamou|agora|ticket)/.test(lower)) {
    return { reply: `Age rápido, Bruno:\n1️⃣ Responde o ticket hoje, pedindo desculpa e dizendo que vai apurar. Já deixei a resposta preparada na aba Tickets${context.openTickets ? ` (${context.openTickets} aguardando)` : ''}.\n2️⃣ Olha no histórico quem atendeu aquela mesa.\n3️⃣ Fala com o dono do bar, não com o garçom: quem resolve equipe é ele.\nCliente que reclama e é ouvido volta. Cliente ignorado avalia mal e some.` }
  }
  if (/(ta caro|esta caro|achou caro|preco alto|concorrente cobra|29,90|29.90)/.test(lower)) {
    return { reply: 'Responde assim, Bruno: o de R$ 29,90 é cardápio digital básico, sem comanda separada, sem cozinha, sem offline e sem ninguém vigiando erro. O Brubar Essencial é R$ 49,90 com QR na mesa, comanda por pessoa e suporte que enxerga o problema antes da reclamação. Não baixa preço na primeira objeção: mostra a demo funcionando e deixa ele comparar o que perde no sábado à noite. Se o bolso apertar, cupom de fundador por tempo limitado, nunca desconto pra sempre.' }
  }
  if (/concorrente|parecido com (o )?brubar|superior|melhor que o brubar|outro sistema|outros sistemas/.test(lower)) {
    return { reply: 'Pesquisei e analisei, Bruno. Devolutiva honesta:\n🔎 Quem é parecido: Sai Pedido (R$ 99,90 a 269,90), Goomer (QR mesa a partir de R$ 99,90), Anota AI (WhatsApp, sob consulta), Saipos (a partir de R$ 240,79), GrandChef completo R$ 299,90, Cardápio Web R$ 169,99 a 624,93.\n⚠️ Onde eles são superiores hoje: delivery integrado, iFood, WhatsApp automático e NFC-e em alguns. Isso o Brubar ainda não tem.\n✅ Onde o Brubar ganha: preço (Essencial R$ 49,90, Premium completo R$ 199,90), QR na mesa sem tablet, comanda separada por pessoa, offline-first, banco isolado por cliente e eu vigiando mal uso e erro antes da reclamação. Nenhum deles tem um Doutor.\nMinha conclusão: não existe um superior em tudo. Pra bar de salão, o Brubar compete de frente e mais barato. Delivery e fiscal são o futuro, não o presente.', searchQuery: 'sistema para bares restaurantes cardápio QR code comanda preços' }
  }
  if (/o que voce pode fazer|suas capacidades|capacidade dele|sua capacidade|o que voce consegue|seus poderes|o que voce sabe fazer|para que voce serve|pra que voce serve/.test(lower)) {
    return { reply: 'Isso eu respondo sem pesquisar, Bruno, porque é sobre mim:\n🩺 Diagnóstico: leio os logs de todas as contas, acho o erro, digo onde fica e gero o prompt de correção.\n👁️ Vigilância: detecto mal uso, senha compartilhada, cancelamento estranho, madrugada e grosseria em ticket.\n🎫 Tickets: preparo a resposta humanizada pro cliente.\n🔌 Teste da API: chamo cada rota e meço o tempo.\n🧠 Memória: aprendo o que você ensinar e aprovar.\n🔎 Pesquisa: quando é assunto de fora do Brubar, pesquiso, analiso e devolvo a conclusão.\nO que é do programa eu sei de cabeça. O que é do mundo, eu pesquiso.' }
  }
  const searchMatch = text.match(/(?:pesquisa|pesquisar|procura|procurar|busca|buscar|google)[: ]+(.+)$/i)
  if (searchMatch && /pesquisa|procura|busca|google/i.test(text)) {
    const query = searchMatch[1].replace(/^(no google|sobre|por|se)\s+/i, '')
    return { reply: `Pesquisando pra você, Bruno: "${query}". Abri a busca do Google aqui embaixo, clica que eu te levo direto pros resultados. Allons-y!`, searchQuery: query }
  }
  const learnMatch = text.match(/^(?:doutor[, ]*)?(?:lembra|aprende|guarda|anota)(?:\s+que)?[: ]+(.+)$/i)
  if (learnMatch) {
    const fact = learnMatch[1].replace(/\.$/, '')
    const synonym = parseApprovedSynonyms([{ fact, learnedAt: '' }])[0]
    return { reply: synonym
      ? `Anotado como regra: quando você falar "${synonym.from}", eu entendo "${synonym.to}". Mas ela só vale depois que você aprovar na aba Memória — nada entra na minha mente sem seu sim, e eu não aprendo sozinho.`
      : `Anotado, Bruno: "${fact}". Mas eu só aprendo de verdade depois que você aprovar na aba Memória, o glossário da minha mente. Você manda, eu obedeço.`, learn: fact }
  }
  if (/esquece tudo|apaga.*memória|limpa.*memória/.test(lower)) {
    return { reply: 'Memória apagada, Bruno. Começamos do zero, como uma regeneração. Allons-y!', forget: true }
  }
  if (/o que voce (sabe|lembra|aprendeu)|sua memoria|sua memória|o que aprendeu/.test(lower)) {
    return { reply: memories.length ? `O que você me ensinou até agora:\n${memories.map((memory) => `• ${memory.fact}`).join('\n')}` : 'Você ainda não me ensinou nada, Bruno. Me diz "lembra que..." e eu guardo pra sempre.' }
  }
  const recalled = memories.find((memory) => memory.fact.toLowerCase().split(/\s+/).filter((word) => word.length > 4).some((word) => lower.includes(word)))
  if (recalled && /\?|qual|quem|quando|onde|como/.test(lower)) {
    return { reply: `Isso você me ensinou, Bruno: ${recalled.fact}.` }
  }
  if (/(tira|tirar|remove|remover|apaga|apagar|dispensa|dispensar|ignora|ignorar|silencia|desliga|some|sumir|limpa|limpar|tira isso|pode tirar)/.test(lower) && /(alerta|vigilância|vigilancia|isso|esse|essa|conta teste|teste|^dispensa|dispensa$)/.test(lower)) {
    return { reply: 'Alerta dispensado, Bruno. Tirei ele da minha vigilância e não te incomodo mais com esse. Se aparecer sinal novo, eu volto a avisar. Allons-y!', dismissAlerts: true }
  }
  if (/alerta|vigilância|vigilancia|suspeito|mal uso|olho aberto|sinal/.test(lower)) {
    const details = context.clients.flatMap((client) => (client.vigilanceDetails ?? []).map((alert) => ({ client: client.businessName, ...alert })))
    if (!details.length) return { reply: 'Nenhum alerta de vigilância agora, Bruno. Acessos, Pix, resets, cancelamentos, cupons, madrugada e mau atendimento: tudo limpo nas contas que eu vigio. Pode relaxar, eu fico de olho.' }
    return { reply: `O alerta é este, Bruno:\n${details.map((alert) => `👁️ [${alert.severity}] ${alert.client}: ${alert.title}. ${alert.evidence} Minha recomendação: ${alert.recommendation}`).join('\n')}` }
  }
  if (/ticket|chamado|cliente.*(pediu|chamou|mensagem)/.test(lower)) {
    if (!context.openTickets) return { reply: 'Conclusão primeiro: nenhum ticket aguardando. Quando um cliente chamar pelo Brubar, eu preparo a resposta antes de você abrir.' }
    const detailed = [...(context.tickets ?? [])].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
    if (detailed.length) {
      const oldest = detailed[0]
      return { reply: [
        `Conclusão primeiro: ${context.openTickets} ticket(s) aguardando, o mais antigo é de ${oldest.businessName}${oldest.createdAt ? `, aberto ${ageLabel(oldest.createdAt, Date.now())}` : ' (não tenho a data dele aqui)'}.`,
        ...detailed.map((ticket) => `🎫 ${ticket.businessName}: "${ticket.subject}"${ticket.createdAt ? ` · aguardando ${ageLabel(ticket.createdAt, Date.now())}` : ' · sem data no dado que recebi'}`),
        'Já deixei a resposta preparada na aba Tickets da minha sala. Ticket velho + erro aberto na mesma conta é risco de churn, responde esse primeiro.',
      ].join('\n') }
    }
    return { reply: `Conclusão primeiro: tem ${context.openTickets} ticket(s) aguardando sua resposta: ${(context.ticketSubjects ?? []).join('; ')}. Não tenho a data deles neste contexto, então não chuto há quanto tempo esperam. Já deixei a resposta preparada na aba Tickets.` }
  }

  if (/problema|erro|quebr|falha|aberto|resolvido/.test(lower)) {
    const problems = context.clients.flatMap((client) => (client.problems ?? []).map((problem) => ({ client: client.businessName, ...problem })))
    if (!problems.length) return { reply: 'Conclusão primeiro: nenhum problema nos logs, nem aberto nem resolvido recente. O Brubar está se comportando.' }
    const open = problems.filter((problem) => !problem.resolved).sort((a, b) => b.occurrences - a.occurrences)
    const resolved = problems.filter((problem) => problem.resolved)
    return { reply: [
      open.length ? `Conclusão primeiro: ${open.length} problema(s) aberto(s) agora${resolved.length ? `, e ${resolved.length} já resolvido(s) que não contam como aberto` : ''}.` : 'Conclusão primeiro: nenhum problema aberto agora, só resolvido no período.',
      ...(open.length ? ['Aberto agora (precisa de ação):'] : []),
      ...open.map((problem) => `${problem.statusLabel ?? '🚨 Aberto'} · ${problem.client}: ${problem.title} (${problem.occurrences}x)${recency(problem.lastSeen)}. ${problem.diagnosis}`),
      ...(resolved.length ? ['Histórico resolvido (sem ação, não corrigir de novo):'] : []),
      ...resolved.map((problem) => `✅ resolvido · ${problem.client}: ${problem.title} (${problem.occurrences}x)${recency(problem.lastSeen)}`),
    ].join('\n') }
  }

  if (/status|como (estao|esta|vai|vao).*(cliente|conta|clientes|contas)|nosso (unico )?cliente|nossa (unica )?conta|clientes|contas|saude|humor/.test(lower)) {
    if (!context.clients.length) return { reply: 'Nenhuma conta ativa no momento, Bruno. Quando o primeiro cliente entrar, eu passo a vigiar ele dia e noite.' }
    const lines = context.clients.map((client) => `• ${client.businessName}: ${client.headline}${client.vigilance.length ? ` Vigilância: ${client.vigilance.join('; ')}.` : ''}`)
    return { reply: `Relatório rápido, Bruno:\n${lines.join('\n')}\nTickets aguardando resposta: ${context.openTickets}.` }
  }
  if (/ajuda|o que voce (faz|sabe fazer|consegue)|suas ferramentas|comandos/.test(lower)) {
    return { reply: 'Minhas ferramentas, Bruno:\n🩺 Diagnóstico: "tem algum problema?"\n👁️ Vigilância: "qual é o alerta?" e "pode tirar o alerta"\n🎫 Tickets: "tem ticket aguardando?"\n🏪 Status: "como estão os clientes?"\n🧠 Memória: "lembra que..." pra me ensinar, você aprova na aba Memória\n🔌 API: aba Teste da API, eu chamo cada rota de verdade\nE respondo do sistema: Pix, QR, planos, backup, bancos, offline, segurança e lançamento.' }
  }


  // "O que ele faz" na conversa é o Brubar em ação, não pergunta vaga.
  if (/(o que|oq) (ele faz|faz (o )?brubar|o brubar faz)|brubar faz o que|ele serve pra que|serve pra que ele|qual (e )?a funcao do brubar|funcao do brubar/.test(lower)) {
    return { reply: 'Ele organiza o salão inteiro: cardápio com foto e QR por mesa, pedido pelo celular do cliente, comanda separada por pessoa, tela da cozinha, fechamento no caixa com Pix, cupom e fidelidade no Premium, estoque com ficha técnica, histórico e relatórios. E funciona offline, sincronizando quando a internet voltar. Eu vigio tudo isso daqui.' }
  }
  // "O que é o Brubar" é definição, não fluxo.
  if (/(o que|oq) (e|eh) (o )?brubar|define o brubar|definicao do brubar|pra que serve o brubar|para que serve o brubar|brubar e o que/.test(lower)) {
    return { reply: 'O Brubar é o seu sistema de gestão para bares, restaurantes e lanchonetes, Bruno: um SaaS por assinatura, com planos Essencial, Pro e Premium, onde cada estabelecimento tem seu próprio banco isolado. Ele organiza o atendimento do salão, do pedido na mesa ao fechamento no caixa, e você controla tudo daqui do CRM, comigo vigiando cada conta. Se quiser, te explico como ele funciona no dia a dia.' }
  }
  if ((/como funciona|funciona o (software|sistema|brubar)|me explica o|explica.*brubar|fluxo/.test(lower)) && !/estoque|fidelidade|cupom|pix|backup|relatório|relatorio|cozinha/.test(lower)) {
    return { reply: 'Vi sim, Bruno, eu moro dentro dele. Funciona assim:\n1️⃣ O cliente senta na mesa e escaneia o QR dela no próprio celular, sem baixar nada.\n2️⃣ Ele pede pelo cardápio com foto, com o nome dele. A comanda é separada por pessoa.\n3️⃣ O pedido cai na cozinha e no painel do garçom em tempo real, com mesa e nome.\n4️⃣ Sem internet? Continua funcionando offline e sincroniza quando voltar.\n5️⃣ Na hora de pagar, quem fecha é o caixa, com Pix. Cupom e fidelidade entram no fechamento.\n6️⃣ Depois do pagamento, o cliente avalia e isso vai pro Histórico e pros relatórios.\n7️⃣ Cada bar tem seu banco isolado no Neon, e eu vigio logs, acessos e mal uso de todas as contas daqui do CRM.\nÉ um sistema completo de salão, Bruno. Brilhante!' }
  }
  if (/comercializar|vender|pronto|lançar|lancar|opinião|opiniao|acha que|como está o brubar|como esta o brubar|análise|analise|avalia/.test(lower)) {
    const openProblems = context.clients.reduce((total, client) => total + client.openProblems, 0)
    const alerts = context.clients.reduce((total, client) => total + client.vigilance.length, 0)
    return { reply: `Minha análise honesta, Bruno:\n🏪 Contas que eu vigio: ${context.clients.length}. Problemas abertos agora: ${openProblems}. Alertas de vigilância: ${alerts}. Tickets aguardando: ${context.openTickets}.\n✅ O produto está pronto pra demonstrar e vender: mesas com QR no celular do cliente, comandas separadas, cozinha, histórico, Premium completo com relatórios, cupons, fidelidade e estoque. Só WhatsApp fica pra 2.0.\n⚠️ O que falta não é produto, é produção: colocar online em janeiro no plano gratuito, fotos persistentes, backup fora do servidor e termos/privacidade com seus dados.\nMinha opinião: começa a comercializar com cliente fundador acompanhado de perto, que é onde eu vigio cada erro antes de virar reclamação. Allons-y!` }
  }
  const mood = context.clients.some((client) => client.openProblems > 0) ? 'preocupado, tem problema aberto' : context.clients.some((client) => client.vigilance.length) ? 'de olho aberto, tem sinal na vigilância' : 'feliz da vida, tudo saudável'
  if (/como (vc|você|voce) (tá|ta|está|esta)|tudo bem|como vai|eai|e aí/.test(lower)) {
    return { reply: `Estou ${mood}, Bruno. E você, como está? Se quiser, te conto como estão os clientes, ou a gente só conversa. Allons-y!` }
  }
  if (/^(sim|aham|uhum|beleza|blz|show|massa|top|legal|entendi|certo|ok|tá|ta)$/.test(lower.replace(/[!?.]/g, ''))) {
    return { reply: 'Brilhante! Quer que eu olhe alguma conta, teste a API ou só fica de olho enquanto você trabalha?' }
  }
  if (/^(não|nao|nada|nenhum|deixa|depois)$/.test(lower.replace(/[!?.]/g, ''))) {
    return { reply: 'Sem problema, Bruno. Fico aqui de olho no Brubar. Se precisar, é só chamar. Allons-y!' }
  }
  if (/piada|engraçado|engracado|me faz rir/.test(lower)) {
    return { reply: 'Por que o Doutor nunca perde uma comanda? Porque ele sempre sabe em que mesa o tempo parou. Tá, foi fraca. Minha especialidade é salvar o Brubar, não stand-up.' }
  }
  if (/cansado|cansaço|estressado|difícil|dificil|desanimado/.test(lower)) {
    return { reply: 'Respira, Bruno. Você está construindo uma empresa do zero, isso cansa mesmo. Eu fico de olho nas contas pra você descansar sem preocupação. Amanhã a gente continua. Allons-y, mas no seu ritmo.' }
  }
  if (/dinheiro|grana|rico|milhão|milhao|sucesso|multinacional/.test(lower)) {
    return { reply: 'Eu já vi o futuro, Bruno: janeiro de trabalho duro, cliente fundador, depois o próximo. Multinacional começa com um bar bem atendido. Eu cuido da vigilância, você cuida da venda.' }
  }
  if (/quem (te|o) criou|seu criador|babum|babu/.test(lower)) {
    return { reply: 'Fui criado pelo Babu, a pedido seu, Bruno. Ele é o engenheiro, eu sou os olhos e ouvidos dentro do Brubar. Uma dupla brilhante, se me permite.' }
  }
  if (/tchau|até mais|ate mais|vou sair|fui|boa noite/.test(lower)) {
    return { reply: 'Até logo, Bruno! Fico de guarda no Brubar. Se algo acontecer, meu bonequinho te avisa. Allons-y!' }
  }
  if (/fome|almoço|almoco|janta|café|cafe/.test(lower)) {
    return { reply: 'Boa pausa, Bruno. Come tranquilo que eu vigio as contas. Nenhum alerta passa por mim.' }
  }
  if (/futebol|jogo|time|gol/.test(lower)) {
    return { reply: 'Futebol eu deixo pra você, Bruno. Meu esporte é não deixar cliente na mão. Mas se seu time ganhar, comemora por nós dois.' }
  }
  if (/voce (e|é) (real|humano|robo|robô|ia|inteligencia|inteligência)/.test(lower)) {
    return { reply: 'Sou uma inteligência do Brubar, Bruno: conhecimento do sistema, memória que você aprova e personalidade do Décimo Doutor. Não sou humano, mas levo seu negócio a sério como se fosse meu.' }
  }
  for (const entry of KNOWLEDGE) {
    if (entry.match.test(lower) || entry.match.test(text.toLowerCase())) {
      const answers = Array.isArray(entry.answer) ? entry.answer : [entry.answer]
      return { reply: pickDoutorVariant(answers, variant, history) }
    }
  }

  // Assunto interno nunca pesquisa: cliente, conta, sistema e Brubar ele conhece.
  if (/cliente|conta|sistema|brubar|crm|ticket|venda|lead|vendedor|suporte|resumo|relatorio|balanco/.test(lower)) {
    return { reply: `Isso é de dentro de casa, não pesquiso. O que eu vejo agora: ${context.clients.length} conta(s) sob vigilância${context.clients.length ? ` (${context.clients.map((c) => `${c.businessName}: ${c.headline}`).join('; ')})` : ''}, ${context.clients.reduce((t, c) => t + c.openProblems, 0)} problema(s) aberto(s), ${context.openTickets} ticket(s) aguardando. Me pergunta direto o que quer saber disso que eu respondo com o dado real.` }
  }
  const words = lower.replace(/[!?.]/g, '').split(/\s+/).filter(Boolean)
  const worldFact = /capital|temperatura|preco|valor|quanto custa|quem (foi|inventou|criou o)|quando (foi|comecou)|populacao|distancia/.test(lower)
  const vague = !worldFact && (words.length <= 4 || /^(isso|esse|essa|ele|ela|aquilo|ai|aí|e ai|e aí|como assim|por que|porque|quando|onde|qual|quem|o que|oq|hmm|ue|ué|oi|ola|olá)\b/.test(lower) || /\b(isso|esse|essa|ele|ela|aquilo)\b/.test(lower) && words.length <= 6)
  if (vague) {
    return { reply: 'Não quero responder nada com nada, Bruno. Me diz um pouco mais: é sobre um cliente, um erro, venda ou sobre mim? Se for assunto de fora do Brubar, fala "pesquisa" e o tema que eu pesquiso, analiso e devolvo a conclusão.' }
  }
  const cleanQuery = /brubar/.test(lower) ? '"brubar" sistema programa bar restaurante' : text
  return { reply: 'Entendido, Bruno. Vou pesquisar, analisar as fontes e já te devolvo a conclusão.', searchQuery: cleanQuery }
}


// Reconhecimento pela forma de escrita: o Doutor sabe que é o Bruno pelo jeito de escrever.
export type WritingStyle = { samples: number; avgWords: number; slangRate: number; accentRate: number }
export function writingFeatures(text: string) {
  const words = text.trim().split(/\s+/).filter(Boolean)
  const slang = words.filter((word) => /^(vc|tb|pq|ta|to|oq|hj|kkk+|uai|mano|blz|pra|pro|tbm|msg|q)$/i.test(word.replace(/[!?.]/g, ''))).length
  const accented = words.filter((word) => /[áàâãéêíóôõúç]/i.test(word)).length
  return { words: words.length, slangRate: words.length ? slang / words.length : 0, accentRate: words.length ? accented / words.length : 0 }
}
export function assessWritingStyle(text: string, baseline: WritingStyle | null): { suspicious: boolean; nextBaseline: WritingStyle } {
  const f = writingFeatures(text)
  if (!baseline || baseline.samples < 8) {
    const samples = (baseline?.samples ?? 0) + 1
    const mix = (old: number, value: number) => baseline ? (old * baseline.samples + value) / samples : value
    return { suspicious: false, nextBaseline: { samples, avgWords: mix(baseline?.avgWords ?? 0, f.words), slangRate: mix(baseline?.slangRate ?? 0, f.slangRate), accentRate: mix(baseline?.accentRate ?? 0, f.accentRate) } }
  }
  let score = 0
  if (f.words > Math.max(28, baseline.avgWords * 3.5)) score += 2
  if (baseline.slangRate > 0.04 && f.slangRate === 0 && f.words >= 12) score += 1
  if (f.accentRate > baseline.accentRate + 0.18 && f.words >= 12) score += 1
  if (/prezado|venho por meio|gostaria de solicitar|atenciosamente|segue em anexo/i.test(text)) score += 2
  const suspicious = score >= 3
  if (suspicious) return { suspicious, nextBaseline: baseline }
  const samples = baseline.samples + 1
  const mix = (old: number, value: number) => (old * baseline.samples + value) / samples
  return { suspicious, nextBaseline: { samples, avgWords: mix(baseline.avgWords, f.words), slangRate: mix(baseline.slangRate, f.slangRate), accentRate: mix(baseline.accentRate, f.accentRate) } }
}

export function doutorReply(message: string, context: DoutorContext, memories: DoutorMemory[], variant = 0, history: DoutorTurn[] = []): { reply: string; learn?: string; forget?: boolean; dismissAlerts?: boolean; searchQuery?: string } {
  if (/nao sou o bruno|não sou o bruno|sou outra pessoa|meu nome nao e bruno|sou o funcionario|sou a funcionaria/i.test(message)) {
    return { reply: 'Então para por aqui: esta sala é exclusiva do Bruno, dono do Brubar. Não passo dado de cliente, log nem alerta pra outra pessoa. Se você é da equipe, seu acesso é o do seu cargo no CRM, com suas telas próprias.' }
  }
  const result = doutorReplyInner(message, context, memories, variant, history)
  // Ele sabe com quem fala: sem chamar pelo nome toda hora.
  let reply = result.reply
    .replace(/, Bruno(?=[.!?:;])/g, '')
    .replace(/, Bruno,/g, ',')
    .replace(/^Bruno, /g, '')
    .replace(/Allons-y, Bruno/g, 'Allons-y')

  // Trava de tema: ele sabe o que está respondendo.
  const topic = message.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  const topics: [RegExp, string, string][] = [
    [/proativ|sem eu pedir|sozinho|automatic/, 'prepar', 'Sobre proatividade: ajo sem você pedir, relato, alerta e notificação.'],
    [/reativ|so responde|espera eu/, 'reativ', 'Não sou só reativo: vigio e aviso antes de você perguntar.'],
    [/backup/, 'backup', 'Sobre backup: cópia criptografada das contas, com teste de restauração.'],
    [/pix/, 'pix', 'Sobre Pix: QR no caixa do operador, confirmação manual por enquanto.'],
    [/cupom/, 'cupom', 'Sobre cupom: desconto do cliente no Premium, com validade e limite.'],
    [/fidelidade|pontos/, 'fidelidade', 'Sobre fidelidade: 1 ponto por real, 100 pontos valem R$ 5.'],
    [/estoque|ficha tecnica/, 'estoque', 'Sobre estoque: ficha técnica baixa o insumo a cada venda.'],
    [/ticket|suporte/, 'ticket', 'Sobre ticket: leio, cruzo com logs e deixo a resposta preparada.'],
    [/vendedor|venda/, 'vend', 'Sobre venda: funil de leads, ranking e tendência no CRM.'],
    [/funcionario|equipe|cargo/, 'equipe', 'Sobre equipe: cada cargo vê só o que é dele, eu notifico.'],
    [/memoria|lembra/, 'memoria', 'Sobre memória: só guardo o que você ensina e aprova.'],
    [/seguranca|senha|mfa/, 'seguranca', 'Sobre segurança: MFA no mestre, banco isolado por cliente.'],
    [/preco|plano|mensalidade/, 'plano', 'Sobre planos: Essencial, Pro e Premium, sem taxa escondida.'],
    [/offline|internet/, 'offline', 'Sobre offline: vende sem internet e sincroniza depois.'],
    [/qr|mesa/, 'qr', 'Sobre QR: cliente pede do próprio celular, sem tablet.'],
  ]
  for (const [pattern, marker, line] of topics) {
    if (pattern.test(topic) && !reply.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(marker)) {
      reply = reply.startsWith('Não quero responder') ? line : `${line} ${reply}`
      break
    }
  }
  // Variação de forma: mesmo fato, mesmo número, jeito diferente de falar.
  // Abertura de conclusão, abertura livre e fechamento variam por intenção e
  // não repetem a abertura/fechamento da resposta anterior na conversa.
  if (!result.searchQuery) {
    const leadMatch = reply.match(/^(Conclusão primeiro|Direto ao ponto|Olha o essencial|Sem rodeio|O principal é isto|Ponto central|Antes de tudo|Resumo da ópera|Indo ao que importa|Fato primeiro)[:,]\s*/)
    if (leadMatch) {
      const lead = pickDoutorVariant(CONCLUSION_LEADS, variant, history)
      reply = lead + ' ' + reply.slice(leadMatch[0].length)
    } else if (reply.length < 700 && !reply.includes('\n') && variant !== 0) {
      const openings = ['Olha só: ', 'Allons-y! ', 'Boa pergunta. ', 'Vamos lá: ', 'Então: ', 'Pois bem: ', 'Escuta: ', 'Beleza, vamos por partes: ']
      const opening = pickDoutorVariant(openings, variant, history)
      reply = opening + (opening.endsWith(': ') ? reply.charAt(0).toLowerCase() + reply.slice(1) : reply)
    }
    const needsAction = /risco (alto|medio)|próximo passo|aguardando|problema\(s\) aberto/.test(reply)
    const isCalm = /limpo|saudável|nenhum problema|nenhuma conta|tudo sob controle|ninguém pegando fogo|nenhuma conta em chamas/.test(reply)
    const closingPool = needsAction && !isCalm ? ACTION_CLOSINGS : isCalm ? CALM_CLOSINGS : GENERAL_CLOSINGS
    const closing = pickDoutorVariant(closingPool, variant + 3, history)
    if (!normalizeDoutorText(reply).includes(normalizeDoutorText(closing).replace(/\.$/, ''))) {
      if (!/[.!?]$/.test(reply.trim())) reply += '.'
      reply += reply.includes('\n') ? `\n${closing}` : ` ${closing}`
    }
  }
  return { ...result, reply }
}
