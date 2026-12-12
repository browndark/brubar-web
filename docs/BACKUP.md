# Estratégia de backup e recuperação de desastres

## Objetivos

- RPO: até 24 horas para operações de produção.
- RTO: até 4 horas para restaurar o serviço administrativo e até 8 horas por tenant crítico.
- Custo operacional: baixo; o formato usa ferramentas open-source e armazenamento separado.

## Arquitetura coberta

O Brubar possui:

- banco administrativo central para contas, planos, pagamentos de assinatura, CRM e suporte;
- um PostgreSQL por tenant;
- IndexedDB local no PWA;
- fila local de sincronização.

O backup cobre:

- banco administrativo;
- banco individual de cada tenant;
- metadados de tenant no CRM;
- ledger financeiro e registros de venda;
- configuração de retenção;
- auditoria do próprio backup.

O IndexedDB é uma cópia operacional local e não substitui o backup de servidor.

## Criptografia e armazenamento

Os arquivos são criptografados com AES-256-GCM usando `BACKUP_ENCRYPTION_KEY` derivada por SHA-256. Cada arquivo contém IV, tag de autenticação e texto cifrado com cabeçalho `BRUBAR1`. O hash SHA-256 do conteúdo cifrado é registrado no `BackupRun`.

A chave não fica no código nem no arquivo de backup. Guardar a chave separadamente em secrets manager ou cofre de senha com pelo menos duas cópias controladas.

A variável `BACKUP_ROOT` aponta para armazenamento separado da infraestrutura principal. Em produção, configure um volume/object storage externo: Backblaze B2, Cloudflare R2, AWS S3 ou Azure Blob. Não use o mesmo disco do banco como armazenamento primário.

## Retenção configurável

Padrão de 30 dias. Configure:

```env
BACKUP_ENABLED=true
BACKUP_RETENTION_DAYS=30
BACKUP_ROOT=/mnt/brubar-backups
BACKUP_ENCRYPTION_KEY=<secrets-manager-key>
BACKUP_OBJECT_LABEL=s3://brubar-backups-production
```

A retenção é aplicada a arquivos antigos. Ela não apaga dados do banco PostgreSQL.

## Automatização

A API executa backups quando `BACKUP_ENABLED=true`:

- central administrativo no início da execução;
- todos os tenants ativos com banco vinculado;
- cada 24 horas;
- verificação local de integridade antes do registro;
- registros `SUCCESS` e `FAILURE` no `BackupRun`;
- auditoria CRM por tenant e central.

Pode ser agendado por Render Cron, GitHub Actions, cron Linux ou serviço externo. A aplicação não depende de Docker.

## Execução manual

```powershell
npm run backup:administrative
npm run backup:tenant -- tenant-id
npm run backup:verify -- C:\caminho\arquivo.brubar-backup
npm run backup:retention
```

Com PostgreSQL:

```powershell
$env:ADMIN_DATABASE_URL="postgresql://..."
$env:TENANT_DATABASE_URL="postgresql://..."
npm run backup:administrative
npm run backup:tenant -- tenant-id
```

O executável `pg_dump` deve estar disponível no ambiente. O dump usa custom format e não usa Docker.

## Restauração individual

A restauração de produção deve ser acionada somente pelo operador mestre, em janela definida, após validar o artefato.

1. Identificar o tenant e o timestamp do backup.
2. Copiar o arquivo de armazenamento separado.
3. Verificar SHA-256 e descriptografia.
4. Criar banco novo ou banco restaurado com nome distinto.
5. Executar `pg_restore --clean --if-exists --no-owner --no-acl`.
6. Executar migrations pendentes sem apagar dados.
7. Executar testes de integridade e contagem de registros.
8. Trocar o `encryptedDatabaseUrl` do tenant somente depois da confirmação.
9. Validar login, mesas, produtos, pedidos e pagamentos.
10. Registrar o resultado no CRM.

Nunca usar restauração diretamente sobre o banco de produção.

## Restauração de teste

Para arquivos sintéticos:

```powershell
npm run backup:tenant -- tenant-ficticio
npm run backup:restore-test -- C:\caminho\arquivo.brubar-backup brubar_tenant_test
```

Para PostgreSQL real em ambiente de teste:

```env
TEST_DATABASE_URL=postgresql://.../brubar_tenant_test
```

```powershell
npm run backup:restore-test -- C:\caminho\dump.brubar-backup brubar_tenant_test
```

A ferramenta rejeita URLs ou nomes de banco que não contenham `test`.

## Recuperação de desastres

### Banco central indisponível

1. Confirmar falha e preservar logs.
2. Restaurar o banco central mais recente em novo recurso PostgreSQL.
3. Restaurar migrations e verificar `Tenant`, `SubscriptionPlan`, `BackupRun` e `CrmAuditLog`.
4. Validar credenciais e rede.
5. Reapontar a API pela variável `DATABASE_URL`.
6. Testar login mestre e leitura de tenants.

### Banco de tenant indisponível

1. Identificar tenant pelo CRM.
2. Restaurar o banco do tenant em novo recurso.
3. Validar contagens e `FinancialLedger`.
4. Atualizar `encryptedDatabaseUrl` do tenant somente após integridade.
5. Testar login, mesas, pedidos e pagamentos.
6. Reativar sincronização offline.

### API indisponível

1. O PWA continua usando IndexedDB.
2. Operações permanecem na SyncQueue.
3. Ao recuperar a API, a sincronização volta automaticamente.
4. Não apagar dados locais antes de confirmar o restore.

## Verificação de integridade

Cada backup verifica:

- cabeçalho AES-GCM;
- autenticação da tag;
- hash SHA-256 do arquivo cifrado;
- hash do manifesto quando disponível;
- contagem de registros no teste;
- formato do arquivo;
- data de expiração.

## Registro de sucesso e falha

Cada execução registra:

- run ID;
- escopo central/tenant;
- horário inicial/final;
- tamanho;
- SHA-256;
- localização;
- expiração;
- erro em caso de falha;
- auditoria central CRM.

## Resultado do teste fictício

Executado em ambiente local:

- backup de tenant fictício criado;
- arquivo AES criptografado;
- SHA-256: `7c59501e4b43a71b437b74e4711d7b225117073653a3f819dc490d391cc80814`;
- verificação AES-GCM: válida;
- target test: `brubar_tenant_test`;
- registros restaurados: 1 registro sintético;
- nenhum banco de produção foi acessado ou alterado.
