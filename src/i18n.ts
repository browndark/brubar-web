// Idioma da interface: preferência SOMENTE deste dispositivo (localStorage).
// Não sincroniza com o servidor, não altera a conta nem outros usuários/dispositivos.
// Padrão: Português (Brasil). Opção: English.
export type AppLanguage = 'pt-BR' | 'en'
const storageKey = 'brubar-language'
let current: AppLanguage = 'pt-BR'
try { if (localStorage.getItem(storageKey) === 'en') current = 'en' } catch { /* sem storage */ }
export function getLanguage(): AppLanguage { return current }
export function getLocale(): string { return current === 'en' ? 'en-US' : 'pt-BR' }

const dictionary: Record<string, string> = {
  'Mesas': 'Tables', 'Pedidos': 'Orders', 'Cardápio': 'Menu', 'Cozinha': 'Kitchen', 'Histórico': 'History',
  'Suporte': 'Support', 'Configurações': 'Settings', 'Minha assinatura': 'My subscription', 'Sair': 'Sign out',
  'Turno aberto': 'Shift open', 'Nova mesa': 'New table', 'Mapa de mesas': 'Table map', 'Visão do salão': 'Dining room view',
  'Cada mesa tem seu QR de atendimento. Toque para abrir as comandas.': 'Each table has its own service QR code. Tap to open its tabs.',
  'OPERAÇÃO DE HOJE': "TODAY'S OPERATION", 'Faturamento bruto hoje': 'Gross revenue today', 'Ticket médio hoje': 'Average ticket today',
  'Pedidos em andamento': 'Orders in progress', 'Livre': 'Free', 'Em atendimento': 'In service', 'Aguardando pagamento': 'Awaiting payment',
  'Sem atendimento': 'No service', 'QR da mesa': 'Table QR', 'Comandas da mesa': 'Table tabs', 'Comanda do salão': 'Dining room tab',
  'Comanda vazia': 'Empty tab', 'Salão': 'Dining room', 'Abrir comanda': 'Open tab', 'Fechar comanda': 'Close tab',
  'Toque em um produto para adicionar': 'Tap a product to add it', 'Sem itens lançados': 'No items added',
  'Total sem taxa': 'Total without service charge', 'Total': 'Total', 'Subtotal': 'Subtotal', 'Itens': 'Items',
  'Conferir e receber': 'Review and take payment', 'Forma de pagamento': 'Payment method', 'Dinheiro': 'Cash',
  'Débito': 'Debit', 'Crédito': 'Credit', 'Outro': 'Other', 'Pagamento instantâneo': 'Instant payment',
  'Registrar troco': 'Record change', 'Sem dados de cartão': 'No card details', 'Registro manual': 'Manual record',
  'Confirmar pagamento': 'Confirm payment', 'Total a pagar': 'Total to pay',
  'Adicionar taxa de serviço (opcional)': 'Add service charge (optional)', 'Retirar taxa de serviço': 'Remove service charge',
  'Copiar código Pix (copia e cola)': 'Copy Pix code (copy and paste)', 'Código copiado': 'Code copied',
  'Cliente escaneia e paga o valor exato desta comanda. Confira o recebimento no banco antes de confirmar.': 'The customer scans and pays the exact amount of this tab. Check receipt in your bank app before confirming.',
  'Nenhuma chave Pix cadastrada. Cadastre em Configurações > Recebimento por Pix para gerar o QR Code com o valor da comanda.': 'No Pix key registered. Add one in Settings > Pix receiving to generate the QR code with the tab amount.',
  'Pagamento registrado no Brubar. Este comprovante de comanda não tem valor fiscal; emita a NFC-e pelo emissor fiscal quando exigida. Dados de cartão não são armazenados.': 'Payment recorded in Brubar. This tab receipt has no tax value; issue the NFC-e through your tax issuer when required. Card details are not stored.',
  'Voltar': 'Back', 'Cancelar': 'Cancel', 'Agora não': 'Not now', 'Pesquisar': 'Search', 'Status': 'Status',
  'Situação': 'Status', 'Pagamento': 'Payment', 'Horário': 'Time', 'Tipo': 'Type', 'Nome': 'Name', 'Telefone': 'Phone',
  'Endereço': 'Address', 'Cidade': 'City', 'Categoria': 'Category', 'Descrição': 'Description', 'Setor': 'Section',
  'Estabelecimento': 'Establishment', 'Conta': 'Account', 'Senha': 'Password', 'Nova senha': 'New password',
  'Senha da conta': 'Account password', 'Tema': 'Theme', 'Claro': 'Light', 'Escuro': 'Dark', 'Contraste': 'Contrast',
  'Padrão': 'Standard', 'Alto contraste': 'High contrast', 'Brilho': 'Brightness', 'Idioma': 'Language',
  'Português (Brasil)': 'Portuguese (Brazil)', 'Inglês': 'English',
  'Aparência e acessibilidade': 'Appearance and accessibility',
  'Use alto contraste em telas com muita luz. O brilho afeta somente esta aplicação.': 'Use high contrast on bright screens. Brightness affects only this app.',
  'O idioma vale somente para este dispositivo e não altera a conta nem outros usuários.': 'Language applies only to this device and does not change the account or other users.',
  'Som de abertura': 'Opening sound', 'Silencie a animação inicial do aplicativo.': 'Mute the app opening animation.',
  'Salvar alterações': 'Save changes', 'Confira os dados antes de salvar.': 'Check the details before saving.',
  'PREFERÊNCIAS DO SISTEMA': 'SYSTEM PREFERENCES',
  'Ajuste os dados do negócio e a leitura da tela para cada ambiente.': 'Adjust business details and screen readability for each environment.',
  'Esses dados aparecem na operação e nos registros.': 'These details appear in operations and records.',
  'Taxa de serviço (%)': 'Service charge (%)', 'Taxa de serviço padrão (%)': 'Default service charge (%)',
  'A taxa é opcional: o fechamento inicia sem ela e o operador adiciona ou retira no pagamento. Ao salvar, o percentual novo vale para as comandas abertas e para os próximos pedidos pelo QR da mesa.': 'The charge is optional: checkout starts without it and the operator adds or removes it at payment. When saved, the new percentage applies to open tabs and upcoming table-QR orders.',
  'Pedidos finalizados e cancelados saem da cozinha após 1 hora. Você também pode arquivá-los manualmente; eles continuam no Histórico.': 'Finished and canceled orders leave the kitchen after 1 hour. You can also archive them manually; they remain in History.',
  'Recebimento por Pix': 'Pix receiving', 'Chave Pix': 'Pix key', 'Nome do recebedor': 'Receiver name',
  'Geral': 'General', 'Funcionários': 'Employees', 'Aparência': 'Appearance', 'Retenção': 'Retention',
  'Dados do dispositivo': 'Device data', 'Categorias de configurações': 'Settings categories',
  'Logs do sistema': 'System logs', 'Todos os níveis': 'All levels', 'Informações': 'Information',
  'Avisos': 'Warnings', 'Erros': 'Errors', 'Aviso': 'Warning', 'Erro': 'Error', 'Info': 'Info',
  'Buscar nos logs': 'Search logs', 'Copiar logs': 'Copy logs', 'Baixar logs': 'Download logs', 'Limpar logs': 'Clear logs',
  'Filtrar logs por nível': 'Filter logs by level', 'Limpar todas': 'Clear all', 'Você não tem notificações.': 'You have no notifications.',
  'Foto de perfil do estabelecimento': 'Establishment profile photo', 'Enviar foto': 'Upload photo', 'Trocar foto': 'Change photo', 'Remover foto': 'Remove photo', 'Enviando...': 'Uploading...',
  'Aparece no painel e em destaque no cardápio do QR. A foto fica em arquivo local no servidor, fora do banco de dados.': 'Shows in the panel and highlighted on the QR menu. The photo is a local file on the server, outside the database.',
  'Nenhum log neste filtro ainda. Os acontecimentos aparecem aqui conforme o sistema é usado.': 'No logs in this filter yet. Events appear here as the system is used.',
  'Cadastre a chave Pix do estabelecimento. No fechamento, ao escolher PIX, o Brubar gera o QR Code já com o valor exato da comanda (com ou sem taxa de serviço) e o código copia e cola.': 'Register the establishment Pix key. At checkout, choosing PIX makes Brubar generate the QR code with the exact tab amount (with or without service charge) plus the copy-and-paste code.',
  'CPF, CNPJ, e-mail, telefone com DDD ou chave aleatória': 'CPF, CNPJ, email, phone with area code, or random key',
  'Por segurança, alterar a chave Pix, o recebedor ou a cidade pede a senha de login da conta ao salvar. Confira no aplicativo do banco se o pagamento caiu antes de confirmar no Brubar: o QR é gerado no aparelho e o sistema não lê sua conta. O comprovante da comanda não tem valor fiscal; a nota ao consumidor (NFC-e, conforme o estado e o regime do CNPJ) continua sendo emitida pelo emissor fiscal do estabelecimento.': 'For security, changing the Pix key, receiver, or city asks for the account login password when saving. Check your bank app to confirm payment arrived before confirming in Brubar: the QR is generated on the device and the system does not read your account. The tab receipt has no tax value; the consumer invoice (NFC-e, per state and CNPJ regime) is still issued by the establishment tax issuer.',
  'Confirmar alteração do Pix': 'Confirm Pix change', 'Confirmar e salvar alterações': 'Confirm and save changes',
  'Senha incorreta. A chave Pix não foi alterada.': 'Incorrect password. The Pix key was not changed.',
  'Não foi possível confirmar a senha.': 'Could not confirm the password.',
  'Retenção e proteção financeira': 'Retention and financial protection',
  'Os dados pessoais são retirados da operação antiga. Totais, pagamentos e relatórios financeiros são preservados em ledger.': 'Personal data is removed from old operations. Totals, payments, and financial reports are preserved in the ledger.',
  'Operação detalhada (dias)': 'Detailed operations (days)', 'Arquivo operacional (dias)': 'Operational archive (days)',
  'Retenção financeira (dias)': 'Financial retention (days)',
  'Padrão seguro: 90 dias de operação detalhada e 2555 dias de registros financeiros. Ajustes não apagam histórico automaticamente nem migram dados existentes.': 'Safe default: 90 days of detailed operations and 2555 days of financial records. Changes do not erase history automatically or migrate existing data.',
  'Dados deste dispositivo': 'This device data',
  'O Brubar salva a operação localmente para funcionar sem internet.': 'Brubar saves operations locally so it works without internet.',
  'Limpar cache do app': 'Clear app cache', 'Reprocessar operações pendentes': 'Reprocess pending operations',
  'Apagar dados e refazer cadastro': 'Erase data and register again',
  'Configurações e retenção salvas': 'Settings and retention saved',
  'Chave Pix inválida. Use CPF, CNPJ, e-mail, telefone com DDD ou chave aleatória.': 'Invalid Pix key. Use CPF, CNPJ, email, phone with area code, or a random key.',
  'Taxa de serviço inválida. Use um valor entre 0% e 100%.': 'Invalid service charge. Use a value between 0% and 100%.',
  'CADASTRO DO CARDÁPIO': 'MENU REGISTRATION', 'CARDÁPIO': 'MENU', 'Comidas': 'Food', 'Bebidas': 'Drinks',
  'Comida': 'Food', 'Bebida': 'Drink', 'Novo produto': 'New product', 'Salvar produto': 'Save product',
  'Nome do produto': 'Product name', 'Preço (R$)': 'Price (R$)', 'Ingredientes ou detalhes': 'Ingredients or details',
  'Cadastre livremente comidas, bebidas e preços do seu estabelecimento.': 'Freely register your establishment food, drinks, and prices.',
  'Cardápio vazio': 'Empty menu', 'Use Novo produto para cadastrar o primeiro item.': 'Use New product to register the first item.',
  'Sem descrição': 'No description', 'Disponível': 'Available', 'Produto desativado': 'Product deactivated',
  'Desativar produto': 'Deactivate product', 'Ativar produto': 'Activate product', 'Editar produto': 'Edit product',
  'Ex.: Hambúrgueres, Refrigerantes': 'E.g.: Burgers, Soft drinks',
  'Pedidos e vendas': 'Orders and sales',
  'Cada comanda é separada por mesa e cliente. Pedidos concluídos e cancelados continuam no histórico para conferência.': 'Each tab is separated by table and customer. Completed and canceled orders remain in history for review.',
  'Nenhum pedido ainda': 'No orders yet', 'Abra uma mesa ou receba um pedido pelo QR da mesa.': 'Open a table or receive an order through the table QR.',
  'Avaliação do cliente': 'Customer review', 'Avaliação do cliente:': 'Customer review:', 'Sem comentário': 'No comment',
  'Recebido': 'Received', 'Preparando': 'Preparing', 'Pronto': 'Ready', 'Finalizado': 'Finished', 'Cancelado': 'Canceled',
  'KDS · PRODUÇÃO': 'KDS · PRODUCTION', 'Começar preparo': 'Start preparing', 'Finalizar pedido': 'Finish order',
  'Cancelar pedido': 'Cancel order', 'Arquivar no histórico': 'Archive to history',
  'HISTÓRICO OPERACIONAL': 'OPERATIONAL HISTORY', 'Histórico de pedidos': 'Order history',
  'Pesquisar histórico': 'Search history', 'Mesa, cliente ou pedido': 'Table, customer, or order',
  'Exportar CSV': 'Export CSV', 'Gerar PDF': 'Generate PDF', 'Período': 'Period', 'Data inicial': 'Start date',
  'Data final': 'End date', 'Anterior': 'Previous', 'Próxima': 'Next', 'Ano': 'Year', 'Comparação anual': 'Yearly comparison',
  'COMPARAÇÃO': 'COMPARISON', 'FINANCEIRO': 'FINANCIAL', 'Faturamento bruto': 'Gross revenue', 'Ticket médio': 'Average ticket',
  'Cancelamentos': 'Cancellations', 'Avaliação média do cliente': 'Average customer rating', 'Sem avaliações': 'No reviews',
  'Nenhum pedido neste período': 'No orders in this period', 'Mesa/cliente': 'Table/customer',
  'Avaliação (nota)': 'Review (rating)', 'Avaliação (comentário)': 'Review (comment)', 'Avaliação (data/hora)': 'Review (date/time)',
  'Sem ano anterior para comparar.': 'No previous year to compare.',
  'MINHA ASSINATURA': 'MY SUBSCRIPTION', 'SEU PLANO': 'YOUR PLAN', 'Plano atual': 'Current plan',
  'Plano contratado': 'Contracted plan', 'Plano': 'Plan', 'Gerencie seu plano, cobrança e recursos disponíveis.': 'Manage your plan, billing, and available features.',
  'Renovação': 'Renewal', 'Não definida': 'Not set', 'Não definido': 'Not set', 'Não informado': 'Not provided',
  'Em período de teste': 'In trial period', 'Período de teste ativo': 'Trial period active', 'Período de teste encerrado': 'Trial period ended',
  'Limites do plano': 'Plan limits', 'Limite de usuários': 'User limit', 'Usuários': 'Users', 'UTILIZAÇÃO': 'USAGE',
  'Funcionalidades disponíveis': 'Available features', 'Incluído no seu plano': 'Included in your plan',
  'Não incluído neste plano': 'Not included in this plan', 'Não incluído': 'Not included', 'INCLUÍDO': 'INCLUDED',
  'Acesso disponível neste plano': 'Access available on this plan', 'Em breve — não disponível': 'Coming soon — not available',
  'Histórico de pagamentos': 'Payment history', 'Cobrança da assinatura': 'Subscription billing',
  'Nenhum pagamento registrado pela equipe Brubar.': 'No payments recorded by the Brubar team.',
  'Pago em': 'Paid on', 'Período válido até': 'Valid until', 'Pagamento manual': 'Manual payment',
  'O Brubar registra cada pagamento recebido.': 'Brubar records each payment received.',
  'Ver planos e solicitar upgrade': 'View plans and request upgrade', 'Escolha seu plano': 'Choose your plan',
  'Plano recomendado': 'Recommended plan', 'O Plano recomendado está destacado': 'The recommended plan is highlighted',
  'Seu plano atual': 'Your current plan', 'Upgrade e downgrade dependem da aprovação do CRM.': 'Upgrades and downgrades require CRM approval.',
  'Solicitar cancelamento': 'Request cancellation', 'Cancelamento solicitado': 'Cancellation requested',
  'CANCELAMENTO': 'CANCELLATION', 'Motivo': 'Reason', 'Conte-nos brevemente o motivo do cancelamento': 'Briefly tell us the cancellation reason',
  'O cancelamento só é confirmado pelo Brubar. A assinatura permanece ativa até a equipe concluir o atendimento.': 'Cancellation is only confirmed by Brubar. The subscription stays active until the team completes the request.',
  'FUNCIONALIDADE PREMIUM': 'PREMIUM FEATURE', 'Premium': 'Premium',
  'Acesse sua conta para consultar os dados da assinatura.': 'Sign in to view subscription details.',
  'Não foi possível carregar sua assinatura.': 'Could not load your subscription.',
  'Não foi possível carregar o perfil.': 'Could not load the profile.',
  'Não foi possível solicitar o upgrade.': 'Could not request the upgrade.',
  'Seu plano solicitado está registrado no CRM e será atualizado pela equipe.': 'Your requested plan is recorded in the CRM and will be updated by the team.',
  'Gestão básica': 'Basic management', 'Gestão completa': 'Complete management', 'Pedidos digitais': 'Digital orders',
  'Resumo diário e histórico': 'Daily summary and history', 'Produtos': 'Products',
  'Suporte Brubar': 'Brubar support', 'Abra um ticket pela aba Suporte.': 'Open a ticket in the Support tab.',
  'Central de notificações': 'Notification center', 'Notificações': 'Notifications',
  'Você não tem notificações.': 'You have no notifications.', 'Marcar como lida': 'Mark as read',
  'Marcar todas como lidas': 'Mark all as read', 'Aviso de cobrança': 'Billing notice',
  'Não foi possível carregar as notificações.': 'Could not load notifications.',
  'Não foi possível atualizar a notificação.': 'Could not update the notification.',
  'Não foi possível marcar as notificações como lidas.': 'Could not mark notifications as read.',
  'Sincronizado': 'Synced', 'Sincronizando': 'Syncing', 'Offline': 'Offline',
  'Ainda não foi possível sincronizar. Operações preservadas.': 'Could not sync yet. Operations preserved.',
  'Operações pendentes reprocessadas.': 'Pending operations reprocessed.',
  'Cache do app limpo. Seus dados foram preservados.': 'App cache cleared. Your data was preserved.',
  'A API online não está configurada.': 'The online API is not configured.',
  'Conflito detectado com uma alteração remota. Operação mantida localmente.': 'Conflict detected with a remote change. Operation kept locally.',
  'Conflitos encerrados mantendo os dados locais.': 'Conflicts closed keeping local data.',
  'Não há conflitos para resolver.': 'No conflicts to resolve.',
  'Falha desconhecida ao sincronizar.': 'Unknown sync failure.',
  'A limpeza do histórico aguarda a conexão.': 'History cleanup is waiting for connection.',
  'Falha ao limpar o histórico.': 'Failed to clean history.',
  'Entrar no Brubar!': 'Enter Brubar!', 'E-mail de acesso': 'Access email', 'E-mail': 'Email',
  'Use o e-mail e a senha do administrador para iniciar o turno.': 'Use the administrator email and password to start the shift.',
  'Esqueci minha senha': 'Forgot my password', 'Voltar para o login': 'Back to login',
  'Defina sua nova senha': 'Set your new password', 'Confirme a nova senha': 'Confirm the new password',
  'Você entrou com a senha temporária. Defina agora a sua própria senha para continuar.': 'You signed in with the temporary password. Set your own password now to continue.',
  'SENHA TEMPORÁRIA': 'TEMPORARY PASSWORD', 'Redefinir minha senha': 'Reset my password',
  'Solicitar redefinição': 'Request reset', 'Confirmar solicitação': 'Confirm request', 'Corrigir e-mail': 'Fix email',
  'Informe o e-mail de acesso e confirme a solicitação. O administrador do Brubar será notificado no CRM para resetar a sua senha.': 'Enter your access email and confirm the request. The Brubar administrator will be notified in the CRM to reset your password.',
  'Não foi possível enviar a solicitação agora.': 'Could not send the request now.',
  'Não foi possível redefinir a senha.': 'Could not reset the password.',
  'Senha redefinida. Entre com a nova senha.': 'Password reset. Sign in with the new password.',
  'Sessão de troca de senha inválida. Entre novamente com a senha temporária.': 'Invalid password-change session. Sign in again with the temporary password.',
  'Você está offline. Reconecte-se para acessar sua conta.': 'You are offline. Reconnect to access your account.',
  'Mínimo 8 caracteres, maiúscula, número e símbolo': 'Minimum 8 characters, uppercase, number, and symbol',
  '(mínimo 6 caracteres)': '(minimum 6 characters)',
  'PRIMEIRO ACESSO': 'FIRST ACCESS', 'CADASTRO': 'REGISTRATION', 'Criar estabelecimento': 'Create establishment',
  'Nome do estabelecimento': 'Establishment name', 'Administrador': 'Administrator',
  'Cadastre os dados do estabelecimento e crie o administrador. Seus números e seu cardápio começam vazios.': 'Register the establishment details and create the administrator. Your numbers and menu start empty.',
  'Estabelecimento criado. Cadastre seu primeiro produto e mesa.': 'Establishment created. Register your first product and table.',
  'Apagar dados locais e refazer cadastro': 'Erase local data and register again',
  'Esse processo apaga os dados locais deste dispositivo e permite cadastrar o estabelecimento novamente.': 'This process erases this device local data and lets you register the establishment again.',
  'CONTROLE DO ESTABELECIMENTO': 'ESTABLISHMENT CONTROL', 'Configure seu salão': 'Set up your dining room',
  'Nome da mesa': 'Table name', 'Salvar mesa e criar QR': 'Save table and create QR', 'Cria a mesa e o QR dela': 'Creates the table and its QR',
  'Ao salvar, o QR de atendimento desta mesa é criado automaticamente para imprimir e deixar na mesa.': 'When saved, this table service QR is created automatically to print and leave on the table.',
  'Cadastre sua primeira mesa para começar. O QR dela é criado junto.': 'Register your first table to get started. Its QR is created with it.',
  'Salão, Varanda ou Balcão': 'Dining room, Terrace, or Counter', 'Ex.: Mesa 01': 'E.g.: Table 01',
  'Ex.: Bar do João': "E.g.: Joe's Bar", 'Rua, número e bairro': 'Street, number, and neighborhood',
  'QR DE ATENDIMENTO': 'SERVICE QR', 'QR pronto': 'QR ready', 'Imprimir QR': 'Print QR', 'Copiar link': 'Copy link',
  'Link copiado.': 'Link copied.', 'Não foi possível acessar a área de transferência.': 'Could not access the clipboard.',
  'Escaneie para ver o cardápio, pedir e acompanhar seu atendimento.': 'Scan to view the menu, order, and track your service.',
  'Entre no painel do Brubar online para carregar o link exclusivo deste estabelecimento.': 'Open the online Brubar panel to load this establishment exclusive link.',
  'Pedido arquivado no histórico.': 'Order archived to history.',
  'Comanda alterada. Confira o pagamento antes de fechar.': 'Tab changed. Check payment before closing.',
  'Produto ativado': 'Product activated', 'Cadastre produtos no Cardápio.': 'Register products in the Menu.',
  '▶ Toque para entrar com som': '▶ Tap to enter with sound', 'Abertura do Brubar': 'Brubar opening',
  'Modo de suporte — sessão temporária': 'Support mode — temporary session',
  'As alterações são feitas no ambiente deste cliente.': 'Changes are made in this customer environment.',
  'Encerrar suporte': 'End support', 'Navegação principal': 'Main navigation',
  'Alteração acompanhada': 'Tracked change', 'Alteração registrada': 'Change recorded',
  'data não informada': 'date not provided', 'Local': 'Local', 'TODOS': 'ALL', '/mês': '/month',
  'Essencial': 'Essential', 'Profissional': 'Professional', 'Empresarial': 'Business',
  'Valor recebido (R$)': 'Amount received (R$)',
  'Isso apagará mesas, produtos, pedidos, pagamentos e configurações deste dispositivo. Continuar?': 'This will erase tables, products, orders, payments, and settings on this device. Continue?',
  'Isso apagará os dados locais deste dispositivo e abrirá o cadastro inicial novamente. Continuar?': 'This will erase this device local data and reopen initial registration. Continue?',
  'Enviar solicitação de cancelamento ao Brubar? O acesso continuará ativo até a equipe confirmar o cancelamento.': 'Send a cancellation request to Brubar? Access stays active until the team confirms cancellation.',
  'Solicitação de cancelamento enviada ao Brubar.': 'Cancellation request sent to Brubar.',
  'Conta local. Use a gestao de contas.': 'Local account. Use account management.',
  'Código MFA inválido.': 'Invalid MFA code.', 'Desafio MFA inválido.': 'Invalid MFA challenge.',
  'Confirmar MFA': 'Confirm MFA', 'Código TOTP ou recuperação': 'TOTP or recovery code',
  'Adicione esta chave ao autenticador:': 'Add this key to your authenticator:',
  'Não foi possível confirmar o MFA.': 'Could not confirm MFA.',
  'SEGURANÇA DO RECEBIMENTO': 'RECEIVING SECURITY',
  'Para alterar os dados de recebimento Pix, digite a senha de login da conta. Sem a senha, a chave atual continua valendo.': 'To change Pix receiving details, enter the account login password. Without it, the current key remains valid.',
  'Você alterou os dados de recebimento por Pix. Digite a senha de login da conta para salvar. Sem a senha, a chave atual continua valendo.': 'You changed the Pix receiving details. Enter the account login password to save. Without it, the current key remains valid.',
  'Arraste os pedidos para outra coluna para atualizar o status. Os botões também podem ser usados; pedidos concluídos ou cancelados ficam visíveis pelo tempo configurado.': 'Drag orders to another column to update status. Buttons can also be used; completed or canceled orders stay visible for the configured time.',
  'Consulte vendas, cancelamentos e o movimento por período. Registros financeiros são preservados; a retenção reduz informações em pedidos antigos.': 'View sales, cancellations, and activity by period. Financial records are preserved; retention reduces information in old orders.',
  'Este recurso não está disponível no plano contratado. Solicite um upgrade para continuar. O acesso só será liberado após aprovação do Brubar.': 'This feature is not available on your contracted plan. Request an upgrade to continue. Access is only granted after Brubar approval.',
  'QR pronto para deixar na mesa. O atendimento começa na abertura da mesa ou no primeiro pedido do cliente e termina quando a última comanda for paga.': 'QR ready to leave on the table. Service starts when the table opens or at the customer first order and ends when the last tab is paid.',
  'Dados locais': 'Local data', 'Pedidos vendidos/finalizados': 'Orders sold/completed',
  'Planos disponíveis neste dispositivo.': 'Plans available on this device.',
  'Nenhuma funcionalidade disponível foi configurada para este plano.': 'No available features have been configured for this plan.',
  'Não há funcionalidades configuradas para este plano.': 'No features are configured for this plan.',
  '(opcional)': '(optional)', 'FECHAMENTO': 'CHECKOUT', 'PAGO': 'PAID', 'CANCELADO': 'CANCELED',
  'Abrir': 'Open', 'Fechar': 'Close', 'Editar': 'Edit', 'Excluir': 'Delete', 'Adicionar': 'Add',
  'Enviar': 'Send', 'Entrar': 'Sign in', 'Continuar': 'Continue', 'Confirmar': 'Confirm',
  'Obrigatório': 'Required', 'Carregando...': 'Loading...', 'Aguarde...': 'Please wait...',
}

const patterns: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/^Mesa (\d+)$/, (m) => `Table ${m[1]}`],
  [/^Mesa (.+)$/, (m) => `Table ${m[1]}`],
  [/^(\d+) comanda\(s\)$/, (m) => `${m[1]} tab(s)`],
  [/^(\d+) pendente\(s\)$/, (m) => `${m[1]} pending`],
  [/^desde (.+)$/, (m) => `since ${m[1]}`],
  [/^Atendimento desde (.+)$/, (m) => `Service since ${m[1]}`],
  [/^aberta às (.+)$/, (m) => `opened at ${m[1]}`],
  [/^Encerrada em (.+)$/, (m) => `Closed on ${m[1]}`],
  [/^Taxa de serviço opcional \((.+)%\)$/, (m) => `Optional service charge (${m[1]}%)`],
  [/^Taxa de serviço de (.+)% é opcional e decidida no fechamento desta comanda\.$/, (m) => `The ${m[1]}% service charge is optional and decided when closing this tab.`],
  [/^Pix de (.+)$/, (m) => `Pix of ${m[1]}`],
  [/^Faltam (.+)$/, (m) => `Missing ${m[1]}`],
  [/^Troco: (.+)$/, (m) => `Change: ${m[1]}`],
  [/^Buscar no cardápio para (.+)$/, (m) => `Search the menu for ${m[1]}`],
  [/^(.+) cadastrada\. QR de atendimento criado\.$/, (m) => `${translateText(m[1])} registered. Service QR created.`],
  [/^(.+) salvo no cardápio$/, (m) => `${m[1]} saved to the menu`],
  [/^(.+) adicionado à comanda de (.+)$/, (m) => `${m[1]} added to ${m[2]} tab`],
  [/^Comanda de (.+) paga\. (.+) segue em atendimento com (\d+) comanda\(s\)\.$/, (m) => `${m[1]} tab paid. ${translateText(m[2])} remains in service with ${m[3]} tab(s).`],
  [/^Pagamento registrado\. Atendimento da (.+) encerrado\.$/, (m) => `Payment recorded. ${translateText(m[1])} service closed.`],
  [/^Pagamento registrado\. Atendimento da (.+) encerrado; a avaliação aparece no celular do cliente\.$/, (m) => `Payment recorded. ${translateText(m[1])} service closed; the review appears on the customer phone.`],
  [/^Configurações salvas\. Taxa de (.+)% aplicada a (\d+) comanda\(s\) aberta\(s\)\.$/, (m) => `Settings saved. ${m[1]}% charge applied to ${m[2]} open tab(s).`],
  [/^Solicitação para o plano (.+) enviada\. Aguarde a aprovação da equipe Brubar\.$/, (m) => `Request for the ${translateText(m[1])} plan sent. Please wait for Brubar team approval.`],
  [/^Solicitar upgrade para (.+)$/, (m) => `Request upgrade to ${translateText(m[1])}`],
  [/^Solicitar downgrade para (.+)$/, (m) => `Request downgrade to ${translateText(m[1])}`],
  [/^Até (\d+) usuários?$/, (m) => `Up to ${m[1]} user(s)`],
  [/^Máximo de (\d+)$/, (m) => `Maximum of ${m[1]}`],
  [/^Término em (.+)\.$/, (m) => `Ends on ${m[1]}.`],
  [/^Solicitado em (.+)\. O acesso permanece ativo até o Brubar confirmar\.$/, (m) => `Requested on ${m[1]}. Access remains active until Brubar confirms.`],
  [/^Enviado em (.+) · Para dúvidas, fale com o Brubar\.$/, (m) => `Sent on ${m[1]} · For questions, contact Brubar.`],
  [/^Falha ao limpar o histórico: (.+)$/, (m) => `Failed to clean history: ${m[1]}`],
  [/^Escolha uma data dentro da janela operacional de (\d+) dias\.$/, (m) => `Choose a date within the ${m[1]}-day operational window.`],
  [/^QR de atendimento da (.+)$/, (m) => `Service QR for ${translateText(m[1])}`],
  [/^Pedidos (.+)$/, (m) => `${translateText(m[1])} orders`],
  [/^Nota (\d) de 5$/, (m) => `Rating ${m[1]} of 5`],
  [/^Confirma a solicitação de redefinição de senha para (.+)\? O administrador do Brubar será notificado no CRM\.$/, (m) => `Confirm the password reset request for ${m[1]}? The Brubar administrator will be notified in the CRM.`],
  [/^Nenhuma (comida|bebida) cadastrada$/, (m) => `No ${m[1] === 'comida' ? 'food' : 'drink'} registered`],
  [/^(.+) contra (\d+)\.$/, (m) => `${m[1]} versus ${m[2]}.`],
]

export function translateText(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return text
  const exact = dictionary[trimmed]
  if (exact) return text.replace(trimmed, exact)
  for (const [regex, replace] of patterns) {
    const match = trimmed.match(regex)
    if (match) return text.replace(trimmed, replace(match))
  }
  return text
}

// Guarda o texto original (PT) de cada nó para restaurar e para não retraduzir a própria tradução.
const originals = new WeakMap<Node, string>()
const translated = new WeakMap<Node, string>()
const attrOriginals = new WeakMap<Element, Map<string, string>>()
let observer: MutationObserver | null = null
let applying = false

function translateNode(node: Node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const parent = node.parentElement
    if (!parent || ['SCRIPT', 'STYLE', 'TEXTAREA'].includes(parent.tagName)) return
    const value = node.nodeValue ?? ''
    if (translated.get(node) === value) return
    if (current === 'en') {
      originals.set(node, value)
      const next = translateText(value)
      translated.set(node, next)
      if (next !== value) node.nodeValue = next
    } else {
      const original = originals.get(node)
      if (original !== undefined && value !== original) node.nodeValue = original
      translated.delete(node)
    }
    return
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return
  const element = node as Element
  for (const attr of ['placeholder', 'title', 'aria-label']) {
    const value = element.getAttribute(attr)
    if (!value) continue
    let map = attrOriginals.get(element)
    if (!map) { map = new Map(); attrOriginals.set(element, map) }
    if (current === 'en') {
      if (!map.has(attr) || map.get(attr) !== value && translateText(map.get(attr) ?? '') !== value) map.set(attr, value)
      const next = translateText(map.get(attr) ?? value)
      if (next !== value) element.setAttribute(attr, next)
    } else if (map.has(attr)) {
      element.setAttribute(attr, map.get(attr)!)
    }
  }
  element.childNodes.forEach(translateNode)
}

export function applyLanguage() {
  if (typeof document === 'undefined' || !document.body) return
  applying = true
  try { translateNode(document.body) } finally { applying = false }
}

export function setLanguage(language: AppLanguage) {
  current = language
  try { localStorage.setItem(storageKey, language) } catch { /* sem storage */ }
  document.documentElement.lang = language === 'en' ? 'en' : 'pt-BR'
  applyLanguage()
  window.dispatchEvent(new CustomEvent('brubar-language', { detail: language }))
}

let started = false
export function initI18n() {
  if (started || typeof document === 'undefined') return
  started = true
  document.documentElement.lang = current === 'en' ? 'en' : 'pt-BR'
  const start = () => {
    applyLanguage()
    observer = new MutationObserver((mutations) => {
      if (applying) return
      applying = true
      try {
        for (const mutation of mutations) {
          if (mutation.type === 'characterData') translateNode(mutation.target)
          mutation.addedNodes.forEach(translateNode)
        }
      } finally { applying = false }
    })
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
  }
  if (document.body) start()
  else document.addEventListener('DOMContentLoaded', start, { once: true })
}
