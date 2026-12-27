# Changelog

## 2026-12-27

### CRM e equipe
- Idioma do cliente (Português Brasil/English) escolhido na criação da conta, salvo na conta e aplicado ao entrar.
- Funcionários por cargo no mesmo CRM: suporte (tickets), vendedor (funil, minhas vendas, gráficos), operação e mestre. Login de funcionário só com senha; MFA exclusivo do mestre.
- Vendas da equipe para o mestre: ranking, receita, tendência de 30 dias.
- Funil de leads com tarefas de follow-up; vendedor vê só os próprios leads.
- Sessão expirada volta limpa para o login, sem flood de 401.

### O Doutor
- Inteligência exclusiva do mestre no CRM: diagnóstico de logs, vigilância de uso indevido, tickets com resposta preparada, teste da API, memória aprovada pelo dono.
- Conversas salvas dentro do chat por título clicável, sem aba de histórico.
- Responde do estado real do sistema, com recência do problema; pesquisa só fatos do mundo e devolve conclusão.
- Baterias de diálogo acima de 11 mil interações.

### Premium completo
- Relatórios avançados, cupons do cliente, fidelidade (1 pt/R$1, 100 pts = R$5) e estoque com ficha técnica.
- WhatsApp adiado para a versão 2.0.

## 2026-12-26
- Backups no CRM, saúde do cliente, filtros de logs, editor de planos amigável.
- Reset de senha com temporária aleatória mostrada uma vez.
- Logs no servidor/CRM com retenção de 7 dias.

## 2026-12-12

### Segurança

- Cookies HttpOnly, SameSite e Secure em produção.
- CSRF em mutações autenticadas por cookie.
- Revogação persistente de sessões.
- Rate limiting persistente.
- MFA TOTP mestre com códigos de recuperação.
- Headers de segurança e CORS restrito.
- Pentest local automatizado.

### SaaS

- Catálogo configurável Essencial, Pro e Premium.
- Entitlements validados no back-end.
- Minha assinatura.
- Upgrade e downgrade.
- Cupons, descontos e histórico financeiro.
- MRR, ARR, churn, ticket médio e receita por plano.

### Operação

- Onboarding persistido em etapas.
- Provisionamento dedicado atual.
- Preparação de staging com banco separado por tenant.
- Ledger financeiro com idempotência.
- Webhook HMAC preparado.
- Fila offline com retry e cursor.
- Indicador de operações pendentes.
- Histórico protegido sem operação abrupta.
- Índices SQL de baixo custo.
- Reenvio de pedido público protegido por requestId e upsert.

### Testes

- 57 testes após última suíte operacional.
- Typecheck, lint e build validados.
- Pentest local com 8 verificações aprovadas.

### Pendente

- Política LGPD publicada após revisão jurídica.
- Pentest externo.
- Provider real de pagamento.
- Backups individuais testados.
- Integrações WhatsApp, fidelidade, estoque e IA.
