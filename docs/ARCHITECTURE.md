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

Consultar [SECURITY.md](SECURITY.md) para controles, limitações e LGPD.

## Baixo custo

- Render free para demonstração.
- GitHub Pages ou Render static para frontend.
- PostgreSQL central gratuito no estágio inicial.
- IndexedDB evita demanda constante de rede.
- Polling reduzido e abortado em abas ocultas.
- Pool Prisma limitado e clientes inativos desconectados.
- Sem dependência paga adicional.

## Bancos separados na mesma instância - staging

O modelo preparado mantém um banco PostgreSQL separado por tenant dentro da instância compartilhada.

O provisionador:

- Gera um nome determinístico por tenant.
- Cria ou reutiliza o banco de forma idempotente.
- Gera um role PostgreSQL não-superusuário por tenant.
- Rotaciona a senha individual do role em tentativas repetidas.
- Define o role como owner do banco específico.
- Aplica migrations com a credencial individual.
- Armazena somente a URL criptografada no banco central.
- Limita a URL do tenant a 5 conexões com pool timeout de 20 segundos.

### Validação do provedor

A instância local PostgreSQL foi usada para validar os utilitários de nome, URL e isolamento.
O painel administrativo real do Render foi aberto e confirmou a instância `brubar-db` como PostgreSQL 18 Free na região Oregon.
Os seguintes limites foram confirmados diretamente na instância atual:

- Plano Free.
- 256 MB de RAM.
- 1 GB de armazenamento.
- 4,97% de armazenamento utilizado no momento da verificação.
- Expiração em 7 de janeiro de 2027.
- Connection pooling desativado.
- Read replica desativada.
- High availability desativada.

Nenhuma credencial administrativa real ou URL secreta foi adicionada ao repositório.
Nenhum banco ou dado de produção foi alterado.
O provedor não possui uma instância staging separada configurada para o piloto compartilhado.
Nenhum piloto real foi executado em PostgreSQL local depois da pré-verificação identificar 14 sessões ativas e bancos já utilizados.
O backup de `pg_hba.conf` foi criado no diretório da sessão, mas nenhuma alteração foi aplicada.
Docker/WSL não estava disponível como alternativa isolada neste ambiente.
Para confirmar suporte a múltiplos bancos no Render, o usuário administrativo do staging precisa testar:

- Permissão para `CREATE DATABASE`.
- Permissão para `CREATE ROLE` ou método alternativo fornecido pelo provedor.
- Conectividade administrativa na instância compartilhada.
- Isolamento de conexão por usuário/banco.

Se o plano Render não permitir criação de databases ou roles, a etapa de staging fica bloqueada sem afetar produção.

### Limitações oficiais do plano Free

A documentação oficial do Render define para Free Postgres:

- Apenas uma instância Free Postgres por workspace.
- 1 GB de armazenamento.
- Expiração em 30 dias.
- Sem backups gerenciados.
- Sem connection pooling gerenciado.
- Instância pode ser reiniciada ou ficar temporariamente indisponível.

Consequência: o plano Free atual não é adequado para staging multi-banco nem para um segundo banco compartilhado.
O ambiente de staging exige uma instância separada ou plano pago, com credenciais administrativas.
Nenhum plano pago foi contratado nesta implementação.

### Custo por tenant

No modelo compartilhado não há cobrança conhecida por banco criada nesta revisão.
O custo incremental estimado é:

`custoTenant = (incremento de CPU + armazenamento + backup da instância) / tenants ativos`

O banco atual pode exigir plano pago quando limites de storage/conexão forem atingidos.
Até isso ocorrer, não há serviço adicional criado por este repositório.

### Evidência da instância local

A consulta somente leitura na instância local retornou:

- `rolsuper = false`
- `rolcreatedb = false`
- `rolcreaterole = false`

Portanto, esta instância não permite ao usuário operacional criar databases ou roles.
Isso é uma capacidade negativa esperada para o usuário da aplicação.
O provisionador depende de credencial administrativa separada apenas para staging.

### Rollback

- O fluxo não migra clientes reais.
- Uma falha muda o tenant para `FAILED` e registra auditoria.
- Reexecutar é seguro: reaproveita o banco e rotaciona a credencial do role.
- A URL anterior do tenant não é substituída até o provisionamento concluir.
- Produção continua usando bancos dedicados existentes.
- Para rollback de staging, mantenha o banco central e remova apenas o banco staging específico após backup.

## Atualização 2026-12-27

- Tenant guarda `language` (pt-BR/en); sessão devolve e o app aplica.
- CRM com cargos MASTER/OPERATIONS/SUPPORT/SALES validados no servidor; notificações de funcionário deduplicadas.
- Leads e tarefas em tabelas do CRM; vendedor isolado nos próprios leads.
- O Doutor roda no cliente do CRM sobre logs/auditoria/tickets carregados, sem custo por uso; memória e conversas no navegador do mestre.
