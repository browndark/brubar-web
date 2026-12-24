# Brubar! Demo

## Acesso

Inicie o frontend com `npm run dev` e acesse `http://localhost:5173/#demo` ou use a porta informada pelo Vite. Em uma publicação estática, acrescente `#demo` à URL base publicada. O endereço `#demo-menu` abre diretamente o cardápio fictício. A rota local `/demo` também funciona com um servidor que encaminhe rotas para o aplicativo; em GitHub Pages prefira o endereço com `#`.

A demo não é publicada automaticamente por estas alterações. Não é necessário criar serviços, bancos ou recursos pagos.

## Apresentação

1. Abra **Visão geral** para mostrar o estabelecimento, indicadores e mesas fictícias. Em **Mesas e comandas**, consulte as mesas livres e ocupadas.
2. Em **Cardápio QR**, exiba o QR Code ou selecione **Abrir cardápio**. Escolha mesa e produtos e envie um pedido fictício.
3. Use **Acompanhar na cozinha** e avance o pedido de recebido para preparo, pronto e concluído. Em **Mesas e comandas**, escolha **Fechar conta** para registrar um pagamento simulado; consulte **Vendas**.
4. Mostre os produtos, perfis fictícios e planos de referência. Os valores podem divergir do catálogo configurado no CRM; recursos futuros não são contratáveis.

Para escanear em um celular, a URL do QR precisa apontar para uma publicação acessível ao celular. `localhost` ou `127.0.0.1` em um computador não é acessível pelo celular. O QR abre uma **nova demonstração independente no navegador do celular**: pedidos não são transmitidos ao computador. Para demonstrar a jornada completa no mesmo estado, navegue entre cardápio e cozinha no mesmo navegador, ou em abas da mesma origem e perfil.

## Restauração e isolamento

**Restaurar demonstração** pede confirmação e substitui somente os dados da chave `brubar-demo-v1` no navegador atual. Não apaga outros dados locais, contas, bancos IndexedDB, filas nem configurações de tenants. A restauração em um dispositivo não afeta outros; abas da mesma origem recebem atualizações pelo evento de armazenamento. Limpar os dados do navegador também remove a demonstração.

A demonstração usa somente o catálogo e estado sintético locais; não inicia os módulos de CRM, login, banco de tenant ou sincronização e não envia pedidos ou pagamentos à API. Não inclui dados pessoais, cobrança, acesso administrativo ou conexão entre dispositivos. Os perfis de equipe não são contas de acesso. Não insira dados reais em ferramentas externas ou capturas.

Os pedidos são limitados a 30 por navegador, com no máximo 10 unidades por produto, seis produtos conhecidos e intervalo mínimo de dois segundos entre envios. Dados inválidos ou maiores que 30 KB são descartados ao carregar. São limites locais de demonstração, não controles de segurança ou limites de API: o usuário controla o próprio navegador e pode alterá-los. A hospedagem pública deve aplicar seus próprios limites e proteções de rede. A demo não deve ser ligada a um backend real sem uma revisão específica de isolamento, autorização, custos e abuso.

## Verificação

`npx vitest run src/domain/demo.test.ts` valida dados e limites. `npx playwright test e2e/demo.e2e.mjs` percorre o fluxo em desktop e celular, verifica a ausência de chamadas à API e confirma que a restauração preserva chaves locais externas à demo. Esses testes não verificam sincronização entre dispositivos, que não existe nesta versão.