# Changelog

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
