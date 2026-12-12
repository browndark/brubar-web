# Arquitetura do Brubar

## Componentes

- Frontend: React 19, Vite, PWA.
- Estado operacional local: IndexedDB/Dexie.
- API: Fastify, Zod, Prisma.
- Banco central: PostgreSQL.
- Bancos operacionais: PostgreSQL dedicado por tenant na arquitetura atual.
- CRM: React separado na mesma aplicação frontend.
- Sincronização: fila local, push paginado e pull por cursor.

## Isolamento atual

O banco central contém cadastro, assinatura, tickets, auditoria e credenciais criptografadas.
Cada estabelecimento tem URL dedicada armazenada criptografada no banco central.
O servidor resolve o banco pelo cookie/token autenticado e nunca confia em um tenant enviado pelo cliente.

Não há migração automática para banco compartilhado em produção.
O staging pode preparar bancos separados dentro da mesma instância PostgreSQL.

## Sessões

- JWT assinado com HMAC.
- Identificador único de sessão.
- Cookies HttpOnly no navegador.
- CSRF em mutações autenticadas por cookie.
- Revogação persistente no banco central.
- MFA TOTP para o perfil mestre.

## Sincronização

- Cada operação tem UUID.
- Push limitado a 500 mudanças.
- Pull limitado a 500 mudanças por página.
- Cursor composto por timestamp e ID.
- Pull não sobrescreve entidade local pendente.
- Upsert e tombstones evitam duplicação.

## Pagamentos

O ledger aceita provedor, status, evento, chave de idempotência e tipo.
O modo atual é manual.
Webhook é HMAC autenticado e duplicado por provedor/evento.

## Segurança

Consultar SECURITY.md para controles, limitações e LGPD.

## Baixo custo

- Render free para demonstração.
- GitHub Pages ou Render static para frontend.
- PostgreSQL central gratuito no estágio inicial.
- IndexedDB evita demanda constante de rede.
- Polling reduzido e abortado em abas ocultas.
- Pool Prisma limitado e clientes inativos desconectados.
- Sem dependência paga adicional.
