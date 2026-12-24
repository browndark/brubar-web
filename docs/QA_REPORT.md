# Relatório de QA do Brubar!

Data da execução local: 12/12/2026. **Resultado geral: NÃO APROVADO para produção**, pois faltam cobertura completa dos fluxos críticos, testes remotos e recuperação comprovada. Há staging local com PostgreSQL e evidências limitadas em [LOCAL_STAGING.md](LOCAL_STAGING.md). As minutas legais continuam sujeitas a revisão e aprovação.

## Evidências executadas

| Verificação | Evidência | Limites |
| --- | --- | --- |
| `npm run lint` | Passou localmente. | Não prova ausência de defeitos. |
| `npm run typecheck` | Passou localmente. | Não testa comportamento em execução. |
| `npm test` | 91 testes em 17 arquivos passaram localmente. Inclui Vitest, Dexie com `fake-indexeddb`, rede simulada, backup sintético e vetor TOTP do RFC 6238. | IndexedDB emulado, não PostgreSQL nem serviços reais. |
| `npm run test:e2e` | 6 cenários Chromium passaram, incluindo convite, login/MFA inválido, QR, operação local e demo em desktop/celular. | API simulada; operação local usa sessão e estabelecimento sintéticos preexistentes. Teste adicional em staging local usa API e PostgreSQL reais. |
| `npm run build` | Passou; aviso de chunk acima de 500 kB. | Não prova implantação nem funcionamento em produção. |
| Carga de 10, 50, 100 usuários | Executada localmente, com leitura fictícia e medições em [LOCAL_STAGING.md](LOCAL_STAGING.md). | **Não executada em staging remoto.** Ensaio local curto não representa produção. Não usar produção. |
| Pipeline GitHub | Workflow `quality.yml` configurado para push, PR e execução manual. | Não foi enviado nem executado no GitHub nesta revisão; a publicação tem workflow separado e não está condicionada a este job. |

## Matriz de cobertura

| Fluxo | Evidência atual | Lacuna impeditiva |
| --- | --- | --- |
| Login e MFA | Chromium exercita credenciais inválidas com API simulada; staging local verifica login e MFA reais com PostgreSQL; TOTP usa vetor RFC. | Expiração, revogação, recuperação, concorrência e execução em staging remoto. |
| Cadastro de estabelecimentos | Nenhum teste automatizado de cadastro real nesta execução. | Criar e validar estabelecimento, permissões e rollback em banco isolado. |
| Convites | Navegador valida senha, confirmação e envio de token à API simulada. | Emissão, prazo, uso único e concorrência no servidor. |
| Isolamento multi-tenant | Dexie local e staging PostgreSQL verificam produtos por tenant, sync e recusa de leitura direta A→B. | Cobertura completa de tentativas cruzadas por todos os endpoints, tokens e permissões; o piloto de conexões não prova isolamento. |
| Produtos e mesas | Navegador cria produto e mesa no IndexedDB. | Validação e persistência no backend, concorrência e propagação entre dispositivos. |
| Pedidos QR | Navegador usa API simulada; staging local cria e consulta pedido real e confirma preço e recusa ao consultar pelo outro tenant. | Idempotência, erros, autorização e concorrência no servidor. |
| Cozinha | Navegador avança pedido criado localmente; testes unitários de visibilidade. | Alterações remotas, concorrência e direitos por plano no backend. |
| Finalização de comandas | Navegador registra PIX local, confere valor e fila pendente. | Persistência real, duplicidade, troco, concorrência e recuperação. |
| Relatórios financeiros | Testes de cálculo e histórico; navegador verifica venda local no histórico. | Conferência com banco, ledger, descontos, exportação e múltiplos períodos contra dados independentes. |
| Planos e assinaturas | Testes do catálogo e funções locais. | Rotas reais de mudança, aprovação, inadimplência, renovação, suspensão, cancelamento e efeitos em dados. Alguns testes usam regras duplicadas ou funções não conectadas ao servidor. |
| Backup e restauração | Backup sintético cifrado, detecção de adulteração e restauração em diretório de teste. | Dump PostgreSQL real, restauração em banco descartável, integridade, isolamento, RPO/RTO e procedimento de restauração. |
| Sincronização offline | Integração real do código cliente com Dexie emulado e rede simulada cobre offline, 503, nova tentativa e confirmação; navegador confere fila local. | API e PostgreSQL reais, duplicidade, conflitos, cursores, múltiplos dispositivos e recuperação de conexão. |

Testes que comparam constantes ou duplicam uma regra de produção sem chamá-la, como partes de `operational.test.ts`, **não são evidência** de autenticação ou isolamento do servidor. Não contar esses casos como E2E ou segurança validada.

## Defeitos e riscos

| Severidade | Situação | Evidência e impacto |
| --- | --- | --- |
| Alta | Corrigido localmente; pendente validação com servidor real | A tela de primeiro acesso não recebia o desafio MFA; o teste Chromium reproduziu timeout antes da correção e passou depois. O fluxo de sucesso com backend permanece não verificado. |
| Alta | Corrigido localmente; pendente validação com PostgreSQL | O ciclo de suspensão considerava `trialEndsAt` antigo **ou** `nextDueAt` antigo, permitindo suspensão prematura. O filtro agora prioriza o vencimento e usa o fim do teste somente quando não há vencimento; há teste unitário do filtro usado no servidor. |
| Alta | Falso positivo removido; isolamento real não verificado | O antigo piloto usava tabela temporária privada por sessão e podia aprovar conexões ao mesmo banco. O comando agora retorna `INCONCLUSIVE` mesmo com conexões bem-sucedidas; há teste com cliente simulado. Ainda faltam testes reais de acesso cruzado e permissões. |
| Alta | Aberto | Os testes de estado de assinatura chamam funções locais que não controlam todas as transições do servidor; não comprovam enforcement. |
| Alta | Aberto | A restauração real de PostgreSQL, as cópias e os tempos de recuperação não foram testados. |
| Média | Aberto | Relatórios, cancelamento e exclusão coordenada entre sincronização, dispositivos e backups não foram validados com dados persistidos reais. |

## Roteiro de carga pendente

O arquivo `scripts/staging-load.js` é um cenário **somente de leitura**, não teste completo de transações. Exige `k6`, token exclusivo de leitura, caminho aprovado e as variáveis `CONFIRM_STAGING_LOAD=yes`, `STAGING_ORIGIN`, `STAGING_EXPECTED_HOST`, `STAGING_READ_PATH` e `STAGING_BEARER_TOKEN`. Fornecer o token diretamente no ambiente seguro, sem registrar segredo em relatório ou comandos compartilhados. A verificação de nome de host é apenas um obstáculo contra execução acidental e **não comprova que o destino seja staging**. Conferir manualmente o ambiente e impedir acesso a produção.

Antes de executar, aprovar capacidade, janela, conjunto de dados sintéticos e critérios de interrupção com o responsável. Configurar observabilidade do processo/instância e do PostgreSQL, coletar linha de base e monitorar continuamente. Subir progressivamente 10, 50 e 100 usuários como no roteiro; interromper antes de avançar se houver degradação. O script possui limites provisórios de p95 abaixo de 2 s e erros/checks abaixo de 5%; precisam de aprovação conforme SLO e capacidade, não são garantia de aprovação.

Para cada patamar, registrar duração efetiva, usuários simultâneos, throughput, latência p50/p95/p99, taxa de erros HTTP e checks; capturar memória usada/limite da API e conexões ativas/ociosas e limite do banco na mesma janela, por métricas autorizadas do provedor ou consulta de leitura a `pg_stat_activity` com permissão apropriada. Registrar picos, coleta e relógio. O k6 não coleta automaticamente memória remota nem conexões do PostgreSQL. Se qualquer métrica estiver indisponível, marcar **não medida**, não inferir a partir do cliente. Executar cenários representativos separados de leitura e, apenas com autorização e dados descartáveis, de escrita; limpar dados de teste por procedimento aprovado.

## Critérios de aprovação propostos

- Pipeline remoto verde em PR e push, incluindo navegador; tornar os checks obrigatórios na proteção da branch e bloquear deploy até aprovação.
- Autenticação, MFA, cadastro, convite, isolamento, pagamentos, planos, QR, operação offline e sincronização aprovados contra serviços reais isolados, sem falhas críticas/altas abertas.
- Backup de PostgreSQL restaurado em ambiente descartável, integridade financeira e isolamento conferidos e RPO/RTO medidos contra metas aprovadas.
- Patamares 10/50/100 concluídos com latência, erros, memória e conexões medidos dentro dos limites aprovados; interrupção e causa documentadas quando não suportados.
- Dados e contas de teste identificados, sem afetar produção; privacidade e segurança revisadas antes do lançamento.