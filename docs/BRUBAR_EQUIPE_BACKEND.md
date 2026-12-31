# Brubar Equipe — backend (ligado, feature FUTURE/desligada)

Data: 2026-12-29. Arquivos: `server/equipe-routes.ts`,
`server/equipe-prisma-repository.ts`, registro em `server/index.ts`
(+ testes `server/equipe-routes.test.ts` e
`server/equipe-prisma-repository.test.ts`). A feature `brubar_equipe`
segue `FUTURE` no catálogo: **em produção toda rota responde 403**
(`FEATURE_NOT_AVAILABLE`) e o checkout não toca nas tabelas Equipe.
Nenhuma migration foi aplicada por este trabalho, nenhum
commit/push/merge/deploy foi feito. Fora de produção, homologação local
abre só para Premium com `BRUBAR_EQUIPE_ALLOW_FUTURE=true` — e exige a
migration aplicada no banco do tenant de teste.

## O que existe

- `registerEquipeRoutes(app, deps)`: rotas `/api/equipe/*` chamando o
  domínio `src/domain/equipe*.ts` (RBAC, funcionários/cargos,
  ponto/escalas, tarefas/comunicados, comissões, desempenho, portal).
  IDs gerados no servidor; schemas `zod` `.strict()`; erros do domínio
  mapeados para 400/403/404/409 sem vazar stack.
- **Entitlement em toda rota** (`equipeFeatureGate`): só Premium +
  feature `AVAILABLE`. `FUTURE` bloqueia sempre em produção; fora dela
  só com a flag de homologação. `DISABLED`/não-Premium bloqueiam sempre;
  assinatura inativa = 402; status ausente conta como `FUTURE`.
- **Repositório Prisma** (`PrismaEquipeRepository`): mapeia o agregado
  (`EquipeAggregate`) para as tabelas `Equipe*` do banco isolado do
  tenant. Domínio usa `establishmentId = tenantId`; no banco a linha é
  `Establishment.id = 'establishment'` (padrão do restante do sistema) e
  o repositório traduz. Versão otimista = contagem de
  `EquipeAuditEvent` (toda mutação grava exatamente um evento na mesma
  transação; versão velha = `EquipeConcurrencyError` → 409).
  Concorrência com `pg_advisory_xact_lock(hashtext(tenantId))`, a mesma
  chave do sync push. Cargo excluído vira `archivedAt` (histórico
  preservado; nome pode ser reusado). `passwordHash`/convite/`lastLoginAt`
  ficam fora do agregado e nunca são sobrescritos pelo `save`.
  Cargos de sistema são semeados no primeiro `save` (bootstrap do dono).
  Se a linha `Establishment` ainda não existe no banco do tenant, o
  `save` falha com erro explícito (loja precisa sincronizar antes).
- **Host em `server/index.ts`**: resolve tenant pela sessão da loja ou
  pelas claims do funcionário (nunca por corpo/query), plano/feature via
  `resolveTenantEntitlements`, assinatura via `hasActiveSubscription`.
  O client do tenant só é resolvido depois que o gate libera (dentro do
  repositório), então rota bloqueada por FUTURE não encosta no banco do
  tenant. Bootstrap owner = sessão da loja (nunca sessão de suporte),
  com CSRF exigido em mutação por cookie; serve só para gestão inicial.
- **Login individual do funcionário**: token HMAC-SHA256 kind
  `equipe-employee`, segredo `AUTH_TOKEN_SECRET` (≥ 32 chars ou 503),
  cookie HttpOnly `brubar_equipe_session` + CSRF, ou bearer para cliente
  não-browser. Credencial conferida no banco do tenant com o scrypt
  existente e comparação dummy quando o e-mail não existe/inativo
  (tempo uniforme, erro genérico, rate limit 10/15 min).
  `sessionVersion` conferida a cada rota; logout revoga via tabela
  `RevokedSession` central (por aparelho).
- **Rota pública do funcionário** (`/equipe`, `/equipe/<slug>`):
  `EquipePublicApp` fora do app da loja, modo employee-only do
  `EquipeApp` — não lê sessão/localStorage da loja, não sonda o
  proprietário bootstrap (`probeEquipeSession` com
  `allowOwnerBootstrap: false`) e não usa CSRF da loja; com cookie de
  funcionário válido abre o portal, sem ele login/aceite. O cliente não
  conhece o plano antes do login, então o gate é só do servidor:
  Premium + `AVAILABLE` libera, `FUTURE` em produção/não-Premium =
  403 no login/aceite e em toda rota, sem sessão nem dado. Convite
  vira link `/equipe/<slug>?convite=<token>` na tela do gestor.
  Login/aceite públicos: Origin precisa ser a da API ou estar em
  `publicAllowedOrigins` (host injeta a lista do CORS/`WEB_ORIGIN`),
  rate por IP (40/15 min) antes de resolver o tenant — slug
  inexistente e rotação de e-mail contam — além do limite fino
  tenant+e-mail+IP, e slug é normalizado para minúsculas.
- **Convite/senha do funcionário**: criar funcionário emite convite de
  uso único (7 dias; só o hash HMAC fica no banco) devolvido uma vez na
  resposta para o gestor repassar; `POST /api/equipe/employees/:id/invite`
  reemite (invalida o anterior). `POST /api/equipe/convite/aceitar`
  (tenant pelo slug + token + senha) aplica a política de senha do
  produto, grava o hash scrypt, ativa o funcionário, consome o token e
  sobe `sessionVersion`, tudo numa transação com auditoria. Erro
  genérico e rate limit. Troca da própria senha logado existe
  (`POST /api/equipe/me/password`: senha atual + política + rate limit,
  revoga todas as sessões). Recuperação de senha esquecida ainda não
  existe (funcionário ativo não recebe convite — pendência abaixo).
- **Checkout → comissão**: no sync push, após validar o settlement e na
  mesma transação/lock, venda paga gera comissão via
  `applyEquipeSaleCommission` — só com o gate aberto. Como o pedido só
  guarda `attendantName` (texto), a comissão só nasce quando exatamente
  um funcionário ativo tem esse nome normalizado; ambiguidade, ausência
  ou falta de regra = nenhuma comissão e nenhuma gravação. Cada pedido
  roda sob `SAVEPOINT`: erro da comissão (inclusive migration não
  aplicada em homologação) reverte só a comissão, nunca a venda.
  Idempotente por venda (`EquipeCommissionEntry` único por `saleId`).

## Pendências (não fingir que existem)

- **Migration**: aplicar `20261229210000_brubar_equipe` nos bancos de
  tenant é decisão/deploy do Bruno (backup + restore testado antes).
  Atenção: em deploy não-Neon, `ensureTenantDatabaseMigrated` existente
  roda `prisma migrate deploy` no primeiro acesso autenticado do tenant;
  com a feature FUTURE o Equipe não dispara isso, mas outras rotas já
  disparam hoje para qualquer migration nova.
- **Atribuição de venda por funcionário**: hoje é por nome único do
  atendente. O certo é `employeeId` no pedido/checkout (UI + sync),
  antes de vender comissão como confiável.
- **Reversão de comissão** em cancelamento/estorno do pedido não está
  ligada (exige ator com `refunds.approve`; o sync push não sabe quem
  cancelou). Comissão de venda depois cancelada continua `accrued`.
- **Recuperação de senha esquecida** do funcionário (troca logado já
  existe) e envio do convite direto ao e-mail dele.
- Desempenho: vendas/atendimentos/minutos por período ainda não vêm do
  checkout/ponto persistido (portal mostra `null`, nunca número
  inventado); rate limit de login é em memória por processo; MFA de
  funcionário não existe (senha só, como loja/staff).
- Sincronização offline real do ponto no aparelho (fila local/PWA);
  homologação com estabelecimento real antes de mudar a feature para
  `AVAILABLE`. (Telas já consomem as rotas: `src/equipe-data.ts` +
  login/aceite no `EquipeApp` e na rota pública `/equipe`; `GET /me`
  devolve o CSRF por cookie, `GET /auditoria` e
  `GET /comissoes/regras` completam a leitura.)
- `load` do agregado inteiro por tenant a cada requisição (todas as
  linhas + auditoria): simples e auditável, mas meses de histórico
  exigem consultas paginadas/limitadas. O `save` já grava só o diff
  contra o agregado carregado (revisão 2026-12-29).

## Riscos

- Hook CSRF global isenta `/api/equipe/*` porque a rota valida CSRF dos
  dois cookies (funcionário e bootstrap); sem a isenção, login do
  funcionário quebrava no navegador do dono. Falta teste de integração
  do servidor real cobrindo os dois cookies juntos.
- **Bootstrap owner** concentra poder na sessão compartilhada da loja;
  é ponte de implantação, não substitui login individual. Avaliar
  desligar após semear o proprietário como funcionário.
- **Ponto operacional não é relógio eletrônico homologado** (aviso vai
  na resposta da rota); não vender como conformidade trabalhista.
- Token bearer (cliente não-browser) não tem cookie HttpOnly/CSRF:
  armazenamento no cliente é responsabilidade dele. Padrão web é
  cookie + CSRF.
- Convite devolvido ao gestor na resposta da API: quem tem
  `employees.manage` pode repassar/abusar do link dentro de 7 dias.
  Envio direto ao e-mail do funcionário reduziria isso (sem provedor de
  e-mail transacional hoje).

## Homologação local E2E (2026-12-29)

`server/equipe-e2e.test.ts` percorre a cadeia completa sem banco/Neon/PC:
convite do gerente → aceite com senha (uso único) → login individual por
cookie+CSRF → portal → ponto (entrada/intervalo/saída, idempotente,
330 min trabalhados) → escala (só a própria visível) → tarefa pessoal com
confirmação do gerente + tarefa do cargo → comunicado do cargo com leitura
confirmada → regra de comissão + checkout pago (atendente único, duplicado
não duplica) → resumo e portal final com a comissão. Rotas e domínio são
os reais; os mocks reproduzem o host (`server/index.ts`) e o
`PrismaEquipeRepository` (hash do convite, ativação no aceite, atribuição
do checkout). Gate em modo homologação: Premium + FUTURE + flag fora de
produção. Bug corrigido por esta bateria: o portal não trazia a escala do
funcionário (seção "Minha escala" sem dados) nem tarefas atribuídas ao
cargo — `EmployeePortal.shifts` e `PortalTask.assigneeRoleId` agora
cobrem os dois, filtrados por funcionário/cargo no domínio.
