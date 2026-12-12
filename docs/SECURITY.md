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

## Auditoria de 12/12/2026

### Resumo

- Vulnerabilidades críticas confirmadas: nenhuma.
- Vulnerabilidades altas corrigidas: 2.
- Vulnerabilidades moderadas corrigidas: 4 em ferramentas de build transitivas.
- Risco residual: deve haver pentest externo autorizado antes de venda nacional em escala.

### Achados corrigidos

| Gravidade | Achado | Correção |
|---|---|---|
| Alta | Conta administrativa e conta do tenant não exigiam MFA | MFA TOTP e códigos de recuperação adicionados para mestre, administradores CRM, suporte CRM e administradores de tenant. |
| Alta | Hash local podia permanecer em metadados de sessão do browser | O objeto persistido em localStorage agora contém apenas identidade não sensível; hash de senha não é exposto ao localStorage. |
| Alta | Repositório dependia de Prisma/configurações transitivas vulneráveis | Dependências atualizadas e overrides seguros aplicados; `npm audit` passou sem vulnerabilidades. |
| Moderada | Histórico financeiro podia ser apagado pela retenção | Pagamentos/pedidos não são apagados; dados pessoais são anonimizados e ledger financeiro preservado. |
| Moderada | Política de backup não possuía auditoria central | BackupRun, migração aditiva, criptografia, retenção e auditoria adicionados. |
| Moderada | Repetição de login não tinha evidência automática completa | Pentest local ampliado para injeção, XSS, bearer inválido, MFA e CSRF. |

### Controles adicionais

- MFA do tenant usa TOTP 6 dígitos ou código de recuperação de 10 caracteres.
- MFA CRM Staff/Support usa sujeito e scope próprios de recovery code.
- Cookies são HttpOnly, SameSite=Lax e Secure em produção.
- Mutations autenticadas por cookie exigem CSRF.
- CORS rejeita origem não configurada.
- `AUTH_TOKEN_SECRET`, `TENANT_DB_ENCRYPTION_KEY` e `CRM_ADMIN_PASSWORD` são obrigatórios em produção.
- Dados sensíveis não são enviados em logs.

### Evidências executadas

- `npm audit`: zero vulnerabilidades.
- Build TypeScript/Vite: passou.
- 69 testes: passaram.
- Pentest localhost: autenticação sem cookie, MFA sem token, CORS, XSS, JSON malformado e headers foram testados.
- Restauração fictícia: realizada somente em target `*_test`.
- Nenhuma restauração/migração foi executada em banco de produção.

### Riscos residuais

- MFA é TOTP, não substitui hardware key/FIDO2.
- Segurança de browser depende da própria máquina e não elimina risco de malware local.
- Backup depende de armazenamento externo configurado pelo operador.
- RPO/RTO devem ser testados periodicamente em staging real.
- Recuperação de senha exige processo seguro por convite/token em produção.
- A conformidade LGPD precisa de validação jurídica e procedimentos organizacionais.

## Auditoria 12/12/2026

- MFA TOTP e recovery codes foram incorporados ao tenant, CRM operations/support e CRM master.
- O fallback local não persiste password hash em localStorage.
- A mesa escolhida em QR é validada no banco do tenant.
- `npm audit`: zero vulnerabilidades.
- Build passou; 69 testes passaram; lint passou.
- Pentest local executado exclusivamente em localhost; PostgreSQL e staging externo não estavam disponíveis para todas as verificações.
- Evidência detalhada: `security-reports/SECURITY_AUDIT_2026-12-12.md`.

## Limitações

- MFA é necessário para a conta mestre, mas não substitui MFA físico.
- Um teste de penetração externo ainda deve ser realizado por profissional autorizado.
- Limites persistentes dependem da disponibilidade do banco central.
- A conformidade LGPD exige validação jurídica e procedimentos organizacionais.
