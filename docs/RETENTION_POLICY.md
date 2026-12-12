# Política de retenção e integridade financeira

## Comportamento anterior

A primeira implementação de retenção considerava pedidos pagos, cancelados e finalizados com mais de 20 dias como históricos expirados. Ela apagava os pedidos e pagamentos associados no IndexedDB local e no banco PostgreSQL do estabelecimento.

Esse comportamento foi descontinuado. Itens pessoais e operacionais não devem substituir registros financeiros.

## Comportamento atual

O Brubar usa três ciclos separados:

- Operação detalhada: padrão de 90 dias.
- Arquivo operacional: configurável até 2555 dias.
- Registro financeiro: padrão de 2555 dias, preservado em ledger independente.

Na localidade e no servidor:

- pedidos e pagamentos não são apagados pela retenção;
- pedidos antigos recebem `Cliente anonimizado`;
- itens detalhados podem ser removidos após o ciclo operacional;
- comentários de avaliação são anonimizados quando aplicável;
- totais, método de pagamento, data de fechamento, status e quantidade de itens são preservados no `FinancialLedger`;
- tombstones de sincronização não podem apagar uma venda ou pagamento.

## Dados pessoais

Os dados pessoais são tratados pelo princípio de minimização:

- nomes de cliente em pedidos QR são apagados ou substituídos por valor anonimizado;
- comentários de avaliação são removidos após anonimização;
- dados necessários ao atendimento ficam disponíveis somente pelo período operacional configurado;
- a retirada de dados pessoais não altera o ledger financeiro.

## Histórico e relatórios

O histórico oferece:

- filtro por data inicial e final;
- pesquisa por mesa, cliente ou pedido;
- filtro por status e forma de pagamento;
- paginação em lotes;
- comparação mensal e anual;
- exportação CSV;
- geração de PDF pela impressão do navegador;
- relatório diário com vendas, ticket médio e cancelamentos.

## Migração e segurança

A migration `20261212140000_safe_financial_history` é exclusivamente aditiva:

- cria `RetentionPolicy`;
- cria `FinancialLedger`;
- não exclui registros existentes;
- não altera valores financeiros existentes;
- não altera pedidos pagos;
- não adiciona exclusão automática por essa migration.

A migration não foi executada automaticamente nesta análise. Nenhuma exclusão ou migração destrutiva foi realizada.

## Testes

Os testes cobrem:

- retenção configurável;
- preservação de pedidos ativos;
- resumo diário;
- comparação mensal e anual;
- periodos e filtros;
- paginação;
- CSV seguro;
- criação de snapshot financeiro;
- integridade de pedidos arquivados.
