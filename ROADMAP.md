# Roadmap de implementação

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
- Histórico retido por 20 dias.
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
