import { describe, expect, it } from 'vitest'
import { SYSTEM_ROLES, type Actor } from '../src/domain/equipe.ts'
import {
  createCustomRole, createEmployee, deactivateEmployee, deleteCustomRole,
  type TeamState, type WorkSchedule,
} from '../src/domain/equipe-funcionarios.ts'
import { createShift, recordTimeEntry, requestShiftSwap, respondShiftSwap } from '../src/domain/equipe-ponto-escalas.ts'
import {
  createTask, markAnnouncementRead, publishAnnouncement,
} from '../src/domain/equipe-tarefas-comunicados.ts'
import { createCommissionRule } from '../src/domain/equipe-comissoes-desempenho.ts'
import {
  EquipeConcurrencyError, createEquipeAggregate, type EquipeAggregate,
} from './equipe-routes.ts'
import {
  PrismaEquipeRepository, type EquipeDelegate, type EquipePrismaClient,
} from './equipe-prisma-repository.ts'

const NOW = '2026-12-29T22:00:00.000Z'
const schedule: WorkSchedule = {
  dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
  breakMinutes: 30, daysOfWeek: [1, 2, 3, 4, 5, 6],
}
const role = (id: string) => SYSTEM_ROLES.find((r) => r.id === id)!
const ownerActor: Actor = { employeeId: 'own-1', role: role('owner'), active: true }
const waiterActor: Actor = { employeeId: 'wai-1', role: role('waiter'), active: true }
const managerActor: Actor = { employeeId: 'mgr-1', role: role('manager'), active: true }

// Fake Prisma em memória: mesmo contrato estrutural do repositório,
// where por igualdade escalar, PK id, createMany skipDuplicates.
type Row = Record<string, unknown>

function matches(row: Row, where: Record<string, unknown> = {}): boolean {
  return Object.entries(where).every(([key, value]) => {
    const actual = row[key]
    if (actual instanceof Date && value instanceof Date) return actual.getTime() === value.getTime()
    return actual === value
  })
}

class FakePrisma implements EquipePrismaClient {
  readonly tables = new Map<string, Map<string, Row>>()

  constructor() {
    this.table('establishment').set('establishment', { id: 'establishment' })
  }

  table(name: string): Map<string, Row> {
    let table = this.tables.get(name)
    if (!table) {
      table = new Map()
      this.tables.set(name, table)
    }
    return table
  }

  delegate<RowType>(name: string): EquipeDelegate<RowType> {
    const table = this.table(name)
    const rows = () => [...table.values()].map((row) => structuredClone(row))
    return {
      findMany: async (args) => rows().filter((row) => matches(row, args?.where)) as RowType[],
      findFirst: async (args) => (rows().find((row) => matches(row, args?.where)) ?? null) as RowType | null,
      count: async (args) => rows().filter((row) => matches(row, args?.where)).length,
      create: async ({ data }) => {
        const id = String(data.id)
        if (table.has(id)) throw new Error(`Unique constraint failed: ${name}.id`)
        table.set(id, structuredClone(data))
        return structuredClone(data) as RowType
      },
      createMany: async ({ data, skipDuplicates }) => {
        let count = 0
        for (const item of data) {
          const id = String(item.id)
          if (table.has(id)) {
            if (skipDuplicates) continue
            throw new Error(`Unique constraint failed: ${name}.id`)
          }
          table.set(id, structuredClone(item))
          count += 1
        }
        return { count }
      },
      updateMany: async ({ where, data }) => {
        let count = 0
        for (const row of table.values()) {
          if (matches(row, where)) {
            Object.assign(row, structuredClone(data))
            count += 1
          }
        }
        return { count }
      },
    }
  }

  establishment = this.delegate<{ id: string }>('establishment')
  equipeRole = this.delegate('equipeRole') as EquipePrismaClient['equipeRole']
  equipeEmployee = this.delegate('equipeEmployee') as EquipePrismaClient['equipeEmployee']
  equipeTimeEntry = this.delegate('equipeTimeEntry') as EquipePrismaClient['equipeTimeEntry']
  equipeTimeCorrection = this.delegate('equipeTimeCorrection') as EquipePrismaClient['equipeTimeCorrection']
  equipeShift = this.delegate('equipeShift') as EquipePrismaClient['equipeShift']
  equipeShiftSwap = this.delegate('equipeShiftSwap') as EquipePrismaClient['equipeShiftSwap']
  equipeTask = this.delegate('equipeTask') as EquipePrismaClient['equipeTask']
  equipeAnnouncement = this.delegate('equipeAnnouncement') as EquipePrismaClient['equipeAnnouncement']
  equipeAnnouncementRead = this.delegate('equipeAnnouncementRead') as EquipePrismaClient['equipeAnnouncementRead']
  equipeCommissionRule = this.delegate('equipeCommissionRule') as EquipePrismaClient['equipeCommissionRule']
  equipeCommissionEntry = this.delegate('equipeCommissionEntry') as EquipePrismaClient['equipeCommissionEntry']
  equipeAuditEvent = this.delegate('equipeAuditEvent') as EquipePrismaClient['equipeAuditEvent']

  async $transaction<T>(fn: (tx: EquipePrismaClient) => Promise<T>): Promise<T> {
    return fn(this)
  }

  async $queryRaw(): Promise<unknown> {
    return []
  }
}

function harness() {
  const fake = new FakePrisma()
  const repo = new PrismaEquipeRepository({
    resolveClient: async () => ({ client: fake }),
  })
  return { fake, repo }
}


// Ativação de fixture: em produção quem ativa é o aceite do convite
// (senha definida); reactivateEmployee só vale para desativado.
const activate = (state: TeamState, id: string): TeamState => ({
  ...state,
  employees: state.employees.map((e) => (e.id === id ? { ...e, status: 'active' as const } : e)),
})

function seedAggregate(): EquipeAggregate {
  const aggregate = createEquipeAggregate('tenant-1')
  let team = aggregate.team
  const add = (id: string, name: string, email: string, roleId: string, active = true) => {
    team = createEmployee(ownerActor, team, { id, name, email, roleId, schedule }, NOW).state
    if (active) team = activate(team, id)
  }
  add('own-1', 'Bruno Dono', 'dono@bar.com', 'owner')
  add('mgr-1', 'Maria Gerente', 'gerente@bar.com', 'manager')
  add('wai-1', 'Lucas Garçom', 'lucas@bar.com', 'waiter')
  add('wai-2', 'Ana Garçonete', 'ana@bar.com', 'waiter')
  add('inv-1', 'Igor Convidado', 'igor@bar.com', 'waiter', false)
  return { ...aggregate, team }
}

const audit = (action: string, targetId = 'x') => ({
  action, actorEmployeeId: 'own-1', targetId, at: NOW, details: {},
})

describe('PrismaEquipeRepository load/save', () => {
  it('banco sem Equipe devolve null; save semeia cargos de sistema e roundtrip preserva', async () => {
    const { fake, repo } = harness()
    expect(await repo.load('tenant-1')).toBeNull()

    const aggregate = seedAggregate()
    await repo.save('tenant-1', 0, aggregate, audit('team.seeded'))
    // establishmentId gravado é a linha do tenant, nunca o tenantId.
    for (const row of fake.table('equipeEmployee').values()) {
      expect(row.establishmentId).toBe('establishment')
    }
    expect(fake.table('equipeRole').size).toBe(SYSTEM_ROLES.length)

    const loaded = await repo.load('tenant-1')
    expect(loaded?.version).toBe(1)
    expect(loaded?.team.establishmentId).toBe('tenant-1')
    expect(loaded?.team.roles.map((r) => r.id)).toEqual(SYSTEM_ROLES.map((r) => r.id))
    expect(loaded?.team.roles[0]).toMatchObject({ system: true, isOwner: true, establishmentId: null })
    expect(loaded?.team.employees).toHaveLength(5)
    expect(loaded?.team.employees.find((e) => e.id === 'wai-1'))
      .toMatchObject({ name: 'Lucas Garçom', status: 'active', establishmentId: 'tenant-1' })
    expect(loaded?.audit).toEqual([audit('team.seeded')])
  })

  it('primeiro uso via bootstrap: previous inicial semeia cargos antes do funcionário', async () => {
    const { fake, repo } = harness()
    // Espelha a rota real: load devolve null, o agregado inicial em
    // memória vira previous e o primeiro funcionário entra no next.
    // Sem semear os cargos, o insert do funcionário viola a FK de cargo.
    const initial = createEquipeAggregate('tenant-1')
    const next = seedAggregate()
    await repo.save('tenant-1', 0, next, audit('employee.created', 'mgr-1'), initial)
    expect(fake.table('equipeRole').size).toBe(SYSTEM_ROLES.length)
    expect(fake.table('equipeEmployee').size).toBe(5)
    for (const row of fake.table('equipeEmployee').values()) {
      expect(fake.table('equipeRole').has(String(row.roleId))).toBe(true)
    }
  })

  it('save com previous grava só o diff, não o agregado inteiro', async () => {
    const { fake, repo } = harness()
    const aggregate = seedAggregate()
    await repo.save('tenant-1', 0, aggregate, audit('team.seeded'))
    const loaded = await repo.load('tenant-1')
    let employeeWrites = 0
    let taskWrites = 0
    const employeeDelegate = fake.equipeEmployee
    const taskDelegate = fake.equipeTask
    fake.equipeEmployee = {
      ...employeeDelegate,
      updateMany: async (args) => { employeeWrites += 1; return employeeDelegate.updateMany(args) },
      create: async (args) => { employeeWrites += 1; return employeeDelegate.create(args) },
    }
    fake.equipeTask = {
      ...taskDelegate,
      updateMany: async (args) => { taskWrites += 1; return taskDelegate.updateMany(args) },
      create: async (args) => { taskWrites += 1; return taskDelegate.create(args) },
    }
    const renamed = {
      ...loaded!,
      team: {
        ...loaded!.team,
        employees: loaded!.team.employees.map((e) => (
          e.id === 'wai-1' ? { ...e, name: 'Lucas Renomeado' } : e
        )),
      },
    }
    await repo.save('tenant-1', loaded!.version, renamed, audit('employee.updated', 'wai-1'), loaded!)
    // 1 funcionário alterado = 1 escrita; tarefas intactas = 0.
    expect(employeeWrites).toBe(1)
    expect(taskWrites).toBe(0)
    const reloaded = await repo.load('tenant-1')
    expect(reloaded?.team.employees.find((e) => e.id === 'wai-1')?.name).toBe('Lucas Renomeado')
    expect(reloaded?.team.employees).toHaveLength(5)
  })

  it('versão velha é EquipeConcurrencyError e não grava nada', async () => {
    const { fake, repo } = harness()
    const aggregate = seedAggregate()
    await repo.save('tenant-1', 0, aggregate, audit('team.seeded'))
    await expect(repo.save('tenant-1', 0, aggregate, audit('team.again')))
      .rejects.toBeInstanceOf(EquipeConcurrencyError)
    expect(fake.table('equipeAuditEvent').size).toBe(1)
  })

  it('roundtrip completo: ponto, escala/troca, tarefa, comunicado+leitura, regra de comissão', async () => {
    const { repo } = harness()
    let aggregate = seedAggregate()
    const ponto = recordTimeEntry(waiterActor, aggregate.team, aggregate.ponto, {
      id: 'entry-1', employeeId: 'wai-1', kind: 'clock_in',
      clientAt: NOW, source: 'online', idempotencyKey: 'k1',
    }, NOW)
    aggregate = { ...aggregate, ponto: ponto.state }
    const shift = createShift(managerActor, aggregate.team, aggregate.ponto, {
      id: 'shift-1', employeeId: 'wai-1', date: '2026-12-30',
      start: '17:00', end: '23:00',
    }, NOW)
    aggregate = { ...aggregate, ponto: shift.state }
    const shift2 = createShift(managerActor, aggregate.team, aggregate.ponto, {
      id: 'shift-2', employeeId: 'wai-2', date: '2026-12-30',
      start: '17:00', end: '23:00',
    }, NOW)
    aggregate = { ...aggregate, ponto: shift2.state }
    const swap = requestShiftSwap(waiterActor, aggregate.team, aggregate.ponto, {
      id: 'swap-1', shiftId: 'shift-1', targetId: 'wai-2',
      targetShiftId: 'shift-2', reason: 'compromisso',
    }, NOW)
    aggregate = { ...aggregate, ponto: swap.state }
    const responded = respondShiftSwap(
      { employeeId: 'wai-2', role: role('waiter'), active: true },
      aggregate.team, aggregate.ponto, 'swap-1', true, NOW,
    )
    aggregate = { ...aggregate, ponto: responded.state }
    const task = createTask(managerActor, aggregate.team, aggregate.tarefas, {
      id: 'task-1', title: 'Conferir estoque',
      assignee: { type: 'employee', id: 'wai-1' }, dueAt: '2026-12-30T22:00:00.000Z',
    }, NOW)
    aggregate = { ...aggregate, tarefas: task.state }
    const announcement = publishAnnouncement(managerActor, aggregate.team, aggregate.tarefas, {
      id: 'ann-1', title: 'Horário de fim de ano', body: 'Fechamos às 23h.',
      audience: { type: 'all', id: null }, requiresReadConfirmation: true,
    }, NOW)
    aggregate = { ...aggregate, tarefas: announcement.state }
    const read = markAnnouncementRead(waiterActor, aggregate.team, aggregate.tarefas, 'ann-1', NOW)
    aggregate = { ...aggregate, tarefas: read.state }
    const rule = createCommissionRule(ownerActor, aggregate.team, aggregate.comissoes, {
      id: 'rule-1', target: { type: 'role', id: 'waiter' }, kind: 'percent',
      percent: 5, effectiveFrom: '2026-12-01T00:00:00.000Z',
    }, NOW)
    aggregate = { ...aggregate, comissoes: rule.state }

    await repo.save('tenant-1', 0, aggregate, audit('team.seeded'))
    const loaded = await repo.load('tenant-1')
    expect(loaded?.ponto.entries).toEqual(aggregate.ponto.entries)
    expect(loaded?.ponto.shifts).toEqual(aggregate.ponto.shifts)
    expect(loaded?.ponto.swaps).toEqual(aggregate.ponto.swaps)
    expect(loaded?.tarefas.tasks).toEqual(aggregate.tarefas.tasks)
    expect(loaded?.tarefas.announcements).toEqual(aggregate.tarefas.announcements)
    expect(loaded?.comissoes.rules).toEqual(aggregate.comissoes.rules)
  })

  it('cargo excluído arquiva e nome pode ser reusado por cargo novo', async () => {
    const { fake, repo } = harness()
    let aggregate = seedAggregate()
    const created = createCustomRole(ownerActor, aggregate.team, {
      id: 'role-custom-1', name: 'Sommelier', permissions: ['tables.view'],
    }, NOW)
    aggregate = { ...aggregate, team: created.state }
    await repo.save('tenant-1', 0, aggregate, audit('role.created', 'role-custom-1'))

    const deleted = deleteCustomRole(ownerActor, aggregate.team, 'role-custom-1', NOW)
    aggregate = { ...aggregate, team: deleted.state }
    const recreated = createCustomRole(ownerActor, aggregate.team, {
      id: 'role-custom-2', name: 'Sommelier', permissions: ['tables.view', 'orders.create'],
    }, NOW)
    aggregate = { ...aggregate, team: recreated.state }
    await repo.save('tenant-1', 1, aggregate, audit('role.created', 'role-custom-2'))

    const archived = fake.table('equipeRole').get('role-custom-1')
    expect(archived?.archivedAt).toBeInstanceOf(Date)
    expect(String(archived?.name)).toContain('arquivado')
    const loaded = await repo.load('tenant-1')
    expect(loaded?.team.roles.find((r) => r.name === 'Sommelier')?.id).toBe('role-custom-2')
    expect(loaded?.version).toBe(2)
  })
})

describe('convite e credencial', () => {
  it('emite, aceita uma vez, ativa com senha e save posterior não apaga o hash', async () => {
    const { fake, repo } = harness()
    const aggregate = seedAggregate()
    await repo.save('tenant-1', 0, aggregate, audit('team.seeded'))

    expect(await repo.findCredentialByEmail('tenant-1', 'igor@bar.com'))
      .toMatchObject({ employeeId: 'inv-1', status: 'invited', passwordHash: null })

    const expires = new Date('2027-01-05T22:00:00.000Z')
    expect(await repo.issueInvite('tenant-1', 'inv-1', 'mgr-1', 'hash-token-1', expires, new Date(NOW)))
      .toBe(true)
    // Reemitir invalida o token anterior.
    expect(await repo.issueInvite('tenant-1', 'inv-1', 'mgr-1', 'hash-token-2', expires, new Date(NOW)))
      .toBe(true)
    expect(await repo.acceptInvite('tenant-1', 'hash-token-1', 'scrypt-hash', new Date(NOW))).toBeNull()
    expect(await repo.acceptInvite('tenant-1', 'hash-token-2', 'scrypt-hash', new Date(NOW)))
      .toEqual({ employeeId: 'inv-1', email: 'igor@bar.com' })
    // Token consumido: segunda vez é null.
    expect(await repo.acceptInvite('tenant-1', 'hash-token-2', 'outro', new Date(NOW))).toBeNull()

    const credential = await repo.findCredentialByEmail('tenant-1', 'igor@bar.com')
    expect(credential).toMatchObject({ status: 'active', passwordHash: 'scrypt-hash' })
    expect(credential!.sessionVersion).toBeGreaterThan(1)

    // Save do agregado (ex.: desativar) preserva passwordHash.
    const loaded = await repo.load('tenant-1')
    const deactivated = deactivateEmployee(ownerActor, loaded!.team, 'inv-1', NOW)
    await repo.save('tenant-1', loaded!.version,
      { ...loaded!, team: deactivated.state }, deactivated.audit)
    expect(fake.table('equipeEmployee').get('inv-1')?.passwordHash).toBe('scrypt-hash')
    expect(fake.table('equipeEmployee').get('inv-1')?.status).toBe('inactive')
  })

  it('convite expirado ou para funcionário ativo não aceita/emite', async () => {
    const { repo } = harness()
    await repo.save('tenant-1', 0, seedAggregate(), audit('team.seeded'))
    expect(await repo.issueInvite('tenant-1', 'wai-1', 'mgr-1', 'h', new Date(NOW), new Date(NOW)))
      .toBe(false)
    await repo.issueInvite('tenant-1', 'inv-1', 'mgr-1', 'h-exp',
      new Date('2026-12-29T21:00:00.000Z'), new Date(NOW))
    expect(await repo.acceptInvite('tenant-1', 'h-exp', 'scrypt', new Date(NOW))).toBeNull()
  })

  it('troca de senha grava hash, sobe sessionVersion e audita; convidado não troca', async () => {
    const { fake, repo } = harness()
    await repo.save('tenant-1', 0, seedAggregate(), audit('team.seeded'))
    const before = fake.table('equipeEmployee').get('wai-1')?.sessionVersion as number
    expect(await repo.changePassword('tenant-1', 'inv-1', 'hash-novo', new Date(NOW))).toBe(false)
    expect(await repo.changePassword('tenant-1', 'wai-1', 'hash-novo', new Date(NOW))).toBe(true)
    const row = fake.table('equipeEmployee').get('wai-1')
    expect(row?.passwordHash).toBe('hash-novo')
    expect(row?.sessionVersion).toBe(before + 1)
    const loaded = await repo.load('tenant-1')
    expect(loaded?.audit.at(-1)?.action).toBe('employee.password_changed')
  })
})

describe('checkout -> comissão', () => {
  async function seededWithRule() {
    const { fake, repo } = harness()
    let aggregate = seedAggregate()
    const rule = createCommissionRule(ownerActor, aggregate.team, aggregate.comissoes, {
      id: 'rule-1', target: { type: 'role', id: 'waiter' }, kind: 'percent',
      percent: 10, effectiveFrom: '2026-12-01T00:00:00.000Z',
    }, NOW)
    aggregate = { ...aggregate, comissoes: rule.state }
    await repo.save('tenant-1', 0, aggregate, audit('team.seeded'))
    return { fake, repo }
  }

  it('venda paga com atendente único gera comissão idempotente', async () => {
    const { fake, repo } = await seededWithRule()
    const order = {
      id: 'order-1', attendantName: 'lucas garcom', totalCents: 10000, closedAt: NOW,
    }
    const applied = await fake.$transaction((tx) =>
      repo.applyCheckoutCommissionWithClient(tx, 'tenant-1', order, NOW))
    expect(applied).toEqual({
      applied: true, entryId: 'commission-order-1', employeeId: 'wai-1', amountCents: 1000,
    })
    const duplicate = await fake.$transaction((tx) =>
      repo.applyCheckoutCommissionWithClient(tx, 'tenant-1', order, NOW))
    expect(duplicate).toEqual({ applied: false, reason: 'duplicate' })
    expect(fake.table('equipeCommissionEntry').size).toBe(1)
    const loaded = await repo.load('tenant-1')
    expect(loaded?.comissoes.entries[0]).toMatchObject({
      saleId: 'order-1', employeeId: 'wai-1', amountCents: 1000, status: 'accrued',
    })
    expect(loaded?.version).toBe(2)
  })

  it('atendente desconhecido/ambíguo ou sem regra não grava nada', async () => {
    const { fake, repo } = await seededWithRule()
    const unknown = await fake.$transaction((tx) => repo.applyCheckoutCommissionWithClient(
      tx, 'tenant-1',
      { id: 'order-2', attendantName: 'Cliente', totalCents: 5000, closedAt: NOW }, NOW,
    ))
    expect(unknown).toEqual({ applied: false, reason: 'no-unique-employee' })
    // Gerente não tem regra (regra é do cargo garçom).
    const noRule = await fake.$transaction((tx) => repo.applyCheckoutCommissionWithClient(
      tx, 'tenant-1',
      { id: 'order-3', attendantName: 'Maria Gerente', totalCents: 5000, closedAt: NOW }, NOW,
    ))
    expect(noRule).toEqual({ applied: false, reason: 'no-rule' })
    expect(fake.table('equipeCommissionEntry').size).toBe(0)
    expect(fake.table('equipeAuditEvent').size).toBe(1)
  })
})
