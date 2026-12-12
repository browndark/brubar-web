# Auditoria de segurança - 12/12/2026

## Escopo

Auditados:

- autenticação tenant, CRM mestre e perfis CRM;
- sessões, MFA, TOTP, códigos de recuperação e logout;
- CSRF, CORS, CSP, headers de segurança;
- isolamento por tenant e banco PostgreSQL dedicado;
- autorização por plano e entitlements;
- senha, convite e setup de conta;
- storage local IndexedDB/localStorage;
- sincronização, backups e retenção;
- dependências npm;
- pentest local contra `127.0.0.1`.

Não houve ataques contra produção ou serviços externos.

## Resultado da auditoria

- Vulnerabilidades críticas confirmadas: nenhuma.
- Vulnerabilidades altas corrigidas: MFA para tenant/CRM staff, proteção do fallback local e dependências Prisma/Effect.
- Vulnerabilidades moderadas corrigidas: histórico financeiro, armazenamento, build tools glob/minimatch e validação pública de mesa.
- Vulnerabilidades baixas/melhorias restantes: pentest externo profissional, políticas organizacionais, hardware MFA e monitoramento externo.

## Correções verificadas

- MFA TOTP obrigatório no tenant administrado.
- MFA TOTP obrigatório para perfis CRM Operations/Support.
- Recovery codes de uso único separados por sujeito/escopo.
- Revogação server-side e expiração de sessão mantidas.
- CSRF obrigatório para mutations autenticadas por cookie.
- CORS restrito por `WEB_ORIGIN`.
- CSP, nosniff, frame-ancestors, referrer-policy e permissions-policy ativos.
- Senhas usando scrypt; hashes não persistidos no localStorage.
- QR público valida que a mesa existe no tenant antes de criar pedido.
- Sync e histórico não confiando em IDs escolhidos pelo cliente.
- `npm audit`: zero vulnerabilidades.
- Migration MFA é aditiva e não apaga dados existentes.

## Evidências locais

- Build TypeScript/Vite: passou.
- Testes: 69 passaram.
- Lint: passou.
- Prisma schema generate: passou.
- Pentest localhost final: 10 verificações passaram e 3 ficaram limitadas pela ausência de PostgreSQL local (health, login tenant e tenant público).
- Foram testadas autenticação sem cookie, CRM sem cookie, CORS, headers, MFA sem token, bearer inválido, JSON malformado e payload SQL-like.
- O PostgreSQL local não estava disponível durante o pentest. Por isso, respostas HTTP dependentes de banco foram limitadas a 500/503 e não foram declaradas como testes completos de segurança.

## Riscos residuais

- MFA não substitui hardware key/FIDO2.
- O PWA pode ser comprometido por malware ou extensão maliciosa no dispositivo.
- PostgreSQL gerenciado, backup externo e DNS precisam de hardening operacional.
- A política de LGPD precisa revisão jurídica.
- Pentest externo autenticado e não destrutivo ainda é recomendado.
- Sessões em banco central dependem da disponibilidade do PostgreSQL para revogação persistente.

## Recomendações

1. Publicar staging com PostgreSQL de teste.
2. Executar pentest externo autorizado em staging.
3. Configurar MFA físico opcional para contas privilegiadas.
4. Configurar monitoramento, alertas e retenção de logs.
5. Separar backup e banco por provider/região.
6. Executar testes de restore trimestrais.
7. Revisar LGPD, termos e política de retenção juridicamente.
