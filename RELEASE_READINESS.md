# Brubar! — prontidão para lançamento comercial

**13/12/2026 · NO-GO · Escopo avaliado — primeiros estabelecimentos com dados reais**

## 1. Resumo executivo

### Verificação de infraestrutura em 13/12/2026

**NO-GO mantido.** O [site configurado](https://brubar-web.onrender.com/) e a [saúde da API](https://brubar-api.onrender.com/health) responderam HTTP 200. A API informou serviço brubar-api e conexão central ativa. Às 08h35 de Brasília o monitor completou as duas leituras em 577 ms com verificação TLS ativa. Uma falha inicial de cadeia de certificados do Node foi resolvida usando a confiança do sistema operacional. Não houve login, gravação ou carga remota. Essa amostra não mede disponibilidade contínua ou capacidade.

O HEAD remoto de main era `e8bc23035a710f4a5340bcc4f5ce68d95a622e22`. As correções desta auditoria permanecem locais. A resposta da API pública não informou SHA. A revisão em operação continua desconhecida. Nenhum push, deploy, contratação, agendamento externo ou alteração de dados reais.

| Requisito | Resultado |
|---|---|
| Disponibilidade pontual de web e API | Concluído e validado para as duas leituras públicas |
| Identificação de versão e recusa de divergência | Concluído e validado localmente com SHA sintético e testes de divergência. Pendente no ambiente publicado |
| Homologação isolada e monitor recorrente | Implementado, mas não validado nos provedores. [Blueprint separado](render.staging.yaml), [workflow](.github/workflows/monitor.yml) e [procedimento](docs/DEPLOYMENT.md). A leitura local dos YAMLs não equivale à aceitação pelo Render ou GitHub |
| Continuidade comercial | Bloqueador de lançamento. Sem staging remoto autorizado identificado, volume externo independente, alerta entregue, recuperação cronometrada e rollback final. Permanecem os limites de conciliação manual, aparelhos físicos e revisão jurídica descritos abaixo |

**Regressão local atualizada.** Vitest 102/102 em 19 arquivos, Chromium 6/6 em 19,7 s, lint e build com TypeScript aprovados. Build adicional de homologação com domínio fictício e SHA sintético gerou release.json. Aviso de JS principal acima de 500 kB permanece. A regressão Docker passou com PostgreSQL descartável, incluindo consentimento do suporte, isolamento, caixa concorrente, cobrança manual, webhook TEST, dois contextos offline e recuperação das três réplicas.

### Rodada local de 12/12/2026

**NO-GO para operação comercial ou piloto com dados reais.** A versão corrigida demonstrou cobrança manual, recuperação a partir de uma segunda pasta, autorização de suporte e sincronização offline em dois contextos Chromium. Não há evidência de uma réplica fora da máquina, alarme recebido, execução remota do pipeline, rollback no provedor ou homologação de gateway. Esta rodada prevalece sobre as avaliações anteriores quando houver diferença.

| Escopo | Resultado e classificação |
|---|---|
| B1 · Ciclo de backup | **Concluído e validado** no laboratório. O novo ciclo inventariou central e duas lojas, executou dumps cifrados, publicou índice e restaurou os três arquivos da réplica em bancos vazios. Detectou marcador de volume incorreto, idade simulada superior a 24 h e arquivo corrompido. **Bloqueador de lançamento** em produção até configurar volume independente, agendamento, retenção, recuperação de chaves, alertas e medir RPO/RTO |
| B2 e B5 · Sincronização | **Concluído e validado** no cenário de [dois contextos Chromium](scripts/offline-regression.mjs) com MFA real no laboratório, IndexedDB separado e PostgreSQL. A abriu o pedido offline, B recebeu após a reconexão e registrou o pagamento offline. Após reconectar, ambos mostraram PAID, um único pagamento de R$ 12 e fila vazia. A regressão aciona módulos do cliente, sem dirigir a interface inteira. A disputa de dois fechamentos no mesmo pedido foi exercitada separadamente por HTTP. **Pendente** conflito offline do mesmo pedido em aparelhos físicos, recuperação visual, ledger, atualização da PWA e migração de filas antigas |
| B3 · Cobrança manual | **Concluído e validado** para o cenário de mensalidade fictícia de R$ 99,90. Dois envios simultâneos do mestre retornaram 201 e 200 com o mesmo ID e só um registro. Reutilização divergente de chave e regressão de vencimento retornaram 409. Operações e suporte receberam 403. A cobrança automática requer seleção explícita e segredo. TEST é recusado em produção. **Pendente** conciliação com extrato, homologação real e reversão de acesso após estorno. Manter provedores desligados no escopo manual |
| B4 · Acesso administrativo | **Concluído e validado** no recorte exercitado. Três perfis com MFA, cookies e CSRF. Nove leituras por perfil, 27 verificações ao todo, logout e recusa da sessão revogada. Suporte recusado sem consentimento, outra loja impedida de aprovar, uso único e bloqueio após revogação. **Parcialmente implementado** para a matriz completa. Faltam demais mutações, exportações, expiração, recuperação e revisão no domínio definitivo |
| B6 · Monitoramento | **Concluído e validado** para os comandos locais de saúde e integridade. API local saudável retornou OK em 46 ms numa execução. Destino local indisponível retornou CRITICAL e código 1. **Bloqueador de lançamento** até ativar executor externo, entregar alarmes ao responsável e ensaiar falha, restauração e reversão no destino final |

**Validação final desta rodada.** Vitest 92/92 em 17 arquivos, Playwright 6/6 em 11,2 s, lint, typecheck e build aprovados. Permanece aviso de JS principal de 537,54 kB. A [regressão de lançamento](scripts/release-regression.mjs) passou separadamente. Os casos adicionais não estão somados aos 92 testes. Os artefatos e o contêiner descartável do ensaio foram removidos. Sem publicação, transação bancária ou alteração de produção.

**Operação.** Consultar [procedimento de backup](docs/BACKUP.md) e [implantação](docs/DEPLOYMENT.md). Os comandos `npm run backup:cycle`, `npm run backup:check` e `npm run monitor:health` exigem configuração do executor. Não há agendamento ativo criado por esta rodada. A instalação do Chromium passou a preceder a regressão na configuração de CI.

### Reavaliação após correções de 12/12/2026

**NO-GO para dados reais.** A regressão local confirmou recuperação de três bancos PostgreSQL, confirmação de cobrança simulada e um único pagamento persistido sob concorrência. Ainda faltam cópia externa durável, teste de recuperação da infraestrutura final, permissões completas, conciliação entre aparelhos e aceite operacional. Nenhum serviço publicado, nenhuma cobrança real e nenhuma migração em banco comercial.

Esta atualização substitui os achados originais nos pontos abaixo. A auditoria inicial foi preservada para rastreabilidade. As referências de linha e as medições de carga daquela auditoria correspondem à versão anterior.

| Item | Correção e evidência nova | Classificação atual |
|---|---|---|
| B1 · Formatos e restauração local | Verificação por formato, chave lida na execução, CLI sem fallback fictício, restauração PostgreSQL transacional em destino novo sem limpeza. Dois formatos JSON tiveram extração e validação sintéticas. O ensaio de dump customizado, criptografia e pg_restore comparou mensalidades e quantidade de lojas no central e produtos, pedidos e pagamentos nas lojas A e B | Concluído e validado no recorte local |
| B1 · Continuidade | Snapshots JSON da API continuam parciais. Extração JSON não reconstitui PostgreSQL. Falta automatizar dumps externos, testar recuperação de chaves, permissões após restore, indisponibilidade total e medir RPO/RTO | Bloqueador de lançamento |
| B2 · Essencial e fila | Pedido RECEIVED aceito e alteração para READY recusada no Essencial. Push em transação, confirmação por IDs e repetição idempotente. Cadastro deixa de enviar AdminUser. Entradas antigas desse tipo ficam bloqueadas localmente para revisão. Servidor recusa o envio | Concluído e validado para os casos exercitados |
| B2 · Compatibilidade | Publicar API antes do cliente, pois o cliente exige acceptedIds. Conferir filas antigas sem agrupamento e resolver pendências antes de atualizar. Validar todos os planos e recursos já em andamento após downgrade | Pendente |
| B3 · Webhook TEST | Pendente → confirmado atualizou a mesma mensalidade e o vencimento. Repetição e evento atrasado não duplicaram a cobrança. Estorno persistido e sinalizado para revisão. Confirmação posterior não reverteu o estorno | Concluído e validado com provedor simulado |
| B3 · Cobrança comercial | Estorno não recalcula automaticamente o direito de acesso. Homologar provedor, conciliação e cancelamento ou comprovar fluxo exclusivamente manual | Bloqueador de lançamento para automação |
| B4 · Isolamento | Consulta de privilégios efetivos SELECT, INSERT, UPDATE e DELETE nos dois sentidos entre papéis das lojas em Establishment, Order, Payment e AdminUser. Nenhum desses privilégios cruzados encontrado. Pedido e pagamento de A ausentes em B | Parcialmente implementado. Faltam CRM, suporte, exportações, revogação, dispositivos e ambiente final |
| B5 · Fechamento | Dois logins via MFA e dois pushes simultâneos para a mesma venda de R$ 25,00. Um HTTP 200 e um 409, um pagamento e um evento persistidos mesmo após reenvio. Lotes incompletos, de valor diferente ou ID inconsistente revertidos. Cliente agrupa fechamento no IndexedDB e mantém o grupo unido no limite de 500 eventos | Concluído e validado no recorte da API e da fila |
| B5 · Operação distribuída | A trava por loja cobre o push. Falta demonstrar dois aparelhos offline reconciliando caixa, ledger, mesas e conflito na interface. A regra atual exige um pagamento por comanda. Não oferece pagamento dividido | Bloqueador de lançamento |
| B6 · Qualidade e deploy | Workflow de qualidade reutilizável inclui a regressão e precede o build do Pages. Não abrange deploy manual no Render. CI remoto, monitoramento externo, rollback e carga mista após as novas travas não foram validados | Implementado, mas não validado no GitHub. Continuidade permanece bloqueadora |

**Resultados da versão corrigida.** Vitest 92/92 em 17 arquivos sem chave externa, Playwright 6/6 em Chromium em 10,1 s, lint, typecheck, build e git diff --check concluídos. Aviso de chunk principal de 537,54 kB. A regressão separada passou em PostgreSQL 16 com as 22 migrações em cada um dos três bancos. O contêiner e os artefatos temporários foram descartados. Os testes de concorrência usaram clientes HTTP e não dois aparelhos físicos.

**Reprodução.** Com os pré-requisitos de [BACKUP.md](docs/BACKUP.md), executar `node scripts/local-staging.mjs regression`. Conferir as asserções em [release-regression.mjs](scripts/release-regression.mjs). Repetir `npm test`, `npm run test:e2e`, `npm run lint`, `npm run typecheck` e `npm run build`. Sem aprovação comercial ou piloto operacional até a próxima revisão.

### Registro histórico da auditoria antes das correções

A demonstração com dados fictícios pode continuar. Não recomendo receber pedidos, dados pessoais ou dinheiro de clientes reais, mesmo em piloto. O procedimento de restauração rejeitou os três formatos operacionais representados no ensaio. Há também incompatibilidades entre o que a interface envia, o que a API aceita e o que ela confirma como salvo. Uma venda visível em um aparelho ainda não tem garantia demonstrada de recuperação em outro.

Base local em Windows, Node 22.21.0, HEAD `e8bc230` mais 44 entradas modificadas ou novas em `git status --short` antes deste relatório. O commit sozinho não reproduz a entrega. Staging local já ativo, sem comprovação de identidade entre seu processo e cada arquivo em disco. Revisão estática orientada pelos fluxos de risco, testes locais e confronto de [roadmap](docs/ROADMAP.md), [progresso](docs/PROGRESSO.md), [QA](docs/QA_REPORT.md), [staging](docs/LOCAL_STAGING.md) e artefatos. Sem inspeção integral linha a linha, acesso a produção ou certificação externa. Nenhuma alteração no código-fonte.

## 2. Avaliação arquitetural

React/Vite e PWA usam Dexie/IndexedDB para estado e fila. Fastify coordena autenticação, CRM, planos, pedidos públicos e sincronização. Prisma conecta o cadastro central aos bancos operacionais PostgreSQL. A separação facilita recuperar uma loja isoladamente, mas exige migrações, permissões, conexões e cópias por banco. O mesmo processo concentra rotas, políticas e tarefas agendadas em `server/index.ts`. Uma falha de processo pode interromper API e rotinas de manutenção juntas.

O esquema em `prisma/schema.prisma` separa Payment de TenantPayment, mantém SyncChange, FinancialLedger, BackupRun e auditoria. O diretório contém 22 migrações. Consulta de leitura a `_prisma_migrations` retornou 22 de 22 finalizadas em cada banco brubar_staging, brubar_staging_a e brubar_staging_b. A contagem não valida checksums, divergência de esquema, atualização com histórico volumoso ou reversão.

O push processa até 500 itens por lote no cliente e aplica mudanças em sequência no servidor. Não há transação única visível para o lote inteiro. Em `src/App.tsx`, abrir mesa grava pedido e mesa antes de enfileirá-los separadamente. Testar interrupção entre gravações, erro no meio do lote e reenvio após perda da resposta. Conferir saldos e estados nas duas pontas.

## 3. Avaliação de segurança

Há controles de sessão, cookies, CSRF, CORS, limitação de requisições, revogação, MFA e trilhas de auditoria no servidor. O login TOTP funcionou para duas contas fictícias. O pedido de A retornou 404 na consulta por B. A consulta do usuário A à tabela Establishment de B recebeu SQLSTATE 42501. Estas evidências cobrem somente as operações exercitadas. O laboratório usa conta central privilegiada e segredos públicos de teste.

Antes de dados reais, comprovar permissões nos dois sentidos para leitura, escrita, exportação, suporte, CRM e restauração. Verificar expiração, recuperação e revogação de sessão, troca de loja no mesmo aparelho, dados remanescentes no IndexedDB e comportamento offline após perda de acesso. Conferir origens e cookies no domínio final, rotação e recuperação das chaves, logs sem dados sensíveis e responsáveis por incidentes. Sem conclusão de conformidade jurídica ou ausência de vulnerabilidades.

O arquivo `security-reports/local-pentest-2026-12-12T22-21-37-345Z.json` registra 13 aprovações e zero falhas anteriores. Não contabilizado como nova execução ou avaliação independente. O piloto genérico `scripts/staging-cross-tenant-pilot.mjs` declara INCONCLUSIVE. O teste local específico fornece evidência mais restrita e verificável.

## 4. Avaliação de qualidade e matriz de entregas

Classificação por requisito e alcance. “Concluído e validado” vale apenas para o cenário indicado. A presença de uma rota não comprova a jornada. B1 a B6 remetem às seções 9 e 10.

| Fase e requisito | Classificação | Evidência ou lacuna |
|---|---|---|
| 1 · Login de duas lojas e MFA TOTP local | Concluído e validado | Smoke de API e navegador A/B, testes TOTP |
| 1 · Sessão, CSRF, revogação, rate limit, recuperação e MFA privilegiado | Implementado, mas não validado | Controles em server/index.ts, falta ciclo completo por perfil no domínio final |
| 1 · Isolamento de cardápio, pedido e tabela no recorte local | Concluído e validado | Smoke local, detalhes na seção 3 |
| 1 · Isolamento integral e suporte temporário | Bloqueador de lançamento | B4 |
| 1 · Avaliação externa e aprovação de privacidade | Pendente | Escopo e minutas em docs, sem aceite apresentado |
| 2 · Catálogo Essencial, Pro, Premium, preços e edição | Implementado, mas não validado | src/domain/subscription-plans.ts e rotas CRM plans, falta comparar oferta e configuração implantada |
| 2 · Permissões, limites e pedidos do Essencial | Bloqueador de lançamento | B2 |
| 2 · Upgrade, downgrade, cancelamento e avisos | Parcialmente implementado | change-request, cancellation-request, plan-requests e notifications, falta confirmar efeito financeiro e encerramento |
| 3 · Cadastro, alteração, arquivo, perfis, auditoria e chamados | Implementado, mas não validado | Rotas CRM tenants, profiles, audit, tickets e support-session |
| 3 · Descontos, cupons e alertas de cobrança | Implementado, mas não validado | Rotas discount, coupons, billing-alert, sem conciliação |
| 3 · Dashboard, MRR, ARR, ticket, churn, trial e inadimplência | Parcialmente implementado | Dashboard presente, falta conferir cada indicador com base conhecida e estornos |
| 3 · Trial, vencimento, suspensão e reativação | Parcialmente implementado | server/subscription-lifecycle.test.ts cobre filtro, falta ciclo persistido e acesso após mudança |
| 4 · Convite e definição de senha com API simulada | Concluído e validado | e2e/customer.e2e.mjs |
| 4 · Convite de uso único, validade de 24 h, onboarding e provisionamento | Parcialmente implementado | setup-password, onboarding/advance, link-database e provision-staging, faltam expiração, repetição e falha parcial reais |
| 5 · Registro manual de mensalidade e histórico | Implementado, mas não validado | TenantPayment e rota CRM payments, falta conciliar renovação e correção |
| 5 · Recorrência, prorrata, confirmação, duplicidade e estorno automáticos | Bloqueador de lançamento | B3 para cobrança automática |
| 5 · Integração homologada com provedor | Pendente | Contrato HMAC próprio e nomes de provedores não comprovam homologação |
| 6 · QR, criação e leitura de pedido local real | Concluído e validado | Pedido fictício de R$ 27,50 e consulta de status |
| 6 · Produto, mesa, cozinha, pagamento e histórico no navegador | Concluído e validado | Cenário local com sessão semeada, sem liquidação externa |
| 6 · Fila offline, falha 503 e nova tentativa emulada | Concluído e validado | src/sync.integration.test.ts |
| 6 · Sincronização operacional, conflitos, equipe e fechamento entre dispositivos | Bloqueador de lançamento | B2 e B5 |
| 6 · Retenção, anonimização, relatórios e histórico financeiro | Parcialmente implementado | docs/RETENTION_POLICY.md, padrão operacional de 90 dias, falta reconciliação após expurgo e restauração |
| 6 · Criptografia, adulteração e restauração de fixture | Concluído e validado | Três testes com chave temporária |
| 6 · Backup recuperável central e por loja | Bloqueador de lançamento | B1 |
| 7 · Demo em 390 e 1440 px e build PWA | Concluído e validado | Playwright e Vite |
| 7 · Instalação, atualização offline e recuperação do cache | Pendente | Playwright bloqueia service workers |
| 7 · CI, deploy, rollback, alertas e continuidade | Parcialmente implementado | B6, workflows e render.yaml |
| 7 · Carga curta de leitura local | Concluído e validado | Seção 5 |
| 7 · Carga transacional remota e operação assistida | Pendente | Sem evidência no ambiente de destino |
| 7 · Proposta, materiais e roteiro para três pilotos | Parcialmente implementado | COMMERCIAL.md, sem aprovação operacional |
| Evoluções · Smart Setup, Copilot, Split, Connect, Club, WhatsApp, estoque avançado, instalador Windows, apps Android/iOS | Melhoria futura | Roadmap, fora da oferta validada |

## 5. Avaliação de desempenho

`node scripts/local-staging-load.mjs 23536` em 12/12 às 20h17 de Brasília. PID desta sessão apenas. GET do cardápio horizonte-staging em loopback. Base de 143.724.544 bytes de memória da API e 16 conexões. Quatro amostras de recursos por nível.

| Usuários | Segundos | Tentativas / erros | Req/s | p50 / p95 / p99 em ms | Pico MiB / conexões |
|---:|---:|---:|---:|---|---|
| 10 | 7,27 | 60 / 0 | 8,25 | 10,68 / 45 / 53,90 | 137,88 / 17 |
| 50 | 7,29 | 300 / 0 | 41,17 | 16 / 73,30 / 75,22 | 137,93 / 17 |
| 100 | 7,34 | 600 / 0 | 81,78 | 19,69 / 131,97 / 139,72 | 141,02 / 17 |

960 leituras sem erro. Não extrapolar para número de bares, caixas simultâneos, rede móvel, escrita, reconexão em massa ou execução prolongada. JS principal de 537,54 kB minificado e 158,34 kB gzip. Precache de 1.050,71 KiB. Medir primeiro uso e atualização em celular modesto.

## 6. Avaliação de custos

`render.yaml` declara API e banco central no plano free, região Oregon, e site estático. Não comprova contratação, capacidade, disponibilidade nem custo zero. Bancos por loja, armazenamento externo, tráfego, monitoramento, suporte, tributos e taxas de pagamento não estão orçados. Sem fatura ou consumo real, margem e ponto de equilíbrio permanecem indeterminados.

Preços mensais de referência de R$ 49,90, R$ 99,90 e R$ 199,90. Três assinantes pagantes, um de cada plano, dariam R$ 349,70 brutos por mês sem descontos. Pilotos gratuitos gerariam R$ 0 durante a gratuidade. Medir custo mensal por loja como parcela da infraestrutura compartilhada mais banco dedicado, cópias, tráfego, taxas e horas de atendimento. Aprovar limite de gasto e alertas antes da contratação.

## 7. Avaliação de maturidade comercial

Há demonstração, roteiro de avaliação por 30 dias, página de privacidade e minuta de assinatura. Faltam condições aprovadas de preço, gratuidade, suporte, disponibilidade, cancelamento, exportação, descarte e comunicação de incidentes. Revisar [privacidade](docs/PRIVACY.md) e [termos](docs/TERMOS_ASSINATURA_MINUTA.md) com os responsáveis. Confirmar capacidade de entregar cada recurso anunciado, inclusive suporte prioritário. Não prometer recorrência, recursos FUTURE ou recuperação em prazo sem ensaio.

## 8. Resultados dos testes

| Execução nesta auditoria | Resultado observado |
|---|---|
| npm run lint e npm run typecheck | Ambos retornaram 0 |
| Prisma validate | Esquema válido |
| npm test sem chave explícita | 88 passaram, 3 falharam em scripts/backup-recovery.test.mjs por BACKUP_ENCRYPTION_KEY ausente |
| npm test com chave efêmera definida antes de iniciar Node | 91/91 em 17 arquivos, 852 ms. A chave não foi salva no projeto |
| npm run test:e2e | 6/6 Chromium, saída 0 em 2,9 min. Foi necessário encerrar o Vite de teste preso após os seis casos. API simulada e service workers bloqueados |
| npm run build | Saída 0, aviso de chunk acima de 500 kB, service worker gerado |
| node --import tsx scripts/local-staging-smoke.mjs | PASS com PostgreSQL 16, dois logins, menus, pull, pedido e verificações de isolamento |
| node --import tsx scripts/local-staging-ui-smoke.mjs com argumento omitido e depois b | PASS em ambos, login, MFA, estabelecimento e produto esperado. Os três smokes exigiram nova execução fora do sandbox após erro uv_os_get_passwd |
| Carga local | 960/960, seção 5 |
| Ensaio adicional de compatibilidade de backup | Três rejeições, B1 |

O smoke criou um pedido fictício no laboratório. Não houve cobrança real. As execuções produziram artefatos locais de teste e build. Os 91 testes incluem simulações e verificações de regras isoladas. Os resultados anteriores de QA não foram somados.

**Limites de execução.** Não foram executados ataques automatizados de pentest, sondagens remotas, testes com credenciais de clientes, pagamentos reais ou operações de retenção destrutiva. Sem alvo remoto autorizado identificado para o piloto entre bancos ou k6, que também não estava no PATH. Sem pg_dump no PATH do host ou destino descartável configurado e confirmado para restauração real. Não foi executado pg_restore com limpeza sobre os bancos existentes. O teste unitário do piloto faz parte do Vitest. CI remoto, restauração completa e revisão independente permanecem sem comprovação.

## 9. Riscos identificados

**B1 · Crítico · Recuperação incompatível, reproduzida.** Em `scripts/backup-recovery.mjs:71-77,98-119`, restoreTest chama verifyBackup antes de selecionar o formato. O verificador exige records em array. A CLI PostgreSQL grava pgDumpCustom. A API em `server/index.ts:3217-3250` grava coleções nomeadas. Ensaio com encryptBackup, chave efêmera e três arquivos temporários contendo os identificadores brubar-pg-backup-v1, brubar-tenant-backup-v1 e brubar-administrative-backup-v1, sem records, seguido de restoreTest com destino test_synthetic. Todos retornaram `Backup manifest is invalid.` antes da restauração. Arquivos removidos. Isto prova a rejeição estrutural, sem medir a integridade de um dump real. A CLI pode gerar fixture sem URL. SUCCESS sozinho não prova cópia da loja. BACKUP_ENABLED e chave não aparecem no blueprint, e a gravação da API usa diretório local por padrão.

**B2 · Crítico · Pedidos e confirmação da fila, análise estática.** Essencial não inclui kitchen no catálogo padrão. `src/App.tsx:403` abre mesa com productionStatus RECEIVED, `src/db.ts:103` serializa o pedido e `server/index.ts:3115-3132` recusa o lote quando o campo existe sem kitchen. A configuração efetiva do CRM pode variar. Além disso, o cadastro local enfileira AdminUser em App.tsx:397. Sem team_permissions a criação pode ser recusada. Quando passa pelos controles, applyChange retorna sem gravar AdminUser na linha 720 e a resposta conta todo o lote na linha 3151. `src/sync.ts:193-195` remove os itens pela contagem. Não demonstrado em execução com todos os planos. Risco de bloqueio de pedidos ou confirmação sem persistência.

**B3 · Alto · Cobrança automática, análise estática.** Em `server/index.ts:2133-2238`, um evento pendente cria TenantPayment. Uma confirmação posterior com outro eventId e o mesmo pagamento pode encontrar o registro e sair como duplicate antes de ativar a assinatura. O ramo de reembolso atualiza o pagamento sem demonstrar reconciliação do acesso. Testar transições, atraso, duplicação e reversão em sandbox do provedor. O blueprint não declara PAYMENT_WEBHOOK_SECRET e a rota devolve 503 na ausência do segredo.

**B4 · Alto · Confidencialidade e governança.** As duas lojas testadas não cobrem a matriz de perfis e suporte, troca de aparelho, expurgo distribuído ou restauração seletiva. Risco de exposição e retenção indevida ainda sem avaliação completa. Nenhum vazamento foi demonstrado.

**B5 · Crítico · Integridade de caixa.** Falta provar que duas estações convergem para um único fechamento e um único lançamento financeiro após interrupção, conflito e retry. A tela local e o pull inicial não verificam essa propriedade.

**B6 · Alto · Implantação e continuidade.** O módulo de backup lê a chave na importação, antes da atribuição no corpo do teste. `.github/workflows/quality.yml` não define chave de teste. Há risco reproduzível de CI vermelho em ambiente limpo. Deploy Pages é manual e separado. Render desativa autoDeploy e inclui db:deploy no build da API. Não há evidência de bloqueio por qualidade, armazenamento externo durável, alertas testados ou reversão compatível com a migração.

## 10. Bloqueadores de lançamento

Para qualquer operação real, fechar B1, B2, B4, B5 e B6 no escopo ofertado. B3 impede cobrança automática. Para piloto exclusivamente manual, demonstrar que o caminho automático está desligado e validar a conciliação manual. Essa restrição não resolve os demais bloqueadores. Não há evidência suficiente para CONDITIONAL GO hoje.

## 11. Pendências não críticas

Reduzir o bundle, separar responsabilidades de server/index.ts, consolidar documentos históricos, ampliar testes de acessibilidade e navegadores, detalhar métricas comerciais e planejar exportação contábil. Priorizar recursos futuros somente após validar operação e margem.

## 12. Plano de correção e critérios de aceite

Ordem sugerida e responsáveis por função. Cada aceite deve registrar versão, ambiente, data, dados fictícios, resultado esperado e observado e evidência sem segredos.

| Ordem | Responsável | Entrega verificável |
|---|---|---|
| 1 · B1 | Backend e infraestrutura | Versionar formatos, validar por tipo, impedir sucesso sintético em operação, armazenar cópia externa cifrada. Restaurar central e duas lojas em destinos vazios, conferir contagens, totais, chaves, isolamento e medir perda máxima de dados e tempo de recuperação contra metas aprovadas |
| 2 · B2 | Frontend e API | Separar pedido básico de ação da cozinha, definir contrato de equipe e confirmação individual. Em cada plano abrir mesa, vender, sincronizar e reler de outro aparelho. Nenhum item descartado sem persistência ou recusa explícita |
| 3 · B5 | QA e backend | Simular queda entre gravações, perda de resposta, reenvio, concorrência e cancelamento. Comparar pedidos, pagamentos, ledger e histórico após reinício e reconexão. Zero duplicação, perda ou divergência |
| 4 · B4 | Segurança, operação e responsável jurídico | Aprovar matriz por loja e perfil, validar convite, MFA, revogação e suporte auditado. Ensaiar exclusão, retenção e incidente. Formalizar termos, privacidade e canal de atendimento |
| 5 · B3 | Financeiro e backend | Conciliar cobrança manual, vencimento, suspensão e reativação. Para automação, homologar provedor e testar pendente → confirmado → reembolsado, duplicatas e eventos fora de ordem, com acesso e saldo corretos |
| 6 · B6 | Infraestrutura e QA | Fixar revisão reproduzível, chave exclusiva de teste antes da importação, CI limpo e obrigatório. Validar deploy, migração, rollback, alertas, atualização PWA e carga mista sustentada em staging equivalente com limites aprovados |
| 7 · Reavaliação | Produto e operação | Registrar custo por loja, suporte, contingência manual, limites de piloto e critérios de parada. Repetir a matriz no candidato exato e assinar nova decisão |

## 13. Decisão de lançamento

Em 13/12/2026, as leituras públicas confirmaram disponibilidade pontual. Sem prova de que o candidato corrigido foi implantado e recuperado no destino autorizado, permanece **NO-GO**.

Revisão após as duas rodadas de correção local mantém **NO-GO**. Os critérios de saída pendentes estão consolidados no início da seção 1. Homologação do gateway só é necessária para o escopo de cobrança automática. Para piloto manual, confirmar provedores desligados no ambiente final e validar o procedimento de conciliação.

**NO-GO — lançamento não recomendado até a correção dos bloqueadores.** Manter demonstrações com dados fictícios. Após os aceites aplicáveis, reavaliar um piloto acompanhado de até três estabelecimentos por 30 dias, conforme proposta comercial. Interromper diante de divergência financeira, acesso indevido, perda de pedidos ou falha de recuperação. A aprovação futura depende de nova evidência.

## Atualização 2026-12-27

- 153 testes verdes, build ok, CI verde até PR #5; branch `feat/brubar-local-2026-12-27` com o trabalho posterior, sem merge.
- Bloqueios de lançamento: deploy de produção, fotos persistentes, backup externo/restauração, privacidade/termos, teste ao vivo de reset e Pix.
