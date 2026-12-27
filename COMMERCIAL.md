# Brubar! Clientes Fundadores

Plano de validação comercial sem investimento inicial, preparado em 12/12/2026. **Proposta interna, não é oferta contratual, depoimento, resultado obtido nem autorização para operar com dados reais.** As metas e condições abaixo dependem de aprovação do fundador e, quando aplicável, de revisão jurídica.

## 1. Estado atual e limites

O Brubar possui implementação de cardápio e pedidos por QR, mesas e comandas, estados de pedidos na cozinha, registro de pagamentos, histórico e relatórios de vendas, além de suporte por tickets e fluxo de solicitação de mudança de plano. A disponibilidade depende de plano, configuração e ambiente. O registro de PIX, dinheiro ou cartão é **registro operacional**: não afirmar processamento de pagamentos, emissão fiscal, integração com maquininha ou conciliação bancária automática. Não prometer integrações WhatsApp, fidelidade, cupons promocionais para o cliente final, estoque, permissões de equipe ou relatórios avançados: estão marcados como futuros/indisponíveis no catálogo de referência.

A [demo](docs/DEMO.md) usa exclusivamente dados fictícios e não faz cobranças. O QR abre uma sessão independente em cada dispositivo; a jornada compartilhada entre celular do cliente e cozinha em outro dispositivo **não é demonstrada pela demo local**. O [staging local](docs/LOCAL_STAGING.md) permite experimentar parte do sistema real com dados fictícios, mas não prova desempenho em produção.

**Porta de segurança:** a revisão atual não aprovou produção com dados reais. Antes de qualquer operação real, resolver e aprovar isolamento entre estabelecimentos, backup e restauração, monitoramento, testes de fluxos críticos, ambiente e hospedagem adequados, atendimento a incidentes, proteção de dados e documentos contratuais. Ver [QA](docs/QA_REPORT.md), [implantação](docs/DEPLOYMENT.md) e [minuta de privacidade](docs/PRIVACY.md). Até lá, fazer somente entrevistas e demonstrações com dados fictícios; não importar cardápios identificáveis, cadastros, pedidos ou pagamentos reais para demo/staging, nem substituir o processo operacional do estabelecimento.

## 2. Programa Clientes Fundadores

**Objetivo:** entender se a organização de pedidos e mesas resolve problemas reais de bares e restaurantes pequenos, se a equipe consegue usar o fluxo e se o empresário considera contratar o serviço após experimentá-lo.

**Vagas planejadas:** três estabelecimentos, identificados internamente como Piloto 1, 2 e 3. Selecionar perfis diferentes quando possível: atendimento de balcão, salão com mesas e operação com cozinha. Procurar negócios que aceitem conversar, tenham responsável acessível e possam avaliar uma demonstração de 20 a 30 minutos. Não prometer que as três vagas já estão preenchidas.

**Convite proposto, sujeito à aprovação:** participação voluntária em entrevistas e demonstração fictícia, sem pagamento pela conversa. Depois de concluídas as condições de segurança e contratação, propor um piloto de 30 dias com acompanhamento direto e feedback semanal. Gratuidade, preço após o piloto, cobrança, cancelamento, suporte, data de início e eventual condição especial de fundador precisam ser definidos por escrito e aprovados antes do convite comercial; não prometer desconto vitalício, exclusividade, disponibilidade permanente ou migração gratuita sem decisão explícita.

**Sem investimento inicial:** usar a demo local, reuniões presenciais ou ferramentas já disponíveis, formulário simples e planilha acessível somente ao fundador. Isso não significa custo zero de tempo, internet, deslocamento ou infraestrutura futura. Não contratar serviços nem coletar dados reais na demo. Contatos devem ser feitos individualmente e com respeito à preferência de quem receber; registrar interesse ou recusa sem disparos em massa.

**Critérios de entrada:** responsável aceita contato e esclarece o problema; acesso autorizado ao estabelecimento para demonstração; participação é voluntária; ninguém é obrigado a contratar. Dados de contato mínimos somente em ferramenta aprovada, com finalidade, acesso restrito e prazo de exclusão definido; não compartilhar senhas ou informações de clientes.

## 3. Organização dos três primeiros pilotos

| Etapa | Piloto 1 | Piloto 2 | Piloto 3 |
| --- | --- | --- | --- |
| Identificar e convidar | Pendente | Pendente | Pendente |
| Entrevista e demonstração fictícia | Pendente | Pendente | Pendente |
| Responsável e necessidade principal | A registrar | A registrar | A registrar |
| Condições comerciais e dados aprovados | Pendente | Pendente | Pendente |
| Pré-requisitos técnicos e jurídicos | Pendente | Pendente | Pendente |
| Início dos 30 dias e avaliação final | Não agendado | Não agendado | Não agendado |

Não recrutar com promessa de início imediato. Quando a operação real for aprovada, iniciar o Piloto 1 em janela de baixo movimento; iniciar o Piloto 2 apenas após revisar os incidentes iniciais e confirmar condições de suporte; repetir a avaliação antes do Piloto 3. Cada estabelecimento terá seu próprio dia 0 e sua própria janela de 30 dias. Não acelerar a entrada para cumprir a meta de três.

### Cronograma proposto por estabelecimento

- **Antes do dia 0:** entrevista, demonstração fictícia, autorização informada, condições aprovadas, linha de base, pré-requisitos e plano de contingência. Sem aprovação, permanece apenas na fase de descoberta.
- **Dia 0:** após liberação técnica e jurídica, implantação acompanhada, treinamento e teste em horário de baixo movimento; registrar hora de início, conclusão e responsáveis.
- **Dias 1 a 7:** acompanhamento diário acordado, verificar reconciliação de pedidos e incidentes, sem interromper o processo alternativo.
- **Dias 8 a 21:** revisão semanal com empresário e equipe; acompanhar os mesmos indicadores e priorizar problemas.
- **Dias 22 a 30:** concluir medições, entrevista final e decisão voluntária sobre continuidade. Documentar pendências e próximo contato.
- **Após dia 30:** encerrar ou formalizar continuidade sob condições aprovadas; acompanhar retenção na data definida, tratar exportação e dados conforme contrato e política aprovada.

## 4. Roteiro de apresentação comercial

**Abertura:** “Estou desenvolvendo o Brubar! para ajudar estabelecimentos a organizar mesas e pedidos. Gostaria de entender sua rotina e mostrar uma demonstração fictícia; não preciso de dados dos seus clientes.”

**Descoberta:** “Como um pedido chega à cozinha hoje? Onde ocorrem esperas, retrabalho ou erros? Como vocês conferem mesas e pagamentos? O que aconteceria se a internet caísse?” Ouvir antes de apresentar; registrar apenas respostas necessárias e hipóteses, sem prometer ganhos.

**Demonstração:** “Posso mostrar o cardápio por QR, o acompanhamento dos pedidos e o fechamento registrado no sistema. Nesta demonstração não há pagamento real e os dispositivos não compartilham pedidos.” Seguir o roteiro abaixo.

**Validação:** “O que seria útil ou inadequado na sua operação? Quem precisaria aprender a usar? Qual mudança justificaria adotar uma ferramenta?” Pedir exemplos sem solicitar nomes, dados de consumidores ou detalhes sensíveis.

**Próximo passo:** “Estamos organizando até três avaliações. Por enquanto, o piloto operacional depende de segurança, infraestrutura e condições comerciais aprovadas. Posso entrar em contato quando isso estiver definido?” Registrar somente a autorização e o próximo passo acordados; aceitar recusa sem insistência.

**Perguntas difíceis:** se perguntarem preço, apresentar o catálogo como referência sujeito à confirmação, não como preço negociado. Se perguntarem disponibilidade, backup, prazo de implantação ou suporte 24 horas, informar que não há compromisso aprovado ou validado. Não inventar depoimentos, clientes, números de economia, conformidade ou certificações.

## 5. Roteiro de demonstração

**Preparação:** abrir o [Brubar! Demo](docs/DEMO.md) em `http://127.0.0.1:5180/#demo` quando o servidor local estiver ativo; confirmar que a tela diz demo, sem sessão real. Essa URL é da máquina apresentadora e não abre no celular de outra pessoa. Não usar contas de staging como contas de clientes.

1. **Visão geral:** mostrar os indicadores fictícios, mesas ocupadas e disponíveis. Dizer que os números são exemplos, não resultados de clientes.
2. **Cardápio e QR:** mostrar categorias e produtos. Na opção **Cardápio QR**, explicar o acesso pelo QR e abrir o cardápio na própria demo. Caso seja usada uma publicação acessível por celular, explicar que cada navegador tem seus próprios dados fictícios e não compartilhará o pedido com o computador.
3. **Pedido:** escolher mesa e produto; enviar pedido fictício. Mostrar total com serviço simulado e explicar que nenhuma transação financeira é realizada.
4. **Cozinha:** avançar o mesmo pedido entre recebido, preparo, pronto e concluído no mesmo navegador. Demonstrar os estados, sem afirmar desempenho medido.
5. **Comanda e vendas:** fechar a conta simulada em **Mesas e comandas**, mostrar **Vendas** e distinguir relatório de registro de pagamento de emissão de documento fiscal ou pagamento real.
6. **Equipe e planos:** explicar que os perfis da demo são fictícios e não são contas reais. Apresentar os planos de referência, suas limitações e recursos futuros. Encerrar com as perguntas de feedback.
7. **Restauração:** após a apresentação, usar **Restaurar demonstração** e confirmar que somente os dados da demo no navegador são substituídos; não apagar dados ou armazenamento do aplicativo real.

O catálogo de referência no código é Essencial **R$ 49,90/mês**, Pro **R$ 99,90/mês** e Premium **R$ 199,90/mês**. Valores e recursos do CRM podem diferir; confirmar proposta individual antes de qualquer compromisso. Solicitação de mudança é submetida à análise administrativa; não prometer aplicação automática.

## 6. Checklist de implantação operacional

**Não executar com dados reais antes da porta de segurança da seção 1 e da autorização explícita.**

### Antes da visita

- [ ] Confirmar pessoa responsável, necessidade, horário de baixo movimento e meio de contato aprovado.
- [ ] Validar disponibilidade do ambiente autorizado, isolamento por tenant, limites do plano e permissões; não usar conta de outro estabelecimento.
- [ ] Confirmar contratos e política de privacidade revisados, canal para titulares, atendimento e responsabilidades do estabelecimento.
- [ ] Comprovar backup externo e restauração em ambiente descartável, saúde, monitoramento e acesso de suporte; documentar plano de retorno.
- [ ] Acordar período, preço/isenção, suporte, término, cancelamento, exportação e tratamento de dados por escrito. Não acionar cobrança sem consentimento e configuração aprovados.
- [ ] Definir linha de base e método manual de contagem, período de observação, amostra e responsável, sem coletar dados desnecessários de consumidores.

### Na implantação

- [ ] Criar estabelecimento no ambiente aprovado, conferir isolamento e enviar convite seguro ao responsável; ele define sua senha e configura MFA. Nunca solicitar ou registrar senha/código MFA.
- [ ] Cadastrar somente dados autorizados e necessários de produtos, preços, categorias e mesas; conferir valores com o responsável.
- [ ] Testar acesso, cardápio, QR, pedido, cozinha, comanda e relatório usando pedido de teste identificado; não registrar pagamento real no teste.
- [ ] Exercitar indisponibilidade e fila offline em janela controlada; anotar limitações, reconciliação e comportamento após reconexão. Confirmar que o estabelecimento tem processo alternativo em papel ou sistema atual.
- [ ] Treinar responsáveis do salão e cozinha, explicar conferência de pedidos, tickets e privacidade; manter lista mínima de responsáveis sem dados de consumidores.
- [ ] Registrar início/fim da implantação, pendências, aceite do responsável e janela de acompanhamento. Se falhar requisito crítico, não iniciar operação: retornar ao processo anterior.

### Acompanhamento e encerramento

- [ ] Conferir pedidos e incidentes diariamente na primeira semana; revisar semanalmente com o empresário.
- [ ] Manter processo alternativo até confirmação de estabilidade, registrar dados faltantes e não prometer recuperação automática de tudo.
- [ ] No término, apresentar resultados e incertezas, perguntar sobre continuidade sem pressão e cumprir as condições aprovadas de cancelamento, exportação e retenção.

## 7. Indicadores e coleta

Antes de cada medição, registrar estabelecimento pseudonimizado, período, quantidade observada, fonte e responsável. Acompanhar por estabelecimento e consolidar apenas com denominadores compatíveis. Se a amostra for zero ou não puder ser verificada, registrar **não medido**, nunca zero por padrão. Na fase fictícia, indicadores comerciais e operacionais reais permanecem **não medidos**.

| Indicador | Definição e coleta | Frequência |
| --- | --- | --- |
| Tempo de atendimento | Diferença entre chegada do cliente/solicitação e confirmação do pedido pelo atendente, em minutos. Antes e durante: medir manualmente ao menos 10 atendimentos comparáveis por período, registrando início/fim e mediana; não confundir com tempo de preparo. Se horários não existirem, não inferir. | Linha de base e semanal |
| Pedidos realizados | Quantidade de pedidos **únicos** confirmados no período, conciliada com registro operacional e relatório; separar QR e equipe quando verificável. Identificar período e mudanças de processo. | Diário |
| Pedidos perdidos | Intenções de pedido identificadas no registro independente que não aparecem como pedido confirmado após reconciliação. Taxa = perdidos / intenções identificadas × 100. Registrar fonte, causa e incerteza; registros independentes não garantem detecção de toda perda. | Diário |
| Pedidos duplicados | Pedidos confirmados adicionais para a mesma intenção, após conferência manual; não tratar dois pedidos legítimos parecidos como duplicados. Taxa = intenções com duplicação / intenções identificadas × 100; registrar também quantidade de cópias extras. | Diário |
| Falhas operacionais | Incidentes únicos por ID, início/fim, severidade, impacto, causa e solução; registrar falhas de sincronização e indisponibilidade sem dados sensíveis. Não confundir vários relatos do mesmo incidente com incidentes distintos. | Contínuo; revisão semanal |
| Tempo de implantação | Minutos entre início acordado da configuração e conclusão do teste de aceite; registrar interrupções e se importação/treinamento estão incluídos. Comparar apenas medições com mesmo escopo. | Dia 0 |
| Satisfação do empresário | Respostas de 1 a 5 no questionário, com data e quantidade de respostas; relatar distribuição e comentários anônimos, não extrapolar a três pilotos como pesquisa representativa. | Semanal e dia 30 |
| Conversão em assinatura | Número de estabelecimentos que formalizaram assinatura / número de pilotos elegíveis convidados a decidir × 100, por coorte de encerramento; excluir indecisos somente se a regra e a contagem forem informadas. Não confundir intenção verbal com assinatura. | No encerramento e após prazo acordado |
| Retenção | Estabelecimentos da coorte que continuam com assinatura ativa **e** registraram uso autorizado no marco / estabelecimentos que assinaram na coorte × 100. Registrar marco exato, por exemplo 30 dias após assinatura; ainda não disponível no dia 30 do piloto para quem assinar nesse dia. | D+30 após assinatura |

**Registro diário mínimo:** data; piloto 1/2/3; turno; número de intenções identificadas; pedidos confirmados únicos; perdidos; intenções com duplicação; cópias extras; incidentes e IDs; observações de qualidade. Sem nomes de consumidores, telefone, dados de cartão, capturas de tela com dados pessoais ou senha. Conciliação manual envolve incerteza e depende de disponibilidade de um registro independente.

## 8. Questionário de satisfação

Aplicar ao empresário ao final e, se ele concordar, semanalmente. Usar escala **1 = muito insatisfeito, 5 = muito satisfeito**, com opção “não utilizei/não sei”; não atribuir pontuação a respostas ausentes.

1. Facilidade de aprender e usar o sistema: 1–5 / não utilizei.
2. Clareza das mesas e comandas: 1–5 / não utilizei.
3. Clareza do fluxo de pedido por QR: 1–5 / não utilizei.
4. Acompanhamento dos pedidos na cozinha: 1–5 / não utilizei.
5. Confiança nos registros e relatórios: 1–5 / não utilizei.
6. Atendimento e resolução de dúvidas: 1–5 / não utilizei.
7. Qual problema foi mais bem atendido? Resposta aberta.
8. Qual tarefa ficou mais difícil ou faltou? Resposta aberta, sem dados pessoais.
9. Em escala de 0 a 10, qual a probabilidade de recomendar? Permitir “não sei”; a resposta não é depoimento público.
10. Você consideraria continuar após o piloto? Sim / não / ainda não sei. Em quais condições? A intenção não é contratação.

## 9. Formulário de feedback

**Preencher durante demonstração ou operação autorizada:**

- Piloto: 1 / 2 / 3; data; etapa: entrevista / demonstração / implantação / uso / encerramento.
- Perfil de quem responde: empresário / atendimento / cozinha / outro, sem nome de consumidor.
- Tarefa tentada e resultado esperado.
- O que ocorreu, impacto no atendimento e frequência: uma vez / às vezes / sempre / desconhecida.
- Contexto: navegador/dispositivo, conexão online/offline, horário aproximado e ID do pedido fictício ou referência interna sem dados pessoais.
- O que ajudaria e urgência percebida. Perguntar se deseja retorno e registrar contato somente no canal autorizado.
- Responsável pela triagem; ID do ticket; prioridade; decisão e data de resposta.

Não anexar senhas, códigos MFA, dados de cartão, documentos ou imagens com dados de terceiros. Pedir autorização separada antes de usar citações identificáveis ou divulgar qualquer relato; não publicar depoimentos presumidos.

## 10. Abertura e acompanhamento de tickets

No aplicativo com conta e sessão válidas: **Suporte → Novo ticket**; preencher assunto, tipo (**Dúvida**, **Acesso**, **Problema no sistema** ou **Privacidade ou dados**) e descrição. Confirmar o aviso de privacidade. A autorização de acesso temporário ao painel é opcional, específica do ticket e revogável; não equivale a autorização ampla de acesso aos dados. O acesso é limitado pelo sistema a uma sessão de até 30 minutos quando concedido. Consultar respostas no próprio ticket.

Para quem não consegue entrar ou não possui conta, definir e divulgar um canal alternativo antes do piloto real; **ainda não há canal público aprovado**, portanto não inventar e-mail ou telefone. Até existir canal, não prometer atendimento a pessoas sem login. Abrir pedidos de titulares conforme [PRIVACY.md](docs/PRIVACY.md), com verificação de identidade proporcional e sem exigir senha.

**Triagem proposta, não SLA contratado:** crítico = impossibilidade de operar, possível acesso indevido ou perda de dados; pausar uso e acionar responsável imediatamente. Alto = pedido, pagamento ou sincronização incorreta com alternativa limitada; tratar no mesmo período operacional quando possível. Normal = dúvida, melhoria ou falha com contorno; revisar na reunião semanal. Em todos os casos registrar ID, data/hora, impacto, responsável, medidas de contenção, atualização ao solicitante, encerramento e validação. Incidentes de dados pessoais seguem procedimento específico em privacidade, inclusive análise de comunicação à ANPD quando aplicável.

## 11. Critérios de sucesso propostos

Validar metas com o fundador **antes** do início; não são evidência de desempenho já obtido nem garantia comercial. Avaliar cada estabelecimento separadamente e informar amostra, datas, ausências e incidentes:

- **Segurança:** nenhum incidente crítico de acesso entre tenants, exposição, perda de dados ou cobrança indevida sem resolução e revisão; qualquer incidente crítico suspende o piloto até avaliação e autorização de retomada.
- **Uso e qualidade:** ao menos 80% dos dias operacionais planejados com coleta de dados suficiente; nenhum pedido identificado como perdido ou duplicado sem investigação e reconciliação. Informar limites da detecção manual.
- **Tempo:** mediana de atendimento no fim não superior à linha de base para amostras comparáveis de pelo menos 10 atendimentos em cada período; meta de implantação a definir depois de medir o primeiro, não inventar duração.
- **Experiência:** satisfação final de pelo menos 4/5 na pergunta de confiança e na de facilidade, quando respondidas; registrar respostas “não sei” e motivos de não resposta.
- **Viabilidade:** ao menos um empresário manifesta interesse informado em avaliar assinatura ao final; conversão real exige assinatura formal. Retenção só pode ser calculada no marco definido após a assinatura e não deve ser apresentada como alcançada no dia 30.
- **Decisão:** continuar, corrigir e repetir, ou encerrar; registrar a decisão por piloto, motivo, custos operacionais, riscos abertos e autorização antes de qualquer expansão. Não divulgar ganhos ou cases sem dados verificados e permissão.
## Atualização 2026-12-27

- Premium completo: relatórios avançados, cupons, fidelidade e estoque. WhatsApp em breve (2.0).
- Primeiro contato vende a reunião de demonstração, não o fechamento. Mencionar os vários planos.
- Lançamento com clientes fundadores; produção e domínio em janeiro.
