# Estratégia de backup e recuperação de desastres

> **Pendente para produção:** os objetivos e procedimentos abaixo não são evidência de recuperação testada. A rotina da API grava JSON cifrado em `BACKUP_ROOT` local e não envia arquivos para armazenamento externo; `BACKUP_OBJECT_LABEL` é apenas um rótulo. O filesystem do Render Free é efêmero, e os snapshots da API não demonstram uma cópia PostgreSQL transacional completa. É necessário implementar armazenamento independente, cobrir todos os bancos e testar a restauração antes de aceitar dados reais. Consulte [DEPLOYMENT.md](DEPLOYMENT.md).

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
- cálculo do hash do arquivo cifrado antes do registro, sem ensaio automático de restauração;
- registros `SUCCESS` e `FAILURE` no `BackupRun`;
- auditoria CRM por tenant e central.

Pode ser agendado por Render Cron, GitHub Actions, cron Linux ou serviço externo. A aplicação não depende de Docker.

## Execução manual

### Ciclo completo de PostgreSQL e réplica

O comando `npm run backup:cycle` roda em processo separado da API. Ele usa os executáveis PostgreSQL no PATH e lê variáveis do ambiente do processo. Não carrega o arquivo .env automaticamente. O ciclo não depende da flag BACKUP_ENABLED dos snapshots JSON.

1. Disponibilizar `ADMIN_DATABASE_URL` ou `DATABASE_URL` do banco central, `TENANT_DB_ENCRYPTION_KEY` do cadastro de bancos e `BACKUP_ENCRYPTION_KEY` independente, com pelo menos 32 bytes. Manter as duas chaves em cofre separado. Usar conexão direta e testar as permissões de leitura de todas as tabelas necessárias.
2. Definir diretórios absolutos distintos `BACKUP_ROOT` e `BACKUP_REPLICA_ROOT`. Montar no segundo um volume externo independente com acesso restrito e histórico de versões. No volume correto, provisionar uma única vez o arquivo `.brubar-volume` cujo conteúdo é o identificador definido em `BACKUP_REPLICA_ID`. Não criar o marcador na inicialização do job. O marcador detecta erros de montagem comuns, mas não comprova independência física.
3. Agendar `npm run backup:cycle` em executor confiável, por exemplo a cada 12 horas para uma meta de perda de até 24 horas. Evitar sobreposição. O inventário cobre o central e estabelecimentos ativos, não arquivados, com databaseStatus ACTIVE. Banco ativo sem URL interrompe o ciclo. Definir cobertura separada para lojas arquivadas e bancos inativos conforme retenção.
4. O ciclo cria dumps individuais, cifra cada um, copia para uma pasta UUID no segundo volume, relê, valida e publica `latest.json` por renomeação depois da última validação. O arquivo contém o identificador da pasta e uma lista de hashes. O arquivo 0 é o central. Os demais seguem a ordem por ID de loja. Para recuperar, conferir a identidade dentro de cada arquivo com `npm run backup:verify -- <arquivo>` antes de restaurar. Preservar versões antigas do índice e dos arquivos. Falhas podem deixar pastas incompletas sem publicação.
5. Agendar `npm run backup:check` separadamente e alertar em saída diferente de zero ou ausência de execução. O comando compara o último conjunto completo ao cadastro atual e verifica idade máxima de 24 h, tipo, identificação, hash e decifragem. Mudanças no inventário exigem novo ciclo. Usar o mesmo ambiente com acesso ao central. Se o central estiver indisponível, seguir a recuperação pelo índice e pelas cópias sem depender do monitor.
6. Aplicar política de retenção e proteção contra exclusão no provedor. O novo ciclo não remove réplicas antigas. O comando de retenção local não substitui a política externa. Acompanhar capacidade e custo. Os dumps são processados em memória e o limite atual da saída de pg_dump é 512 MiB por banco. Validar consumo com o volume esperado antes de implantar.

O teste de regressão usa duas pastas temporárias na mesma máquina. Comprova a lógica, mas não a capacidade de sobreviver à perda da máquina. Os dumps de bancos diferentes não compartilham uma única transação. Reconciliar o intervalo entre eles na recuperação.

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
5. Em destino vazio, executar `pg_restore --single-transaction --exit-on-error --no-owner --no-acl` com o dump previamente decifrado.
6. Executar migrations pendentes sem apagar dados.
7. Executar testes de integridade e contagem de registros.
8. Trocar o `encryptedDatabaseUrl` do tenant somente depois da confirmação.
9. Validar login, mesas, produtos, pedidos e pagamentos.
10. Registrar o resultado no CRM.

Nunca usar restauração diretamente sobre o banco de produção.

## Restauração de teste

Para snapshots JSON da API, a ferramenta valida as coleções do formato e extrai uma cópia JSON em claro no diretório de teste. Restringir acesso e descartar a cópia após conferir. Essa extração não popula um banco. O CLI de backup exige URL PostgreSQL. Dados sintéticos ficam restritos aos testes.

```powershell
npm run backup:restore-test -- C:\caminho\arquivo.brubar-backup brubar_tenant_test
```

Para PostgreSQL real em ambiente de teste:

```env
TEST_DATABASE_URL=postgresql://.../brubar_tenant_test
```

```powershell
npm run backup:restore-test -- C:\caminho\dump.brubar-backup brubar_tenant_test
```

Usar banco vazio com nome idêntico ao argumento, contendo o segmento `test` entre sublinhados ou em uma das extremidades. A URL deve estar sem parâmetros de consulta. A restauração não limpa o banco de destino. A verificação de formato e cabeçalho não substitui a execução de pg_restore.

Para repetir a regressão com dados fictícios, disponibilize Docker com imagem local `postgres:16-alpine`, Node 22, dependências instaladas, Prisma gerado e clientes pg_dump e pg_restore 16 ou superiores no PATH. Reserve as portas locais 15433 e 18788 e execute `node scripts/local-staging.mjs regression`. O processo cria um contêiner descartável, migra três bancos, testa o caixa e as assinaturas e restaura os três dumps em bancos vazios. Não usa o volume do staging habitual. Os dados e a chave temporária são descartados ao final. O teste não mede recuperação do provedor.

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
