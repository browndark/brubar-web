# Política Offline-First

## Armazenamento local

O estabelecimento usa IndexedDB/Dexie em um banco separado por tenant.
A fila mantém UUID, entidade, operação, payload, tentativas, erro e horário de retry.
Tokens de sessão não são armazenados no IndexedDB nem no localStorage das sessões de tenant/CRM.

## Funciona offline

- Abrir e consultar mesas.
- Abrir pedidos e lançar produtos.
- Alterar produtos já carregados.
- Fechar contas com dados locais.
- Atualizar cozinha e produção já carregada.
- Consultar histórico já sincronizado.
- Consultar perfil e dados da conta em cache.
- Manter suporte visual e fila de sincronização.

## Depende de conexão

- Primeiro login.
- Renovação da sessão.
- Sincronização com outros dispositivos.
- Atualização da assinatura e entitlements.
- Tickets novos.
- Convites e CRM.
- Provisionamento de bancos.
- Webhooks e integrações externas.

## Políticas de vencimento

Se a assinatura vencer sem conexão:

1. Nenhum pedido aberto é descartado.
2. Nenhum histórico ou pagamento já local é apagado.
3. Operações já abertas continuam no dispositivo.
4. Novas operações podem entrar na fila local.
5. A API bloqueia mutations após a próxima sincronização confirmar a suspensão.
6. O histórico continua acessível ao estabelecimento.

## Sincronização

- Push antes do pull.
- Máximo de 500 operações por lote.
- Ordem por timestamp e UUID.
- Backoff entre falhas.
- Cursor local por tenant.
- Alterações locais pendentes evitam sobrescrita remota da mesma entidade.

## Conflitos

Uma entidade com mudança pendente não é sobrescrita silenciosamente no pull. O conflito é registrado em `syncConflicts` e o usuário pode manter a operação local. O servidor usa UUID de evento para idempotência e detecta pedidos com `updatedAt` mais antigo que a versão armazenada, retornando conflito HTTP 409.

Mudanças ainda podem exigir consolidação manual quando dois dispositivos alterarem itens diferentes da mesma comanda. A operação local nunca é descartada silenciosamente.

## Recuperação

- fechamentos inesperados preservam IndexedDB e `SyncQueue`;
- reenvios usam retry exponencial limitado;
- `pending`, `blocked`, `failed` e `conflict` ficam visíveis na interface;
- operações com 402/401/403 são preservadas até sessão/assinatura serem recuperadas;
- erros 5xx ficam pendentes e podem ser reprocessados manualmente;
- pull usa cursor timestamp+id para reconexão longa;
- eventos repetidos são idempotentes por `eventId`.

## Limite de comunicação entre dispositivos

Sem uma API/PostgreSQL acessível por HTTPS, dois celulares ou tablets não se comunicam em tempo real.
O modo local funciona apenas dentro do IndexedDB daquele navegador/dispositivo.
Com API online ativa, alterações sincronizam entre dispositivos após reconexão. Não é uma comunicação P2P nem LAN garantida sem um servidor intermediário.

## Validação automatizada

Os testes cobriram:

- operação persistida com fila pendente;
- reenvio após queda da API;
- 402, 401/403, 409 e 5xx;
- backoff exponencial limitado;
- reconciliação com cursor;
- idempotência de eventos;
- conflito entre entidade local e remota;
- bancos separados por tenant;
- banco anônimo após logout.

Resultado da última execução: 74 testes passaram.
