# Brubar no Neon

O destino tem um projeto PostgreSQL 18 para o master e um por estabelecimento. Cada projeto usa a base padrão `neondb` e o endpoint de escrita da branch padrão. A API usa conexões com pool. Migrations e cópias usam conexões diretas. A execução em laboratório usa dados fictícios e não atesta a operação no provedor.

## Preparação

Use Node 22 com dependências e cliente Prisma gerado a partir desta revisão. Disponibilize os binários PostgreSQL 18 no PATH. Para reproduzir localmente, execute `npm run neon:rehearsal` como usuário comum com acesso a initdb e pg_ctl. O ensaio cria um cluster temporário em loopback com senha aleatória e remove o laboratório ao terminar.

Execute o operador em ambiente privado. Injete segredos pelo cofre do executor. Os comandos não carregam o .env de desenvolvimento como origem. Evite colocar segredos em argumentos, logs, tickets, diretórios sincronizados ou variáveis VITE. Use diretórios novos, absolutos e restritos para BACKUP_ROOT. Guarde as chaves separadamente e replique os arquivos cifrados em mídia independente.

| Variável de operação | Uso |
|---|---|
| RENDER_SOURCE_URL | URL externa PostgreSQL do master de origem |
| TENANT_DB_ENCRYPTION_KEY | Mesma chave de 32 bytes em Base64 usada no ambiente de origem para os vínculos e MFA |
| RENDER_TENANT_URLS | Mapa JSON opcional de UUID para URL externa. Obrigatório para vínculos com host interno. O identificador do recurso Render e o nome do banco devem coincidir |
| BACKUP_ROOT | Diretório por execução. Para verificar, mantenha o mesmo diretório da cópia |
| BACKUP_ENCRYPTION_KEY | Segredo independente com pelo menos 32 bytes |
| NEON_API_KEY, NEON_ORG_ID, NEON_REGION | Acesso do operador, organização de destino e região confirmada. Exemplo de região para API em Oregon é aws-us-west-2 |
| NEON_PROJECTS | Mapa JSON de master e de cada UUID com conexão para os respectivos IDs de projetos distintos |
| NEON_CREATE_SUBJECT | Identidade única a provisionar por chamada, master ou UUID |
| NEON_INIT_SUBJECT, NEON_INIT_PROJECT | Identidade e ID para inicialização de um banco novo sem histórico |
| BRUBAR_SOURCE_FROZEN | Confirmação operacional da pausa de escritas durante a cópia final |

A API web recebe apenas a conexão restrita do master em DATABASE_URL e os segredos habituais de produção. Preserve AUTH_TOKEN_SECRET, TENANT_DB_ENCRYPTION_KEY, as configurações de MFA e os domínios da aplicação. Mantenha a chave administrativa Neon e as URLs administrativas fora da API e do CRM.

## Ensaio no provedor e transferência

1. Confirme organização, custos, região, espaço livre, validade do Render e os bancos existentes no painel. Execute `npm run neon -- inventory`. Compare os projetos físicos do Render com a lista de bancos vinculados. O operador inclui arquivados com conexão. Cadastros pendentes ficam no master. Bancos órfãos ou registros antigos sem vínculo exigem conferência separada.
2. Execute `npm run neon -- backup` para preservar a origem em período sem alterações. Valide os arquivos em outro armazenamento. O formato atual processa o dump em memória e admite no máximo 512 MiB de saída compactada por banco. Dumps maiores exigem outro processo antes do corte.
3. Faça um ensaio com dados fictícios em ambientes exclusivos. Para cada projeto novo, configure NEON_CREATE_SUBJECT e execute `npm run neon -- create`. Essa operação cria um recurso e pode gerar custos. O arquivo project-IDENTIDADE.json guarda o ID localmente. Em caso de falha ambígua, confira o console antes de repetir. O operador não exclui projetos.
4. Preencha NEON_PROJECTS. Use brubar-master e brubar-UUID em projetos novos. Para um master já vinculado pelo Neon CLI, o operador aceita o nome existente se a organização e o projeto coincidirem com o arquivo local .neon. Os projetos de destino precisam estar vazios e manter o banco e proprietário padrão. Execute `npm run neon -- preflight`. A validação exige as identidades, a organização, a região e a versão previstas.
5. Verifique os dispositivos, sincronize filas, resolva conflitos e pause o atendimento. Guarde a revisão e a conexão anteriores. No serviço de origem, ative BRUBAR_MAINTENANCE=true na revisão com essa funcionalidade. Confirme maintenance=true em /live em todas as instâncias e o encerramento das antigas. Suspenda processos externos de escrita e aguarde o fim das transações abertas. A flag do operador, sozinha, não bloqueia outras aplicações. O retorno 503 preserva tentativas da fila, mas o caixa offline ainda pode criar operações locais.
6. Com BACKUP_ROOT novo e BRUBAR_SOURCE_FROZEN=true, execute `npm run neon -- copy`. A operação gera novos backups cifrados, compara SHA-256 das linhas antes e após restauração, aplica migrations pendentes e registra DatabaseBinding. Cria roles restritas sem login e usa [rotação pela API do Neon](https://neon.com/docs/manage/roles) antes de habilitar o acesso. Grava os vínculos em uma transação no master de destino. O arquivo migration.lock bloqueia reaproveitamento acidental da pasta.
7. Execute `npm run neon -- verify` antes de ativar tráfego. O comando compara a origem e os destinos com manifestos cifrados e testa as rotas pooled. Qualquer divergência impede o corte. Em caso de cópia parcial, preserve o diagnóstico e use destinos vazios novos após corrigir a causa. A rotina não limpa destinos e não retoma restaurações parciais.
8. Confira também saldos, sessões, MFA, isolamento, QR, venda concorrente, reconexão de dispositivos e restauração externa no ensaio. No corte, selecione a conexão pooled da role brubar_master em Neon e aplique-a privadamente a DATABASE_URL no Render ainda em manutenção. Confira /health e revisão. Desative a manutenção de forma controlada e valide uma loja piloto antes de reabrir as demais. O primeiro início fora da manutenção executa rotinas de retenção e assinatura e já pode produzir escritas.
9. Monitore /health, erros, filas e consumo por projeto. O Render usa /live para verificar o processo sem consultar o banco. O blueprint mantém a declaração do banco original durante a transição. Revise a prévia do Render e preserve o recurso antigo. O build de produção não aplica migrations. Em releases futuras, aplique `npm run db:deploy` separadamente por banco com DATABASE_URL administrativa direta no executor e reveja permissões para tabelas novas.

## Cadastro após a migração

Crie o cliente no CRM. Provisione um projeto para seu UUID e execute `npm run neon -- init` com NEON_INIT_SUBJECT e NEON_INIT_PROJECT. Use este comando somente para um projeto vazio sem dados a importar. No Neon, selecione a role brubar_ seguida do UUID sem hífens. Vincule a URL da aplicação no CRM. O master usa a role brubar_master. Nenhum administrador PostgreSQL deve ser vinculado como usuário da aplicação.

## Retorno

Antes de qualquer escrita no destino, retome a revisão, a URL e os segredos originais com o destino isolado. Depois de escritas, congele os dois lados, faça backups dos dois conjuntos e reconcilie vendas, pagamentos, alterações de assinatura, MFA, auditoria e eventos por ID. Valide novamente os cursores e pedidos recebidos de dispositivos offline. Evite apontar diretamente para uma cópia anterior com vendas ausentes. A desativação do Render é uma ação separada após o período de recuperação.
