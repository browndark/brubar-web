// Brubar Equipe — E2E no tenant de TESTE (Bar do Bruno (teste)), sem senha da loja.
//
// Modo preflight (padrao): somente leitura. Confirma tenant/plano/assinatura,
// binding do banco do tenant, contagens Equipe* e saude da API local.
// Modo run: semeia gerente de teste marcado direto no banco do tenant
// (bootstrap sem login da loja), sobe API local fora de producao com
// BRUBAR_EQUIPE_ALLOW_FUTURE=true em porta livre, percorre por HTTP
// convite/aceite/login/portal/ponto/escala/tarefa/comunicado/regra de
// comissao, gera a comissao pela mesma funcao que o checkout chama
// (applyCheckoutCommissionWithClient) sobre pedido/pagamento de teste
// marcados, confere resumo/portal e LIMPA todos os dados de teste
// (inclusive pedido/pagamento/auditoria do teste), preservando apenas
// os cargos de sistema semeados. Nenhum segredo e impresso; senhas de
// teste sao aleatorias e vivem so em memoria. Nunca toca outro tenant:
// tenantId + nome + binding sao conferidos antes de qualquer escrita.
//
// Uso: node --import tsx scripts/equipe-e2e-tenant-teste.mjs [preflight|run]

import { spawn } from 'node:child_process'
import { randomBytes, scryptSync } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { decryptDatabaseUrl } from '../server/database-crypto.ts'
import { PrismaEquipeRepository } from '../server/equipe-prisma-repository.ts'
import { SYSTEM_ROLES } from '../src/domain/equipe.ts'

const TENANT_ID = '22ac9a6f-0bb1-41bd-8aa5-4b86ec82254c'
const EXPECTED_NAME = 'Bar do Bruno (teste)'
const MARK = '[E2E TESTE EQUIPE]'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const mode = process.argv[2] ?? 'preflight'
if (!['preflight', 'run'].includes(mode)) throw new Error(`Modo invalido: ${mode}`)

function check(condition, message) {
  if (!condition) throw new Error(message)
}
let step = 0
function ok(label, detail = '') {
  step += 1
  console.log(`[equipe-e2e] ${String(step).padStart(2, '0')} ok - ${label}${detail ? ` (${detail})` : ''}`)
}
async function loadEnv() {
  const text = await readFile(path.join(root, '.env'), 'utf8')
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!match || process.env[match[1]]) continue
    let value = match[2]
    if ((value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
    process.env[match[1]] = value
  }
}
function hashPassword(value) {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${scryptSync(value, salt, 64).toString('hex')}`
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

await loadEnv()
check(process.env.DATABASE_URL, 'DATABASE_URL ausente no .env local')
check(process.env.NODE_ENV !== 'production', 'Recusado: NODE_ENV=production')

const master = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL })
let tenantRow
try {
  tenantRow = await master.tenant.findUnique({
    where: { id: TENANT_ID },
    select: {
      id: true, businessName: true, publicSlug: true, planName: true, planId: true,
      monthlyAmountCents: true, subscriptionStatus: true, trialEndsAt: true,
      nextDueAt: true, databaseStatus: true, archivedAt: true,
      encryptedDatabaseUrl: true,
    },
  })
} finally {
  await master.$disconnect()
}
check(tenantRow, 'Tenant de teste nao encontrado')
check(tenantRow.businessName === EXPECTED_NAME, `Nome divergente: ${tenantRow.businessName}`)
check(!tenantRow.archivedAt && tenantRow.databaseStatus === 'ACTIVE', 'Tenant arquivado ou banco inativo')
check(tenantRow.encryptedDatabaseUrl, 'Tenant sem banco isolado')
const subscriptionActive = tenantRow.subscriptionStatus === 'TRIAL'
  ? Boolean(tenantRow.trialEndsAt && tenantRow.trialEndsAt > new Date())
  : tenantRow.subscriptionStatus === 'ACTIVE'
    && (!tenantRow.nextDueAt || tenantRow.nextDueAt > new Date())

const tenantUrl = decryptDatabaseUrl(tenantRow.encryptedDatabaseUrl)
const tenant = new PrismaClient({ datasourceUrl: tenantUrl })
const EQUIPE_TABLES = [
  'equipeRole', 'equipeEmployee', 'equipeSession', 'equipeTimeEntry',
  'equipeTimeCorrection', 'equipeShift', 'equipeShiftSwap', 'equipeTask',
  'equipeAnnouncement', 'equipeAnnouncementRead', 'equipeCommissionRule',
  'equipeCommissionEntry', 'equipeAuditEvent',
]
async function equipeCounts() {
  const counts = {}
  for (const table of EQUIPE_TABLES) counts[table] = await tenant[table].count()
  return counts
}

let api
const created = {
  employeeIds: [], announcementIds: [], taskIds: [], shiftIds: [],
  ruleIds: [], orderId: null, paymentId: null, auditSince: new Date(),
}
try {
  const binding = await tenant.databaseBinding.findUnique({ where: { id: 1 } })
  check(binding?.subject === TENANT_ID, 'Binding do banco divergente do tenant de teste')
  const establishment = await tenant.establishment.findUnique({
    where: { id: 'establishment' }, select: { name: true },
  })
  check(establishment?.name === EXPECTED_NAME, `Estabelecimento divergente: ${establishment?.name}`)
  const countsBefore = await equipeCounts()
  const employeesBefore = await tenant.equipeEmployee.findMany({
    select: { id: true, name: true, email: true, status: true, roleId: true },
  })
  const health = await fetch('http://127.0.0.1:8787/health', {
    signal: AbortSignal.timeout(2500),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))
    .catch(() => null)
  console.log(JSON.stringify({
    preflight: true, tenant: EXPECTED_NAME, slug: tenantRow.publicSlug,
    planName: tenantRow.planName, subscriptionStatus: tenantRow.subscriptionStatus,
    subscriptionActive,
    trialEndsAt: tenantRow.trialEndsAt?.toISOString() ?? null,
    nextDueAt: tenantRow.nextDueAt?.toISOString() ?? null,
    countsBefore,
    employeesBefore: employeesBefore.map((e) => ({
      name: e.name, status: e.status, roleId: e.roleId,
      markedTest: e.name.includes(MARK) || e.email.includes('e2e-equipe'),
    })),
    apiLocal8787: health ? { status: health.status, ok: health.body?.ok === true } : null,
  }))
  if (mode === 'preflight') {
    console.log('[equipe-e2e] PREFLIGHT ok (somente leitura, nada escrito)')
  } else {
    check(tenantRow.planName === 'Premium',
      `BLOQUEIO: plano atual e ${tenantRow.planName}; Equipe exige Premium. Nada escrito.`)
    check(subscriptionActive, 'BLOQUEIO: assinatura inativa/expirada. Nada escrito.')
    check(employeesBefore.every((e) => e.name.includes(MARK) || e.email.includes('e2e-equipe')),
      'BLOQUEIO: ja existem funcionarios nao-marcados; nao vou misturar teste com dado real.')

    const suffix = randomBytes(4).toString('hex')
    const managerPassword = `Gerente-${randomBytes(9).toString('base64url')}1!`
    const waiterPassword = `Garcom-${randomBytes(9).toString('base64url')}1!`
    const colleaguePassword = `Colega-${randomBytes(9).toString('base64url')}1!`
    const managerName = `${MARK} Gerente ${suffix}`
    const waiterName = `${MARK} Garcom ${suffix}`
    const managerEmail = `gerente-e2e-equipe-${suffix}@teste.example.test`
    const waiterEmail = `garcom-e2e-equipe-${suffix}@teste.example.test`
    const colleagueEmail = `colega-e2e-equipe-${suffix}@teste.example.test`
    const schedule = {
      dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
      breakMinutes: 30, daysOfWeek: [1, 2, 3, 4, 5, 6],
    }

    // Bootstrap sem senha da loja: cargos de sistema + gerente ativo de
    // teste direto no banco do tenant. O resto passa pela API real.
    created.auditSince = new Date(Date.now() - 1000)
    for (const role of SYSTEM_ROLES) {
      await tenant.equipeRole.upsert({
        where: { establishmentId_systemKey: { establishmentId: 'establishment', systemKey: role.id } },
        create: {
          id: role.id, establishmentId: 'establishment', name: role.name,
          permissions: [...role.permissions], isOwner: role.isOwner === true,
          systemKey: role.id,
        },
        update: {},
      })
    }
    const manager = await tenant.equipeEmployee.create({
      data: {
        establishmentId: 'establishment', roleId: 'manager', name: managerName,
        email: managerEmail, passwordHash: hashPassword(managerPassword),
        status: 'active', ...schedule,
      },
    })
    created.employeeIds.push(manager.id)
    ok('bootstrap: gerente de teste marcado criado direto no banco do tenant (sem senha da loja)')

    const port = await freePort()
    const base = `http://127.0.0.1:${port}`
    const serverLog = []
    api = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      cwd: root,
      env: {
        ...process.env, NODE_ENV: 'development',
        BRUBAR_EQUIPE_ALLOW_FUTURE: 'true', PORT: String(port),
        BACKUP_ENABLED: 'false', WEB_ORIGIN: 'http://127.0.0.1:5173',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    api.stdout.on('data', (chunk) => serverLog.push(String(chunk)))
    api.stderr.on('data', (chunk) => serverLog.push(String(chunk)))
    const call = async (method, urlPath, { headers = {}, body } = {}) => {
      const response = await fetch(`${base}${urlPath}`, {
        method, headers: { 'content-type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const text = await response.text()
      let json = null
      try { json = JSON.parse(text) } catch { /* nao-JSON */ }
      return { status: response.status, json, headers: response.headers }
    }
    let healthy = false
    for (let attempt = 0; attempt < 80 && !healthy; attempt += 1) {
      if (api.exitCode !== null) break
      healthy = await fetch(`${base}/health`).then((r) => r.ok).catch(() => false)
      if (!healthy) await new Promise((resolve) => setTimeout(resolve, 500))
    }
    check(healthy, `API local nao subiu. Log final: ${serverLog.join('').slice(-1500)}`)
    ok('API local fora de producao no ar', base)

    const slug = tenantRow.publicSlug
    const employeeBearer = async (email, password, label) => {
      const login = await call('POST', '/api/equipe/login', {
        headers: { 'x-equipe-token-delivery': 'bearer' },
        body: { tenant: slug, email, password },
      })
      check(login.status === 200 && login.json.token, `login ${label}: ${JSON.stringify(login.json)}`)
      return { authorization: `Bearer ${login.json.token}` }
    }
    const managerHeaders = await employeeBearer(managerEmail, managerPassword, 'gerente')
    ok('login individual do gerente de teste')

    const createEmployee = async (name, email) => {
      const createdRes = await call('POST', '/api/equipe/employees', {
        headers: managerHeaders, body: { name, email, roleId: 'waiter', schedule },
      })
      check(createdRes.status === 201, `criar funcionario: ${JSON.stringify(createdRes.json)}`)
      check(createdRes.json.invite?.inviteToken, 'convite emitido')
      created.employeeIds.push(createdRes.json.employee.id)
      return createdRes.json
    }
    const acceptInvite = async (token, password) => {
      const accepted = await call('POST', '/api/equipe/convite/aceitar', {
        body: { tenant: slug, token, password },
      })
      check(accepted.status === 200 && accepted.json.ok === true,
        `aceite convite: ${JSON.stringify(accepted.json)}`)
      const reuse = await call('POST', '/api/equipe/convite/aceitar', {
        body: { tenant: slug, token, password },
      })
      check(reuse.status === 400, 'convite de uso unico')
    }
    const waiterCreated = await createEmployee(waiterName, waiterEmail)
    const waiterId = waiterCreated.employee.id
    const colleagueCreated = await createEmployee(`${MARK} Colega ${suffix}`, colleagueEmail)
    await acceptInvite(waiterCreated.invite.inviteToken, waiterPassword)
    await acceptInvite(colleagueCreated.invite.inviteToken, colleaguePassword)
    const waiter = await employeeBearer(waiterEmail, waiterPassword, 'garcom')
    ok('convites pela API, aceites de uso unico e login do garcom')

    const portal0 = await call('GET', '/api/equipe/portal', { headers: waiter })
    check(portal0.status === 200, `portal: ${JSON.stringify(portal0.json)}`)
    check(portal0.json.employee.id === waiterId, 'portal do proprio funcionario')
    check(portal0.json.performance.establishmentRevenueCents === null,
      'garcom nao ve faturamento geral')
    check(!JSON.stringify(portal0.json).includes('Colega'), 'portal nao vaza colega')
    ok('portal inicial isolado, sem faturamento geral')

    for (const kind of ['clock_in', 'break_start', 'break_end', 'clock_out']) {
      const punch = await call('POST', '/api/equipe/ponto', {
        headers: waiter,
        body: { kind, clientAt: new Date().toISOString(), idempotencyKey: `e2e-${suffix}-${kind}` },
      })
      check(punch.status === 201, `ponto ${kind}: ${JSON.stringify(punch.json)}`)
      if (kind === 'clock_in') {
        check(String(punch.json.aviso).includes('relógio eletrônico homologado'), 'aviso ponto operacional')
      }
    }
    const duplicate = await call('POST', '/api/equipe/ponto', {
      headers: waiter,
      body: { kind: 'clock_in', clientAt: new Date().toISOString(), idempotencyKey: `e2e-${suffix}-clock_in` },
    })
    check(duplicate.status === 200 && duplicate.json.duplicate === true, 'ponto idempotente')
    const ponto = await call('GET', '/api/equipe/ponto', { headers: waiter })
    check(ponto.json.entries.length === 4
      && ponto.json.entries.every((e) => e.employeeId === waiterId), '4 batidas proprias')
    ok('ponto entrada/intervalo/saida persistido e idempotente')

    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    const shift = await call('POST', '/api/equipe/escalas', {
      headers: managerHeaders,
      body: { employeeId: waiterId, date: tomorrow, start: '17:00', end: '23:00', note: MARK },
    })
    check(shift.status === 201, `escala: ${JSON.stringify(shift.json)}`)
    created.shiftIds.push(shift.json.shift.id)
    const colleagueShift = await call('POST', '/api/equipe/escalas', {
      headers: managerHeaders,
      body: { employeeId: colleagueCreated.employee.id, date: tomorrow, start: '17:00', end: '23:00', note: MARK },
    })
    check(colleagueShift.status === 201, 'escala colega')
    created.shiftIds.push(colleagueShift.json.shift.id)
    const forbiddenShift = await call('POST', '/api/equipe/escalas', {
      headers: waiter, body: { employeeId: waiterId, date: tomorrow, start: '10:00', end: '12:00' },
    })
    check(forbiddenShift.status === 403, 'garcom nao monta escala')
    const escalas = await call('GET', '/api/equipe/escalas', { headers: waiter })
    check(escalas.json.shifts.length === 1 && escalas.json.shifts[0].id === shift.json.shift.id,
      'garcom so ve a propria escala')
    ok('escala criada pelo gerente, visivel so ao dono')

    const task = await call('POST', '/api/equipe/tarefas', {
      headers: managerHeaders,
      body: {
        title: `${MARK} Repor guardanapos`, assignee: { type: 'employee', id: waiterId },
        dueAt: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
        requiresConfirmation: true,
      },
    })
    check(task.status === 201, `tarefa: ${JSON.stringify(task.json)}`)
    const taskId = task.json.task.id
    created.taskIds.push(taskId)
    check((await call('POST', `/api/equipe/tarefas/${taskId}/start`, { headers: waiter, body: {} })).status === 200, 'iniciar tarefa')
    const completed = await call('POST', `/api/equipe/tarefas/${taskId}/complete`, { headers: waiter, body: {} })
    check(completed.json.task.status === 'awaiting_confirmation', 'aguarda confirmacao')
    check((await call('POST', `/api/equipe/tarefas/${taskId}/confirm`, { headers: waiter, body: {} })).status === 403,
      'quem concluiu nao confirma')
    const confirmed = await call('POST', `/api/equipe/tarefas/${taskId}/confirm`, { headers: managerHeaders, body: {} })
    check(confirmed.json.task.status === 'completed', 'gerente confirma')
    ok('tarefa atribuida, concluida e confirmada pelo gerente')

    const announcement = await call('POST', '/api/equipe/comunicados', {
      headers: managerHeaders,
      body: {
        title: `${MARK} Reuniao de equipe`, body: 'Amanha as 16h, antes do turno.',
        audience: { type: 'role', id: 'waiter' }, requiresReadConfirmation: true,
      },
    })
    check(announcement.status === 201, `comunicado: ${JSON.stringify(announcement.json)}`)
    const announcementId = announcement.json.announcement.id
    created.announcementIds.push(announcementId)
    const comunicados = await call('GET', '/api/equipe/comunicados', { headers: waiter })
    check(comunicados.json.announcements.some((item) => item.id === announcementId),
      'comunicado visivel a audiencia')
    const read = await call('POST', `/api/equipe/comunicados/${announcementId}/read`, { headers: waiter, body: {} })
    check(read.json.ok === true && read.json.duplicate === false, 'leitura registrada')
    const report = await call('GET', `/api/equipe/comunicados/${announcementId}/read-report`, { headers: managerHeaders })
    check(report.json.read.includes(waiterId)
      && report.json.pending.includes(colleagueCreated.employee.id), 'relatorio de leitura')
    ok('comunicado do cargo lido e confirmado')

    const rule = await call('POST', '/api/equipe/comissoes/regras', {
      headers: managerHeaders,
      body: {
        target: { type: 'employee', id: waiterId }, kind: 'percent', percent: 10,
        effectiveFrom: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      },
    })
    check(rule.status === 201, `regra comissao: ${JSON.stringify(rule.json)}`)
    created.ruleIds.push(rule.json.rule.id)
    const forbiddenRule = await call('POST', '/api/equipe/comissoes/regras', {
      headers: waiter,
      body: {
        target: { type: 'employee', id: waiterId }, kind: 'percent', percent: 50,
        effectiveFrom: new Date().toISOString(),
      },
    })
    check(forbiddenRule.status === 403, 'garcom nao cria a propria regra')
    ok('regra de comissao 10% criada pelo gerente; auto-regra barrada')

    // Checkout sem senha da loja: pedido/pagamento de teste marcados no
    // banco do tenant + a MESMA funcao que /api/sync/push chama na
    // transacao do checkout. O sync push em si exige sessao da loja
    // (expirada) e ja foi provado na homologacao Docker descartavel.
    const table = await tenant.venueTable.findFirst({ select: { id: true } })
    const now = new Date()
    created.orderId = `order-e2e-equipe-${suffix}`
    created.paymentId = `payment-e2e-equipe-${suffix}`
    await tenant.order.create({
      data: {
        id: created.orderId, establishmentId: 'establishment',
        tableId: table?.id ?? 'mesa-e2e-equipe', attendantName: waiterName,
        items: [{ name: `${MARK} Prato ficticio`, quantity: 2, priceCents: 5000 }],
        openedAt: now, discountCents: 0, serviceChargeRate: 0, status: 'PAID',
        productionStatus: 'COMPLETED', totalCents: 10000, closedAt: now,
        paymentMethod: 'PIX',
      },
    })
    await tenant.payment.create({
      data: {
        id: created.paymentId, establishmentId: 'establishment',
        orderId: created.orderId, method: 'PIX', amountCents: 10000, createdAt: now,
      },
    })
    const repository = new PrismaEquipeRepository({
      resolveClient: async () => ({ client: tenant }),
    })
    const commission = await tenant.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${TENANT_ID}))`
      return repository.applyCheckoutCommissionWithClient(tx, TENANT_ID, {
        id: created.orderId, attendantName: waiterName, totalCents: 10000,
        closedAt: now.toISOString(),
      }, new Date().toISOString())
    }, { timeout: 30000 })
    check(commission.applied === true && commission.amountCents === 1000,
      `comissao checkout: ${JSON.stringify(commission)}`)
    const duplicateCommission = await tenant.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${TENANT_ID}))`
      return repository.applyCheckoutCommissionWithClient(tx, TENANT_ID, {
        id: created.orderId, attendantName: waiterName, totalCents: 10000,
        closedAt: now.toISOString(),
      }, new Date().toISOString())
    }, { timeout: 30000 })
    check(duplicateCommission.applied === false && duplicateCommission.reason === 'duplicate',
      'comissao idempotente por venda')
    ok('comissao de 10% sobre R$ 100,00 gerada uma unica vez')

    const period = `from=${encodeURIComponent(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())}`
      + `&to=${encodeURIComponent(new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString())}`
    const resumo = await call('GET', `/api/equipe/comissoes/resumo?${period}`, { headers: waiter })
    check(resumo.status === 200 && resumo.json.accruedCents === 1000 && resumo.json.salesCount === 1,
      `resumo comissao: ${JSON.stringify(resumo.json)}`)
    const portal = await call('GET', '/api/equipe/portal', { headers: waiter })
    check(portal.json.commissions.totalCents === 1000, 'portal mostra comissao')
    check(portal.json.timeEntries.length === 4, 'portal mostra ponto')
    check(portal.json.shifts.length === 1, 'portal mostra escala')
    check(!JSON.stringify(portal.json).includes('Colega'), 'portal final nao vaza colega')
    ok('comissao no resumo e no portal final')

    const countsDuring = await equipeCounts()
    console.log(JSON.stringify({ countsDuring }))
    console.log('[equipe-e2e] E2E TENANT TESTE: PASSOU (portal/ponto/escala/tarefa/comunicado/comissao)')
  }
} finally {
  if (api && api.exitCode === null) {
    api.kill('SIGTERM')
    await Promise.race([
      new Promise((resolve) => api.once('exit', resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ])
    if (api.exitCode === null) api.kill('SIGKILL')
  }
  if (mode === 'run' && created.employeeIds.length) {
    // Limpeza dos dados de teste (filhos antes dos pais, FK Restrict).
    const ids = created.employeeIds
    const cleanup = {}
    cleanup.commissionEntries = (await tenant.equipeCommissionEntry.deleteMany({
      where: { employeeId: { in: ids } },
    })).count
    cleanup.commissionRules = (await tenant.equipeCommissionRule.deleteMany({
      where: { OR: [{ id: { in: created.ruleIds } }, { targetEmployeeId: { in: ids } }, { createdByEmployeeId: { in: ids } }] },
    })).count
    cleanup.announcementReads = (await tenant.equipeAnnouncementRead.deleteMany({
      where: { OR: [{ announcementId: { in: created.announcementIds } }, { employeeId: { in: ids } }] },
    })).count
    cleanup.announcements = (await tenant.equipeAnnouncement.deleteMany({
      where: { OR: [{ id: { in: created.announcementIds } }, { publishedByEmployeeId: { in: ids } }] },
    })).count
    cleanup.tasks = (await tenant.equipeTask.deleteMany({
      where: { OR: [{ id: { in: created.taskIds } }, { assigneeEmployeeId: { in: ids } }, { createdByEmployeeId: { in: ids } }] },
    })).count
    cleanup.shiftSwaps = (await tenant.equipeShiftSwap.deleteMany({
      where: { OR: [{ requesterId: { in: ids } }, { targetId: { in: ids } }] },
    })).count
    cleanup.shifts = (await tenant.equipeShift.deleteMany({
      where: { OR: [{ id: { in: created.shiftIds } }, { employeeId: { in: ids } }] },
    })).count
    cleanup.timeCorrections = (await tenant.equipeTimeCorrection.deleteMany({
      where: { employeeId: { in: ids } },
    })).count
    cleanup.timeEntries = (await tenant.equipeTimeEntry.deleteMany({
      where: { employeeId: { in: ids } },
    })).count
    cleanup.sessions = (await tenant.equipeSession.deleteMany({
      where: { employeeId: { in: ids } },
    })).count
    cleanup.auditEvents = (await tenant.equipeAuditEvent.deleteMany({
      where: {
        createdAt: { gte: created.auditSince },
        OR: [{ actorEmployeeId: { in: ids } }, { targetId: { in: ids } }],
      },
    })).count
    if (created.paymentId) {
      cleanup.payments = (await tenant.payment.deleteMany({ where: { id: created.paymentId } })).count
    }
    if (created.orderId) {
      cleanup.orders = (await tenant.order.deleteMany({ where: { id: created.orderId } })).count
    }
    cleanup.employees = (await tenant.equipeEmployee.deleteMany({ where: { id: { in: ids } } })).count
    const countsAfter = await equipeCounts()
    console.log(JSON.stringify({ cleanup, countsAfter }))
    console.log('[equipe-e2e] limpeza concluida (cargos de sistema preservados)')
  }
  await tenant.$disconnect()
}
