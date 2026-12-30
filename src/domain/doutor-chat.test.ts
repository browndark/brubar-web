import { describe, expect, it } from 'vitest'
import { assessDoutorRisks, doutorReply, normalizeDoutorText, type DoutorContext } from './doutor-chat'

const now = Date.now()
const iso = (msAgo: number) => new Date(now - msAgo).toISOString()

// Conta com o cruzamento clássico: erro repetido aberto + vigilância alta +
// ticket do mesmo cliente esperando há 3 dias. E um problema já resolvido,
// que nunca pode ser contado como aberto.
const riskyContext: DoutorContext = {
  clients: [{
    businessName: 'Bar do Zé',
    headline: '1 problema aberto',
    openProblems: 1,
    vigilance: ['Tentativas de acesso repetidas'],
    vigilanceDetails: [{ severity: 'alta', title: 'Tentativas de acesso repetidas', evidence: '7 falhas', recommendation: 'resetar a senha' }],
    problems: [
      { title: 'Sincronização com problema', occurrences: 14, resolved: false, diagnosis: 'fila parada', lastSeen: iso(20 * 60_000) },
      { title: 'Foto não carregou', occurrences: 3, resolved: true, diagnosis: 'ok', lastSeen: iso(3 * 86_400_000) },
    ],
  }],
  openTickets: 1,
  ticketSubjects: ['Bar do Zé: nao consigo fechar conta'],
  tickets: [{ businessName: 'Bar do Zé', subject: 'nao consigo fechar conta', status: 'OPEN', createdAt: iso(3 * 86_400_000) }],
  sales: { total: 1, last30Days: 1, revenueCents: 19990, latest: { businessName: 'Bar do Zé', createdAt: iso(86_400_000), soldByName: null, planName: 'Premium', subscriptionStatus: 'TRIAL' }, bySeller: [] },
}

const cleanContext: DoutorContext = {
  clients: [{ businessName: 'Bar Limpo', headline: 'saudável', openProblems: 0, vigilance: [], vigilanceDetails: [], problems: [{ title: 'Foto não carregou', occurrences: 1, resolved: true, diagnosis: 'ok', lastSeen: iso(2 * 86_400_000) }] }],
  openTickets: 0,
  tickets: [],
}

describe('Doutor — normalização do jeito do Bruno', () => {
  it('corrige typo, gíria e abreviação antes de casar intenção', () => {
    expect(normalizeDoutorText('tem b.o. ai douto?')).toContain('problema')
    expect(normalizeDoutorText('o probelma do clietne')).toBe('o problema do cliente')
    expect(normalizeDoutorText('qto ta o premiun')).toBe('quanto esta o premium')
    expect(normalizeDoutorText('e o beckup ta ok?')).toContain('backup')
    expect(normalizeDoutorText('proooblemaaa')).toContain('problema')
  })
})

describe('Doutor — cruzamento de sinais', () => {
  it('erro repetido + ticket antigo do mesmo cliente vira risco alto com motivos', () => {
    const [risk] = assessDoutorRisks(riskyContext, now)
    expect(risk.level).toBe('alto')
    expect(risk.openProblems).toBe(1)
    expect(risk.resolvedProblems).toBe(1)
    expect(risk.oldestTicketHours).toBeGreaterThan(48)
    expect(risk.reasons.join(' ')).toContain('cruzamento')
    expect(risk.reasons.join(' ')).toContain('14x')
  })

  it('conta limpa com problema resolvido não vira risco', () => {
    const [risk] = assessDoutorRisks(cleanContext, now)
    expect(risk.level).toBe('limpo')
    expect(risk.score).toBe(0)
  })

  it('ticket sem data não ganha idade inventada', () => {
    const context: DoutorContext = { ...riskyContext, tickets: [{ businessName: 'Bar do Zé', subject: 'ajuda' }] }
    const [risk] = assessDoutorRisks(context, now)
    expect(risk.oldestTicketHours).toBeNull()
    expect(risk.reasons.join(' ')).toContain('não chuto a idade')
  })
})

describe('Doutor — perguntas curtas com typo e gíria', () => {
  const cases: [string, string][] = [
    ['tem bo ai douto?', 'Bar do Zé'],
    ['deu ruim em algum cliente?', 'risco alto'],
    ['qual clietne ta pior?', 'Bar do Zé'],
    ['quem prescisa de mim agr', 'Bar do Zé'],
    ['algum pepino hj', 'risco alto'],
    ['quem ta pegando fogo', 'Bar do Zé'],
    ['ta tudo certo ai??', 'risco alto'],
    ['me fala o basico', 'Bar do Zé'],
    ['o probelma do ze ja resoveu?', 'ainda não resolveu tudo'],
    ['tem tiket aberto a qto tempo', 'há 3 dia'],
    ['vendeu algo hj?', 'Vendas registradas'],
    ['qto ta o premiun', 'Premium R$ 199,90'],
    ['o ofline funciona msm?', 'offline-first'],
  ]
  for (const [question, expected] of cases) {
    it(`"${question}" responde no tópico, sem pesquisar`, () => {
      const result = doutorReply(question, riskyContext, [], 0)
      expect(result.reply).toContain(expected)
      expect(result.searchQuery).toBeUndefined()
    })
  }

  it('separa aberto agora de já resolvido', () => {
    const { reply } = doutorReply('qual o problema?', riskyContext, [], 0)
    expect(reply).toContain('1 problema(s) aberto(s) agora')
    expect(reply).toContain('✅ resolvido · Bar do Zé: Foto não carregou')
  })

  it('sem o dado, diz que não sabe em vez de inventar', () => {
    const { reply, searchQuery } = doutorReply('e o beckup ta ok?', riskyContext, [], 0)
    expect(reply).toContain('não sei daqui')
    expect(reply).toContain('tela Backups')
    expect(searchQuery).toBeUndefined()
  })

  it('conta limpa responde limpa, sem alarme falso', () => {
    const { reply } = doutorReply('tem bo ai?', cleanContext, [], 0)
    expect(reply).toContain('ninguém pegando fogo')
    expect(reply).toContain('já resolvido')
  })

  it('varia a redação da conclusão sem mudar o fato', () => {
    const first = doutorReply('tem bo ai?', riskyContext, [], 0).reply
    const second = doutorReply('tem bo ai?', riskyContext, [], 1).reply
    expect(first).not.toBe(second)
    expect(first).toContain('Bar do Zé')
    expect(second).toContain('Bar do Zé')
  })
})
