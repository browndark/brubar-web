# Brubar Equipe Premium — homologação

Atualizado em 2026-12-29 (revisão de segurança/acessibilidade/carga na
cópia isolada `workspace/brubar-equipe`). Estado: **domínio, backend,
repositório Prisma, migration (criada, não aplicada) e telas existem na
cópia; não homologado com cliente real, não liberado.** A feature
`brubar_equipe` segue `FUTURE` no catálogo, exclusiva do Premium
(R$ 199,90), desligada em produção até homologação aprovada pelo Bruno.
Nenhum commit, push, merge, deploy ou migration aplicada por esta revisão.

## O que existe na cópia

| Frente | Entrega | Arquivo |
|---|---|---|
| RBAC | 26 permissões granulares (operacional/financeiro/administrativo), 8 cargos de sistema, negação por padrão, delegação sem escalonamento, último proprietário protegido | `src/domain/equipe.ts` |
| Funcionários/cargos | Convite/aceite com senha, ativação/desativação, carga e turno, revogação de sessão, troca da própria senha, auditoria | `src/domain/equipe-funcionarios.ts`, `server/equipe-routes.ts` |
| Portal | Seções por cargo, só dados próprios, financeiro geral só com permissão | `src/domain/equipe-portal.ts`, `src/EquipePortal.tsx` |
| Ponto/escalas | Sequência, offline pendente com limite de idade/ordem, correção aprovada com limites, conflitos, troca com colega + gestor | `src/domain/equipe-ponto-escalas.ts` |
| Tarefas/comunicados | Atribuição, confirmação do gestor, audiência isolada, leitura sem vazar colegas | `src/domain/equipe-tarefas-comunicados.ts` |
| Comissões/desempenho | Regra só com `commissions.configure`, venda paga gera, estorno reverte no domínio, período ≤ 366 dias, resumos em passada única | `src/domain/equipe-comissoes-desempenho.ts` |
| Backend | Rotas `/api/equipe/*` registradas em `server/index.ts` atrás do gate Premium + `AVAILABLE` (`FUTURE` bloqueia em produção; homologação local só fora de produção com `BRUBAR_EQUIPE_ALLOW_FUTURE=true`), sessão individual cookie HttpOnly + CSRF ou bearer, rate limit de login/convite/senha/mutação, respostas `no-store` | `server/equipe-routes.ts`, `server/index.ts` |
| Persistência | Tabelas `Equipe*` no banco do tenant, migration `20261229210000_brubar_equipe` criada e **não aplicada**, versão otimista por auditoria, advisory lock, save gravando só o diff do agregado | `server/equipe-prisma-repository.ts`, `prisma/schema.prisma` |
| Checkout | Venda paga gera comissão na mesma transação (savepoint), atribuição por nome único do atendente | `server/index.ts`, repositório |
| Telas | Menu Equipe com 11 seções ligadas às rotas reais (`src/equipe-data.ts` sonda sessão e carrega por permissão; erro de seção fica visível, sem zero inventado), login do funcionário + aceite de convite por token (`?convite=` sai da URL), portal com dados reais, bloqueio não-Premium/FUTURE/DISABLED sem requisição, escrita via `src/equipe-api.ts` com recarregamento, convite exibido uma vez + reemissão | `src/EquipeApp.tsx`, `src/equipe-api.ts`, `src/equipe-data.ts`, `src/equipe.css` |
| Carga | Sábado à noite no domínio: 80 funcionários, 320 pontos, 80 escalas, 320 tarefas, 3.000 comissões, resumos/portal — ~150 ms nesta máquina | `src/domain/equipe-carga-sabado.test.ts` |

## Revisão 2026-12-29 — achados reais corrigidos (com teste)

Segurança/escalonamento:

- Gerente podia reemitir convite de proprietário convidado e assumir a
  conta de dono; também podia editar e-mail do dono e revogar sessões
  dele. Agora proprietário só é editado/desativado/revogado/convidado
  por outro proprietário.
- Permissão só de leitura (`reports.financial.view`) criava/desativava
  regra de comissão. Nova permissão `commissions.configure` (gerente e
  dono têm; cargo personalizado nasce sem).
- `reactivateEmployee` ativava convidado sem convite/senha no domínio
  (a rota já barrava). Agora só desativado reativa.
- Troca de e-mail de login não revogava sessões; agora revoga.
- Cargo personalizado com permissões acima do ator podia ser
  editado/excluído por quem tem `roles.manage`; agora exige poder
  conceder aquelas permissões.
- Ator forjado no domínio de ponto/escalas (cargo alegado ≠ cadastro)
  não era conferido; agora é, como tarefas/comissões já faziam.
- Ponto offline aceitava horário de qualquer passado e fora de ordem, e
  confirmado contava minutos a partir da confirmação do gestor, não da
  batida. Agora: máximo 7 dias, ordem cronológica, minutos pela batida.
  Correção de ponto: sem futuro e a no máximo 7 dias do original.
- Comunicado devolvia à audiência a lista de quem leu; agora só quem
  publica vê leituras, audiência vê só a própria.
- Desempenho próprio mostrava valores em reais para cozinheiro/auxiliar;
  agora dinheiro próprio exige permissão de valores (mesma regra do
  portal). Configurar escala, sozinho, não abre mais o ponto do time.
- Hook CSRF global do servidor quebraria login/aceite/mutação do
  funcionário no navegador em que o dono já entrou (exigia CSRF da loja).
  `/api/equipe/*` valida CSRF na própria rota para os dois cookies e foi
  isento do hook global.
- Sem troca de senha do funcionário: senha comprometida não tinha
  remédio. `POST /api/equipe/me/password` exige senha atual, política,
  rate limit e revoga todas as sessões. Recuperação de senha esquecida
  continua pendente.
- Rate limiter em memória crescia sem limite com e-mails rotativos
  (poda amortizada), aceite de convite era bloqueável por tentativas
  alheias no mesmo IP (chave inclui prefixo do token), mutação
  autenticada não tinha teto (300/15 min por funcionário) e respostas
  da API não tinham `cache-control: no-store`.

Acessibilidade/usabilidade:

- Contraste AA no Equipe (cinza secundário 3,76:1 → 6,36:1; laranja de
  texto/botão 2,86:1 → ≥4,79:1), foco visível forte, alvos de toque
  maiores (ações 36 px, navegação 40 px, enviar 44 px, checkbox 18 px).
- Botões repetidos em listas ganharam `aria-label` com contexto
  (funcionário/cargo/tarefa/turno), tabelas com `scope="col"`.
- Visão geral vazava valores (comissão, equipe) para ator que a seção
  bloquearia; cartões agora respeitam a permissão do ator.
- Token de convite era descartado pela tela: gestor nunca via o código
  e o funcionário nunca ativava. Agora é exibido uma vez, com aviso de
  repasse privado, e há botão “Reemitir convite”.
- Portal mostrava valores crus (`intervalo_inicio`, ISO, status em
  inglês); agora datas/status em português, corpo do comunicado e prazo
  da tarefa. Correção de ponto listava registros do time inteiro; agora
  só os próprios quando o ator é conhecido.

Carga:

- Resumo de comissões do time era funcionário × lançamento e o de
  desempenho varria todos os fatos por funcionário; ambos em passada
  única/agrupados.
- Save do repositório regravava o agregado inteiro (milhares de
  `updateMany` sequenciais por batida de ponto, sob lock). Agora grava
  só o diff contra o agregado carregado.

## Critérios verificados por teste

- [x] Garçom não vê faturamento geral nem caixa; caixa só o próprio; dono vê o geral.
- [x] Ninguém concede permissão/cargo acima do próprio; gerente não cria
      proprietário, não convida/edita/desativa/revoga proprietário.
- [x] Último proprietário ativo não é desativado nem rebaixado.
- [x] Funcionário não edita a si mesmo nem o próprio cargo; cargo de sistema imutável.
- [x] Desligado perde acesso; sessão antiga nunca ressuscita ao reativar;
      convidado não ativa sem aceite do convite + senha.
- [x] Ator forjado barrado (funcionários via host, ponto, tarefas, comissões);
      outro estabelecimento/tenant barrado; campo extra no corpo é 400.
- [x] Login individual com cookie HttpOnly + CSRF, erro genérico, rate
      limit, logout e troca de senha revogam sessão.
- [x] Ponto: servidor manda online; offline pendente fora do total,
      com limite de idade/ordem; correção aprovada preserva original;
      ninguém bate ponto por colega.
- [x] Escala: conflito e folga/trabalho barrados; troca exige colega + gestor.
- [x] Tarefa: só o atribuído conclui; confirmação nunca é de quem concluiu.
- [x] Comunicado: audiência isolada; leitura só da audiência, sem vazar colegas.
- [x] Comissão: só venda real paga, idempotente, estorno reverte no
      domínio, ninguém cria a própria, só `commissions.configure` configura.
- [x] Desempenho: só fato real; sem dado, ticket nulo e contagens zero.
- [x] Downgrade Premium → Pro/Essencial bloqueia e preserva histórico.
- [x] Feature só no Premium, `FUTURE` bloqueia em produção, `DISABLED` bloqueia.
- [x] Carga de sábado no domínio com contagens exatas (ver tabela).

## Pendências reais (não fingir que existem)

- [x] **Ligação das telas aos dados** (2026-12-29): `EquipeApp` sonda
      `GET /me` (funcionário) ou `GET /team` (proprietário bootstrap),
      carrega portal/ponto/escalas/tarefas/comunicados e, por cargo,
      equipe/auditoria (`GET /auditoria`)/regras de comissão
      (`GET /comissoes/regras`)/resumos/desempenho do mês; sem sessão,
      login do funcionário e aceite de convite por token. `App.tsx`
      passa slug + CSRF da loja. Falta homologar no navegador real com
      a migration aplicada (abaixo) — ligação testada por unidade/rota,
      não com estabelecimento real.
- [x] **Entrada do funcionário fora da sessão da loja** (2026-12-29):
      rota pública `/equipe` e `/equipe/<slug>` (`EquipePublicApp` +
      `equipe-public-route.ts`, ligada em `AppRoutes.tsx`), employee-only
      — sem ler sessão/localStorage da loja, sem proprietário bootstrap
      e sem CSRF da loja; slug pré-preenche login/aceite e o gestor
      repassa link `/equipe/<slug>?convite=<token>` (token sai da URL ao
      abrir). Sem plano no cliente: o gate Premium + `FUTURE` é
      confirmado pelo servidor no login/aceite e em toda rota (FUTURE em
      produção = 403, nenhum dado/sessão). Login/aceite públicos ganharam
      checagem de Origin (mesma lista do CORS/`WEB_ORIGIN`), rate por IP
      antes de resolver o tenant e slug normalizado. Falta homologar no
      navegador real com migration aplicada, como o restante.
- [ ] **Migration aplicada** nos bancos de tenant (decisão/deploy do
      Bruno, com backup + restore testado) e homologação com
      estabelecimento real antes de virar `AVAILABLE`.
- [ ] **Atribuição de venda por `employeeId`** no pedido/checkout; hoje
      é por nome único do atendente (ambiguidade = sem comissão).
- [ ] **Reversão de comissão** ligada a cancelamento/estorno do pedido;
      hoje comissão de venda depois cancelada continua `accrued`.
- [ ] **Recuperação de senha esquecida** do funcionário (troca logado já
      existe) e envio do convite direto ao e-mail do funcionário — hoje
      o código passa pelo gestor, que pode criar conta fantasma do
      próprio nível.
- [ ] **Paginação/limite nas leituras** (ponto, tarefas, comunicados,
      escalas devolvem o histórico inteiro) e `load` do agregado
      carregando todas as linhas + auditoria a cada requisição. O save
      já é diff; a leitura continua o gargalo de volume/meses de uso.
- [ ] Desempenho com vendas/atendimentos/minutos reais do
      checkout/ponto (hoje tarefas; resto zero/nulo, nunca inventado).
- [ ] Sincronização offline real do ponto no aparelho (fila local/PWA).
- [ ] `trustProxy` atrás de proxy: `request.ip` pode ser o proxy,
      afetando rate limits de login/convite (sistêmico, não só Equipe).
- [ ] Rate limit em memória por processo (não compartilhado entre
      instâncias); MFA de funcionário não existe (senha só).
- [ ] Bootstrap owner (sessão compartilhada da loja) como ponte de
      implantação: avaliar desligar após semear o dono como funcionário.
- [ ] Teste de integração do servidor real (`server/index.ts`) cobrindo
      o hook CSRF global + cookies da loja e do funcionário juntos.

## Riscos

1. **Financeiro:** permissão mal aplicada vaza faturamento. Mitigação:
   negação por padrão, gate no servidor, testes de vazamento; a
   barreira definitiva é a rota, não a tela.
2. **Trabalhista:** ponto operacional **não é relógio eletrônico
   homologado** e não substitui validação jurídica; nunca vender como
   conformidade legal.
3. **Autenticação:** conta individual muda o modelo de acesso; convite
   pelo gestor e ausência de recuperação de senha são os pontos fracos
   conhecidos.
4. **Escopo/lançamento:** não liberar parcial sem homologação nem
   atrasar o lançamento inicial; `FUTURE`/desligado até o Bruno aprovar.

## Próximos passos para homologar de verdade

1. Confirmar CI verde e reconciliar a branch com a `main` via PR, com
   OK explícito do Bruno; abrir `feat/brubar-equipe-premium` e portar.
2. Homologar as telas ligadas no navegador (login/aceite/portal) com tenant de teste.
3. Aplicar migration em tenant de teste, homologar com estabelecimento
   real (ponto, escala, tarefa, comissão de venda real).
4. Decisão do Bruno de mudar a feature para `AVAILABLE`.
