import { totpCode } from '../server/totp.ts'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

// Only called with the temporary regression API, never the configured application URL.
export async function offlineRegression(tenantId, source) {
  const web = await createServer({
    configFile: false, envDir: false, publicDir: false, logLevel: 'error',
    plugins: [{ name: 'qa-entry', configureServer(server) {
      server.middlewares.use('/check', (_req, response) => {
        response.setHeader('Content-Type', 'text/html')
        response.end('<title>QA</title>')
      })
    } }],
    define: { 'import.meta.env.VITE_API_URL': JSON.stringify('http://127.0.0.1:18788') },
    server: { host: '127.0.0.1', port: 15174, strictPort: true, hmr: false },
  })
  let browser
  try {
    await web.listen()
    browser = await chromium.launch()
    const pages = []
    while (pages.length < 2) {
      const page = await browser.newPage()
      pages.push(page)
      page.on('requestfailed', req => console.error(new URL(req.url()).pathname, req.failure()?.errorText))
      page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text().slice(0, 300)) })
      await page.goto('http://127.0.0.1:15174/check')
      await page.evaluate(async ([id, code]) => {
        window.localDb = await import('/src/db.ts')
        window.sync = await import('/src/sync.ts')
        const challenge = await window.sync.authenticateTenant('horizonte@staging.example.test', 'BrubarLocal123!')
        await window.sync.confirmTenantMfa(challenge.mfaToken, code, false)
        if (localStorage.getItem('brubar-tenant-id') !== id) throw new Error('Unexpected tenant')
        await window.sync.synchronize()
      }, [tenantId, totpCode('JBSWY3DPEHPK3PXP')])
    }
    const [first, second] = pages
    const id = randomUUID()
    await first.context().setOffline(true)
    const pending = await first.evaluate(async orderId => {
      const { db, enqueueSync } = window.localDb
      const now = new Date().toISOString()
      const order = { id: orderId, tableId: 'mesa-a', attendantName: 'QA', items: [{ quantity: 1, priceCents: 1200 }],
        openedAt: now, updatedAt: now, discountCents: 0, serviceChargeRate: 0, status: 'OPEN', productionStatus: 'RECEIVED' }
      await db.orders.put(order)
      await enqueueSync('Order', orderId, 'CREATE', order)
      await window.sync.synchronize()
      return window.sync.getPendingSyncCount()
    }, id)
    assert.equal(pending, 1)
    assert.equal(await source.order.count({ where: { id } }), 0)
    await first.context().setOffline(false)
    for (const page of pages) await page.evaluate(() => window.sync.synchronize())
    await second.context().setOffline(true)
    await second.evaluate(async orderId => {
      const { db, enqueueSync } = window.localDb
      const order = await db.orders.get(orderId)
      if (order?.status !== 'OPEN') throw new Error('Order missing on second device.')
      const now = new Date().toISOString()
      const payment = { id: crypto.randomUUID(), orderId, method: 'PIX', amountCents: 1200, createdAt: now }
      const closed = { ...order, status: 'PAID', paymentMethod: 'PIX', closedAt: now, updatedAt: now, totalCents: 1200 }
      await db.transaction('rw', db.payments, db.orders, db.syncQueue, async () => {
        await db.payments.add(payment)
        await db.orders.put(closed)
        await enqueueSync('Payment', payment.id, 'CREATE', payment, payment.id)
        await enqueueSync('Order', orderId, 'UPDATE', closed, payment.id)
      })
      await window.sync.synchronize()
    }, id)
    assert.equal(await source.payment.count({ where: { orderId: id } }), 0)
    await second.context().setOffline(false)
    for (const page of [second, first]) {
      const result = await page.evaluate(async orderId => {
        await window.sync.synchronize()
        const { db } = window.localDb
        return [(await db.orders.get(orderId)).status, (await db.payments.where('orderId').equals(orderId).toArray()).map(p => p.amountCents),
          await window.sync.getPendingSyncCount()]
      }, id)
      assert.deepEqual(result, ['PAID', [1200], 0])
    }
    assert.equal(await source.payment.count({ where: { orderId: id } }), 1)
    console.log('PASS offline creation and checkout across two isolated Chromium contexts')
  } finally {
    await browser?.close()
    await web.close()
  }
}
