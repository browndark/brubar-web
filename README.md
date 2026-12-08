# Brubar!

PWA offline-first para operação de salão e gestão SaaS de clientes. O navegador mantém uma cópia local no IndexedDB; cada cliente autenticado sincroniza exclusivamente com seu PostgreSQL dedicado no Render.

## CRM e assinaturas

O painel do proprietário fica em `/crm`. Ele permite cadastrar clientes, planos, valores, período de teste, status, vencimentos e pagamentos manuais. Não são armazenados dados de cartão e não há gateway de cobrança automática nesta versão.

O CRM exige as variáveis privadas `CRM_ADMIN_EMAIL`, `CRM_ADMIN_PASSWORD` e `AUTH_TOKEN_SECRET` no serviço da API. O e-mail e a senha do CRM são compartilhados somente com o proprietário do Brubar.

## Bancos por cliente

- O PostgreSQL `brubar-db` do blueprint é o banco central de cadastro/assinaturas e também preserva os dados antigos durante a migração.
- Cada cliente recebe um recurso PostgreSQL próprio no Render. Esses recursos são criados e aprovados manualmente pelo proprietário.
- No CRM, cadastre o cliente, crie o PostgreSQL no Render, aguarde o status **Available** e informe o ID `dpg-...` do recurso.
- A API busca a conexão interna pela API do Render, executa as migrations e armazena a URL do banco criptografada no cadastro central. O navegador nunca recebe essa URL.
- O servidor resolve o banco a partir do token de autenticação; o cliente não pode escolher ou enviar o ID do banco.
- O endpoint `/health` só responde como pronto quando consegue consultar o banco central; o Render usa essa verificação para detectar indisponibilidade.
- A sincronização pagina todos os eventos, inclusive quando vários têm o mesmo horário, e mantém alterações offline até a API confirmar o recebimento.
- Cada PostgreSQL dedicado tem cobrança e limites próprios no Render. Verifique o plano e o custo antes de criar um banco para cada assinante.

Configure no serviço `brubar-api` do Render:

- `AUTH_TOKEN_SECRET`: segredo aleatório com pelo menos 32 caracteres.
- `TENANT_DB_ENCRYPTION_KEY`: chave Base64 que representa exatamente 32 bytes.
- `CRM_ADMIN_EMAIL` e `CRM_ADMIN_PASSWORD`: credenciais fortes do CRM.
- `RENDER_API_KEY`: chave privada da API do Render com acesso aos Postgres do workspace.
- `RENDER_DATABASE_REGION`: região dos bancos de clientes, igual à da API (o blueprint usa `oregon`).
- `DATABASE_URL`: conexão do banco central, fornecida pelo blueprint.
- `WEB_ORIGIN` e `VITE_API_URL`: domínios públicos corretos do frontend e da API.

Para gerar os dois segredos localmente com Node.js:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Guarde os valores apenas nas variáveis privadas do Render. Não os coloque no frontend, no Git ou em tickets.

## Preservar dados existentes

Antes da migração, conecte os dispositivos antigos à internet e aguarde a sincronização das filas pendentes. No CRM, selecione **Importar dados antigos** somente ao vincular o banco do seu estabelecimento. Essa opção pode ser usada uma vez e copia os dados que já chegaram ao banco central; o original permanece intacto. Dados que ainda existirem somente no navegador dependem da fila local ser sincronizada após o cliente receber as credenciais.

## Publicar no Render

Use **New Blueprint** e conecte este repositório. O blueprint cria a API, o frontend e o banco central. Configure os segredos acima no serviço `brubar-api` e atualize os domínios de `WEB_ORIGIN` e `VITE_API_URL`. A API aplica migrations no banco central no deploy e nos bancos dos clientes ao vinculá-los no CRM.

Depois de configurar o serviço:

1. Abra `https://SEU-DOMINIO/crm` e entre com `CRM_ADMIN_EMAIL` e `CRM_ADMIN_PASSWORD`.
2. Cadastre o estabelecimento e defina plano, valor, teste e credenciais iniciais do administrador.
3. Crie um PostgreSQL no Render na mesma região da API e aguarde ficar disponível.
4. Copie o ID do recurso para o cliente no CRM e vincule o banco.
5. Entregue o e-mail e a senha inicial ao cliente por um canal seguro.

Assinaturas vencidas ou suspensas são bloqueadas na autenticação e na sincronização online. A operação local existente permanece no dispositivo quando a conexão cai.

## Desenvolvimento local

```powershell
npm install
Copy-Item .env.example .env
npm run db:generate
npm run db:deploy
npm run api
```

Em outro terminal:

```powershell
npm run dev
```

Defina as variáveis privadas no `.env` local. O CRM abre em `http://localhost:5173/crm`. Para vincular bancos de cliente, também é necessário configurar `RENDER_API_KEY`; sem ela, as rotas do CRM funcionam, mas a vinculação ao Render não.
