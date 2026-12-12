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

O conflito mais simples é evitado no pull: uma entidade com mudança pendente local não é sobrescrita.
O servidor mantém tombstones e usa upsert por ID.
Mudanças concorrentes do mesmo campo continuam last-write-wins até existir versionamento por campo.
