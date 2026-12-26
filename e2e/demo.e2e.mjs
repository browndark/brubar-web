import { test, expect } from '@playwright/test'

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`demo isolada: jornada QR até pagamento e restauração (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const apiRequests = []
    const realModules = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.url())
      if (/\/src\/(db|sync|AppRoutes)\.(ts|tsx)/.test(new URL(request.url()).pathname)) realModules.push(request.url())
    })
    await page.addInitScript(() => {
      localStorage.setItem('brubar-tenant-id', 'tenant-real-nao-tocar')
      localStorage.setItem('chave-nao-demo', 'preservada')
    })
    await page.goto('/#demo')
    await expect(page.getByRole('heading', { name: 'O salão está em movimento.' })).toBeVisible()
    await page.getByRole('button', { name: 'Cardápio QR', exact: true }).click()
    await expect(page.locator('svg').filter({ has: page.locator('title', { hasText: 'QR Code do Brubar Demo' }) })).toBeVisible()
    await page.goto('/#demo-menu')
    await expect(page.getByRole('heading', { name: 'Bar da Esquina' })).toBeVisible()
    await page.getByRole('combobox', { name: 'Mesa' }).selectOption('8')
    await page.getByRole('button', { name: 'Adicionar Burger da Casa' }).click()
    await page.getByRole('button', { name: 'Enviar pedido' }).click()
    await expect(page.getByRole('heading', { name: 'Pedido enviado à cozinha' })).toBeVisible()
    await page.getByRole('button', { name: 'Acompanhar na cozinha' }).click()
    const order = page.locator('.demo-order').filter({ hasText: 'Mesa 08' })
    await order.getByRole('button', { name: 'Iniciar preparo' }).click()
    await order.getByRole('button', { name: 'Marcar pronto' }).click()
    await order.getByRole('button', { name: 'Concluir pedido' }).click()
    await page.getByRole('button', { name: 'Mesas e comandas' }).click()
    const table = page.locator('.demo-table').filter({ hasText: 'MESA 08' })
    await table.getByRole('button', { name: 'Fechar conta' }).click()
    await page.getByRole('button', { name: 'Vendas', exact: true }).click()
    await expect(page.locator('.demo-sale-row').filter({ hasText: 'Mesa 08' })).toContainText('35,20')
    await page.getByRole('button', { name: 'Planos', exact: true }).click()
    await expect(page.getByText('Sem contratação ou cobrança')).toBeVisible()
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Restaurar demonstração' }).click()
    await expect(page.getByText('5/30 pedidos')).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('brubar-tenant-id'))).toBe('tenant-real-nao-tocar')
    expect(await page.evaluate(() => localStorage.getItem('chave-nao-demo'))).toBe('preservada')
    expect(apiRequests).toEqual([])
    expect(realModules).toEqual([])
  })
}