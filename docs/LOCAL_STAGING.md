# Staging local isolado

Este ambiente é gratuito para execução na máquina existente e contém **somente dados fictícios**. Não cria serviços no Render, não usa a API de produção e não gera cobranças reais. Ele não substitui staging remoto, testes de rede, avaliações de segurança ou capacidade de produção. O Docker Desktop deve estar instalado e ser elegível para o uso conforme seus termos.

## Arquitetura e acesso

- PostgreSQL em contêiner `brubar-staging-local-postgres-1`, vinculado exclusivamente a `127.0.0.1:15432`, com volume local `brubar-staging-local_staging-postgres`.
- Banco central `brubar_staging` e bancos `brubar_staging_a` e `brubar_staging_b`, com usuários PostgreSQL distintos para os estabelecimentos. O usuário central deste laboratório é privilegiado e **não é modelo para produção**.
- API `http://127.0.0.1:18787/health`; frontend `http://127.0.0.1:15173/`. Somente acessíveis na própria máquina.
- Dados e senhas dos exemplos são públicos e intencionalmente inseguros, exclusivos deste laboratório. Não reutilizar chaves, MFA, senhas ou bancos em produção; não abrir portas para a rede.

## Iniciar

Com Docker Desktop ativo e dependências do projeto instaladas:

```powershell
node scripts/local-staging.mjs init
```

O inicializador inicia somente o contêiner deste arquivo Compose, aplica as migrações aos três bancos fixos de loopback e cria os registros fictícios ausentes. Ele não apaga ou redefine dados já existentes. Se portas ou nomes estiverem em uso, interrompa e investigue; não redirecione para banco de produção. As variáveis críticas são definidas explicitamente pelo script, substituindo eventuais valores existentes de produção. A inicialização da API também usa esse ambiente; não inicie a API de staging com `npm run api` e o `.env` habitual.

Em terminais separados:

```powershell
node scripts/local-staging.mjs api
```

```powershell
node scripts/local-staging.mjs web
```

Abra `http://127.0.0.1:15173/`. Não use `localhost` no frontend, pois a origem configurada é `127.0.0.1`. Credenciais fictícias:

| Estabelecimento | E-mail | Senha local |
| --- | --- | --- |
| Bar Horizonte Fictício | `horizonte@staging.example.test` | `BrubarLocal123!` |
| Café Lago Fictício | `lago@staging.example.test` | `BrubarLocal123!` |

Os dois usuários usam somente neste laboratório a chave TOTP fictícia `JBSWY3DPEHPK3PXP`. Adicione-a a um autenticador ou gere o código atual no projeto:

```powershell
node --import tsx --input-type=module -e "import { totpCode } from './server/totp.ts'; console.log(totpCode('JBSWY3DPEHPK3PXP'))"
```

O código muda a cada 30 segundos. O CRM local usa `crm@staging.example.test` e a mesma senha fictícia; seu MFA é configurado no primeiro acesso. Esses dados não dão acesso a contas reais.

## Verificação

Com API e frontend de staging em execução:

```powershell
node --import tsx scripts/local-staging-smoke.mjs
node --import tsx scripts/local-staging-ui-smoke.mjs
node --import tsx scripts/local-staging-ui-smoke.mjs b
```

O primeiro teste usa a API real, autentica com MFA ambos os tenants, verifica conteúdo da sincronização, cria pedido QR fictício e confirma que a role A não lê tabela do banco B. O segundo usa Chromium em contexto temporário, bloqueia destinos externos e verifica login, MFA e produto do tenant A; com `b`, testa o tenant B. Não provam que todos os endpoints, políticas ou cenários de concorrência estejam isolados. A proteção real limita tentativas de login; se o servidor retornar HTTP 429 após repetições, aguarde o prazo indicado antes de tentar novamente, sem desabilitar o limitador.

## Carga de leitura local

Em 12/12/2026, foi executado `node scripts/local-staging-load.mjs 23536` contra o cardápio fictício local. O identificador de processo é variável: para nova execução, descubra o `OwningProcess` de `Get-NetTCPConnection -LocalPort 18787 -State Listen` e use o valor atual, sem apontar para outro processo. O script verifica serviço e nome fictício antes de iniciar, usa URL fixa de loopback, faz apenas leitura e interrompe se erros, p95, memória ou conexões ultrapassarem os limites internos. Cada patamar visou seis segundos, com uma requisição por segundo por usuário; a duração registrada inclui o término da coleta de métricas.

| Usuários simulados | Requisições | Erros | p50 / p95 / p99 | Pico amostrado da API | Pico amostrado de conexões PostgreSQL |
| ---: | ---: | ---: | --- | ---: | ---: |
| 10 | 60 | 0 | 6,51 / 36,50 / 40,02 ms | 94,98 MiB | 14 |
| 50 | 300 | 0 | 16,05 / 78,40 / 79,96 ms | 112,57 MiB | 14 |
| 100 | 600 | 0 | 18,12 / 138,84 / 145,20 ms | 136,89 MiB | 16 |

Quatro amostras de recursos por patamar; memória medida por working set do processo API e conexões por `pg_stat_activity` em todos os bancos locais. Taxa de erro: 0% nos três patamares. Linha de base: 92,59 MiB de memória da API e 12 conexões. Coleta do processo e carga compartilham a mesma máquina; não há métricas de rede ou memória de produção. Resultado curto, de leitura, com um tenant e um computador: **não autoriza beta comercial e não prova estabilidade, escrituras ou capacidade no Render**.

## Parar e preservar

Interrompa os processos de API e frontend nos respectivos terminais. Para parar somente o banco deste ambiente, preservando o volume:

```powershell
docker compose -f docker-compose.staging.yml stop
```

Não use `down -v`, limpeza global do Docker ou exclusão de volumes sem autorização: esses comandos podem destruir dados. Para retomar, execute o inicializador novamente. Backups e restauração de PostgreSQL ainda precisam de testes independentes.