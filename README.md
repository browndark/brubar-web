# Brubar!

PWA offline-first com IndexedDB, master administrativo e um PostgreSQL operacional por estabelecimento. Consulte o [procedimento de migração para o Neon](docs/NEON.md) antes de alterar o ambiente publicado.

## Documentação do projeto

- [ROADMAP.md](docs/ROADMAP.md): fases e pendências.
- [PROGRESSO.md](docs/PROGRESSO.md): estado atual validado.
- [ARCHITECTURE.md](docs/ARCHITECTURE.md): decisões arquiteturais.
- [SECURITY.md](docs/SECURITY.md): controles e limitações.
- [DEPLOYMENT.md](docs/DEPLOYMENT.md): execução local e processo de deploy.
- [CHANGELOG.md](docs/CHANGELOG.md): histórico de implementação.
- [OFFLINE-FIRST.md](docs/OFFLINE-FIRST.md): comportamento offline e sincronização.
- [OFFLINE_TEST_RESULTS.md](docs/OFFLINE_TEST_RESULTS.md): cenários simulados e resultados automatizados.
- [RETENTION_POLICY.md](docs/RETENTION_POLICY.md): retenção, ledger financeiro e LGPD operacional.
- [BACKUP.md](docs/BACKUP.md): backup, restauração e recuperação de desastres.
- [PRIVACY.md](docs/PRIVACY.md): documento LGPD pendente de revisão jurídica.

## CRM, equipe e assinaturas

O CRM é um site acessado em `/crm`; o aplicativo do estabelecimento continua na rota `/` e pode ser instalado como PWA. O CRM não tem cadastro público. O perfil mestre, configurado privadamente no serviço da API, administra clientes, funcionários, planos, pagamentos, bancos, suspensões, arquivamentos e comunicados. Em **Comunicados**, o mestre pode enviar notificações dentro do app para todos os estabelecimentos ativos ou para um cliente específico, revisar pedidos de upgrade e aprovar ou recusar cada solicitação. Aprovar um upgrade atualiza o plano e o valor mensal; não processa pagamentos automaticamente. O painel inicial resume pagamentos de assinaturas, receita recorrente, cancelamentos e tickets dos últimos 12 meses; ele não agrega as vendas dos estabelecimentos nem calcula lucro líquido, pois essas vendas ficam em bancos isolados e o CRM não registra custos. Tema claro/noturno, densidade, alto contraste e atualização automática dos tickets são preferências locais da equipe.

O mestre pode convidar funcionários por cargo: **Cadastro e suporte** cria/atualiza clientes e atende tickets; **Somente suporte** atende tickets; **Vendedor** usa o funil de leads, registra vendas vinculadas a si e acompanha carteira e gráficos. Funcionário entra só com senha; MFA é exclusivo do mestre. O mestre acompanha **Vendas da equipe** com ranking e tendência, e o **Funil de leads** com tarefas de follow-up. Na criação da conta escolhe-se o **idioma do cliente** (Português Brasil/English), aplicado quando ele entra. O envio de comunicados e avisos de cobrança é restrito ao mestre. O servidor valida cada permissão em todas as rotas e o mestre pode alterar ou desativar funcionários, invalidando as sessões existentes.

Os convites de clientes e funcionários são de uso único, expiram em 24 horas e permitem que cada pessoa defina sua própria senha. O CRM não envia convites por e-mail: o link é exibido para cópia e precisa ser encaminhado manualmente por um canal seguro. A senha deve ter pelo menos 8 caracteres, uma letra maiúscula, um número e um caractere especial; o CRM e a API validam esses requisitos. Senhas não são exibidas nem armazenadas em texto puro. A redefinição gera um novo convite e encerra sessões anteriores.

Clientes podem abrir tickets no aplicativo. O acesso temporário da equipe ao painel de um cliente exige autorização explícita para um ticket específico, dura até 30 minutos e pode ser revogado. A sessão e as alterações feitas durante ela são registradas para auditoria. Tickets encerrados permanecem para revisão manual e não são apagados automaticamente.

O sistema oferece controles técnicos de acesso, auditoria, minimização de dados e transparência no suporte, mas isso não certifica conformidade legal com a LGPD. Antes de operar comercialmente, defina e publique a política de privacidade, os canais do controlador/encarregado, os prazos e processos de atendimento aos titulares, e valide os procedimentos com assessoria adequada. Não inclua senhas ou dados de cartão em tickets.

O perfil mestre do CRM usa o e-mail definido em `CRM_ADMIN_EMAIL`; configure a senha somente em `CRM_ADMIN_PASSWORD`, como variável privada da API. Não coloque credenciais no frontend, no Git ou em tickets.

No aplicativo Brubar, a introdução com logo e áudio aparece antes do login; o áudio pode depender da permissão de reprodução do navegador. Em **Configurações**, cada dispositivo pode silenciar o áudio de abertura sem remover a animação. A introdução não tem opção de pular e não aparece no CRM.

## Cardápio QR e pedidos online

Os planos Essencial (R$ 49,90/mês), Pro (R$ 99,90/mês) e Premium (R$ 199,90/mês) aparecem no perfil do Brubar. O cliente pode solicitar um upgrade; o plano só muda depois da aprovação manual do mestre no CRM. Recursos ainda em implantação ficam identificados como “em breve”. Após o cliente definir a senha e vincular o banco, o responsável entra no app e usa **Cardápio QR** para copiar ou imprimir o código. O CRM também mostra o link e o QR para o administrador.

O consumidor pode montar um pedido sem criar conta, informar o nome e acompanhar o status pela página do pedido. A cozinha move o pedido entre recebido, preparando, pronto e finalizado, ou cancela; o consumidor consulta as atualizações automaticamente. Pedidos finalizados/cancelados podem ser arquivados manualmente na cozinha ou desaparecem do Kanban após uma hora; arquivar não apaga o histórico.

A seção **Histórico** lista pedidos pagos, finalizados e cancelados por período, com filtros, pesquisa, paginação, resumo de vendas, ticket médio, cancelamentos e comparações mensais/anuais. A exportação CSV gera o arquivo no dispositivo e **Gerar PDF** abre a impressão do navegador para salvar o relatório como PDF. Dados operacionais antigos são anonimizados conforme a retenção configurada; pedidos e pagamentos não são removidos pela retenção, pois os totais ficam preservados no ledger financeiro para relatórios e integridade contábil.

Na área **Perfil**, o estabelecimento acompanha o plano, a situação da assinatura e a próxima renovação. Se o CRM enviar um aviso de cobrança, ele aparece como faixa fixa separada da central de notificações e permanece até o mestre resolver o aviso ou registrar o pagamento. Uma assinatura vencida com aviso permite entrar somente para consultar o perfil, solicitar upgrade e ver o aviso; a sincronização operacional continua bloqueada até a regularização. Nesta versão, pagamentos de pedidos QR e de assinaturas são manuais; não há checkout online nem notificações push do sistema operacional. Os módulos de IA, WhatsApp, fidelidade e estoque ainda não estão integrados e não devem ser oferecidos como recursos disponíveis.

O CRM exige as variáveis privadas `CRM_ADMIN_EMAIL`, `CRM_ADMIN_PASSWORD` e `AUTH_TOKEN_SECRET` no serviço da API. Compartilhe a senha mestre somente com o proprietário do Brubar, por canal seguro.

## Bancos por cliente

- O destino no Neon usa um projeto master e um projeto por estabelecimento. O PostgreSQL original do Render permanece declarado para recuperação durante a transição.
- Para novos clientes, cadastre a loja no CRM e prepare seu projeto vazio com os comandos de [provisionamento](docs/NEON.md). Vincule somente a conexão de aplicação da loja.
- Para clientes já vinculados, use a cópia integral documentada. O CRM bloqueia a substituição direta de bancos ativos.
- O servidor resolve o banco a partir do token de autenticação; o cliente não pode escolher ou enviar o ID do banco.
- O Render consulta `/live` sem acordar o banco. O monitor externo usa `/health` para verificar a conexão do master.
- A sincronização pagina todos os eventos, inclusive quando vários têm o mesmo horário, e mantém alterações offline até a API confirmar o recebimento.
- Confira limites por projeto, consumo da organização e custos antes de provisionar.

Configure no serviço `brubar-api` do Render:

- `AUTH_TOKEN_SECRET`: segredo aleatório com pelo menos 32 caracteres.
- `TENANT_DB_ENCRYPTION_KEY`: chave Base64 que representa exatamente 32 bytes.
- `CRM_ADMIN_EMAIL` e `CRM_ADMIN_PASSWORD`: credenciais fortes do CRM.
- `DATABASE_URL`: conexão privada de aplicação do master.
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

O blueprint de transição preserva o recurso antigo. Confira a prévia de alterações antes de sincronizá-lo. O build gera o Prisma Client. Aplique migrations separadamente com conexão direta administrativa. Configure a URL de aplicação do master no serviço `brubar-api` e preserve os domínios de `WEB_ORIGIN` e `VITE_API_URL` no corte.

Depois de configurar o serviço:

1. Abra `https://SEU-DOMINIO/crm` e entre com `CRM_ADMIN_EMAIL` e `CRM_ADMIN_PASSWORD`.
2. Cadastre o estabelecimento e defina o plano Básico, valor e período de teste; copie o convite de definição de senha exibido uma única vez. O CRM não o envia por e-mail.
3. Prepare o projeto Neon da loja conforme [docs/NEON.md](docs/NEON.md).
4. No CRM, vincule a conexão restrita da loja após validar a identidade do banco.
5. Depois de vincular o banco, envie manualmente o convite ao responsável por um canal seguro para ele criar sua própria senha. A senha precisa ter ao menos 8 caracteres, uma maiúscula, um número e um caractere especial.

Assinaturas vencidas ou suspensas são bloqueadas na sincronização operacional. Se houver um aviso de cobrança ativo, a autenticação permite consultar o perfil e solicitar upgrade, mas não sincroniza pedidos até o CRM regularizar a assinatura. A operação local existente permanece no dispositivo quando a conexão cai.

## Staging com bancos separados na mesma instância

A preparação compartilhada cria um banco PostgreSQL separado por tenant na mesma instância.
Ela fica bloqueada fora de `NODE_ENV=staging` e não executa migração nem alteração em produção.

Configure no ambiente de staging:

```text
NODE_ENV="staging"
SHARED_POSTGRES_ADMIN_URL="postgresql://usuario-admin:senha@host:5432/brubar"
VITE_SHARED_PROVISIONING="true"
```

O usuário administrativo precisa de permissão para consultar `pg_database` e criar bancos.
No CRM, use **Provisionar banco separado em staging**. O sistema usa um nome determinístico,
aplica migrations, grava somente a URL criptografada no banco central e pode repetir a operação
sem criar um banco duplicado.

## Política offline-first

### Funciona sem internet

- Mesas, produtos, pedidos, pagamentos locais e avaliações já armazenados.
- Abertura e fechamento de pedidos usando dados locais.
- Histórico de pedidos e pagamentos já sincronizados neste dispositivo.
- Contagem e consulta da fila de operações pendentes.
- Navegação entre módulos autorizados por entitlements confirmados anteriormente.

### Depende de internet

- Login inicial e renovação da sessão.
- Atualização da situação da assinatura e dos entitlements.
- Sincronização com o servidor e com outros dispositivos.
- Convites, CRM, tickets, notificações e pagamentos online.
- Provisionamento de banco e integrações externas.

### Assinatura vencida sem conexão

- O aplicativo não apaga pedidos, pagamentos ou histórico.
- Operações já abertas podem continuar localmente até que a conexão seja restaurada.
- Novos pedidos podem permanecer na fila local, mas serão sincronizados somente após a regularização ou confirmação do servidor.
- O dispositivo usa a última situação conhecida da assinatura; ao reconectar, o servidor decide o estado atual.
- Histórico permanece acessível independentemente da restrição operacional.

### Sincronização

- Cada operação recebe UUID local.
- A fila mantém tentativas, último erro e horário de retry.
- Push e pull são idempotentes; eventos repetidos não são aplicados duas vezes.
- Alterações locais pendentes impedem que mudanças remotas sobrescrevam o conflito no pull.
- Retries usam backoff exponencial limitado.
- A sincronização automática roda ao entrar e a cada 30 segundos quando online e a aba está ativa.

## Desenvolvimento local

Use PostgreSQL local de teste para `DATABASE_URL`. O vínculo aceita loopback somente em desenvolvimento ou laboratório. Em produção, os provedores aceitos são Render e Neon.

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

Defina as variáveis privadas no `.env` local, gere `AUTH_TOKEN_SECRET` e `TENANT_DB_ENCRYPTION_KEY` com os comandos acima e configure uma senha mestre exclusiva para desenvolvimento. O CRM abre em `http://127.0.0.1:5173/crm`; o Brubar abre em `http://127.0.0.1:5173/`.

## O Doutor

Inteligência exclusiva do mestre no CRM: vigia logs, auditoria e tickets de todas as contas ativas, diagnostica problemas abertos e resolvidos com recência, alerta uso indevido, prepara respostas de ticket e prompts de correção, testa a API em leitura e conversa a partir do estado real do sistema. Conversas ficam salvas dentro do chat por título clicável. Funcionários recebem apenas notificações do próprio cargo.
