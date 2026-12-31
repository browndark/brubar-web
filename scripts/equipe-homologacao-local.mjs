// Brubar Equipe — homologação E2E REAL local (tenant descartável).
//
// Sobe o servidor real (server/index.ts) contra DOIS bancos PostgreSQL
// descartáveis criados por este script (central + tenant), aplica TODAS
// as migrations com `prisma migrate deploy` só nesses bancos, semeia um
// tenant Premium fictício e percorre por HTTP:
//   login da loja (bootstrap owner, cookie+CSRF) → convite do gerente →
//   aceite → login do gerente → convite do garçom → aceite → login por
//   cookie+CSRF (com o cookie da loja no mesmo "navegador") → portal →
//   ponto → escala → tarefa → comunicado → regra de comissão → checkout
//   pago via /api/sync/push → comissão no resumo/portal e no banco.
// No fim derruba o servidor e APAGA os dois bancos descartáveis
// (EQUIPE_HOMOLOGACAO_MANTER=1 mantém para inspeção manual).
//
// Segurança: só aceita URL de administração em localhost/127.0.0.1/::1,
// nunca cria/apaga banco fora do prefixo brubar_equipe_homolog_, cria o
// papel local brubar_master (NOLOGIN) só se ele não existir — migrations
// antigas fazem GRANT para ele, como no Neon — e apaga esse papel no fim
// apenas se foi este script que o criou; força
// NODE_ENV=development no servidor filho e só abre a feature FUTURE com
// BRUBAR_EQUIPE_ALLOW_FUTURE=true nesse processo filho. Neon/produção
// são recusados pelo host. Nenhum segredo é impresso: senhas/tokens do
// teste são gerados na hora e ficam só em memória.
//
// Uso:
//   EQUIPE_HOMOLOGACAO_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
//     node scripts/equipe-homologacao-local.mjs

import { spawn, spawnSync } from 'node:child_process'
import { createCipheriv, randomBytes, randomUUID, scryptSync } from 'node:crypto'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const adminUrlRaw = process.env.EQUIPE_HOMOLOGACAO_ADMIN_URL ?? ''
if (!adminUrlRaw) {
  throw new Error('Defina EQUIPE_HOMOLOGACAO_ADMIN_URL apontando para um PostgreSQL LOCAL descartável.')
}
const adminUrl = new URL(adminUrlRaw)
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(adminUrl.hostname)) {
  throw new Error(`Recusado: host "${adminUrl.hostname}" não é local. Homologação nunca roda em Neon/produção.`)
}
if (/neon\.tech/i.test(adminUrlRaw)) throw new Error('Recusado: URL Neon.')

const suffix = randomBytes(4).toString('hex')
const centralDb = `brubar_equipe_homolog_central_${suffix}`
const tenantDb = `brubar_equipe_homolog_tenant_${suffix}`
for (const name of [centralDb, tenantDb]) {
  if (!/^brubar_equipe_homolog_[a-z]+_[0-9a-f]{8}$/.test(name)) throw new Error('Nome de banco fora do padrão descartável.')
}
const urlFor = (db) => {
  const url = new URL(adminUrlRaw)
  url.pathname = `/${db}`
  url.searchParams.set('sslmode', 'disable')
  return url.toString()
}
const centralUrl = urlFor(centralDb)
const tenantUrl = urlFor(tenantDb)

const encryptionKey = randomBytes(32)
const shopPassword = `Loja-${randomBytes(9).toString('base64url')}1!`
const managerPassword = `Gerente-${randomBytes(9).toString('base64url')}1!`
const waiterPassword = `Garcom-${randomBytes(9).toString('base64url')}1!`
const tenantId = randomUUID()
const slug = `bar-homologacao-${suffix}`

function encrypt(value) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv)
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return `${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`
}
function hashPassword(value) {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${scryptSync(value, salt, 64).toString('hex')}`
}
function migrate(databaseUrl, label) {
  const result = spawnSync(process.execPath,
    [path.join(root, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'],
    { cwd: root, env: { ...process.env, DATABASE_URL: databaseUrl }, encoding: 'utf8', timeout: 300_000 })
  if (result.status !== 0) {
    throw new Error(`prisma migrate deploy (${label}) falhou: ${(result.stderr || result.stdout || '').slice(-2000)}`)
  }
  const applied = (result.stdout.match(/Applying migration/g) ?? []).length
  console.log(`[homologacao] migrate deploy ${label}: ok (${applied} migrations aplicadas)`)
  return result.stdout
}
async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

let step = 0
function ok(label, detail = '') {
  step += 1
  console.log(`[homologacao] ${String(step).padStart(2, '0')} ok — ${label}${detail ? ` (${detail})` : ''}`)
}
function assert(condition, label, extra) {
  if (!condition) throw new Error(`FALHOU: ${label}${extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 600)}` : ''}`)
}

const admin = new PrismaClient({ datasourceUrl: urlFor(adminUrl.pathname.slice(1) || 'postgres') })
let api
let central
let tenant
let createdMasterRole = false
try {
  const existingRole = await admin.$queryRaw`SELECT 1 AS found FROM pg_roles WHERE rolname = 'brubar_master'`
  if (existingRole.length === 0) {
    await admin.$executeRawUnsafe('CREATE ROLE brubar_master NOLOGIN')
    createdMasterRole = true
    console.log('[homologacao] papel local brubar_master criado (descartável, só neste cluster local)')
  }
  await admin.$executeRawUnsafe(`CREATE DATABASE "${centralDb}"`)
  await admin.$executeRawUnsafe(`CREATE DATABASE "${tenantDb}"`)
  ok('bancos descartáveis criados', `${centralDb} + ${tenantDb}`)

  migrate(centralUrl, 'central')
  const tenantMigrateOut = migrate(tenantUrl, 'tenant')
  assert(tenantMigrateOut.includes('20261229210000_brubar_equipe'),
    'migration do Equipe aplicada no banco descartável do tenant')

  central = new PrismaClient({ datasourceUrl: centralUrl })
  tenant = new PrismaClient({ datasourceUrl: tenantUrl })
  const plan = await central.subscriptionPlan.findUnique({ where: { name: 'Premium' } })
  assert(plan, 'plano Premium semeado pela migration')
  await central.tenant.create({
    data: {
      id: tenantId, businessName: 'Bar Homologação Fictício', contactName: 'Dona Fictícia',
      email: `loja-${suffix}@homologacao.example.test`, phone: '00000000000', publicSlug: slug,
      passwordHash: hashPassword(shopPassword), planName: 'Premium', planId: plan.id,
      monthlyAmountCents: plan.monthlyAmountCents, subscriptionStatus: 'ACTIVE',
      nextDueAt: new Date('2099-01-01T00:00:00.000Z'), databaseStatus: 'ACTIVE',
      encryptedDatabaseUrl: encrypt(tenantUrl), onboardingStatus: 'COMPLETED',
      onboardingCompletedAt: new Date(),
    },
  })
  await tenant.establishment.create({
    data: { id: 'establishment', name: 'Bar Homologação Fictício', phone: '00000000000', serviceChargeRate: 0 },
  })
  await tenant.venueTable.create({
    data: { id: 'mesa-1', establishmentId: 'establishment', name: 'Mesa 01', sector: 'Salão', status: 'FREE', totalCents: 0 },
  })
  ok('tenant Premium fictício semeado (central + estabelecimento no banco do tenant)')

  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const serverLog = []
  api = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      BRUBAR_EQUIPE_ALLOW_FUTURE: 'true',
      DATABASE_URL: centralUrl,
      AUTH_TOKEN_SECRET: randomBytes(36).toString('base64url'),
      TENANT_DB_ENCRYPTION_KEY: encryptionKey.toString('base64'),
      PORT: String(port),
      WEB_ORIGIN: 'http://127.0.0.1:15173',
      BACKUP_ENABLED: 'false',
      SHARED_POSTGRES_ADMIN_URL: '',
      CRM_ADMIN_EMAIL: 'crm@homologacao.example.test',
      CRM_ADMIN_PASSWORD: `Crm-${randomBytes(9).toString('base64url')}1!`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  api.stdout.on('data', (chunk) => serverLog.push(String(chunk)))
  api.stderr.on('data', (chunk) => serverLog.push(String(chunk)))

  const call = async (method, urlPath, { headers = {}, body } = {}) => {
    const response = await fetch(`${base}${urlPath}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* corpo não-JSON */ }
    return { status: response.status, json, headers: response.headers }
  }
  const cookieOf = (response, name) => {
    const setCookie = response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? '']
    const found = setCookie.find((value) => value.startsWith(`${name}=`))
    assert(found, `cookie ${name} presente`, setCookie.map((v) => v.split('=')[0]))
    return found.split(';')[0]
  }

  let healthy = false
  for (let attempt = 0; attempt < 80 && !healthy; attempt += 1) {
    if (api.exitCode !== null) break
    healthy = await fetch(`${base}/health`).then((r) => r.ok).catch(() => false)
    if (!healthy) await new Promise((resolve) => setTimeout(resolve, 500))
  }
  if (!healthy) throw new Error(`API real não subiu. Log (sem segredos):\n${serverLog.join('').slice(-3000)}`)
  ok('servidor real no ar', base)

  // 1) Login da loja: bootstrap owner por cookie + CSRF (caminho do navegador).
  const shopLogin = await call('POST', '/api/auth/login', {
    body: { email: `loja-${suffix}@homologacao.example.test`, password: shopPassword },
  })
  assert(shopLogin.status === 200, 'login da loja', shopLogin.json)
  const shopCookie = cookieOf(shopLogin, 'brubar_tenant_session')
  const shopHeaders = { cookie: shopCookie, 'x-csrf-token': shopLogin.json.csrfToken }
  ok('login da loja (bootstrap owner)')

  const schedule = {
    dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
    breakMinutes: 30, daysOfWeek: [1, 2, 3, 4, 5, 6],
  }
  const createEmployee = async (headers, name, email, roleId) => {
    const created = await call('POST', '/api/equipe/employees', {
      headers, body: { name, email, roleId, schedule },
    })
    assert(created.status === 201, `criar funcionário ${roleId}`, created.json)
    assert(created.json.employee.status === 'invited', 'nasce convidado', created.json.employee)
    assert(created.json.invite?.inviteToken, 'convite emitido uma vez', created.json.invite)
    return created.json
  }
  const acceptInvite = async (token, password) => {
    const accepted = await call('POST', '/api/equipe/convite/aceitar', {
      body: { tenant: slug, token, password },
    })
    assert(accepted.status === 200 && accepted.json.ok === true, 'aceite do convite', accepted.json)
    const reuse = await call('POST', '/api/equipe/convite/aceitar', {
      body: { tenant: slug, token, password },
    })
    assert(reuse.status === 400, 'convite é de uso único', reuse.json)
  }
  const employeeBearer = async (email, password) => {
    const login = await call('POST', '/api/equipe/login', {
      headers: { 'x-equipe-token-delivery': 'bearer' },
      body: { tenant: slug, email, password },
    })
    assert(login.status === 200 && login.json.token, `login funcionário ${email}`, login.json)
    return { authorization: `Bearer ${login.json.token}` }
  }

  // 2) Convite → aceite do gerente (pelo bootstrap owner).
  const managerCreated = await createEmployee(shopHeaders, 'Maria Gerente', 'gerente@homologacao.example.test', 'manager')
  ok('convite do gerente emitido pelo bootstrap owner')
  await acceptInvite(managerCreated.invite.inviteToken, managerPassword)
  const manager = await employeeBearer('gerente@homologacao.example.test', managerPassword)
  ok('aceite + login individual do gerente')

  // 3) Convite → aceite do garçom (pelo gerente) + colega para isolamento.
  const waiterCreated = await createEmployee(manager, 'Lucas Garçom', 'lucas@homologacao.example.test', 'waiter')
  const waiterId = waiterCreated.employee.id
  const colleagueCreated = await createEmployee(manager, 'Ana Garçonete', 'ana@homologacao.example.test', 'waiter')
  ok('convites do garçom e da colega emitidos pelo gerente')
  await acceptInvite(waiterCreated.invite.inviteToken, waiterPassword)
  await acceptInvite(colleagueCreated.invite.inviteToken, waiterPassword)
  ok('aceites com senha (uso único conferido)')

  // 4) Login do garçom por cookie COM o cookie da loja junto (mesmo
  // navegador do dono): hook CSRF global + cookies dos dois juntos.
  const waiterLogin = await call('POST', '/api/equipe/login', {
    headers: { cookie: shopCookie },
    body: { tenant: slug, email: 'lucas@homologacao.example.test', password: waiterPassword },
  })
  assert(waiterLogin.status === 200, 'login do garçom com cookie da loja presente', waiterLogin.json)
  const waiterCookie = cookieOf(waiterLogin, 'brubar_equipe_session')
  const bothCookies = `${shopCookie}; ${waiterCookie}`
  const waiter = { cookie: bothCookies, 'x-csrf-token': waiterLogin.json.csrfToken }
  ok('login do garçom por cookie+CSRF com cookie da loja junto')

  // 5) Portal inicial: só dados próprios, sem faturamento geral.
  const portal0 = await call('GET', '/api/equipe/portal', { headers: { cookie: bothCookies } })
  assert(portal0.status === 200, 'portal inicial', portal0.json)
  assert(portal0.json.employee.id === waiterId, 'portal é do próprio funcionário')
  assert(portal0.json.performance.establishmentRevenueCents === null, 'garçom não vê faturamento geral')
  assert(!JSON.stringify(portal0.json).includes('Ana Garçonete'), 'portal não vaza colega')
  ok('portal inicial isolado, sem faturamento geral')

  // 6) Ponto operacional: entrada → intervalo → saída (horário do servidor).
  for (const kind of ['clock_in', 'break_start', 'break_end', 'clock_out']) {
    const punch = await call('POST', '/api/equipe/ponto', {
      headers: waiter,
      body: { kind, clientAt: new Date().toISOString(), idempotencyKey: `homolog-${kind}` },
    })
    assert(punch.status === 201, `ponto ${kind}`, punch.json)
    if (kind === 'clock_in') {
      assert(String(punch.json.aviso).includes('Não é relógio eletrônico homologado'), 'aviso do ponto operacional')
    }
  }
  const duplicatePunch = await call('POST', '/api/equipe/ponto', {
    headers: waiter,
    body: { kind: 'clock_in', clientAt: new Date().toISOString(), idempotencyKey: 'homolog-clock_in' },
  })
  assert(duplicatePunch.status === 200 && duplicatePunch.json.duplicate === true, 'ponto idempotente', duplicatePunch.json)
  const ponto = await call('GET', '/api/equipe/ponto', { headers: { cookie: bothCookies } })
  assert(ponto.json.entries.length === 4
    && ponto.json.entries.every((entry) => entry.employeeId === waiterId), 'ponto só com as 4 batidas próprias', ponto.json)
  ok('ponto entrada/intervalo/saída persistido e idempotente')

  // 7) Escala: gerente escala os dois; garçom só vê a própria e não monta.
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const shift = await call('POST', '/api/equipe/escalas', {
    headers: manager, body: { employeeId: waiterId, date: tomorrow, start: '17:00', end: '23:00' },
  })
  assert(shift.status === 201, 'escala do garçom', shift.json)
  const colleagueShift = await call('POST', '/api/equipe/escalas', {
    headers: manager, body: { employeeId: colleagueCreated.employee.id, date: tomorrow, start: '17:00', end: '23:00' },
  })
  assert(colleagueShift.status === 201, 'escala da colega', colleagueShift.json)
  const forbiddenShift = await call('POST', '/api/equipe/escalas', {
    headers: waiter, body: { employeeId: waiterId, date: tomorrow, start: '10:00', end: '12:00' },
  })
  assert(forbiddenShift.status === 403, 'garçom não monta escala', forbiddenShift.json)
  const escalas = await call('GET', '/api/equipe/escalas', { headers: { cookie: bothCookies } })
  assert(escalas.json.shifts.length === 1 && escalas.json.shifts[0].id === shift.json.shift.id,
    'garçom só vê a própria escala', escalas.json)
  ok('escala criada pelo gerente, visível só ao dono dela')

  // 8) Tarefa pessoal com confirmação do gerente.
  const task = await call('POST', '/api/equipe/tarefas', {
    headers: manager,
    body: {
      title: 'Repor guardanapos', assignee: { type: 'employee', id: waiterId },
      dueAt: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(), requiresConfirmation: true,
    },
  })
  assert(task.status === 201, 'tarefa criada', task.json)
  const taskId = task.json.task.id
  assert((await call('POST', `/api/equipe/tarefas/${taskId}/start`, { headers: waiter, body: {} })).status === 200, 'iniciar tarefa')
  const completed = await call('POST', `/api/equipe/tarefas/${taskId}/complete`, { headers: waiter, body: {} })
  assert(completed.json.task.status === 'awaiting_confirmation', 'conclusão aguarda confirmação', completed.json)
  assert((await call('POST', `/api/equipe/tarefas/${taskId}/confirm`, { headers: waiter, body: {} })).status === 403,
    'quem concluiu não confirma')
  const confirmed = await call('POST', `/api/equipe/tarefas/${taskId}/confirm`, { headers: manager, body: {} })
  assert(confirmed.json.task.status === 'completed', 'gerente confirma a tarefa', confirmed.json)
  ok('tarefa atribuída → concluída → confirmada pelo gerente')

  // 9) Comunicado do cargo + leitura confirmada.
  const announcement = await call('POST', '/api/equipe/comunicados', {
    headers: manager,
    body: {
      title: 'Reunião de equipe', body: 'Amanhã às 16h, antes do turno.',
      audience: { type: 'role', id: 'waiter' }, requiresReadConfirmation: true,
    },
  })
  assert(announcement.status === 201, 'comunicado publicado', announcement.json)
  const announcementId = announcement.json.announcement.id
  const comunicados = await call('GET', '/api/equipe/comunicados', { headers: { cookie: bothCookies } })
  assert(comunicados.json.announcements.some((item) => item.id === announcementId), 'comunicado visível à audiência')
  const read = await call('POST', `/api/equipe/comunicados/${announcementId}/read`, { headers: waiter, body: {} })
  assert(read.json.ok === true && read.json.duplicate === false, 'leitura registrada', read.json)
  const report = await call('GET', `/api/equipe/comunicados/${announcementId}/read-report`, { headers: manager })
  assert(report.json.read.includes(waiterId) && report.json.pending.includes(colleagueCreated.employee.id),
    'relatório de leitura do gestor', report.json)
  ok('comunicado do cargo lido e confirmado')

  // 10) Regra de comissão + checkout pago real via sync push da loja.
  const rule = await call('POST', '/api/equipe/comissoes/regras', {
    headers: manager,
    body: {
      target: { type: 'employee', id: waiterId }, kind: 'percent', percent: 10,
      effectiveFrom: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    },
  })
  assert(rule.status === 201, 'regra de comissão do gerente', rule.json)
  const forbiddenRule = await call('POST', '/api/equipe/comissoes/regras', {
    headers: waiter,
    body: {
      target: { type: 'employee', id: waiterId }, kind: 'percent', percent: 50,
      effectiveFrom: new Date().toISOString(),
    },
  })
  assert(forbiddenRule.status === 403, 'garçom não cria a própria regra', forbiddenRule.json)

  const nowIso = new Date().toISOString()
  const orderId = `order-homolog-${suffix}`
  const checkout = await call('POST', '/api/sync/push', {
    headers: shopHeaders,
    body: {
      changes: [
        {
          id: randomUUID(), entityType: 'Order', entityId: orderId, operation: 'CREATE',
          payload: {
            id: orderId, tableId: 'mesa-1', attendantName: 'Lucas Garçom',
            items: [{ name: 'Prato fictício', quantity: 2, priceCents: 5000 }],
            openedAt: nowIso, discountCents: 0, serviceChargeRate: 0,
            status: 'PAID', productionStatus: 'COMPLETED', totalCents: 10000,
            closedAt: nowIso, paymentMethod: 'PIX',
          },
          createdAt: nowIso,
        },
        {
          id: randomUUID(), entityType: 'Payment', entityId: `payment-homolog-${suffix}`, operation: 'CREATE',
          payload: {
            id: `payment-homolog-${suffix}`, orderId, method: 'PIX',
            amountCents: 10000, createdAt: nowIso,
          },
          createdAt: nowIso,
        },
      ],
    },
  })
  assert(checkout.status === 200, 'checkout pago via sync push', checkout.json)
  ok('regra de comissão + venda paga no checkout real')

  const period = `from=${encodeURIComponent(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())}`
    + `&to=${encodeURIComponent(new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString())}`
  const resumo = await call('GET', `/api/equipe/comissoes/resumo?${period}`, { headers: { cookie: bothCookies } })
  assert(resumo.status === 200, 'resumo de comissão', resumo.json)
  assert(resumo.json.accruedCents === 1000 && resumo.json.salesCount === 1,
    'comissão de 10% sobre R$ 100,00', resumo.json)

  const portal = await call('GET', '/api/equipe/portal', { headers: { cookie: bothCookies } })
  assert(portal.json.commissions.totalCents === 1000, 'portal mostra a comissão', portal.json.commissions)
  assert(portal.json.timeEntries.length === 4, 'portal mostra o ponto', portal.json.timeEntries)
  assert(portal.json.shifts.length === 1, 'portal mostra a escala', portal.json.shifts)
  assert(!JSON.stringify(portal.json).includes('Ana Garçonete'), 'portal final não vaza colega')
  ok('comissão no resumo e no portal final')

  // 11) Conferência direta no banco descartável do tenant.
  const [employees, timeEntries, shifts, tasks, announcements, commissionEntries, auditEvents, migrations] =
    await Promise.all([
      tenant.equipeEmployee.count(),
      tenant.equipeTimeEntry.count(),
      tenant.equipeShift.count(),
      tenant.equipeTask.count(),
      tenant.equipeAnnouncement.count(),
      tenant.equipeCommissionEntry.count(),
      tenant.equipeAuditEvent.count(),
      tenant.$queryRaw`SELECT count(*)::int AS total FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`,
    ])
  assert(employees === 3, '3 funcionários persistidos', employees)
  assert(timeEntries === 4 && shifts === 2 && tasks === 1 && announcements === 1,
    'ponto/escalas/tarefa/comunicado persistidos', { timeEntries, shifts, tasks, announcements })
  assert(commissionEntries === 1, '1 lançamento de comissão persistido', commissionEntries)
  assert(auditEvents >= 10, 'auditoria da cadeia persistida', auditEvents)
  ok('banco do tenant confere', `${migrations[0].total} migrations, ${auditEvents} eventos de auditoria`)

  console.log('[homologacao] E2E REAL LOCAL: PASSOU (convite→aceite→portal→ponto→escala→tarefa→comunicado→comissão)')
} finally {
  if (api && api.exitCode === null) {
    api.kill('SIGTERM')
    await Promise.race([
      new Promise((resolve) => api.once('exit', resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ])
    if (api.exitCode === null) api.kill('SIGKILL')
  }
  await central?.$disconnect().catch(() => {})
  await tenant?.$disconnect().catch(() => {})
  if (process.env.EQUIPE_HOMOLOGACAO_MANTER === '1') {
    console.log(`[homologacao] bancos mantidos para inspeção: ${centralDb}, ${tenantDb}`)
  } else {
    for (const db of [tenantDb, centralDb]) {
      await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`).catch((error) => {
        console.error(`[homologacao] aviso: não consegui apagar ${db}: ${error.message}`)
      })
    }
    console.log('[homologacao] bancos descartáveis apagados')
    if (createdMasterRole) {
      await admin.$executeRawUnsafe('DROP ROLE IF EXISTS brubar_master').catch((error) => {
        console.error(`[homologacao] aviso: não consegui apagar papel local brubar_master: ${error.message}`)
      })
      console.log('[homologacao] papel local brubar_master apagado')
    }
  }
  await admin.$disconnect().catch(() => {})
}
