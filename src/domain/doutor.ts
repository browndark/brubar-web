// O Doutor — IA de suporte exclusiva do painel mestre (CRM) do Brubar.
// Lê os logs do cliente, cruza com o mapa do sistema e devolve:
// diagnóstico, onde fica o problema, resposta humanizada pro cliente
// e um prompt pronto pra qualquer IA programadora corrigir.
// Funciona sem custo/chave: o conhecimento do Brubar está embutido aqui.
// Quando houver chave de IA, o mesmo diagnóstico alimenta o modelo.

export type DoutorLog = {
  level: 'INFO' | 'WARN' | 'ERROR'
  category: string
  message: string
  details: string | null
  createdAt: string
}

export type DoutorStatus = 'novo' | 'aberto' | 'recorrente' | 'reaberto' | 'resolvido'

export type DoutorFinding = {
  title: string
  status: DoutorStatus
  statusLabel: string
  cause: string
  causeLabel: string
  recencyLabel: string
  episodes: number
  currentEpisodeOccurrences: number
  severity: 'critical' | 'warning' | 'info'
  occurrences: number
  firstSeen: string
  lastSeen: string
  diagnosis: string
  where: string
  customerAction: string
  fixPrompt: string
  sample: string
  resolved: boolean
  resolvedReason: string
}

export type DoutorReport = {
  healthy: boolean
  headline: string
  briefing: string
  findings: DoutorFinding[]
  openFindings: DoutorFinding[]
  resolvedFindings: DoutorFinding[]
  causeGroups: { cause: string; causeLabel: string; open: number; resolved: number; titles: string[] }[]
  customerReply: string
  fixPrompt: string
}

type Rule = {
  match: RegExp
  cause: string
  causeLabel: string
  recovery: RegExp
  title: string
  severity: DoutorFinding['severity']
  diagnosis: string
  where: string
  customerAction: string
  fix: string
}

// Mapa do Brubar: cada sintoma conhecido aponta pra causa, arquivo e conserto.
const RULES: Rule[] = [
  {
    match: /failed to fetch|networkerror|load failed|err_connection|offline|sem conexão|sem internet|internet caiu/i,
    cause: 'conectividade',
    causeLabel: 'Conectividade',
    recovery: /internet voltou|online|conectad|conexão (restabelecida|voltou)|sincroniza(ção|do).*(conclu|sucesso)/i,
    title: 'Sem conexão com o servidor',
    severity: 'warning',
    diagnosis: 'O painel do cliente perdeu contato com a API. O Brubar é offline-first: pedidos e comandas continuam no aparelho e sincronizam quando a conexão voltar. Se persistir com internet boa, a API pode estar dormindo (plano gratuito) ou fora do ar.',
    where: 'src/sync.ts (fila de sincronização) e server/index.ts (API). Em produção, conferir se o serviço da API está acordado.',
    customerAction: 'Conferir a internet do local e aguardar a sincronização voltar sozinha; nenhum pedido se perde.',
    fix: 'Verifique src/sync.ts: a fila deve tentar de novo com espera crescente e nunca descartar item pendente. Confirme que o aviso "Offline • Dados locais" some sozinho quando a API responde e que nenhum dado local é apagado na reconexão.',
  },
  {
    match: /401|unauthorized|sessão (expirada|expirou|foi encerrada)|sua sessão|token.*expir|não autorizado/i,
    cause: 'sessao-acesso',
    causeLabel: 'Sessão/acesso',
    recovery: /login.*(sucesso|realizado|conclu)|sessão (renovada|restabelecida)|autenticad|entrou no sistema/i,
    title: 'Sessão expirada ou acesso recusado',
    severity: 'warning',
    diagnosis: 'O servidor recusou o acesso do aparelho: sessão vencida, senha trocada/resetada ou relógio do aparelho errado. Não é perda de dados.',
    where: 'server/index.ts (autenticação do estabelecimento) e src/App.tsx (login). Reset de senha fica no CRM, em Estabelecimentos > Gerenciar > Acesso do cliente.',
    customerAction: 'Sair e entrar de novo com e-mail e senha. Se esqueceu a senha, pedir reset pelo suporte.',
    fix: 'Confira o fluxo de expiração de sessão em server/index.ts e src/App.tsx: ao receber 401, o painel deve pedir novo login sem apagar os dados locais (Dexie) e retomar a sincronização após entrar.',
  },
  {
    match: /sincroniz|sync.*(fail|erro|falha)|pendente/i,
    cause: 'sincronizacao',
    causeLabel: 'Sincronização',
    recovery: /sincroniza(ção|do).*(conclu|sucesso|ok)|sync.*(ok|sucesso)|fila.*(drenou|vazia)/i,
    title: 'Sincronização com problema',
    severity: 'critical',
    diagnosis: 'Itens da fila de sincronização não estão chegando ao banco do estabelecimento. Enquanto isso, o que está no aparelho ainda não está no servidor: outro aparelho não enxerga e o backup não cobre.',
    where: 'src/sync.ts (envio/recebimento) e server/index.ts (rotas de sincronização do tenant). Banco do cliente é um projeto Neon exclusivo.',
    customerAction: 'Manter o aparelho ligado e com internet até o aviso de pendências sumir; não limpar dados do navegador.',
    fix: 'Investigue src/sync.ts e as rotas de sync em server/index.ts: reproduza com um item pendente, veja o erro retornado, corrija a causa (validação, conflito ou autenticação) e garanta que a fila drena sem duplicar pedidos nem comandas. Adicione teste cobrindo o caso.',
  },
  {
    match: /qr|cardápio público|menu.*(erro|falha)|pedido.*(qr|cliente)/i,
    cause: 'qr-cardapio',
    causeLabel: 'QR/cardápio',
    recovery: /pedido.*(recebido|confirmado)|cardápio.*(abriu|carregou)/i,
    title: 'Problema no QR Code / cardápio do cliente',
    severity: 'critical',
    diagnosis: 'O caminho do cliente (QR da mesa → cardápio → pedido) falhou. Causas comuns: endereço público errado, foto do produto/cardápio indisponível, nome do cliente não informado ou mesa sem atendimento aberto.',
    where: 'src/PublicMenuApp.tsx (cardápio público) e server/index.ts (rotas públicas do menu e pedidos QR). Fotos ficam em arquivos no servidor, nunca no banco.',
    customerAction: 'Testar o QR com o próprio celular; se abrir o cardápio, o problema foi momentâneo. Conferir se a mesa está com atendimento aberto.',
    fix: 'Revise src/PublicMenuApp.tsx e as rotas públicas em server/index.ts: o QR de cada mesa deve abrir o cardápio com foto do estabelecimento, categorias do dono e nome obrigatório; pedido enviado deve cair na comanda certa e o acompanhamento só libera "Recebi meu pedido" quando estiver Pronto.',
  },
  {
    match: /pix|pagamento|checkout|fechar comanda|taxa/i,
    cause: 'pagamento-pix',
    causeLabel: 'Pagamento/Pix',
    recovery: /pix.*(conclu|confirmado|recebido|sucesso)|pagamento.*(conclu|confirmado|sucesso)|comanda.*fechada/i,
    title: 'Problema no fechamento / Pix',
    severity: 'critical',
    diagnosis: 'Falha no fechamento da comanda ou no Pix. O Brubar gera QR Pix estático de valor variável no caixa do operador; ele não confirma recebimento sozinho. Chave Pix ausente ou senha de alteração são causas frequentes.',
    where: 'src/App.tsx (CheckoutModal e closeOrder) e src/domain (cálculo de taxa/desconto). Chave Pix fica em Configurações > Recebimento por Pix, protegida por senha.',
    customerAction: 'Conferir se a chave Pix está cadastrada em Configurações e confirmar o recebimento no app do banco antes de liberar a mesa.',
    fix: 'Revise o CheckoutModal e closeOrder em src/App.tsx: subtotal, taxa de serviço opcional (começa desligada), desconto de cupom/fidelidade e total do Pix devem bater; pagamento só no caixa do operador, nunca "Pagar agora" pro cliente.',
  },
  {
    match: /cupom|fidelidade|pontos|estoque|insumo|ficha técnica/i,
    cause: 'premium',
    causeLabel: 'Premium',
    recovery: /cupom.*aplicado|pontos.*creditados|estoque.*atualizado/i,
    title: 'Recurso Premium com problema',
    severity: 'warning',
    diagnosis: 'Cupons, fidelidade ou estoque (recursos Premium) registraram erro. Esses dados vivem nas configurações de aparência sincronizadas do estabelecimento.',
    where: 'src/domain/customer-coupons.ts, src/domain/loyalty.ts, src/domain/inventory.ts e Configurações no src/App.tsx. Regra: 1 ponto por R$ 1, 100 pontos = R$ 5.',
    customerAction: 'Conferir em Configurações se cupom está ativo/dentro da validade e se o insumo tem saldo; o atendimento continua mesmo sem o recurso.',
    fix: 'Revise o domínio citado e o salvamento em Configurações (src/App.tsx): cupom aplica desconto uma vez por fechamento, pontos são idempotentes por pedido e estoque baixa pela ficha técnica sem ficar negativo silencioso. Rode os testes do domínio.',
  },
  {
    match: /foto|imagem|upload|logo/i,
    cause: 'fotos',
    causeLabel: 'Fotos',
    recovery: /foto.*(salva|enviada|carregou)|imagem.*(salva|carregou)/i,
    title: 'Foto não carregou ou não salvou',
    severity: 'warning',
    diagnosis: 'Foto de produto ou do estabelecimento falhou. Por decisão do produto, fotos são arquivos no servidor ligados à conta, nunca no banco de dados; em produção precisam de armazenamento persistente.',
    where: 'server/index.ts (rotas de imagens do estabelecimento e dos produtos) e Configurações > Geral/Cardápio no src/App.tsx.',
    customerAction: 'Tentar enviar a foto de novo com internet estável; o cardápio continua vendendo sem foto.',
    fix: 'Confira as rotas de imagem em server/index.ts: upload deve gravar arquivo ligado ao tenant, servir em qualquer aparelho logado e no cardápio QR, e mostrar inicial do nome só se a imagem falhar de verdade.',
  },
  {
    match: /is not defined|typeerror|referenceerror|undefined is not|cannot read/i,
    cause: 'codigo-tela',
    causeLabel: 'Código/tela',
    recovery: /brubar aberto|tela.*carregou/i,
    title: 'Erro de programação na tela',
    severity: 'critical',
    diagnosis: 'Um erro de código estourou na tela do cliente. Isso é bug do Brubar, não do cliente: precisa de correção e teste que reproduza.',
    where: 'A mensagem indica o símbolo que faltou; procurar no src/App.tsx ou no componente citado e conferir se o estado foi declarado no componente certo.',
    customerAction: 'Recarregar a página; se voltar, anotar em qual tela aconteceu e mandar pro suporte.',
    fix: 'Reproduza o erro a partir da mensagem do log, localize o símbolo no código, corrija a causa (não esconda com try/catch vazio) e adicione teste ou verificação que impeça voltar. Rode typecheck, lint e testes.',
  },
  {
    match: /banco|database|prisma|neon|conexão.*(banco|db)/i,
    cause: 'banco-tenant',
    causeLabel: 'Banco do cliente',
    recovery: /banco.*(conectado|ativo|ok)|database.*ok/i,
    title: 'Banco de dados do cliente',
    severity: 'critical',
    diagnosis: 'O banco exclusivo do estabelecimento não respondeu ou não está vinculado. Cada cliente tem seu próprio banco (multi-tenant): problema em um não derruba os outros.',
    where: 'server/index.ts (conexão por tenant) e CRM > Estabelecimentos > Gerenciar (status do banco e onboarding). Produção usa Neon, um projeto por cliente.',
    customerAction: 'Aguardar alguns minutos e tentar de novo; o painel guarda tudo localmente enquanto isso.',
    fix: 'Confira em server/index.ts como a conexão do tenant é resolvida e o status do banco no CRM; garanta erro claro quando o banco não está ACTIVE e que nenhum dado de um cliente vaze para outro.',
  },
  {
    match: /backup/i,
    cause: 'backup',
    causeLabel: 'Backup',
    recovery: /backup.*(conclu|sucesso|ok)/i,
    title: 'Backup',
    severity: 'critical',
    diagnosis: 'Registro ligado a backup. Backup de verdade exige chave de criptografia configurada e destino fora do servidor; sem isso, não há recuperação.',
    where: 'CRM > Backups (saúde, execuções, retenção) e server/index.ts (rotina de backup).',
    customerAction: 'Nenhuma ação do cliente; é responsabilidade do suporte.',
    fix: 'Abra CRM > Backups, rode um backup manual, confirme sucesso na lista e que a chave de criptografia está configurada no ambiente sem expor o valor.',
  },
]

const FALLBACK: Rule = {
  match: /$^/,
  cause: 'investigar',
  causeLabel: 'Investigar',
  recovery: /sucesso|recuper/i,
  title: 'Registro para investigar',
  severity: 'warning',
  diagnosis: 'O Doutor não reconheceu esse sintoma no mapa do Brubar. Trate como investigação: junte horário, tela onde aconteceu e o que o cliente estava fazendo.',
  where: 'Começar pela categoria do log e pela tela correspondente em src/App.tsx / server/index.ts.',
  customerAction: 'Anotar o que estava fazendo quando aconteceu e mandar pro suporte.',
  fix: 'A partir do log anexado, reproduza o cenário, encontre a causa raiz no código do Brubar, corrija sem quebrar o fluxo offline-first e adicione teste cobrindo o caso.',
}

function ruleFor(log: DoutorLog): Rule {
  const text = `${log.category} ${log.message} ${log.details ?? ''}`
  return RULES.find((rule) => rule.match.test(text)) ?? FALLBACK
}

const STATUS_LABEL: Record<DoutorStatus, string> = {
  novo: '🆕 Novo',
  aberto: '🚨 Aberto',
  recorrente: '🔁 Recorrente',
  reaberto: '↩️ Reaberto',
  resolvido: '✅ Resolvido',
}

function recencyLabel(iso: string, now: Date): string {
  const date = new Date(iso)
  const when = date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
  const hours = Math.max(0, (now.getTime() - date.getTime()) / 3_600_000)
  if (hours < 1) return `agora há pouco (${when})`
  if (hours < 24) return `hoje (${when}, há ${Math.round(hours)}h)`
  const days = Math.round(hours / 24)
  if (days === 1) return `ontem (${when})`
  return `há ${days} dias (${when})`
}

export function diagnoseClientLogs(businessName: string, contactName: string, logs: DoutorLog[], now: Date = new Date()): DoutorReport {
  const problems = logs.filter((log) => log.level === 'ERROR' || log.level === 'WARN')
  const groups = new Map<string, { rule: Rule; logs: DoutorLog[] }>()
  for (const log of problems) {
    const rule = ruleFor(log)
    const group = groups.get(rule.cause) ?? { rule, logs: [] }
    group.logs.push(log)
    groups.set(rule.cause, group)
  }

  const findings: DoutorFinding[] = [...groups.values()]
    .map(({ rule, logs: groupLogs }) => {
      const sorted = [...groupLogs].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      const lastProblem = sorted[sorted.length - 1]
      // Recuperação é por causa: "Internet voltou" não resolve Pix, e
      // "Pix concluído" não resolve sessão. Só o sinal da mesma causa conta.
      const recoveries = logs
        .filter((log) => log.level === 'INFO' && rule.recovery.test(`${log.category} ${log.message} ${log.details ?? ''}`))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      const recoveryAfterLast = recoveries.find((log) => log.createdAt > lastProblem.createdAt)
      const activityAfterLast = logs.some((log) => log.level === 'INFO' && log.createdAt > lastProblem.createdAt)
      const quietHours = (now.getTime() - new Date(lastProblem.createdAt).getTime()) / 3_600_000
      const resolved = Boolean(recoveryAfterLast) || (quietHours >= 24 && activityAfterLast)

      // Episódios: problema -> recuperação da causa -> problema de novo = reaberto.
      let episodes = 1
      let currentEpisodeOccurrences = 1
      for (let i = 1; i < sorted.length; i += 1) {
        const recoveredBetween = recoveries.some((log) => log.createdAt > sorted[i - 1].createdAt && log.createdAt < sorted[i].createdAt)
        if (recoveredBetween) { episodes += 1; currentEpisodeOccurrences = 1 } else { currentEpisodeOccurrences += 1 }
      }
      const reopened = !resolved && episodes > 1
      const firstAgeHours = (now.getTime() - new Date(sorted[0].createdAt).getTime()) / 3_600_000
      const status: DoutorStatus = resolved
        ? 'resolvido'
        : reopened
          ? 'reaberto'
          : currentEpisodeOccurrences >= 3
            ? 'recorrente'
            : firstAgeHours <= 24
              ? 'novo'
              : 'aberto'
      return {
        resolved,
        status,
        statusLabel: STATUS_LABEL[status],
        cause: rule.cause,
        causeLabel: rule.causeLabel,
        recencyLabel: recencyLabel(lastProblem.createdAt, now),
        episodes,
        currentEpisodeOccurrences,
        resolvedReason: recoveryAfterLast
          ? `Recuperação registrada depois do erro: ${recoveryAfterLast.message} (${new Date(recoveryAfterLast.createdAt).toLocaleString('pt-BR')}).`
          : resolved
            ? 'Sem recorrência há mais de 24 horas e o sistema seguiu registrando atividade normal. Histórico, sem ação.'
            : reopened
              ? `Voltou depois de já ter se recuperado (${episodes} episódios). Tratar como reaberto, não como histórico.`
              : 'Ainda sem sinal de recuperação nos logs depois da última ocorrência.',
        title: rule.title,
        severity: rule.severity,
        occurrences: groupLogs.length,
        firstSeen: sorted[0].createdAt,
        lastSeen: lastProblem.createdAt,
        diagnosis: rule.diagnosis,
        where: rule.where,
        customerAction: rule.customerAction,
        fixPrompt: rule.fix,
        sample: `${lastProblem.category} · ${lastProblem.message}${lastProblem.details ? ` · ${lastProblem.details}` : ''}`,
      }
    })
    // Aberto primeiro (crítico e mais recente na frente); resolvido é histórico e vai pro fim.
    .sort((a, b) => (a.resolved !== b.resolved
      ? (a.resolved ? 1 : -1)
      : a.severity !== b.severity
        ? (a.severity === 'critical' ? -1 : 1)
        : b.lastSeen.localeCompare(a.lastSeen)))

  const openFindings = findings.filter((finding) => !finding.resolved)
  const resolvedFindings = findings.filter((finding) => finding.resolved)
  const healthy = openFindings.length === 0
  const firstName = contactName.trim().split(/\s+/)[0] || 'tudo bem'

  const causeMap = new Map<string, { cause: string; causeLabel: string; open: number; resolved: number; titles: string[] }>()
  for (const finding of findings) {
    const entry = causeMap.get(finding.cause) ?? { cause: finding.cause, causeLabel: finding.causeLabel, open: 0, resolved: 0, titles: [] }
    if (finding.resolved) entry.resolved += 1; else entry.open += 1
    entry.titles.push(finding.title)
    causeMap.set(finding.cause, entry)
  }
  const causeGroups = [...causeMap.values()].sort((a, b) => b.open - a.open || a.causeLabel.localeCompare(b.causeLabel))

  // Conclusão primeiro: a contagem do headline é SÓ do que está aberto agora.
  const headline = openFindings.length
    ? `🚨 ${openFindings.length} problema(s) aberto(s) agora em ${businessName}: ${openFindings.map((f) => `${f.title} (${f.statusLabel}, ${f.occurrences}x, última ${f.recencyLabel})`).join('; ')}.${resolvedFindings.length ? ` ${resolvedFindings.length} já resolvido(s) no histórico, sem ação — não corrigir de novo.` : ''}`
    : resolvedFindings.length
      ? `✅ Nada aberto agora em ${businessName}. ${resolvedFindings.length} problema(s) já resolvido(s) no histórico, sem ação: ${resolvedFindings.map((f) => `${f.title} (última ${f.recencyLabel})`).join(', ')}.`
      : `✅ Nenhum erro ou aviso nos logs de ${businessName} nos últimos 7 dias. O sistema está saudável.`

  const briefing = [
    headline,
    ...(openFindings.length ? ['', 'Aberto agora (precisa de ação):', ...openFindings.map((f) => `${f.statusLabel} · [${f.causeLabel}] ${f.title} · ${f.occurrences}x · última ${f.recencyLabel}`)] : []),
    ...(resolvedFindings.length ? ['', 'Histórico resolvido (sem ação, não corrigir de novo):', ...resolvedFindings.map((f) => `✅ Resolvido · [${f.causeLabel}] ${f.title} · ${f.occurrences}x · última ${f.recencyLabel}`)] : []),
  ].join('\n')

  const customerReply = healthy
    ? `Oi, ${firstName}! Aqui é do suporte do Brubar. Dei uma olhada no sistema do ${businessName} e está tudo funcionando normalmente por aqui, sem nenhum erro aberto agora. Se notar qualquer coisa diferente no atendimento, me chama que eu confiro na hora. Obrigado pela confiança!`
    : `Oi, ${firstName}! Aqui é do suporte do Brubar. Já identifiquei o que aconteceu no ${businessName}: ${openFindings[0].title.toLowerCase()}. ${openFindings[0].customerAction} Fique tranquilo que nenhum pedido ou comanda se perde, o Brubar guarda tudo no aparelho e sincroniza sozinho. Qualquer coisa, me chama por aqui que acompanho com você.`

  // Prompt de correção SÓ com aberto/novo/recorrente/reaberto.
  // Resolvido não entra nem como título: só a contagem, pra ninguém "consertar" histórico.
  const fixPrompt = healthy
    ? `Nenhuma correção necessária: nada aberto agora nos logs de ${businessName}.${resolvedFindings.length ? ` ${resolvedFindings.length} problema(s) já resolvido(s) ficaram no histórico, sem ação.` : ''}`
    : [
        'Você é um engenheiro de software trabalhando no Brubar, um SaaS offline-first para bares e restaurantes (React 19 + Vite + Fastify + Prisma + Dexie, multi-tenant com um banco Neon por estabelecimento, cardápio do cliente por QR Code no celular dele, pagamento só no caixa do operador via Pix).',
        '',
        `Cliente afetado: ${businessName}. Conclusão do Doutor: ${openFindings.length} problema(s) aberto(s) agora. Corrija SOMENTE os itens abaixo (aberto/novo/recorrente/reaberto):`,
        ...openFindings.flatMap((finding, index) => [
          '',
          `${index + 1}. [${finding.statusLabel}] ${finding.title} — causa: ${finding.causeLabel}; ${finding.occurrences} ocorrência(s) em ${finding.episodes} episódio(s), última ${finding.recencyLabel} (${new Date(finding.lastSeen).toLocaleString('pt-BR')}).`,
          `   Exemplo do log: ${finding.sample}`,
          `   Diagnóstico: ${finding.diagnosis}`,
          `   Onde fica: ${finding.where}`,
          `   Correção pedida: ${finding.fixPrompt}`,
        ]),
        ...(resolvedFindings.length ? ['', `Histórico: ${resolvedFindings.length} problema(s) já resolvido(s) foram omitidos deste prompt de propósito. Nenhuma ação neles, não reabra nem "corrija" o que já se recuperou.`] : []),
        '',
        'Regras: não quebre o funcionamento offline, não apague dados locais do cliente, não exponha segredos, rode typecheck/lint/testes/build e mostre o que foi verificado antes de concluir.',
      ].join('\n')

  return { healthy, headline, briefing, findings, openFindings, resolvedFindings, causeGroups, customerReply, fixPrompt }
}
