# Deploy e execução

Nenhum deploy em produção será executado sem autorização explícita.

## Desenvolvimento local

```powershell
Copy-Item .env.example .env
npm install
npm run db:generate
npm run db:deploy
npm run api
```

Em outro terminal:

```powershell
npm run dev -- --host 127.0.0.1
```

URLs locais:

- Aplicação: http://127.0.0.1:5173/
- CRM: http://127.0.0.1:5173/crm
- API: http://127.0.0.1:8787/
- Health: http://127.0.0.1:8787/health

## Variáveis privadas

- DATABASE_URL
- AUTH_TOKEN_SECRET
- TENANT_DB_ENCRYPTION_KEY
- CRM_ADMIN_EMAIL
- CRM_ADMIN_PASSWORD
- PAYMENT_WEBHOOK_SECRET
- SHARED_POSTGRES_ADMIN_URL

Não coloque secretas no frontend, repositório ou documentos.

## Validação antes de deploy

```powershell
npm test
npm run typecheck
npm run lint
npm run build
npm run db:deploy
npm run pentest:local
```

## Staging compartilhado

Defina:

```text
NODE_ENV=staging
SHARED_POSTGRES_ADMIN_URL=postgresql://usuario:senha@host:5432/brubar
VITE_SHARED_PROVISIONING=true
```

O botão de provisionamento deve ser usado somente em staging.
O processo verifica banco existente antes de criar.

## Produção

Antes do deploy:

1. Revisar LGPD e política pública.
2. Rotacionar todos os segredos locais.
3. Fazer backup central.
4. Validar backup de pelo menos um tenant.
5. Executar migrations em staging idêntico.
6. Executar smoke test.
7. Executar pentest externo autorizado.
8. Obter aprovação explícita.
