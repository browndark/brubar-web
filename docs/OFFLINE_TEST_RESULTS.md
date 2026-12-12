# Resultados dos testes offline-first

Data: 12/12/2026

## Resultado

- Build: passou.
- Testes: 74 passaram.
- Lint: passou.
- Ambientes externos não foram chamados nos testes.

## Cenários cobertos

### Internet cai durante pedido

- O pedido permanece no IndexedDB.
- Itens, quantidade e `updatedAt` são persistidos.
- A operação é mantida na SyncQueue sem remover dados.

### Dois dispositivos alteram a comanda

- A alteração remota não sobrescreve uma entidade com mudança local pendente.
- Um registro de conflito é criado.
- O usuário pode manter a operação local e reprocessar a fila.
- O servidor detecta timestamp mais antigo e retorna 409 em atualizações de Order.

### Navegador fechado durante operação

- IndexedDB preserva pedido e fila.
- O ack não é gerado no fechamento local, e o item permanece pendente até resposta válida da API.

### Reenvio de operações

- Eventos possuem UUID e `eventId` idempotente.
- Backoff limitado preserva o item.
- Resposta parcial não é tratada como ack completo.

### Reconexão longa

- Push precede pull.
- Cursor timestamp+id evita retransmissão ampla.
- Retentativas continuam até limite 500 por lote.

### Assinatura expirada

- HTTP 402 preserva a operação com status `BLOCKED`.
- Nenhum dado local é apagado.
- Sincronização volta após recuperação da assinatura.

### Falha parcial da API

- HTTP 401/403 mantém bloqueio de autenticação/assinatura.
- HTTP 409 mantém conflito.
- HTTP 5xx mantém retry e backoff.
- Respostas de sucesso incompletas não removem a fila.

## Isolamento por tenant

- Banco IndexedDB é separado por tenant: `brubar-local-{tenantId}`.
- Logout troca para `brubar-local-logged-out`.
- Troca de tenant ativa outro banco isolado.
- Dados do tenant anterior não são expostos no banco anônimo.

## Limite de comunicação

A sincronização entre dispositivos exige API/PostgreSQL online. Sem servidor acessível, não existe comunicação local P2P garantida entre celulares/tablets. Funciona apenas a persistência local de cada dispositivo.
