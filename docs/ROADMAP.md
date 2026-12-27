# Roadmap de implementação

> **Histórico sujeito a revisão:** as fases abaixo registram atividades anteriores, não aprovação de produção. Em particular, planos, permissões, retenção e recuperação têm limitações e testes pendentes; o prazo operacional padrão atual é 90 dias, não 20. Para o estado e bloqueios atuais, prevalecem [QA_REPORT.md](QA_REPORT.md), [DEPLOYMENT.md](DEPLOYMENT.md) e o catálogo efetivamente configurado no CRM.

## Fase 1 - Auditoria, segurança e correção crítica

Status: concluída no ambiente local.

- Autenticação administrativa e de tenants.
- Cookies HttpOnly, SameSite e Secure em produção.
- CSRF em mutações autenticadas por cookie.
- Revogação persistente de sessões.
- Rate limiting persistente no banco central.
- MFA TOTP e códigos de recuperação para o perfil mestre.
- Headers de segurança e CORS restrito.
- Pentest local automatizado.
- Revisão de LGPD preparada, sem publicação definitiva.

Pendente: revisão jurídica, MFA em todos os perfis administrativos e pentest externo autorizado.

## Fase 2 - Planos, assinaturas e entitlements

Status: concluída.

- Catálogo Essencial, Pro e Premium persistido no CRM.
- Preços, limites e features configuráveis.
- Validação back-end de funcionalidades e limite de usuários.
- Controle visual no estabelecimento.
- Modal para solicitação de upgrade.
- Solicitações de upgrade e downgrade.
- Recursos futuros identificados como indisponíveis.

Pendente: execução de checkout automático e integração de módulos Premium futuros.

## Fase 3 - CRM administrativo e indicadores

Status: concluída.

- Cadastro e gestão de estabelecimentos.
- Responsáveis, equipe e permissões.
- Assinaturas, trial, vencimento e suspensão.
- Pagamentos manuais e histórico.
- Descontos e cupons comerciais.
- Auditoria administrativa.
- Monitoramento de bancos e situação comercial.
- MRR, ARR, ticket médio, inadimplência, trial, churn, novos clientes e receita por plano.

Pendente: evolução de relatórios, exportação e integração contábil.

## Fase 4 - Onboarding e provisionamento

Status: concluída no fluxo principal; staging compartilhado preparado.

- Cadastro do cliente.
- Plano e período de teste.
- Convite único com validade de 24 horas.
- Definição de senha.
- Estados persistidos de onboarding.
- Provisionamento dedicado e preparação de bancos separados em staging.
- Tratamento de falha e repetição idempotente.

Pendente: provisionamento automatizado de recurso físico em produção.

## Fase 5 - Pagamentos

Status: arquitetura preparada; cobrança manual ativa.

- Ledger central com status e provedor.
- PIX, cartão, transferência e registro manual.
- Cobrança recorrente preparada.
- Webhook autenticado por HMAC.
- Idempotência de pagamento e webhook.
- Renovação e marcação de inadimplência.
- Upgrade, downgrade e prorrata no modelo.

Pendente: provider real Asaas/Mercado Pago e credenciais de sandbox.

## Fase 6 - Sincronização, backups e confiabilidade

Status: em evolução concluída tecnicamente no nível atual.

- IndexedDB/Dexie.
- Fila persistida com UUID.
- Retry com backoff.
- Cursor por timestamp e ID.
- Conflito local evitado no pull.
- Retenção operacional configurável, com padrão de 90 dias e limitações descritas em [RETENTION_POLICY.md](RETENTION_POLICY.md).
- Índices SQL de baixo custo.
- Migrations não destrutivas aplicadas localmente.

Pendente: backups individuais testados, restore periódico e observabilidade distribuída.

## Fase 7 - Demonstração e lançamento

Status: preparação técnica disponível.

- Ambiente local iniciado por scripts npm.
- Conta QA existente no ambiente local.
- Página de privacidade técnica.
- Pentest local automatizado.
- Checklist para pentest externo.
- Build de produção validado.

Pendente: revisão jurídica, staging externo, smoke test comercial, aprovação de deploy e publicação em produção.

---

# Proposta de evolução 1.5, 2.0 e 3.0

**Planejamento, não implementação.** Elaborado em 12/12/2026; sem datas, contratação, alteração de preços ou promessa de recursos. Todas as iniciativas abaixo continuam futuras/indisponíveis até serem construídas, testadas e aprovadas. A priorização considera hipóteses de retenção e aumento de ticket médio a validar com os primeiros estabelecimentos; não há resultados comerciais comprovados.

## Condições anteriores

Antes de qualquer lançamento com dados reais: aprovar segurança e privacidade, demonstrar isolamento multi-tenant, testar backup/restauração, monitoramento, limites e custo, validar estados de assinatura e direitos no backend, resolver falhas críticas do [QA_REPORT.md](QA_REPORT.md) e obter autorização do fundador. O [staging local](LOCAL_STAGING.md) e a [demo](DEMO.md) são úteis para pesquisa, mas não comprovam operação em produção nem sincronização de pedidos entre dispositivos da demo.

## Critérios de custo e prioridade

- **Esforço:** faixas preliminares em horas de engenharia, supondo um desenvolvedor familiarizado com React/Fastify/Prisma, dados sintéticos e testes básicos. São estimativas de ordem de grandeza, não orçamento nem calendário; adicionar 25–50% para QA, implantação e documentação e orçar separadamente jurídico, design, segurança, homologação e suporte. Sobreposições de dependências podem reduzir ou aumentar o total; não somar como preço fechado. Custo de equipe = horas × taxa efetiva a definir.
- **Custo operacional:** incremental em relação à infraestrutura-base, conforme [DEPLOYMENT.md](DEPLOYMENT.md); `US$ 0` refere-se somente a protótipo local com recursos já disponíveis, sem incluir energia, mão de obra ou produção. Serviços, franquias, cotações e câmbio variam. Para cada contratação futura, confirmar preço unitário, volume, retenção, impostos, segurança e teto **antes** da aprovação. Onde não há fornecedor ou consumo definido, o custo não é estimável com precisão; a fórmula e cenário são hipóteses, não tarifa contratada.
- **Prioridade:** P1 = primeira investigação/entrega após pré-requisitos, com hipótese forte de retenção ou adoção; P2 = validar demanda e margem; P3 = adiar até haver capacidade financeira e evidência. Complexidade considera concorrência, segurança e operação, não somente tamanho da interface.

Para comparação financeira, usando **hipótese ilustrativa de R$ 100/h** de engenharia, sem afirmar preço de mercado ou tarifa do fundador:

| Iniciativa | Engenharia estimada | Custo de engenharia ilustrativo |
| --- | ---: | ---: |
| Smart Setup | 80–160 h | R$ 8.000–16.000 |
| Copilot | 160–320 h | R$ 16.000–32.000 |
| Split | 100–180 h | R$ 10.000–18.000 |
| Connect | 240–480 h | R$ 24.000–48.000 |
| Club | 140–240 h | R$ 14.000–24.000 |
| WhatsApp | 120–220 h | R$ 12.000–22.000 |
| Estoque avançado | 180–320 h | R$ 18.000–32.000 |
| Instalador Windows | 100–180 h | R$ 10.000–18.000 |
| Aplicativos Android/iOS | 240–480 h | R$ 24.000–48.000 |

Esses valores excluem os 25–50% adicionais de QA/implantação/documentação, especialistas, operação e infraestrutura; não são desembolso aprovado. Se o fundador executar o trabalho, o desembolso pode ser zero, mas permanece o custo de oportunidade. Custos recorrentes e hipóteses de volume estão em cada iniciativa.

| Marco proposto | Ordem | Hipótese de valor | Condição para avançar |
| --- | --- | --- | --- |
| **1.5** | P1: Split; Smart Setup assistido; investigação de Connect | Menos atrito para fechar contas e cadastrar cardápio, melhor adoção e retenção | Beta seguro e dados dos pilotos sustentarem as hipóteses; protótipos locais sem custo externo |
| **2.0** | P1/P2: Connect limitado; estoque básico-avançado; Club e WhatsApp pilotos | Continuidade operacional e motivos para retornar; serviços de maior valor podem elevar ticket | Conflitos e isolamento demonstrados; consentimento, custo por uso e disposição a pagar validados |
| **3.0** | P2/P3: Copilot; expansão de Club/estoque; instalador e apps quando necessário | Melhor decisão gerencial e distribuição em canais adicionais | Receita e suporte sustentarem processamento, plataformas e manutenção; validar preço e uso |

Os marcos não implicam que todos os recursos serão incluídos nos planos existentes; definir pacote, preço, limites e migração de assinaturas somente após pesquisa e aprovação. Incluir uma funcionalidade de 2.0 antes de uma de 1.5 pode ser adequado se os pilotos demonstrarem maior impacto.

## 1. Brubar! Smart Setup: cardápio por fotografia

- **Problema e valor:** digitar cardápio é demorado; importação assistida pode reduzir tempo de implantação e aumentar ativação. **Prioridade:** P1, 1.5 assistida; hipótese de adoção, não garantia de precisão.
- **Complexidade:** alta; estimativa **80–160 h** para captura/upload, OCR, revisão e importação em lote, sem treinamento de modelo próprio. Dependências: catálogo e categorias existentes, regras de preço, autorização, segurança de arquivos e operação em português; avaliar OCR local aberto antes de serviços externos.
- **Custo:** protótipo local com imagens sintéticas e ferramentas abertas: US$ 0 de fornecedor, fora horas/hardware. Produção estimada por `fotos/mês × preço OCR por foto + armazenamento GB-mês + processamento/transferência`; cenário de planejamento: 3 fotos × 10 estabelecimentos = 30 fotos por mês. Tarifa e provedor não definidos; custo monetário adicional **a cotar**.
- **Segurança e infraestrutura:** imagem pode conter dados pessoais, código malicioso ou material protegido; exigir autorização, limitar MIME/tamanho/páginas, validar conteúdo, isolar processamento, definir retenção e exclusão, não registrar imagens em logs. Mais CPU/memória, fila e armazenamento; testes de pico e direitos de terceiros necessários.
- **Aceitação:** em conjunto de teste previamente rotulado, mostrar cada nome, categoria e preço extraído com destaque para incertezas; permitir correção e aprovação humana antes de salvar; rejeitar arquivos inválidos/grandes; repetir importação sem duplicar; demonstrar isolamento por tenant e exclusão conforme política. Definir limiares de precisão e tempo com pilotos antes da liberação.

## 2. Brubar! Copilot: assistente inteligente de gestão

- **Problema e valor:** transformar registros em respostas compreensíveis para apoiar gestão; potencial de retenção e pacote superior, sujeito a validação. **Prioridade:** P3, 3.0; antes, testar perguntas e respostas manuais sem IA paga.
- **Complexidade:** muito alta; **160–320 h** para consultas controladas, explicação, revisão e segurança, sem incluir treinamento de modelo. Depende de métricas financeiras reconciliadas, permissões efetivas, dados de qualidade, isolamento, consentimentos/bases adequadas e monitoramento.
- **Custo:** protótipo sem chamadas externas: US$ 0 de fornecedor, com horas e hardware próprios. Cenário: 10 estabelecimentos × 50 perguntas/mês; `tokens de entrada × tarifa de entrada + tokens de saída × tarifa de saída + processamento/armazenamento`. Modelo e preços não escolhidos: custo de produção **a cotar**, sujeito a limite por estabelecimento e aprovação.
- **Segurança e infraestrutura:** risco de alucinação, aconselhamento incorreto, prompt injection, vazamento entre tenants e envio de dados a terceiros. Minimizar dados, avaliar LGPD e transferência internacional, restringir consultas/ferramentas, registrar apenas metadados necessários, manter aprovação humana para qualquer ação. Aumenta CPU ou chamadas externas, latência e observabilidade.
- **Aceitação:** acesso apenas a dados autorizados do tenant; respostas financeiras reproduzíveis com período e fonte; informar ausência de dados e incerteza; nenhuma alteração ou ação financeira automática; testes de injeção, vazamento, custo máximo e auditoria passam antes do piloto.

## 3. Brubar! Split: divisão individual de contas

- **Problema e valor:** evitar cálculo manual entre pessoas e divergências no fechamento; pode aumentar retenção pela frequência de uso, sem presumir aumento de vendas. **Prioridade:** P1, 1.5.
- **Complexidade:** alta; **100–180 h** para divisão igual e por itens, incluindo taxa, desconto, centavos e pagamentos parciais. Depende de comandas, ledger confiável, sincronização idempotente, concorrência e regras fiscais/contratuais validadas.
- **Custo:** protótipo e testes locais: US$ 0 de fornecedor, além de horas. Operação: `armazenamento de parcelas + eventos × custo de banco/rede`; cenário inicial de 10 estabelecimentos × 20 divisões/dia × 30 dias = 6.000 divisões/mês. Preço incremental de infraestrutura **a medir**, sem supor que uma divisão processe pagamento real.
- **Segurança e infraestrutura:** duplicidade, arredondamento, corrida entre caixas, fraude e inconsistência financeira; usar autorização por tenant, transação, chave idempotente e trilha de auditoria. Mais linhas e operações no banco, com testes offline e reconciliação.
- **Aceitação:** soma exata das partes igual ao total original em centavos, inclusive descontos/taxas e sobras; permitir revisão antes do fechamento; pagamentos parciais e reenvios não duplicam baixas; concorrência não excede saldo; operação mantém histórico sem apagar transações.

## 4. Brubar! Connect: comunicação local sem internet

- **Problema e valor:** manter atendimento entre dispositivos na mesma rede durante queda de internet; potencial de retenção em operações vulneráveis. **Prioridade:** P1 para investigação em 1.5; entrega limitada proposta em 2.0, somente se tecnicamente viável.
- **Complexidade:** muito alta; **240–480 h** para descoberta, pareamento, comunicação local, conflitos e sincronização, excluindo hardware dedicado. A fila IndexedDB atual é local ao dispositivo e sincroniza com servidor; ela **não** fornece comunicação local entre dispositivos. Depende de idempotência, identidade por dispositivo, regras de conflito, recuperação, rede local e investigação das restrições de PWA, HTTPS, mDNS/WebRTC e iOS.
- **Custo:** pesquisa local com dois dispositivos e rede já existentes: US$ 0 de fornecedor; cenários reais podem exigir hardware/hospedagem local e implantação, **a cotar**. Não presumir que WebRTC funcione sem sinalização ou servidores STUN/TURN: `dispositivos + suporte + horas/GB de relay` quando necessário.
- **Segurança e infraestrutura:** rede hostil, impersonação, perda de líder e divergência de pedidos. Pareamento explícito, autenticação por dispositivo, criptografia em trânsito, expiração/revogação, proteção contra replay e limites são obrigatórios. Requer armazenamento local adicional, descoberta e possível relay; rede interna não é fronteira de confiança.
- **Aceitação:** dois dispositivos autorizados no mesmo tenant trocam pedidos durante desconexão da internet em plataformas suportadas; dispositivo não pareado ou de outro tenant não acessa; falha de um nó é visível; reconexão reconcilia mudanças sem perda/duplicação e preserva pagamentos; testar simultaneidade e restauração. Resultados e plataformas não testadas ficam claramente sinalizados.

## 5. Brubar! Club: fidelidade e recompensas

- **Problema e valor:** incentivar retorno e consumo recorrente; potencial de retenção e ticket médio, sujeito a medição e regras comerciais aprovadas. **Prioridade:** P2, 2.0.
- **Complexidade:** alta; **140–240 h** para cadastro mínimo, regras, pontos, resgate e auditoria. Depende de fechamento de vendas confiável, identidade, políticas de privacidade/consentimento quando aplicável, atendimento aos titulares, anti-fraude e condições de campanha.
- **Custo:** protótipo local fictício: US$ 0 de fornecedor. Cenário: 10 estabelecimentos × 300 membros × 4 lançamentos/mês = 12.000 eventos/mês; `eventos e saldos × custo de banco/backups + comunicações opcionais × tarifa`. Recompensas custam ao estabelecimento e devem ser calculadas separadamente; valores **a cotar**.
- **Segurança e infraestrutura:** exposição de contatos, fraude por resgate/replay, menores de idade e perfilamento; minimizar dados, isolar tenant, controlar permissões, expiração e auditoria, avaliar base legal e requisitos de crianças. Crescimento de banco, backups e solicitações de titulares.
- **Aceitação:** creditar somente venda elegível; reenvio não duplica pontos; resgate concorrente não gera saldo negativo; cancelamento segue regra aprovada e auditável; titular pode exercer direitos aplicáveis; relatório diferencia saldo, resgate e expiração.

## 6. Integração oficial com WhatsApp

- **Problema e valor:** facilitar comunicação autorizada sobre pedidos ou relacionamento; pode reforçar retenção, mas utilidade depende da aceitação dos clientes. **Prioridade:** P2, piloto restrito após fundamentos de privacidade na 2.0.
- **Complexidade:** alta; **120–220 h** para integração oficial, cadastro de contas, modelos e webhooks, sem automação não oficial. Depende de conta comercial/identidade verificadas, opt-in adequado, templates aprovados, webhook autenticado, entrega idempotente, suporte e política de dados.
- **Custo:** protótipo sem envio, com payloads fictícios: US$ 0 de fornecedor. Cenário: 10 estabelecimentos × 500 mensagens entregues/mês = 5.000; `mensagens cobradas por categoria e mercado × tarifa Meta + tarifa do provedor, se houver + infraestrutura`. A Meta informa cobrança por mensagem entregue, com categorias, janelas e franquias específicas; conferir tabela brasileira e condições atuais. Valor **a cotar**, com limites e aprovação; não cadastrar cartão agora.
- **Segurança e infraestrutura:** spam, envio sem autorização, exposição de telefone, webhook falso, vazamento de tokens, envio a tenant errado e falha do provedor. Opt-in/opt-out auditáveis, segregação de credenciais, validação de assinatura, limites e política de retenção; aumenta tráfego, filas e suporte.
- **Aceitação:** nenhuma mensagem sem autorização aplicável; modelo aprovado e categoria correta; webhook inválido rejeitado; repetição não duplica envio; falhas e opt-out respeitados; custo monitorado e limitado por tenant; teste com números e contas de homologação.

## 7. Controle avançado de estoque

- **Problema e valor:** reduzir falta de itens e apoiar compras/margem, potencialmente aumentando retenção e valor do plano. **Prioridade:** P1/P2 em 2.0, após validar necessidade e integridade de vendas.
- **Complexidade:** muito alta; **180–320 h** para movimentações, unidades, ficha técnica, baixa, estorno e inventário. Depende de produtos, pedidos e cancelamentos confiáveis, regras de unidade e conversão, auditoria, papéis e reconciliação offline.
- **Custo:** protótipo com dados sintéticos local: US$ 0 de fornecedor. Cenário: 10 estabelecimentos × 200 vendas/dia × 3 movimentações × 30 dias = 180.000 movimentos/mês; `movimentos × armazenamento/retenção + processamento + backups`. Capacidade e custo incremental **a medir**, sem afirmar margem ou economia.
- **Segurança e infraestrutura:** baixa duplicada, estoque negativo, ajuste não autorizado e conflito offline; razão de movimentações imutável, idempotência, autorização, conciliação e alertas. Banco e backups crescem com movimento e retenção.
- **Aceitação:** venda, cancelamento e correção geram lançamentos rastreáveis e idempotentes; contagem física mantém histórico; concorrência/offline não perde movimentação; acesso entre tenants negado; limites de unidades e estoque negativo seguem política aprovada.

## 8. Instalador Windows: Electron ou Tauri

- **Problema e valor:** instalação e integração com dispositivos podem facilitar uso recorrente; avaliar primeiro se a PWA já atende. **Prioridade:** P3, 3.0, se pilotos identificarem necessidade concreta.
- **Complexidade:** alta; **100–180 h** para empacotamento, instalação, atualização e recuperação, excluindo drivers e impressão fiscal. Dependências: distribuição confiável, pipeline, política de atualização, compatibilidade Windows e escolha técnica. Tauri pode reduzir tamanho via WebView do sistema, mas adiciona Rust/WebView2; Electron inclui Chromium/Node e pode aproveitar conhecimento JavaScript, com binário maior. Escolha só após protótipo comparativo.
- **Custo:** ferramentas abertas e build local: US$ 0 de licença de framework nas condições usuais; horas, testes, armazenamento, distribuição e assinatura de código **a cotar**. Cenário: 100 instalações e uma atualização/mês; `GB distribuídos × tarifa de tráfego + certificado/ano + suporte`. Não contratar certificado nesta etapa.
- **Segurança e infraestrutura:** atualizações maliciosas, privilégios excessivos, credenciais locais e componentes desatualizados. Isolar processos, mínimo privilégio, CSP, autenticar atualizações e prever revogação/rollback; exige distribuição e testes de versões Windows.
- **Aceitação:** instalar, atualizar e desinstalar sem apagar dados não autorizados; operar offline conforme política existente; restaurar após atualização interrompida; pacotes verificados; sem Node exposto ao conteúdo não confiável; passar varreduras e matriz de versões.

## 9. Aplicativos Android e iOS

- **Problema e valor:** distribuição e recursos móveis específicos podem melhorar adoção; hipótese a comparar com a PWA, já disponível no projeto. **Prioridade:** P3, 3.0; prototipar apenas após prova de necessidade, sem assumir desenvolvimento de duas bases nativas.
- **Complexidade:** muito alta; **240–480 h** para primeira versão compartilhada ou wrappers, incluindo testes básicos em ambas as plataformas; trabalho nativo específico, lojas e homologação podem aumentar muito. Depende de dispositivos reais, acessibilidade, sessão segura, políticas das lojas, notificações apenas quando justificadas e sincronização confiável.
- **Custo:** protótipo local: US$ 0 de licença, se hardware já disponível; Mac e dispositivos reais podem ter custo não estimado. Apple informa **US$ 99/ano** para o Apple Developer Program, sujeito a região/impostos; Google Play exige taxa de inscrição, confirmar valor e requisitos na contratação. Cenário: duas plataformas, 100 instalações e atualizações mensais; `contas/ano + dispositivos e testes + CI/distribuição + tráfego`. Não abrir contas ou pagar taxas agora.
- **Segurança e infraestrutura:** armazenamento inseguro, dispositivos perdidos, permissões excessivas, notificações sensíveis, versões antigas e dependência de aprovação de loja. Usar armazenamento seguro, revogação, menor privilégio e política de atualização; mais testes, suporte, distribuição e monitoramento.
- **Aceitação:** instalar e atualizar em Android/iOS suportados; login/MFA, operações e reconexão testados em aparelhos reais; revogação e perda do aparelho tratadas; dados entre tenants isolados; acessibilidade e requisitos de loja verificados; nenhuma cobrança ou permissão inesperada.

## Decisões comerciais e medição

1. Entrevistar os três pilotos previstos em [COMMERCIAL.md](../COMMERCIAL.md), com demonstração fictícia até os requisitos de produção serem aprovados. Medir tarefas e disposição a pagar sem induzir respostas ou divulgar depoimentos sem autorização.
2. Para Split, medir tempo de fechamento e erros reconciliados; para Smart Setup, minutos de cadastro e correções por foto; para Connect, pedidos preservados em teste controlado de queda; para Club, retorno por coorte e custo de recompensa. Comparar linha de base, período, amostra e dados ausentes.
3. Antes de construir cada item, aprovar protótipo, limites, custo total por estabelecimento, suporte, risco LGPD e compatibilidade com planos; interromper ou reordenar se o piloto não demonstrar valor. Não ativar flags `FUTURE`/`DISABLED` para fins de marketing.

## Referências

- [Preços e regras oficiais da plataforma WhatsApp](https://developers.facebook.com/docs/whatsapp/pricing/), sujeitos a mercado, categoria e alterações.
- [Apple Developer Program](https://developer.apple.com/programs/) e [Google Play Console](https://support.google.com/googleplay/android-developer/answer/6112435).
- [Electron](https://www.electronjs.org/docs/latest) e [Tauri](https://v2.tauri.app/); revisar licenças de dependências, políticas de distribuição e segurança na decisão.

## Atualização 2026-12-27

- Feito: Premium completo (relatórios, cupons, fidelidade, estoque), funcionários por cargo, vendas da equipe, funil de leads, O Doutor, idioma do cliente.
- Próximo: produção gratuita em janeiro, fotos persistentes, backup externo, cobrança recorrente, health score/churn, metas/comissão de vendedor.
- WhatsApp na versão 2.0.
