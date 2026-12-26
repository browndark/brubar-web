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

export type DoutorFinding = {
  title: string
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
  findings: DoutorFinding[]
  customerReply: string
  fixPrompt: string
}

type Rule = {
  match: RegExp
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
    match: /failed to fetch|networkerror|load failed|err_connection|offline|sem conexão|internet caiu/i,
    title: 'Sem conexão com o servidor',
    severity: 'warning',
    diagnosis: 'O painel do cliente perdeu contato com a API. O Brubar é offline-first: pedidos e comandas continuam no aparelho e sincronizam quando a conexão voltar. Se persistir com internet boa, a API pode estar dormindo (plano gratuito) ou fora do ar.',
    where: 'src/sync.ts (fila de sincronização) e server/index.ts (API). Em produção, conferir se o serviço da API está acordado.',
    customerAction: 'Conferir a internet do local e aguardar a sincronização voltar sozinha; nenhum pedido se perde.',
    fix: 'Verifique src/sync.ts: a fila deve tentar de novo com espera crescente e nunca descartar item pendente. Confirme que o aviso "Offline • Dados locais" some sozinho quando a API responde e que nenhum dado local é apagado na reconexão.',
  },
  {
    match: /401|unauthorized|sessão expirada|token.*expir|não autorizado/i,
    title: 'Sessão expirada ou acesso recusado',
    severity: 'warning',
    diagnosis: 'O servidor recusou o acesso do aparelho: sessão vencida, senha trocada/resetada ou relógio do aparelho errado. Não é perda de dados.',
    where: 'server/index.ts (autenticação do estabelecimento) e src/App.tsx (login). Reset de senha fica no CRM, em Estabelecimentos > Gerenciar > Acesso do cliente.',
    customerAction: 'Sair e entrar de novo com e-mail e senha. Se esqueceu a senha, pedir reset pelo suporte.',
    fix: 'Confira o fluxo de expiração de sessão em server/index.ts e src/App.tsx: ao receber 401, o painel deve pedir novo login sem apagar os dados locais (Dexie) e retomar a sincronização após entrar.',
  },
  {
    match: /sincroniz|sync.*(fail|erro|falha)|pendente/i,
    title: 'Sincronização com problema',
    severity: 'critical',
    diagnosis: 'Itens da fila de sincronização não estão chegando ao banco do estabelecimento. Enquanto isso, o que está no aparelho ainda não está no servidor: outro aparelho não enxerga e o backup não cobre.',
    where: 'src/sync.ts (envio/recebimento) e server/index.ts (rotas de sincronização do tenant). Banco do cliente é um projeto Neon exclusivo.',
    customerAction: 'Manter o aparelho ligado e com internet até o aviso de pendências sumir; não limpar dados do navegador.',
    fix: 'Investigue src/sync.ts e as rotas de sync em server/index.ts: reproduza com um item pendente, veja o erro retornado, corrija a causa (validação, conflito ou autenticação) e garanta que a fila drena sem duplicar pedidos nem comandas. Adicione teste cobrindo o caso.',
  },
  {
    match: /qr|cardápio público|menu.*(erro|falha)|pedido.*(qr|cliente)/i,
    title: 'Problema no QR Code / cardápio do cliente',
    severity: 'critical',
    diagnosis: 'O caminho do cliente (QR da mesa → cardápio → pedido) falhou. Causas comuns: endereço público errado, foto do produto/cardápio indisponível, nome do cliente não informado ou mesa sem atendimento aberto.',
    where: 'src/PublicMenuApp.tsx (cardápio público) e server/index.ts (rotas públicas do menu e pedidos QR). Fotos ficam em arquivos no servidor, nunca no banco.',
    customerAction: 'Testar o QR com o próprio celular; se abrir o cardápio, o problema foi momentâneo. Conferir se a mesa está com atendimento aberto.',
    fix: 'Revise src/PublicMenuApp.tsx e as rotas públicas em server/index.ts: o QR de cada mesa deve abrir o cardápio com foto do estabelecimento, categorias do dono e nome obrigatório; pedido enviado deve cair na comanda certa e o acompanhamento só libera "Recebi meu pedido" quando estiver Pronto.',
  },
  {
    match: /pix|pagamento|checkout|fechar comanda|taxa/i,
    title: 'Problema no fechamento / Pix',
    severity: 'critical',
    diagnosis: 'Falha no fechamento da comanda ou no Pix. O Brubar gera QR Pix estático de valor variável no caixa do operador; ele não confirma recebimento sozinho. Chave Pix ausente ou senha de alteração são causas frequentes.',
    where: 'src/App.tsx (CheckoutModal e closeOrder) e src/domain (cálculo de taxa/desconto). Chave Pix fica em Configurações > Recebimento por Pix, protegida por senha.',
    customerAction: 'Conferir se a chave Pix está cadastrada em Configurações e confirmar o recebimento no app do banco antes de liberar a mesa.',
    fix: 'Revise o CheckoutModal e closeOrder em src/App.tsx: subtotal, taxa de serviço opcional (começa desligada), desconto de cupom/fidelidade e total do Pix devem bater; pagamento só no caixa do operador, nunca "Pagar agora" pro cliente.',
  },
  {
    match: /cupom|fidelidade|pontos|estoque|insumo|ficha técnica/i,
    title: 'Recurso Premium com problema',
    severity: 'warning',
    diagnosis: 'Cupons, fidelidade ou estoque (recursos Premium) registraram erro. Esses dados vivem nas configurações de aparência sincronizadas do estabelecimento.',
    where: 'src/domain/customer-coupons.ts, src/domain/loyalty.ts, src/domain/inventory.ts e Configurações no src/App.tsx. Regra: 1 ponto por R$ 1, 100 pontos = R$ 5.',
    customerAction: 'Conferir em Configurações se cupom está ativo/dentro da validade e se o insumo tem saldo; o atendimento continua mesmo sem o recurso.',
    fix: 'Revise o domínio citado e o salvamento em Configurações (src/App.tsx): cupom aplica desconto uma vez por fechamento, pontos são idempotentes por pedido e estoque baixa pela ficha técnica sem ficar negativo silencioso. Rode os testes do domínio.',
  },
  {
    match: /foto|imagem|upload|logo/i,
    title: 'Foto não carregou ou não salvou',
    severity: 'warning',
    diagnosis: 'Foto de produto ou do estabelecimento falhou. Por decisão do produto, fotos são arquivos no servidor ligados à conta, nunca no banco de dados; em produção precisam de armazenamento persistente.',
    where: 'server/index.ts (rotas de imagens do estabelecimento e dos produtos) e Configurações > Geral/Cardápio no src/App.tsx.',
    customerAction: 'Tentar enviar a foto de novo com internet estável; o cardápio continua vendendo sem foto.',
    fix: 'Confira as rotas de imagem em server/index.ts: upload deve gravar arquivo ligado ao tenant, servir em qualquer aparelho logado e no cardápio QR, e mostrar inicial do nome só se a imagem falhar de verdade.',
  },
  {
    match: /is not defined|typeerror|referenceerror|undefined is not|cannot read/i,
    title: 'Erro de programação na tela',
    severity: 'critical',
    diagnosis: 'Um erro de código estourou na tela do cliente. Isso é bug do Brubar, não do cliente: precisa de correção e teste que reproduza.',
    where: 'A mensagem indica o símbolo que faltou; procurar no src/App.tsx ou no componente citado e conferir se o estado foi declarado no componente certo.',
    customerAction: 'Recarregar a página; se voltar, anotar em qual tela aconteceu e mandar pro suporte.',
    fix: 'Reproduza o erro a partir da mensagem do log, localize o símbolo no código, corrija a causa (não esconda com try/catch vazio) e adicione teste ou verificação que impeça voltar. Rode typecheck, lint e testes.',
  },
  {
    match: /banco|database|prisma|neon|conexão.*(banco|db)/i,
    title: 'Banco de dados do cliente',
    severity: 'critical',
    diagnosis: 'O banco exclusivo do estabelecimento não respondeu ou não está vinculado. Cada cliente tem seu próprio banco (multi-tenant): problema em um não derruba os outros.',
    where: 'server/index.ts (conexão por tenant) e CRM > Estabelecimentos > Gerenciar (status do banco e onboarding). Produção usa Neon, um projeto por cliente.',
    customerAction: 'Aguardar alguns minutos e tentar de novo; o painel guarda tudo localmente enquanto isso.',
    fix: 'Confira em server/index.ts como a conexão do tenant é resolvida e o status do banco no CRM; garanta erro claro quando o banco não está ACTIVE e que nenhum dado de um cliente vaze para outro.',
  },
  {
    match: /backup/i,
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

export function diagnoseClientLogs(businessName: string, contactName: string, logs: DoutorLog[]): DoutorReport {
  const problems = logs.filter((log) => log.level === 'ERROR' || log.level === 'WARN')
  const groups = new Map<string, { rule: Rule; logs: DoutorLog[] }>()
  for (const log of problems) {
    const rule = ruleFor(log)
    const group = groups.get(rule.title) ?? { rule, logs: [] }
    group.logs.push(log)
    groups.set(rule.title, group)
  }

  const findings: DoutorFinding[] = [...groups.values()]
    .map(({ rule, logs: groupLogs }) => {
      const sorted = [...groupLogs].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      const lastProblem = sorted[sorted.length - 1]
      const recovery = logs
        .filter((log) => log.level === 'INFO' && log.createdAt > lastProblem.createdAt)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      const recoveryLog = recovery.find((log) => /sincroniz|online|conectad|voltou|recuper|aberto|sucesso/i.test(`${log.category} ${log.message}`))
      const quietHours = (Date.now() - new Date(lastProblem.createdAt).getTime()) / 3_600_000
      const resolved = Boolean(recoveryLog) || (quietHours >= 24 && recovery.length > 0)
      return {
        resolved,
        resolvedReason: recoveryLog
          ? `Recuperação registrada depois do erro: ${recoveryLog.message} (${new Date(recoveryLog.createdAt).toLocaleString('pt-BR')}).`
          : resolved
            ? 'Sem recorrência há mais de 24 horas e o sistema seguiu registrando atividade normal.'
            : 'Ainda sem sinal de recuperação nos logs depois da última ocorrência.',
        title: rule.title,
        severity: rule.severity,
        occurrences: groupLogs.length,
        firstSeen: sorted[0].createdAt,
        lastSeen: sorted[sorted.length - 1].createdAt,
        diagnosis: rule.diagnosis,
        where: rule.where,
        customerAction: rule.customerAction,
        fixPrompt: rule.fix,
        sample: `${sorted[sorted.length - 1].category} · ${sorted[sorted.length - 1].message}${sorted[sorted.length - 1].details ? ` · ${sorted[sorted.length - 1].details}` : ''}`,
      }
    })
    .sort((a, b) => (a.severity === b.severity ? b.occurrences - a.occurrences : a.severity === 'critical' ? -1 : 1))

  const healthy = findings.every((finding) => finding.resolved)
  const firstName = contactName.trim().split(/\s+/)[0] || 'tudo bem'
  const headline = healthy
    ? findings.length ? `Problemas de ${businessName} já resolvidos: ${findings.map((f) => f.title).join(', ')}. Nada aberto agora.` : `Nenhum erro ou aviso nos logs de ${businessName} nos últimos 7 dias. O sistema está saudável.`
    : `${findings.length} problema(s) encontrado(s) nos logs de ${businessName}: ${findings.map((f) => `${f.title} (${f.occurrences}x)`).join(', ')}.`

  const customerReply = healthy
    ? `Oi, ${firstName}! Aqui é do suporte do Brubar. Dei uma olhada no sistema do ${businessName} e está tudo funcionando normalmente por aqui, sem nenhum erro registrado. Se notar qualquer coisa diferente no atendimento, me chama que eu confiro na hora. Obrigado pela confiança!`
    : `Oi, ${firstName}! Aqui é do suporte do Brubar. Já identifiquei o que aconteceu no ${businessName}: ${findings[0].title.toLowerCase()}. ${findings[0].customerAction} Fique tranquilo que nenhum pedido ou comanda se perde, o Brubar guarda tudo no aparelho e sincroniza sozinho. Qualquer coisa, me chama por aqui que acompanho com você.`

  const fixPrompt = healthy
    ? 'Nenhuma correção necessária: os logs do cliente não mostram erros nem avisos nos últimos 7 dias.'
    : [
        'Você é um engenheiro de software trabalhando no Brubar, um SaaS offline-first para bares e restaurantes (React 19 + Vite + Fastify + Prisma + Dexie, multi-tenant com um banco Neon por estabelecimento, cardápio do cliente por QR Code no celular dele, pagamento só no caixa do operador via Pix).',
        '',
        `Cliente afetado: ${businessName}. Diagnóstico do Doutor (suporte do painel mestre) a partir dos logs reais do cliente:`,
        ...findings.flatMap((finding, index) => [
          '',
          `${index + 1}. ${finding.title} — ${finding.occurrences} ocorrência(s), última em ${new Date(finding.lastSeen).toLocaleString('pt-BR')}.`,
          `   Exemplo do log: ${finding.sample}`,
          `   Diagnóstico: ${finding.diagnosis}`,
          `   Onde fica: ${finding.where}`,
          `   Correção pedida: ${finding.fixPrompt}`,
        ]),
        '',
        'Regras: não quebre o funcionamento offline, não apague dados locais do cliente, não exponha segredos, rode typecheck/lint/testes/build e mostre o que foi verificado antes de concluir.',
      ].join('\n')

  return { healthy, headline, findings, customerReply, fixPrompt }
}
