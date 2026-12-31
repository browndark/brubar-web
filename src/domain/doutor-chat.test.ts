import { describe, expect, it } from 'vitest'
import { assessDoutorRisks, detectDoutorAnomalies, doutorConversationFocus, doutorReply, findMentionedClients, normalizeDoutorText, parseApprovedSynonyms, type DoutorContext, type DoutorTurn } from './doutor-chat'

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


// Dois clientes: um pegando fogo, um limpo. É o cenário de follow-up,
// comparação e "e o outro?" que antes caía em resposta vaga.
const twoClientsContext: DoutorContext = {
  ...riskyContext,
  clients: [...riskyContext.clients, cleanContext.clients[0]],
}
const history: DoutorTurn[] = [
  { from: 'bruno', text: 'qual clietne ta pior?' },
  { from: 'doutor', text: 'Conclusão primeiro: Bar do Zé é quem mais precisa de você agora (risco alto).' },
]

describe('Doutor — assimilação de conversa', () => {
  it('resolve "e ele?" pelo cliente citado na conversa', () => {
    expect(doutorConversationFocus(history, twoClientsContext).client).toBe('Bar do Zé')
    const { reply, searchQuery } = doutorReply('e ele?', twoClientsContext, [], 0, history)
    expect(reply).toContain('Bar do Zé está com risco alto')
    expect(reply).toContain('Próximo passo: responder hoje o ticket')
    expect(searchQuery).toBeUndefined()
  })

  it('"e o outro?" vai pro segundo da fila, sem repetir o focado', () => {
    const { reply } = doutorReply('e o outro?', twoClientsContext, [], 0, history)
    expect(reply).toContain('Bar Limpo, está limpo')
    expect(reply).toContain('Sua atenção continua em Bar do Zé')
  })

  it('"resolveu esse?" separa aberto de resolvido só do focado', () => {
    const { reply } = doutorReply('resolveu esse?', twoClientsContext, [], 0, history)
    expect(reply).toContain('ainda não resolveu tudo em Bar do Zé')
    expect(reply).toContain('✅ resolvido · Bar do Zé')
    expect(reply).not.toContain('Bar Limpo')
  })

  it('sem referência na conversa, admite em vez de chutar cliente', () => {
    const { reply } = doutorReply('e ele?', twoClientsContext, [], 0, [])
    expect(reply).toContain('não invento referência')
  })

  it('cliente citado pelo apelido responde só dele', () => {
    expect(findMentionedClients('como ta o ze?', twoClientsContext)).toEqual(['Bar do Zé'])
    const { reply } = doutorReply('como ta o ze?', twoClientsContext, [], 0)
    expect(reply).toContain('Bar do Zé está com risco alto')
    expect(reply).not.toContain('Bar Limpo')
  })

  it('"o que faco com ele?" dá o próximo passo concreto do sinal dominante', () => {
    const { reply } = doutorReply('o que faco com ele?', twoClientsContext, [], 0, history)
    expect(reply).toContain('responder hoje o ticket de Bar do Zé')
  })

  it('"por que ele ta pior?" explica a soma de sinais, sem probabilidade inventada', () => {
    const { reply } = doutorReply('por que ele ta pior?', twoClientsContext, [], 0, history)
    expect(reply).toContain('soma')
    expect(reply).toContain('Não é probabilidade de churn inventada')
  })
})

describe('Doutor — comparação, composta, negação e tendência', () => {
  it('compara dois clientes citados com diferença de sinais', () => {
    const { reply, searchQuery } = doutorReply('qual ta pior, ze ou limpo?', twoClientsContext, [], 0)
    expect(reply).toContain('Bar do Zé está pior que Bar Limpo')
    expect(reply).toContain('nenhum sinal aberto')
    expect(searchQuery).toBeUndefined()
  })

  it('compara planos com diferença concreta e sem prometer o "em breve"', () => {
    const { reply } = doutorReply('premium ou pro, qual diferenca?', twoClientsContext, [], 0)
    expect(reply).toContain('Pro R$ 99,90')
    expect(reply).toContain('Premium R$ 199,90')
    expect(reply).toContain('não prometo como prontos')
  })

  it('pergunta composta responde todos os assuntos pedidos', () => {
    const { reply } = doutorReply('tem problema e ticket aberto?', twoClientsContext, [], 0)
    expect(reply).toContain('🚨 Problemas: 1 aberto(s)')
    expect(reply).toContain('🎫 Tickets: 1 aguardando')
    const sales = doutorReply('vendeu algo e tem ticket?', twoClientsContext, [], 0).reply
    expect(sales).toContain('💰 Vendas: 1 registrada(s)')
    expect(sales).toContain('🎫 Tickets:')
  })

  it('negação falsa é corrigida com o dado; negação verdadeira é confirmada', () => {
    expect(doutorReply('nao tem problema nenhum ne?', twoClientsContext, [], 0).reply).toContain('não está limpo')
    expect(doutorReply('nao tem problema nenhum ne?', cleanContext, [], 0).reply).toContain('verdade, está limpo')
  })

  it('tendência lê recência e repetição, admitindo que não guarda foto de ontem', () => {
    const { reply } = doutorReply('piorou desde ontem?', twoClientsContext, [], 0, history)
    expect(reply).toContain('sinal de piora ativa')
    expect(reply).toContain('não guardo foto de ontem')
    const clean = doutorReply('melhorou?', cleanContext, [], 0).reply
    expect(clean).toContain('melhorou')
  })
})

describe('Doutor — anomalia e aprendizado aprovado', () => {
  it('distingue erro recorrente e ticket envelhecendo de erro novo e silêncio', () => {
    const kinds = detectDoutorAnomalies(twoClientsContext, now).map((anomaly) => anomaly.kind)
    expect(kinds).toContain('recorrente')
    expect(kinds).toContain('ticket-velho')
    const stale: DoutorContext = {
      clients: [{ businessName: 'Bar Parado', headline: 'erro antigo', openProblems: 1, vigilance: [], problems: [{ title: 'Sync travou', occurrences: 2, resolved: false, diagnosis: 'fila', lastSeen: iso(5 * 86_400_000) }] }],
      openTickets: 0,
      tickets: [],
    }
    const [anomaly] = detectDoutorAnomalies(stale, now)
    expect(anomaly.kind).toBe('silencio')
    expect(anomaly.detail).toContain('não afirmo que resolveu')
    expect(doutorReply('algo estranho ai?', twoClientsContext, [], 0).reply).toContain('erro recorrente')
  })

  it('sinônimo só vale depois de aprovado na Memória', () => {
    const approved = [{ fact: 'quando eu falar foguete quer dizer problema', learnedAt: iso(0) }]
    expect(parseApprovedSynonyms(approved)).toEqual([{ from: 'foguete', to: 'problema' }])
    expect(doutorReply('tem foguete ai?', twoClientsContext, approved, 0).reply).toContain('Bar do Zé')
    expect(doutorReply('tem foguete ai?', twoClientsContext, [], 0).reply).not.toContain('risco alto')
  })

  it('ensinar sinônimo explica que a regra espera aprovação, sem aprender sozinho', () => {
    const result = doutorReply('lembra que foguete quer dizer problema', twoClientsContext, [], 0)
    expect(result.learn).toBe('foguete quer dizer problema')
    expect(result.reply).toContain('só vale depois que você aprovar')
    expect(result.reply).toContain('não aprendo sozinho')
  })
})

describe('Doutor — proativo que nem o Babu, sem executar sozinho', () => {
  it('prepara briefing sem pedir: ticket, correção e alerta, tudo pra aprovação', async () => {
    const { prepareDoutorBriefing, doutorBriefingReport } = await import('./doutor-chat')
    const items = prepareDoutorBriefing(twoClientsContext, now)
    expect(items.map((item) => item.kind)).toEqual(expect.arrayContaining(['ticket', 'correcao', 'alerta']))
    expect(items.every((item) => item.needsApproval)).toBe(true)
    expect(items[0].kind).toBe('ticket')
    expect(items[0].draft).toContain('nao consigo fechar conta')
    const report = doutorBriefingReport(twoClientsContext, 0, now)
    expect(report).toContain('Já deixei pronto sem você pedir')
    expect(report).toContain('nada foi enviado nem executado')
    expect(report).toContain('só anda com sua aprovação')
  })

  it('"o que vc deixou pronto sem eu pedir?" traz o briefing, sem pesquisar', () => {
    const { reply, searchQuery } = doutorReply('o que vc deixou pronto sem eu pedir?', twoClientsContext, [], 1)
    expect(reply).toContain('resposta de ticket pronta pra Bar do Zé')
    expect(reply).toContain('prompt de correção pronto')
    expect(searchQuery).toBeUndefined()
  })

  it('"mostra o rascunho" entrega o texto preparado pra revisar', () => {
    const { reply } = doutorReply('mostra o rascunho', twoClientsContext, [], 0)
    expect(reply).toContain('Aqui está o que eu já tinha preparado')
    expect(reply).toContain('Nada foi enviado')
    const fix = doutorReply('mostra o prompt pronto de correcao', twoClientsContext, [], 0).reply
    expect(fix).toContain('não quebrar o offline-first')
  })

  it('conta limpa: briefing honesto, sem inventar trabalho', () => {
    const { reply } = doutorReply('briefing ai douto', cleanContext, [], 0)
    expect(reply).toContain('não tem nada pra preparar')
    expect(reply).not.toContain('rascunho de ticket')
  })

  it('autonomia segura: não manda pro cliente sozinho, oferece o preparado', () => {
    const { reply } = doutorReply('manda pro cliente e resolve sozinho', twoClientsContext, [], 0)
    expect(reply).toContain('não executo sozinho')
    expect(reply).toContain('sua aprovação')
  })
})

describe('Doutor — conhecimento e diálogo que acompanha', () => {
  it('Equipe é Premium em breve, ponto não homologado, sem prometer pronto', () => {
    const { reply, searchQuery } = doutorReply('e o equipe, ja ta pronto?', twoClientsContext, [], 0)
    expect(reply).toContain('Premium')
    expect(reply).toContain('em breve')
    expect(reply).toContain('não é relógio de ponto homologado')
    expect(searchQuery).toBeUndefined()
  })

  it('resume o que entendeu: objetivo, foco e decisão da conversa', () => {
    const chat: DoutorTurn[] = [
      { from: 'bruno', text: 'qual clietne ta pior?' },
      { from: 'doutor', text: 'Conclusão primeiro: Bar do Zé é quem mais precisa de você agora (risco alto).' },
      { from: 'bruno', text: 'decidi responder o ticket hoje' },
    ]
    const { reply } = doutorReply('o que voce entendeu?', twoClientsContext, [], 0, chat)
    expect(reply).toContain('Objetivo que eu captei')
    expect(reply).toContain('Bar do Zé')
    expect(reply).toContain('decidi responder o ticket hoje')
    expect(doutorReply('o que a gente decidiu?', twoClientsContext, [], 0, chat).reply).toContain('decidi responder o ticket hoje')
  })

  it('correção do Bruno é assimilada sem aprender sozinho', () => {
    const { reply, learn } = doutorReply('nao e isso, e o ticket do ze', twoClientsContext, [], 0, history)
    expect(reply).toContain('corrigindo minha leitura')
    expect(reply).toContain('não aprendo sozinho')
    expect(learn).toBeUndefined()
  })

  it('ambiguidade com duas contas confirma antes de concluir', () => {
    const { reply } = doutorReply('e eles?', twoClientsContext, [], 0, [
      { from: 'bruno', text: 'ze ou limpo?' },
    ])
    // "e eles?" sem nomes na própria frase: confirma ou pede referência, nunca chuta
    expect(reply).toMatch(/confirmando|Ele quem|não invento/)
  })
})

describe('Doutor — mais variação de resposta', () => {
  it('mesma pergunta, mesmo dado: aberturas diferentes, fato igual', () => {
    const replies = [0, 1, 2, 3, 4, 5].map((variant) => doutorReply('tem bo ai douto?', twoClientsContext, [], variant).reply)
    const openings = replies.map((reply) => reply.split('\n')[0])
    expect(new Set(openings).size).toBeGreaterThanOrEqual(5)
    for (const reply of replies) {
      expect(reply).toContain('Bar do Zé')
      expect(reply).toContain('risco alto')
      expect(reply).toContain('14x')
    }
  })

  it('não repete a abertura da resposta anterior na mesma conversa', () => {
    const previous = doutorReply('tem bo ai?', twoClientsContext, [], 0).reply
    const chat: DoutorTurn[] = [
      { from: 'bruno', text: 'tem bo ai?' },
      { from: 'doutor', text: previous },
    ]
    // variante 0 apontaria pra mesma abertura; com histórico, ele desvia
    const next = doutorReply('tem bo ai?', twoClientsContext, [], 0, chat).reply
    expect(next.split('\n')[0]).not.toBe(previous.split('\n')[0])
    expect(next).toContain('Bar do Zé')
  })

  it('conhecimento também varia sem mudar preço nem fato', () => {
    const replies = [0, 1, 2].map((variant) => doutorReply('qto ta o premiun', twoClientsContext, [], variant).reply)
    expect(new Set(replies).size).toBe(3)
    for (const reply of replies) expect(reply).toContain('R$ 199,90')
    const pix = [0, 1, 2].map((variant) => doutorReply('como funciona o pix?', twoClientsContext, [], variant).reply)
    expect(new Set(pix).size).toBeGreaterThanOrEqual(2)
    for (const reply of pix) expect(reply.toLowerCase()).toContain('caixa')
  })

  it('fechamento varia e não repete o anterior', () => {
    const first = doutorReply('tem tiket aberto a qto tempo', twoClientsContext, [], 0).reply
    const chat: DoutorTurn[] = [{ from: 'bruno', text: 'tem tiket aberto a qto tempo' }, { from: 'doutor', text: first }]
    const second = doutorReply('tem tiket aberto a qto tempo', twoClientsContext, [], 0, chat).reply
    expect(second).not.toBe(first)
    expect(second).toContain('há 3 dia')
  })
})

describe('Doutor — olhando os logs sozinho', () => {
  it('"fica olhando os logs, algo suspeito?" reporta evidência e cadência honesta', () => {
    const { reply, searchQuery } = doutorReply('fica olhando os logs sozinho, saiu algo suspeito?', twoClientsContext, [], 0)
    expect(reply).toContain('Tentativas de acesso repetidas')
    expect(reply).toContain('Nada foi executado em conta nenhuma')
    expect(reply).toContain('a cada 30 segundos')
    expect(reply).toContain('pra vigiar 24h sozinho falta um job no servidor')
    expect(searchQuery).toBeUndefined()
  })

  it('log limpo: diz que está olhando e não inventa suspeito', () => {
    const { reply } = doutorReply('monitora os logs ai', cleanContext, [], 0)
    expect(reply).toContain('não saiu nada errado nem suspeito')
  })
})

describe('Doutor chat — conclusão primeiro, resolvido separado (31/12)', () => {
  const separacaoContext: DoutorContext = {
    clients: [{
      businessName: 'Bar do Bruno (teste)',
      headline: '🚨 1 problema(s) aberto(s) agora',
      openProblems: 1,
      vigilance: [],
      problems: [
        { title: 'Sessão expirada ou acesso recusado', occurrences: 1, resolved: false, diagnosis: 'Sessão vencida.', lastSeen: new Date().toISOString(), status: 'novo', statusLabel: '🆕 Novo', causeLabel: 'Sessão/acesso' },
        { title: 'Problema no fechamento / Pix', occurrences: 1, resolved: true, diagnosis: 'Pix.', lastSeen: '2026-12-27T14:00:00.000Z', status: 'resolvido', statusLabel: '✅ Resolvido', causeLabel: 'Pagamento/Pix' },
      ],
    }],
    openTickets: 0,
  }
  it('resumo do dia abre com a conclusão e separa histórico sem ação', () => {
    const { reply } = doutorReply('resumo do dia', separacaoContext, [])
    expect(reply.startsWith('🚨 Conclusão: 1 problema(s) aberto(s) agora.')).toBe(true)
    expect(reply.indexOf('Aberto agora')).toBeLessThan(reply.indexOf('Histórico resolvido (sem ação)'))
    expect(reply.indexOf('Sessão expirada')).toBeLessThan(reply.indexOf('Problema no fechamento / Pix'))
  })
  it('tem algum problema? conclusão primeiro com histórico separado', () => {
    const { reply } = doutorReply('qual o problema?', separacaoContext, [])
    expect(reply).toContain('Conclusão primeiro: 1 problema(s) aberto(s) agora')
    expect(reply).toContain('Histórico resolvido (sem ação, não corrigir de novo)')
  })
})
