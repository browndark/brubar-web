# Segurança do Brubar

Este documento registra controles técnicos atuais e limitações conhecidas.

## Controles implementados

- Senhas de contas de estabelecimento e funcionários CRM usam scrypt.
- Tokens têm assinatura HMAC, expiração e identificador de sessão.
- Sessões podem ser revogadas server-side.
- Login, MFA e rotas públicas sensíveis possuem rate limiting persistente.
- Sessões web usam cookies HttpOnly, SameSite=Lax e Secure em produção.
- Mutations autenticadas por cookie exigem token CSRF.
- CORS é limitado pela variável `WEB_ORIGIN`.
- Respostas incluem CSP, nosniff, frame-ancestors, Referrer Policy e Permissions Policy.
- URLs internas de PostgreSQL são criptografadas com AES-256-GCM.
- Rotas de tenant dependem do token autenticado e não confiam em IDs escolhidos pelo cliente.
- Webhooks financeiros exigem assinatura HMAC.
- Operações críticas mantêm registro de auditoria.
- Códigos de recuperação MFA são de uso único e armazenados somente por hash.
- A preparação do staging separa bancos sem alterar a arquitetura produtiva.

## MFA mestre

O perfil mestre pode configurar TOTP. O segredo MFA é criptografado no banco central.
Cada login exige senha e código de 6 dígitos após a configuração.
O desafio MFA expira em cinco minutos.

## Variáveis privadas

- `AUTH_TOKEN_SECRET`
- `TENANT_DB_ENCRYPTION_KEY`
- `CRM_ADMIN_PASSWORD`
- `PAYMENT_WEBHOOK_SECRET`
- `SHARED_POSTGRES_ADMIN_URL`

Esses valores nunca devem ser colocados no frontend ou no repositório.

## Limitações

- MFA é necessário para a conta mestre, mas não substitui MFA físico.
- Um teste de penetração externo ainda deve ser realizado por profissional autorizado.
- Limites persistentes dependem da disponibilidade do banco central.
- A conformidade LGPD exige validação jurídica e procedimentos organizacionais.
