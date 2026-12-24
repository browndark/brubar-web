import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { totpCode } from '../server/totp.ts'

const fixture = process.argv[2] === 'b'
  ? { email: 'lago@staging.example.test', product: 'Prato de teste B', otherProduct: 'Prato de teste A' }
  : { email: 'horizonte@staging.example.test', product: 'Prato de teste A', otherProduct: 'Prato de teste B' }
const browser = await chromium.launch({ headless: true })
try {
  const context = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block' })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1' && ['15173', '18787'].includes(url.port)) return route.continue()
    return route.abort()
  })
  await context.addInitScript(() => localStorage.setItem('brubar-startup-sound', 'off'))
  const page = await context.newPage()
  const responses = []
  page.on('response', (response) => {
    const url = new URL(response.url())
    if (url.port === '18787') responses.push({ path: url.pathname, status: response.status() })
  })
  await page.goto('http://127.0.0.1:15173/')
  await page.getByLabel('E-mail').fill(fixture.email)
  await page.getByLabel('Senha', { exact: true }).fill('BrubarLocal123!')
  await page.getByRole('button', { name: 'Entrar no Brubar!' }).click()
  await page.getByLabel('Código TOTP ou recuperação').fill(totpCode('JBSWY3DPEHPK3PXP'))
  await page.getByRole('button', { name: 'Confirmar MFA' }).click()
  try {
    await page.getByRole('heading', { name: 'Mapa de mesas' }).waitFor({ timeout: 20000 })
  } catch (error) {
    console.error('Local staging UI:', (await page.locator('body').innerText()).slice(0, 1000))
    console.error('Local staging API responses:', responses)
    throw error
  }
  await page.getByRole('button', { name: 'Cardápio', exact: true }).click()
  assert.equal(await page.getByText(fixture.product, { exact: true }).count(), 1)
  assert.equal(await page.getByText(fixture.otherProduct, { exact: true }).count(), 0)
  console.log('PASS: real browser login, MFA, synchronized establishment and tenant-specific product.')
  await context.close()
} finally {
  await browser.close()
}