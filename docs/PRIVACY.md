# Minuta de política de privacidade e inventário de tratamento

**MINUTA INTERNA, PENDENTE DE REVISÃO JURÍDICA E APROVAÇÃO. Não publicar como documento definitivo.** Reflete o código examinado em 12/12/2026, não uma certificação da configuração de produção. Controlador, identificação empresarial, contato público, encarregado e responsáveis pela operação: **a definir**. Não presumir que o e-mail administrativo de configuração seja um canal para titulares.

## 1. Escopo e agentes

O Brubar oferece software para gestão, pedidos por QR, assinaturas e suporte. Para cadastro, contratação, cobrança, acesso e suporte próprios, o Brubar tende a atuar como controlador. Para pedidos, avaliações e dados de funcionários inseridos pelo estabelecimento, este tende a ser o controlador e o Brubar, operador segundo suas instruções lícitas. A qualificação depende de quem decide a finalidade e os meios de cada operação, não apenas do contrato. Ambas as partes mantêm as responsabilidades impostas pela LGPD.

## 2. Dados, finalidade e hipótese legal proposta

As hipóteses abaixo são análises preliminares, sujeitas à validação do controlador e do jurídico. Execução contratual (LGPD art. 7º, V) exige contrato ou procedimento preliminar do qual o titular seja parte; não é justificativa automática para dados de funcionários ou terceiros. Legítimo interesse (art. 7º, IX) exige necessidade, transparência, avaliação de balanceamento e salvaguardas. Obrigação legal (art. 7º, II) exige identificação específica da norma e do registro.

| Fluxo e dados | Finalidade | Hipótese a avaliar | Destino/cópias |
| --- | --- | --- | --- |
| Cadastro do estabelecimento, nome do contato, e-mail, telefone, endereço e credenciais | Criar e administrar conta e contrato | Contrato quando o titular for parte; interesse legítimo para contatos de pessoa jurídica, com avaliação | CRM PostgreSQL; dispositivos autenticados; hospedagem |
| Senha protegida por hash, informações de sessão, MFA, endereço IP e identificadores de limitação | Autenticação, segurança e prevenção de abuso | Legítimo interesse com avaliação; eventual obrigação legal identificada caso a caso | CRM, navegador, logs e infraestrutura; chaves de limite podem conter IP e e-mail |
| Clientes QR: nome informado, mesa, produtos, quantidades, horário, valor, identificadores e situação | Encaminhar e acompanhar pedido do estabelecimento | Controlador do pedido avalia contrato com o titular, quando aplicável, ou outra base adequada | Banco do estabelecimento, sincronização, dispositivos autorizados; consulta de pedido por identificador |
| Equipe: nome, e-mail, papel e credenciais; nome de atendente em mesas/pedidos | Acesso, atribuição e operação | Estabelecimento avalia relação de trabalho, obrigação aplicável ou interesse legítimo; contrato do estabelecimento com Brubar não basta por si só | Dispositivos, banco do estabelecimento e eventos de sincronização |
| Pagamentos de pedidos: método, valor, troco, data e vínculo ao pedido; assinaturas: valor, período, referência e situação | Registro financeiro, cobrança, conciliação e prestação de contas | Contrato quando cabível; obrigação legal específica ou exercício regular de direitos quando aplicável | Bancos do estabelecimento e CRM, ledger, sincronização, backups |
| Avaliações, comentários, observações livres, mensagens e motivo de cancelamento | Atendimento, avaliação e suporte | Conforme finalidade e titular: contrato ou legítimo interesse avaliado; evitar dados excessivos | Banco do estabelecimento, CRM, eventos, dispositivos e backups |
| Auditoria, ações de suporte, eventos e registros técnicos | Segurança, rastreabilidade e investigação | Legítimo interesse avaliado; obrigação legal somente quando identificada | CRM, logs da infraestrutura e backups |

Campos livres podem revelar alergias, saúde ou outros dados sensíveis. Não solicitar esses dados sem necessidade; se forem indispensáveis, o controlador deve avaliar separadamente o art. 11 da LGPD, informar os titulares e adotar proteção adicional. Crianças e adolescentes exigem avaliação específica do melhor interesse e da legislação aplicável. Não há evidência suficiente para afirmar que inexistem dados sensíveis ou que todos os dados foram anonimizados.

## 3. Compartilhamento e fornecedores

- **Render:** configuração do repositório prevê API, hospedagem estática e PostgreSQL na região Oregon, Estados Unidos. Confirmar recursos ativos, subprocessadores, localização efetiva, retenções e contrato antes de publicar.
- **GitHub Pages/GitHub Actions:** há fluxo de publicação de frontend; o site compartilhado utiliza GitHub Pages. Pode receber dados técnicos de acesso; confirmar configuração e política do fornecedor.
- **Google Fonts:** a folha de estilos importa fontes de `fonts.googleapis.com` e `fonts.gstatic.com`, enviando requisições do navegador ao Google. Confirmar tratamento e localização efetiva.
- **Backups:** implementação opcional prevê arquivos cifrados e armazenamento configurável; o destino real e sua operação não foram confirmados. Os serviços citados como exemplos na documentação não são prova de contratação.
- **Pagamentos:** há registros manuais e código de webhook para provedores; integração e fornecedor efetivamente ativos não foram confirmados. Não afirmar que Asaas ou Mercado Pago foram contratados.
- **Estabelecimentos e equipe autorizada:** recebem pedidos e dados operacionais do seu estabelecimento. Suporte Brubar pode receber informações do ticket e, mediante autorização, acesso temporário ao painel. Autoridades poderão receber dados nas hipóteses legais.

Hospedagem e acesso fora do Brasil podem configurar transferência internacional. Antes do lançamento, confirmar países, contratos e subprocessadores, identificar hipótese do art. 33 da LGPD e instrumento exigido pela regulamentação da ANPD, inclusive cláusulas-padrão quando aplicáveis. Não declarar conformidade antes da verificação.

## 4. Armazenamento, segurança e retenção

O PWA utiliza IndexedDB e armazenamento de sessão/local no dispositivo; dados podem ficar offline e ser enviados posteriormente. A API usa CRM central e bancos por estabelecimento; eventos de sincronização e conflitos podem manter versões anteriores. Logs, exportações e backups são cópias adicionais. O código prevê autenticação, isolamento por estabelecimento, MFA em determinados fluxos e criptografia de segredos e backups quando configurados; não há garantia absoluta de segurança, backup ativo ou eliminação em todas as cópias.

A rotina padrão processa pedidos elegíveis após 90 dias, prazo operacional configurável; substitui nomes e remove comentários de avaliações nas tabelas principais, preservando itens e registros financeiros. Isso não comprova anonimização irreversível nem apaga automaticamente eventos, filas, conflitos, dispositivos, exportações ou backups. Os campos de arquivo e financeiro têm padrão de 2.555 dias, mas não constituem prazo legal validado nem automatizam a exclusão ao final. Consultar [RETENTION_POLICY.md](RETENTION_POLICY.md).

## 5. Direitos e atendimento

O titular pode solicitar confirmação, acesso, correção, anonimização, bloqueio ou eliminação quando cabíveis, portabilidade conforme regulamentação, informações de compartilhamento, oposição, revogação de consentimento e revisão de decisão exclusivamente automatizada nos termos da LGPD. Pode apresentar petição à ANPD e recorrer aos órgãos de defesa do consumidor quando cabível. O atendimento é gratuito nos termos da lei; direitos e exceções dependem do caso.

**Canal existente e limitado:** responsável com conta pode abrir, no Suporte Brubar, ticket **Privacidade ou dados**. O código exige autenticação e conta não arquivada; não atende toda pessoa sem login ou acesso. Consumidores e funcionários devem poder contatar o estabelecimento controlador; o respectivo canal ainda precisa ser fornecido pelo estabelecimento. **Canal público Brubar, alternativa acessível sem login e contato do encarregado, quando exigido, ainda não definidos: bloqueio para aprovação/publicação.** Não inserir informações empresariais fictícias.

## 6. Procedimento interno de requisições

1. Registrar protocolo, data de recebimento, contato seguro, natureza do pedido, controlador provável, prazo, responsável e andamento. Solicitar somente informações necessárias; não pedir senha nem cartão.
2. Verificar identidade e representação proporcionalmente ao risco; não enviar dados de terceiros. Encaminhar ao estabelecimento quando for controlador, com ciência do titular e sem compartilhar excessos.
3. Confirmar existência ou fornecer acesso simplificado imediatamente, ou declaração clara e completa em até 15 dias contados do requerimento, conforme art. 19 da LGPD e eventual regra específica aplicável; acompanhar demais prazos legais pertinentes. Não tratar 15 dias como prazo universal de exclusão.
4. Localizar dados em CRM, banco do tenant, dispositivos, eventos, filas, conflitos, logs, provedores, exportações e backups. Revisar base, direitos de terceiros, obrigações e ordem de preservação antes de corrigir, bloquear ou excluir. Notificar destinatários conforme art. 18, § 6º, quando aplicável.
5. Responder por canal seguro, justificar limites e guarda remanescente, registrar providências e acompanhar expiração de backups e dispositivos offline. Não prometer exclusão integral automática: não existe mecanismo completo comprovado para todas as cópias. Na restauração de backup, reaplicar restrições antes de disponibilizar dados.

## 7. Incidentes

Detectar e registrar data da ciência, fontes e evidências; restringir acesso e credenciais afetadas sem destruir evidências; acionar responsável interno e jurídico; identificar dados, titulares, sistemas, fornecedores, consequências e medidas de mitigação. O operador deve comunicar o controlador sem demora injustificada e fornecer informações para sua avaliação. O controlador deve avaliar risco ou dano relevante e, quando cabível, comunicar ANPD e titulares, observando o prazo e condições da Resolução CD/ANPD nº 15/2024, inclusive regras diferenciadas se aplicáveis; não aguardar investigação completa quando a comunicação inicial for necessária. Complementar informações e documentar decisões, causa, recuperação e lições aprendidas. Definir plantão, contato e plano de comunicação antes da operação.

## Fontes para revisão

- [LGPD, Lei nº 13.709/2018](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm), especialmente arts. 7, 11, 15 a 20, 33, 37, 39, 41 e 46 a 48.
- [ANPD: comunicação de incidente de segurança](https://www.gov.br/anpd/pt-br/assuntos/incidente-de-seguranca) e Resolução CD/ANPD nº 15/2024.
- [Marco Civil da Internet, Lei nº 12.965/2014](https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2014/lei/l12965.htm).
- [Código de Defesa do Consumidor](https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm), quando aplicável.