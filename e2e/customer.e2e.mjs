import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => route.fulfill({ status: 503, json: { error: 'API simulada indisponível' } }))
})

test('convite: valida confirmação e envia token para definir senha', async ({ page }) => {
  let submitted
  await page.route('**/api/auth/setup-password', async (route) => {
    submitted = route.request().postDataJSON()
    await route.fulfill({ status: 200, json: { ok: true } })
  })
  await page.goto('/definir-senha?token=convite-teste')
  await expect(page).toHaveURL(/\/definir-senha$/)
  await page.getByLabel('Nova senha', { exact: true }).fill('SenhaForte1!')
  await page.getByLabel('Confirme a senha').fill('SenhaDiferente1!')
  await page.getByRole('button', { name: 'Definir senha' }).click()
  await expect(page.getByText('As senhas não coincidem.')).toBeVisible()
  expect(submitted).toBeUndefined()
  await page.getByLabel('Confirme a senha').fill('SenhaForte1!')
  await page.getByRole('button', { name: 'Definir senha' }).click()
  await expect(page.getByRole('heading', { name: 'Senha configurada' })).toBeVisible()
  expect(submitted).toEqual({ token: 'convite-teste', password: 'SenhaForte1!' })
})

test('login: falha de senha e MFA inválido não abrem sessão', async ({ page }) => {
  let logins = 0
  await page.addInitScript(() => localStorage.setItem('brubar-startup-sound', 'off'))
  await page.route('**/api/auth/login', async (route) => {
    logins += 1
    await route.fulfill(logins === 1
      ? { status: 401, json: { error: 'Credenciais inválidas' } }
      : { status: 200, json: { mfaRequired: true, mfaToken: 'desafio-teste' } })
  })
  await page.route('**/api/auth/mfa/verify', (route) => route.fulfill({ status: 401, json: { error: 'Código inválido' } }))
  await page.goto('/')
  await page.getByLabel('E-mail').fill('usuario@example.test')
  await page.getByLabel('Senha', { exact: true }).fill('SenhaForte1!')
  await page.getByRole('button', { name: 'Entrar no Brubar!' }).click()
  await expect(page.getByText('Credenciais inválidas')).toBeVisible()
  await page.getByRole('button', { name: 'Entrar no Brubar!' }).click()
  await page.getByLabel('Código TOTP ou recuperação').fill('123456')
  await page.getByRole('button', { name: 'Confirmar MFA' }).click()
  await expect(page.getByText('Código inválido')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('brubar-tenant-id'))).toBeNull()
})

test('QR: adiciona produtos, envia pedido e acompanha status', async ({ page }) => {
  const menu = { establishment: { name: 'Bar de teste', phone: '00000000', serviceChargeRate: 0.1 }, categories: ['Bebidas'], products: [{ id: 'produto-1', section: 'DRINK', category: 'Bebidas', name: 'Suco', description: '', priceCents: 1000 }] }
  let submitted
  await page.route('**/api/public/bar-teste/menu**', (route) => route.fulfill({ status: 200, json: menu }))
  await page.route('**/api/public/bar-teste/orders', async (route) => {
    submitted = route.request().postDataJSON()
    await route.fulfill({ status: 201, json: { orderId: 'pedido-teste' } })
  })
  await page.route('**/api/public/bar-teste/orders/pedido-teste', (route) => route.fulfill({ status: 200, json: { status: 'READY', totalCents: 2000, items: [{ id: 'produto-1', name: 'Suco', quantity: 2, priceCents: 1000 }] } }))
  await page.goto('/menu/bar-teste?mesa=mesa-1')
  await expect(page.getByRole('heading', { name: 'Bar de teste' })).toBeVisible()
  await page.getByRole('button', { name: 'Adicionar Suco' }).click({ clickCount: 2 })
  await page.getByLabel('Seu nome').fill('Cliente teste')
  // QR não mostra taxa: total é só o consumo (taxa é opcional no caixa).
  await expect(page.getByText('R$ 20,00')).toBeVisible()
  await page.getByRole('button', { name: 'Enviar pedido' }).click()
  await expect(page).toHaveURL(/\/pedido\/bar-teste\/pedido-teste$/)
  await expect(page.getByText('Pronto', { exact: true })).toBeVisible()
  expect(submitted).toMatchObject({ customerName: 'Cliente teste', tableId: 'mesa-1', items: [{ productId: 'produto-1', quantity: 2 }] })
  expect(submitted.requestId).toMatch(/^[a-f0-9-]{36}$/)
})

test('operação local: produto, mesa, cozinha, pagamento e histórico', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('brubar-tenant-id', 'e2e-operacao')
    localStorage.setItem('brubar-authenticated-user', JSON.stringify({ id: 'user-test', establishmentId: 'establishment', name: 'Operador', email: 'operador@example.test', role: 'ADMIN', createdAt: '2026-01-01T00:00:00.000Z' }))
    localStorage.setItem('brubar-cached-entitlements', JSON.stringify({ maxUsers: 10, currentUsers: 1, features: { kitchen: 'AVAILABLE', sales_reports: 'AVAILABLE' }, premiumFeatures: [] }))
  })
  await page.goto('/definir-senha')
  await page.evaluate(async () => {
    const { db } = await import('/src/db.ts')
    await db.settings.put({ id: 'establishment', name: 'Estabelecimento teste', phone: '00000000', serviceChargeRate: 0.1, currency: 'BRL', createdAt: new Date().toISOString() })
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Mapa de mesas' })).toBeVisible()
  await page.getByRole('button', { name: 'Cardápio', exact: true }).click()
  // Categorias são criadas pelo dono; o produto escolhe uma delas.
  await page.getByLabel('Nome da nova categoria').fill('Refeições')
  await page.getByRole('button', { name: 'Criar categoria' }).click()
  await page.getByRole('button', { name: 'Novo produto' }).click()
  await page.getByLabel('Categoria do cardápio').selectOption('Refeições')
  await page.getByLabel('Nome do produto').fill('Prato teste')
  await page.getByLabel('Preço (R$)').fill('10,00')
  await page.getByRole('button', { name: 'Salvar produto' }).click()
  await expect(page.getByText('Prato teste', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Mesas', exact: true }).click()
  await page.getByRole('button', { name: 'Nova mesa' }).first().click()
  await page.getByLabel('Nome da mesa').fill('Mesa teste')
  await page.getByRole('button', { name: 'Salvar mesa e criar QR' }).click()
  // Salvar abre o QR de atendimento da mesa; fecha para operar.
  await expect(page.getByRole('dialog', { name: 'QR de atendimento da Mesa teste' })).toBeVisible()
  await page.getByRole('button', { name: 'Fechar' }).click()
  await page.getByRole('button', { name: /Mesa teste/ }).first().click()
  await page.getByRole('button', { name: /Prato teste/ }).click()
  await expect(page.getByText('1x Prato teste')).toBeVisible()
  await page.getByRole('button', { name: 'Cozinha', exact: true }).click()
  await page.getByRole('button', { name: 'Começar preparo' }).click()
  await expect(page.getByRole('button', { name: 'Marcar pronto' })).toBeVisible()
  await page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('button', { name: /^Mesas/ }).click()
  await page.getByRole('button', { name: /Mesa teste/ }).first().click()
  await page.getByRole('button', { name: 'Fechar conta' }).click()
  await page.getByRole('button', { name: 'Confirmar pagamento' }).click()
  await page.getByRole('button', { name: 'Agora não' }).click()
  await page.getByRole('button', { name: 'Histórico', exact: true }).click()
  // Fechamento começa sem a taxa opcional: histórico registra só o consumo.
  await expect(page.getByRole('row').filter({ hasText: 'Mesa teste' })).toContainText('10,00')
  const persisted = await page.evaluate(async () => {
    const { db } = await import('/src/db.ts')
    return { payments: await db.payments.toArray(), queue: await db.syncQueue.toArray() }
  })
  expect(persisted.payments).toHaveLength(1)
  expect(persisted.payments[0]).toMatchObject({ amountCents: 1000, method: 'PIX' })
  expect(persisted.queue.some((change) => change.entityType === 'Payment')).toBe(true)
})