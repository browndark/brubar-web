# Deploy e execução

Nenhum deploy em produção será executado sem autorização explícita.

## Situação da versão 1.0 Beta

**Não aprovado para produção com dados reais.** Este documento é um plano de preparação, não comprovação de disponibilidade, backup ou conformidade. Em 12/12/2026, o painel consultado mostrava `brubar-api` Free, `brubar-web` e `brubar-db` Free; não foi identificado staging separado. Confirmar o estado atual, pois o painel e os preços podem mudar. Não foram contratados serviços, criados recursos, alterados DNS ou realizados deploys nesta preparação.

Bloqueios prioritários:

- PostgreSQL Free do Render expira em 30 dias, tem 14 dias adicionais para upgrade antes de exclusão e não inclui backup gerenciado. Confirmar data de expiração do banco existente imediatamente; não presumir que ainda existe tempo para recuperar dados.
- GitHub Pages não permite hospedar SaaS comercial nem transações sensíveis como envio de senhas; não usá-lo para o produto comercial. Render orienta não usar instâncias Free para produção. Revisar termos comerciais e privacidade do provedor escolhido antes de operar.
- Backup automático da API é JSON cifrado em `BACKUP_ROOT`, não exportação PostgreSQL transacional completa. `BACKUP_OBJECT_LABEL` é apenas rótulo; não faz upload. O disco local do Render Free é efêmero. Restaurabilidade de todos os dados e bancos não foi demonstrada; a rotina existente não substitui backup independente testado.
- O blueprint de produção gera o cliente Prisma no build. Execute as migrations do Neon em etapa separada com a conexão direta de cada banco. Consulte o [procedimento de migração e retorno](NEON.md).
- Há [staging local](LOCAL_STAGING.md) e carga curta de leitura com 10/50/100 usuários, mas não há staging remoto validado, teste de carga representativo de produção, recuperação PostgreSQL ou cobertura completa de isolamento entre tenants. QA e revisão jurídica seguem pendentes. Ver [QA_REPORT.md](QA_REPORT.md) e [PRIVACY.md](PRIVACY.md).

### Recomendação por etapa

1. **Sem capital:** desenvolvimento local, CI gratuito dentro das cotas e [Demo](DEMO.md) com dados fictícios. Custo de infraestrutura adicional estimado: US$ 0 dentro das franquias; não aceitar operações reais nem prometer SLA. Uma alternativa gratuita não elimina os riscos de parada, perda de dados e limites de uso.
2. Para o beta privado, validar o master Neon e um projeto por loja com dados fictícios antes de usar dados reais. Validar custos, isolamento, carga, migrations e restauração. O provisionador compartilhado no servidor continua restrito ao laboratório. No Neon, a criação de projetos e roles ocorre no executor administrativo separado.
3. Garantir cópias externas independentes e testadas, alertas, rotina de suporte e recursos mínimos para agir em falhas. Um único processo e uma instância de banco continuam sendo pontos únicos de falha; beta privado não implica alta disponibilidade nem capacidade para 50 estabelecimentos.

## Custos mensais de referência

Estimativas ilustrativas em **USD/mês**, consultadas em 12/12/2026; não são cotação, cobrança aprovada nem dimensionamento validado. Custos variam por região, imposto, câmbio, tráfego, retenção e alterações de preço. Valores são de catálogo, não recursos já contratados.

Hipóteses para a tabela: workspace Render Hobby US$ 0; um web service pago `0.5c-512mb` US$ 7; uma instância PostgreSQL paga `0.1c-256mb` US$ 6 mais US$ 0,30/GB-mês de armazenamento alocado; um banco lógico central e um por tenant na mesma instância; 0,1 GB de dados por tenant mais 0,1 GB central, sem crescimento nem folga, com alocação permitida de 1 GB ou múltiplos de 5 GB. Frontend estático, até 5 GB/mês de tráfego agregado e até 500 minutos de build Render ficam dentro da franquia assumida. GitHub Actions usa runners padrão em repositório público; conferir cotas e visibilidade reais. Em produção será preciso mais margem de armazenamento.

Para backup externo **a implementar e validar**, considera-se sete cópias diárias cifradas, cada uma com 0,05 GB por tenant mais 0,05 GB central, armazenadas em R2 Standard, com até 10 GB-mês grátis e operações dentro da franquia. O custo de execução é hipoteticamente zero apenas se a rotina for executada em computador próprio já disponível; energia, operação e disponibilidade não foram quantificadas, e um agendador hospedado pode cobrar. Em 12/12/2026 o excedente é US$ 0,015/GB-mês; a Cloudflare anuncia alteração para US$ 0,0185 para novas assinaturas a partir de 01/01/2027. O exemplo arredonda o excedente para GB inteiro. Verificar elegibilidade, meio de pagamento, impostos e eventual cobrança do Render pelo tráfego. Uma cópia externa só é válida após confirmar execução, retenção e restauração; o código atual não envia ao R2.

| Estabelecimentos | Dados previstos | Disco alocado | API + banco | Excedente backup R2 | Total estimado |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0,2 GB | 1 GB | US$ 13,30 | US$ 0,00 | US$ 13,30 |
| 5 | 0,6 GB | 1 GB | US$ 13,30 | US$ 0,00 | US$ 13,30 |
| 10 | 1,1 GB | 5 GB | US$ 14,50 | US$ 0,00 | US$ 14,50 |
| 25 | 2,6 GB | 5 GB | US$ 14,50 | US$ 0,00 | US$ 14,50 |
| 50 | 5,1 GB | 10 GB | US$ 16,00 | US$ 0,12 | US$ 16,12 |

Esses valores são **piso aritmético, não recomendação de capacidade**: 256 MB de RAM no banco e 512 MB na API podem ser insuficientes muito antes de 50 tenants. Não incluem staging remoto, armazenamento e retenção superiores, domínio, observabilidade paga, tráfego acima da franquia, suporte, impostos nem alta disponibilidade. Instâncias ou upgrades mudam a conta; por exemplo, PostgreSQL de 1 GB RAM custa US$ 19/mês mais armazenamento. Se cada tenant exigir sua própria instância paga, a fórmula mínima com 1 GB por instância é `US$ 7 + US$ 6,30 × (tenants + 1)` para API e bancos, antes de backups. A topologia real e os valores devem ser confirmados com o fornecedor.

### Limites relevantes

- Render Free web: suspende após 15 minutos sem tráfego; pode demorar cerca de um minuto para voltar; 750 horas gratuitas compartilhadas/mês, uma instância, sem disco persistente ou shell. Pode reiniciar sem aviso. Não fazer ping só para burlar suspensão: consome cota. Banco Free: 1 GB, um por workspace, 30 dias, sem backup ou pooling gerenciado. Planos atuais exibem até 100 conexões para instâncias menores que 8 GB; confirmar o limite efetivo do plano legado e reservar conexões administrativas.
- Render Hobby inclui 5 GB de saída e 500 minutos de build por mês; excedentes podem ser cobrados ou bloquear serviços/builds conforme pagamento e limites. Configurar orçamento e alertas, mas não presumir que todo limite seja teto rígido. Banco e frontend de staging separados podem gerar custo adicional.
- Cloudflare Pages Free é opção de frontend estático a avaliar: 500 builds/mês, um build simultâneo, arquivos até 25 MiB. Confirmar elegibilidade, termos comerciais, HTTPS e privacidade; não há migração realizada. R2 tem franquia Standard de 10 GB-mês, mas requer integração e governança próprias.
- Neon Free tem limites por projeto e por conta. Confira as franquias atuais, o consumo de sincronização e a janela de recuperação no provedor antes do piloto. A validação local não garante disponibilidade no provedor.
- GitHub Actions: runners padrão para repositórios públicos são gratuitos; repositórios privados usam franquia de computação e armazenamento da conta, com possível bloqueio ou cobrança após limites. Monitorar orçamento. GitHub Pages não é opção para SaaS comercial.

## Ambientes e configurações

| Ambiente | Proposta | Segurança e custo |
| --- | --- | --- |
| Desenvolvimento | Frontend e PostgreSQL locais, dados sintéticos e segredos locais ignorados pelo Git. | Não reutilizar dados nem chaves reais; não expor porta à internet. |
| Staging | API, banco central, bancos de tenants, frontend, chaves e contas próprios, em rede e URLs separadas; somente dados sintéticos. | Hospedagem e telemetria ainda não provisionadas; pode custar. Não usar banco ou credenciais de produção. |
| Produção | Serviços e PostgreSQL separados de staging; acesso limitado, backups externos, logs e alertas. | Não provisionado nem aprovado nesta revisão; arquitetura multi-tenant e custos dependem de validação. |

**Atenção:** no código atual `NODE_ENV=staging` escuta apenas `127.0.0.1`, não ativa cookie `Secure` nem HSTS e enfraquece algumas validações; portanto **não serve como configuração de staging público seguro**. Usar `NODE_ENV=production` para um staging remoto seguro bloqueia o provisionador exclusivo de staging. Separar estágio lógico de `NODE_ENV`, configurar bind e testar os controles antes de criar staging público; não habilitar esse provisionador em produção.

Variáveis por ambiente, guardadas no cofre/painel, nunca no repositório nem no frontend:

| Variável | Uso e cuidados |
| --- | --- |
| `DATABASE_URL` | Banco central específico do ambiente; TLS e menor privilégio, sem mostrar senha em logs. Bancos dos tenants usam URLs próprias cifradas. |
| `NODE_ENV`, `PORT` | `production` ativa validações e cookies seguros; Render fornece `PORT`. A ressalva de staging acima permanece. |
| `WEB_ORIGIN` | Origens HTTPS exatas permitidas, separadas por vírgula; não usar `*`; conferir frontend realmente publicado. |
| `AUTH_TOKEN_SECRET` | Aleatório, pelo menos 32 caracteres, diferente por ambiente; rotação invalida sessões. |
| `TENANT_DB_ENCRYPTION_KEY` | Chave de 32 bytes em base64; guardar cópia segura e planejar rotação, pois perda impede descriptografar URLs existentes. |
| `CRM_ADMIN_EMAIL`, `CRM_ADMIN_PASSWORD` | Identidade e senha do administrador mestre definidas pelo responsável, MFA e acesso mínimo. Não usar exemplos ou conta pessoal presumida. |
| `VITE_API_URL`, `VITE_BASE_PATH` | Configuração **pública de build** do frontend; URL HTTPS da API e base correta. Nunca colocar segredos em variáveis `VITE_`. |
| `PAYMENT_WEBHOOK_SECRET` | Somente se integração de pagamento for autorizada e configurada; credencial distinta por ambiente. Não habilitar cobranças reais na demo. |
| `BACKUP_ENABLED`, `BACKUP_ROOT`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_RETENTION_DAYS` | Só habilitar após solução externa e restauração testadas. `BACKUP_ROOT` é caminho local; `BACKUP_OBJECT_LABEL` não configura objeto remoto. Guardar chave de backup separada. |
| `SHARED_POSTGRES_ADMIN_URL`, `VITE_SHARED_PROVISIONING` | Apenas em laboratório autorizado; privilégios elevados e rota atual limitada a staging. Não configurar na API de produção. |

## HTTPS, saúde e observabilidade

- Usar HTTPS/TLS gerenciado com certificado válido tanto no frontend quanto na API; verificar renovação e redirecionamento. Exigir TLS na conexão ao banco. `sslmode=require` cifra mas **não garante validação de identidade do servidor**; seguir orientação do provedor para CA/hostname, em especial rede interna Render com certificado próprio. Bloquear acesso público ao banco ou restringir IPs conforme viabilidade do backup externo.
- A API expõe `GET /health` para verificar o banco central e `GET /live` para verificar o processo e o estado de manutenção. O blueprint de produção usa /live. Monitore também o banco de cada loja e os backups por meios independentes.
- Render registra logs da API e oferece métricas; conferir retenção e alertas reais. Acompanhamento externo de disponibilidade, alertas para 5xx, falha/idade de backup, espaço, conexões e consumo **a configurar e testar**, sem enviar dados pessoais, tokens ou URLs de conexão. Um monitor no mesmo processo não detecta queda do próprio processo. Definir plantão, prioridade e resposta; serviços externos gratuitos podem mudar ou exigir cadastro.
- Medir CPU, RSS, disco, latência p50/p95/p99, erros, filas offline, builds e tráfego. Alertas propostos: armazenamento 70/80%, conexões 60/75%, memória 70/85%, e backup fora da janela aprovada; ajustar com base em medição. O cache limita 20 clientes Prisma, cada URL provisionada usa até 5 conexões; central, deploys paralelos e administração adicionam conexões. Estabelecer orçamento de conexões e reduzir pools conforme medição antes de ampliar tenants.

## Backup e recuperação

Definir RPO/RTO com o responsável; os valores em [BACKUP.md](BACKUP.md) são objetivos, não resultados medidos. Backups reais devem cobrir banco central e **cada** banco de tenant, esquema, roles e dependências necessárias; fazer dumps consistentes ou recuperação gerenciada, com criptografia, chave fora do destino, acesso mínimo, retenção legal e cópia externa independente. Armazenamento de objetos ou agendador externo deve ser implementado/configurado separadamente, com orçamento aprovado. Não usar filesystem efêmero como única cópia.

Antes do beta: executar backup sem segredos nos logs, testar descriptografia, restaurar **em banco descartável**, verificar usuários, pedidos, pagamentos, integridade e isolamento, registrar duração, data e evidências; repetir periodicamente e após mudança de migração. Testes sintéticos existentes não comprovam recuperação PostgreSQL. Evitar sincronizar backups com dados pessoais para artefatos públicos de CI. Nunca restaurar diretamente sobre produção sem aprovação e plano de reconciliação das alterações posteriores.

## CI/CD e versão

- `quality.yml` executa instalação, Prisma generate, lint, typecheck, testes, build e Playwright em push/PR; resultados remotos e proteção de branch ainda precisam ser conferidos. Testes com mocks não substituem staging e PostgreSQL real.
- O workflow Pages foi alterado **localmente** para acionamento manual. O Blueprint local prepara `autoDeployTrigger: 'off'` para API e web; isso não altera configurações já ativas no Render até sincronização aprovada. Confirmar manualmente os gatilhos no painel antes de qualquer push: um Blueprint conectado pode sincronizar configurações separadamente do deploy. Não executar o workflow Pages para hospedar SaaS comercial.
- Exigir CI verde para o **mesmo SHA**, revisão, artefato identificável, migração validada e aprovação explícita do fundador antes do deploy manual de staging/produção. Regras de proteção e revisão de ambiente variam por plano; verificar efetividade. Os workflows ainda não impedem, por si sós, deploy manual ou auto-deploy externo.
- Versão proposta: `1.0.0-beta.1`, seguida de `1.0.0-beta.2` etc.; `1.0.0` somente após aprovação dos critérios. O pacote ainda está em `0.0.0`; não criar tag ou release até aprovação. Após estabilidade, SemVer: MAJOR para incompatibilidade, MINOR para funcionalidades compatíveis e PATCH para correções compatíveis. Registrar SHA, migrações, artefatos, mudanças e plano de reversão no release.

## Checklist de publicação

- [ ] Fundador aprova fornecedor, termos comerciais, custos, orçamento e publicação; não alterar DNS sem autorização específica.
- [ ] Staging independente com dados fictícios; fluxo real de autenticação, MFA, isolamento, QR, sincronização, cobrança e cancelamento validado. Não executar carga em produção.
- [ ] LGPD e contratos revisados; titular, canais, retenção e resposta a incidentes definidos.
- [ ] Banco central e todos os tenants inventariados; backup externo completo, recente e restauração comprovada em ambiente descartável.
- [ ] Separar migrações do build e de requisições automáticas; testar migrações compatíveis com versão anterior e plano de reversão.
- [ ] HTTPS, TLS do banco, segredos distintos, MFA, origem CORS, acessos e limites de rede verificados; sem segredos em frontend ou logs.
- [ ] CI remoto verde no SHA aprovado; testes de integração, segurança, desempenho e isolamento aprovados, inclusive métricas de memória e conexões.
- [ ] Health check e alertas exercitados; responsável de plantão, comunicação e janela de implantação definidos.
- [ ] Registrar versão, SHA e artefato anterior; obter autorização explícita antes de aplicar configuração, migração ou deploy.

## Checklist de reversão

- [ ] Detectar, registrar horário e impacto; suspender mudanças e avisar responsáveis, preservando logs e evidências.
- [ ] Avaliar compatibilidade da versão anterior com migrações e dados atuais; rollback de deploy **não** desfaz alterações no banco.
- [ ] Com autorização, reverter frontend/API para artefatos ou SHAs conhecidos; o plano Free mantém apenas os dois deploys anteriores para rollback no Render. Atenção ao PWA e service worker: validar versões em clientes e atualização de cache.
- [ ] Se incompatível ou dados comprometidos, restaurar primeiro em ambiente separado; verificar integridade e impacto de perda de alterações posteriores. Planejar reconciliação e obter autorização antes de trocar conexões ou restaurar produção.
- [ ] Confirmar `/health`, login, MFA, acesso isolado a tenants, pedidos e sincronização; monitorar erros e comunicar status. Documentar causa e lições.

## Fontes consultadas

- [Render: preços](https://render.com/pricing), [limites Free](https://render.com/docs/free), [Postgres e conexões](https://render.com/docs/postgresql-creating-connecting), [deploy](https://render.com/docs/deploys) e [Blueprint](https://render.com/docs/blueprint-spec).
- [GitHub Pages: limites e uso comercial](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) e [faturamento do Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions).
- [Cloudflare Pages: limites](https://developers.cloudflare.com/pages/platform/limits/) e [R2: preços](https://developers.cloudflare.com/r2/pricing/); [Neon: preços](https://neon.com/pricing); [SemVer](https://semver.org/).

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

## Validação local antes de deploy

```powershell
npm test
npm run typecheck
npm run lint
npm run build
npm run test:e2e
```

`db:deploy` altera o banco apontado por `DATABASE_URL`; não é um teste inofensivo. `pentest:local` precisa de API/banco de teste isolados e autorização; nunca apontar para produção por padrão.

## Staging compartilhado: apenas laboratório local

Defina:

```text
NODE_ENV=staging
SHARED_POSTGRES_ADMIN_URL=postgresql://usuario:senha@host:5432/brubar
VITE_SHARED_PROVISIONING=true
```

Essa configuração é apenas para laboratório isolado; `NODE_ENV=staging` não é apropriado para staging remoto público pelos motivos acima. O provisionador altera bancos e roles e requer credenciais privilegiadas; nunca apontá-lo para produção. O processo verifica banco existente antes de criar, mas isolamento ainda exige validação real.

## Executar piloto de bancos separados

Configure estas variáveis apenas no ambiente staging:

```text
NODE_ENV=staging
SHARED_POSTGRES_ADMIN_URL=postgresql://usuario_admin:senha@host:5432/brubar
VITE_SHARED_PROVISIONING=true
```

O usuário administrativo precisa:

- `CREATEDB`
- `CREATEROLE`
- Permissão para alterar owners de database staging
- Conectividade administrativa na instância

Não use o usuário operacional da aplicação como administrador.

Depois de provisionar dois tenants de piloto:

```powershell
$env:STAGING_DATABASE_A_URL="postgresql://role-a:senha@host:5432/brubar_tenant_a"
$env:STAGING_DATABASE_B_URL="postgresql://role-b:senha@host:5432/brubar_tenant_b"
npm run staging:cross-tenant
```

O comando consulta as identidades das duas conexões, não altera dados permanentes e retorna `INCONCLUSIVE`, pois isso não demonstra isolamento. A validação exige testar acessos cruzados de contas e credenciais reais em bancos descartáveis e distintos, além das rotas da API.

Para rollback de staging:

1. Desative o tenant no CRM.
2. Faça backup lógico do database staging.
3. Remova a URL criptografada do tenant no banco central.
4. Confirme que não existem conexões ativas.
5. Remova apenas o database staging piloto.
6. Remova o role específico.
7. Preserve o banco central e os bancos de produção.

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

## Homologação remota isolada

O [modelo separado](../render.staging.yaml) é uma proposta local. Confirmar no provedor a conta, a região, disponibilidade de planos, custos e os recursos a criar antes de aplicá-lo. Não associar o arquivo aos recursos de produção. O nome de um banco não comprova isolamento. Confirmar instância e proprietário independentemente. Criar bancos de teste por loja, com papéis próprios e dados fictícios, antes de validar o fluxo completo. O modelo inclui apenas o banco central.

1. Submeter o candidato a revisão em uma referência Git autorizada. Conferir os gatilhos existentes antes do envio. Registrar o SHA de 40 caracteres e exigir o workflow de qualidade verde para ele.
2. Usar `BRUBAR_STAGE=staging` com `NODE_ENV=production` na API remota. O laboratório local continua separado. O preflight ocorre antes das migrações e exige banco brubar_staging, origem HTTPS exclusiva, credenciais próprias e revisão identificada. Manter provisionamento compartilhado e cobrança automática desligados. Gerar uma chave aleatória exclusiva de 32 bytes em Base64 para TENANT_DB_ENCRYPTION_KEY e armazenar no cofre do ambiente.
3. Preencher WEB_ORIGIN e VITE_API_URL com as origens HTTPS exatas, sem barra final. Preferir subdomínios do mesmo domínio de homologação. Verificar cookies, MFA e CSRF no navegador final. Manter o banco e os segredos de produção fora do ambiente.
4. Conferir as revisões publicadas em /health da API e /release.json da web. A revisão vem de RENDER_GIT_COMMIT, GITHUB_SHA ou BRUBAR_RELEASE_SHA, nessa ordem. Sem identificador válido, o build local comum registra null. Não atribuir ao diretório modificado o SHA de um commit anterior.
5. Configurar as variáveis de repositório BRUBAR_MONITOR_ORIGIN, BRUBAR_WEB_ORIGIN e BRUBAR_EXPECTED_SHA. Executar manualmente [Brubar availability](../.github/workflows/monitor.yml). A execução agendada a cada 30 minutos só faz as verificações com BRUBAR_MONITOR_ENABLED=true. Confirmar falha controlada com SHA divergente, recebimento do aviso e recuperação. Configurar também detecção independente de ausência de execução. Nenhuma dessas opções foi ativada remotamente.
6. Antes de liberar dados reais, restaurar cópias externas em destinos vazios, conferir acessos e saldos, cronometrar recuperação e ensaiar retorno à versão anterior. Se o esquema for incompatível, suspender escritas e reconciliar alterações antes de trocar o banco. Não reverter migrações em produção por tentativa.

## Operação assistida após as correções locais

O ciclo de [backup PostgreSQL](BACKUP.md) precisa de executor, volume independente, cofre e alarmes. A API não agenda os novos comandos. Configurar o monitor externo com `BRUBAR_MONITOR_ORIGIN` apontando à origem HTTPS da API e executar `npm run monitor:health`. Ele verifica o serviço e sua conexão central via /health, sem acompanhar individualmente os bancos das lojas. Usar HTTP apenas no laboratório em 127.0.0.1. O limite de resposta é dez segundos. Encaminhar saída CRITICAL, código 1 ou ausência de execução ao plantão. Testar o recebimento antes do piloto.

Para operação manual, deixar `PAYMENT_WEBHOOK_PROVIDER` e `PAYMENT_WEBHOOK_SECRET` ausentes. As rotas automáticas ficam indisponíveis. Para qualquer instalação anterior que usava apenas o segredo, esta versão exige seleção explícita do provedor. TEST é restrito ao ambiente não produtivo. Não habilitar ASAAS ou MERCADO_PAGO até homologar o contrato de eventos e a assinatura com o provedor. Configurar o nome sozinho não implementa um gateway.

No cadastro manual, repetições com os mesmos dados recebem o registro anterior. Sem chave fornecida, a API deriva uma chave da loja, valor, método, data de pagamento, vencimento e tipo. Para pagamentos distintos que coincidam nesses campos, usar referências e chaves explícitas distintas após conciliação. A API recusa reaproveitamento com dados diferentes, redução do vencimento e reativação automática de assinatura cancelada pelo registro manual.
