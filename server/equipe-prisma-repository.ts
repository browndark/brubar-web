// Brubar Equipe (Premium) — repositório Prisma do agregado Equipe.
//
// Liga a interface EquipeRepository (server/equipe-routes.ts) às tabelas
// Equipe* de prisma/schema.prisma, que vivem no banco isolado de cada
// tenant (nunca no master). A migration continua NÃO aplicada por este
// código: quem aplica é o fluxo de deploy aprovado pelo Bruno. Enquanto a
// feature estiver FUTURE, o gate das rotas bloqueia antes de qualquer
// leitura aqui, e o checkout só chama a comissão com o gate aberto.
//
// Decisões de mapeamento:
// - O domínio usa establishmentId = tenantId no agregado; no banco do
//   tenant a linha Establishment tem id literal 'establishment' (mesmo
//   padrão de Order/Product/AdminUser). Este repositório traduz nos dois
//   sentidos; nenhum tenantId é gravado nas tabelas Equipe.
// - Versão otimista do agregado = contagem de EquipeAuditEvent do
//   estabelecimento. Toda mutação (save, convite emitido/aceito) grava
//   exatamente um evento de auditoria na mesma transação, então a versão
//   sobe de 1 em 1 e save com versão velha vira EquipeConcurrencyError
//   (409 na rota). Não há coluna de versão no schema de propósito.
// - Concorrência: transação + pg_advisory_xact_lock(hashtext(tenantId)),
//   a mesma chave do sync push, serializando Equipe x checkout no tenant.
// - Cargo excluído no domínio vira archivedAt (FKs de histórico são
//   Restrict; apagar destruiria referência). Load ignora arquivados.
// - passwordHash/inviteTokenHash/inviteExpiresAt/lastLoginAt NÃO fazem
//   parte do domínio: save nunca sobrescreve essas colunas. Convite e
//   credencial têm métodos próprios abaixo.
// - Cliente Prisma entra por interface estrutural mínima (sem importar
//   @prisma/client aqui): o host injeta o client do tenant já resolvido
//   e os testes usam um fake em memória com o mesmo contrato.

import { randomUUID } from 'node:crypto'
import { SYSTEM_ROLES, sanitizePermissions, type Actor } from '../src/domain/equipe.ts'
import {
  actorFromEmployee, type Employee, type TeamAuditEvent, type TeamRole,
} from '../src/domain/equipe-funcionarios.ts'
import type {
  Shift, ShiftSwap, TimeCorrection, TimeEntry,
} from '../src/domain/equipe-ponto-escalas.ts'
import type { Announcement, TeamTask } from '../src/domain/equipe-tarefas-comunicados.ts'
import type { CommissionEntry, CommissionRule } from '../src/domain/equipe-comissoes-desempenho.ts'
import {
  EquipeConcurrencyError, applyEquipeSaleCommission,
  type EquipeAggregate, type EquipeRepository,
} from './equipe-routes.ts'

export const EQUIPE_ESTABLISHMENT_ID = 'establishment'

// ---------- Linhas (espelho escalar de prisma/schema.prisma) ----------

type RoleRow = {
  id: string; establishmentId: string; name: string; permissions: string[]
  isOwner: boolean; systemKey: string | null; archivedAt: Date | null
  createdAt: Date; updatedAt: Date
}
type EmployeeRow = {
  id: string; establishmentId: string; roleId: string; name: string; email: string
  passwordHash: string | null; inviteTokenHash: string | null; inviteExpiresAt: Date | null
  status: string; dailyHours: number; weeklyHours: number; shiftStart: string
  shiftEnd: string; breakMinutes: number; daysOfWeek: number[]; sessionVersion: number
  lastLoginAt: Date | null; deactivatedAt: Date | null; createdAt: Date; updatedAt: Date
}
type TimeEntryRow = {
  id: string; establishmentId: string; employeeId: string; kind: string
  clientAt: Date; serverAt: Date | null; correctedAt: Date | null
  status: string; source: string; idempotencyKey: string
  createdAt: Date; updatedAt: Date
}
type TimeCorrectionRow = {
  id: string; establishmentId: string; employeeId: string; entryId: string
  proposedAt: Date; reason: string; status: string; requestedAt: Date
  decidedByEmployeeId: string | null; decidedAt: Date | null
  createdAt: Date; updatedAt: Date
}
type ShiftRow = {
  id: string; establishmentId: string; employeeId: string; date: Date
  startTime: string; endTime: string; kind: string; status: string
  note: string | null; cancelledAt: Date | null; createdAt: Date; updatedAt: Date
}
type ShiftSwapRow = {
  id: string; establishmentId: string; requesterId: string; targetId: string
  shiftId: string; targetShiftId: string | null; reason: string; status: string
  requestedAt: Date; targetRespondedAt: Date | null
  decidedByEmployeeId: string | null; decidedAt: Date | null
  createdAt: Date; updatedAt: Date
}
type TaskRow = {
  id: string; establishmentId: string; title: string; description: string
  assigneeType: string; assigneeEmployeeId: string | null; assigneeRoleId: string | null
  priority: string; dueAt: Date; status: string; requiresConfirmation: boolean
  createdByEmployeeId: string; startedAt: Date | null; startedByEmployeeId: string | null
  completedAt: Date | null; completedByEmployeeId: string | null
  confirmedByEmployeeId: string | null; confirmedAt: Date | null
  rejectionNote: string | null; cancelledByEmployeeId: string | null
  cancelledAt: Date | null; createdAt: Date; updatedAt: Date
}
type AnnouncementRow = {
  id: string; establishmentId: string; title: string; body: string
  audienceType: string; audienceRoleId: string | null; audienceEmployeeId: string | null
  requiresReadConfirmation: boolean; publishedByEmployeeId: string
  publishedAt: Date; expiresAt: Date | null; createdAt: Date; updatedAt: Date
}
type AnnouncementReadRow = {
  id: string; establishmentId: string; announcementId: string
  employeeId: string; readAt: Date
}
type CommissionRuleRow = {
  id: string; establishmentId: string; targetType: string
  targetEmployeeId: string | null; targetRoleId: string | null; kind: string
  percent: number | null; fixedCents: number | null
  effectiveFrom: Date; effectiveTo: Date | null; active: boolean
  createdByEmployeeId: string; deactivatedByEmployeeId: string | null
  deactivatedAt: Date | null; createdAt: Date; updatedAt: Date
}
type CommissionEntryRow = {
  id: string; establishmentId: string; saleId: string; employeeId: string
  ruleId: string; saleAmountCents: number; amountCents: number; status: string
  soldAt: Date; reversedByEmployeeId: string | null; reversedAt: Date | null
  reversalReason: string | null; createdAt: Date; updatedAt: Date
}
type AuditRow = {
  id: string; establishmentId: string; actorEmployeeId: string; action: string
  targetType: string | null; targetId: string; details: unknown; createdAt: Date
}

type Where = Record<string, unknown>
type Data = Record<string, unknown>

export interface EquipeDelegate<Row> {
  findMany(args?: { where?: Where; orderBy?: unknown }): Promise<Row[]>
  findFirst(args?: { where?: Where; orderBy?: unknown }): Promise<Row | null>
  count(args?: { where?: Where }): Promise<number>
  create(args: { data: Data }): Promise<Row>
  createMany(args: { data: Data[]; skipDuplicates?: boolean }): Promise<{ count: number }>
  updateMany(args: { where: Where; data: Data }): Promise<{ count: number }>
}

/** Subconjunto do PrismaClient do tenant usado pelo Equipe. */
export interface EquipePrismaClient {
  establishment: EquipeDelegate<{ id: string }>
  equipeRole: EquipeDelegate<RoleRow>
  equipeEmployee: EquipeDelegate<EmployeeRow>
  equipeTimeEntry: EquipeDelegate<TimeEntryRow>
  equipeTimeCorrection: EquipeDelegate<TimeCorrectionRow>
  equipeShift: EquipeDelegate<ShiftRow>
  equipeShiftSwap: EquipeDelegate<ShiftSwapRow>
  equipeTask: EquipeDelegate<TaskRow>
  equipeAnnouncement: EquipeDelegate<AnnouncementRow>
  equipeAnnouncementRead: EquipeDelegate<AnnouncementReadRow>
  equipeCommissionRule: EquipeDelegate<CommissionRuleRow>
  equipeCommissionEntry: EquipeDelegate<CommissionEntryRow>
  equipeAuditEvent: EquipeDelegate<AuditRow>
  $transaction<T>(
    fn: (tx: EquipePrismaClient) => Promise<T>,
    options?: { timeout?: number },
  ): Promise<T>
  $queryRaw(strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown>
}

export type EquipeClientHandle = {
  client: EquipePrismaClient
  /** Libera a referência do pool de clients do tenant, se houver. */
  release?: () => void
}

export class EquipeEstablishmentMissingError extends Error {
  constructor() {
    super('Estabelecimento ainda não sincronizado neste banco; conclua a configuração da loja antes de usar o Brubar Equipe.')
    this.name = 'EquipeEstablishmentMissingError'
  }
}

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null)
const date = (value: string | null): Date | null => (value ? new Date(value) : null)

function auditDetails(value: unknown): TeamAuditEvent['details'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const details: TeamAuditEvent['details'] = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string' || typeof item === 'number'
      || typeof item === 'boolean' || item === null) details[key] = item
  }
  return details
}

export type EquipeCredential = {
  employeeId: string
  email: string
  status: string
  sessionVersion: number
  passwordHash: string | null
}

export type CheckoutCommissionResult =
  | { applied: true; entryId: string; employeeId: string; amountCents: number }
  | {
      applied: false
      reason: 'not-initialized' | 'no-unique-employee' | 'no-rule' | 'duplicate' | 'invalid-amount'
    }

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
}

export class PrismaEquipeRepository implements EquipeRepository {
  private readonly resolveClient: (tenantId: string) => Promise<EquipeClientHandle>
  private readonly establishmentId: string

  constructor(deps: {
    /** Resolve o client do banco isolado do tenant (host: central -> URL cifrada). */
    resolveClient: (tenantId: string) => Promise<EquipeClientHandle>
    establishmentId?: string
  }) {
    this.resolveClient = deps.resolveClient
    this.establishmentId = deps.establishmentId ?? EQUIPE_ESTABLISHMENT_ID
  }

  private async withClient<T>(
    tenantId: string, run: (client: EquipePrismaClient) => Promise<T>,
  ): Promise<T> {
    const handle = await this.resolveClient(tenantId)
    try {
      return await run(handle.client)
    } finally {
      handle.release?.()
    }
  }

  private async lock(tx: EquipePrismaClient, tenantId: string): Promise<void> {
    // Mesma chave do sync push: Equipe e checkout não se atropelam no tenant.
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${tenantId}))`
  }

  // ---------- Leitura do agregado ----------

  async load(tenantId: string): Promise<EquipeAggregate | null> {
    return this.withClient(tenantId, (client) => this.loadWithClient(client, tenantId))
  }

  async loadWithClient(
    client: EquipePrismaClient, tenantId: string,
  ): Promise<EquipeAggregate | null> {
    const establishmentId = this.establishmentId
    const where = { establishmentId }
    const establishment = await client.establishment.findFirst({ where: { id: establishmentId } })
    if (!establishment) return null
    const [roleRows, employeeRows, entryRows, correctionRows, shiftRows, swapRows,
      taskRows, announcementRows, readRows, ruleRows, commissionRows, auditRows] =
      await Promise.all([
        client.equipeRole.findMany({ where, orderBy: { createdAt: 'asc' } }),
        client.equipeEmployee.findMany({ where, orderBy: { createdAt: 'asc' } }),
        client.equipeTimeEntry.findMany({ where, orderBy: { createdAt: 'asc' } }),
        client.equipeTimeCorrection.findMany({ where, orderBy: { requestedAt: 'asc' } }),
        client.equipeShift.findMany({ where, orderBy: { date: 'asc' } }),
        client.equipeShiftSwap.findMany({ where, orderBy: { requestedAt: 'asc' } }),
        client.equipeTask.findMany({ where, orderBy: { createdAt: 'asc' } }),
        client.equipeAnnouncement.findMany({ where, orderBy: { publishedAt: 'asc' } }),
        client.equipeAnnouncementRead.findMany({ where, orderBy: { readAt: 'asc' } }),
        client.equipeCommissionRule.findMany({ where, orderBy: { createdAt: 'asc' } }),
        client.equipeCommissionEntry.findMany({ where, orderBy: { soldAt: 'asc' } }),
        client.equipeAuditEvent.findMany({ where, orderBy: { createdAt: 'asc' } }),
      ])
    if (!roleRows.length && !employeeRows.length && !auditRows.length) return null

    const activeRoles = roleRows.filter((row) => !row.archivedAt)
    const roles: TeamRole[] = []
    // Cargos de sistema que faltarem no banco entram do catálogo (serão
    // semeados no próximo save); os que existem valem como estão gravados.
    for (const systemRole of SYSTEM_ROLES) {
      const row = activeRoles.find((r) => r.systemKey === systemRole.id)
      roles.push(row ? this.roleFromRow(row, tenantId)
        : { ...systemRole, permissions: [...systemRole.permissions], establishmentId: null })
    }
    for (const row of activeRoles) {
      if (!row.systemKey) roles.push(this.roleFromRow(row, tenantId))
    }

    const employees: Employee[] = employeeRows.map((row) => ({
      id: row.id,
      establishmentId: tenantId,
      name: row.name,
      email: row.email,
      roleId: row.roleId,
      status: row.status as Employee['status'],
      schedule: {
        dailyHours: row.dailyHours, weeklyHours: row.weeklyHours,
        shiftStart: row.shiftStart, shiftEnd: row.shiftEnd,
        breakMinutes: row.breakMinutes, daysOfWeek: [...row.daysOfWeek],
      },
      sessionVersion: row.sessionVersion,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      deactivatedAt: iso(row.deactivatedAt),
    }))

    const entries: TimeEntry[] = entryRows.map((row) => ({
      id: row.id, establishmentId: tenantId, employeeId: row.employeeId,
      kind: row.kind as TimeEntry['kind'],
      clientAt: row.clientAt.toISOString(), serverAt: iso(row.serverAt),
      correctedAt: iso(row.correctedAt), status: row.status as TimeEntry['status'],
      source: row.source as TimeEntry['source'], idempotencyKey: row.idempotencyKey,
    }))
    const corrections: TimeCorrection[] = correctionRows.map((row) => ({
      id: row.id, establishmentId: tenantId, employeeId: row.employeeId,
      entryId: row.entryId, proposedAt: row.proposedAt.toISOString(),
      reason: row.reason, status: row.status as TimeCorrection['status'],
      requestedAt: row.requestedAt.toISOString(),
      decidedBy: row.decidedByEmployeeId, decidedAt: iso(row.decidedAt),
    }))
    const shifts: Shift[] = shiftRows.map((row) => ({
      id: row.id, establishmentId: tenantId, employeeId: row.employeeId,
      date: row.date.toISOString().slice(0, 10),
      start: row.startTime, end: row.endTime,
      kind: row.kind as Shift['kind'], status: row.status as Shift['status'],
      note: row.note,
    }))
    const swaps: ShiftSwap[] = swapRows.map((row) => ({
      id: row.id, establishmentId: tenantId, requesterId: row.requesterId,
      targetId: row.targetId, shiftId: row.shiftId, targetShiftId: row.targetShiftId,
      reason: row.reason, status: row.status as ShiftSwap['status'],
      requestedAt: row.requestedAt.toISOString(),
      decidedBy: row.decidedByEmployeeId, decidedAt: iso(row.decidedAt),
    }))
    const tasks: TeamTask[] = taskRows.map((row) => ({
      id: row.id, establishmentId: tenantId, title: row.title,
      description: row.description,
      assignee: row.assigneeType === 'role'
        ? { type: 'role' as const, id: row.assigneeRoleId ?? '' }
        : { type: 'employee' as const, id: row.assigneeEmployeeId ?? '' },
      priority: row.priority as TeamTask['priority'],
      dueAt: row.dueAt.toISOString(), status: row.status as TeamTask['status'],
      requiresConfirmation: row.requiresConfirmation,
      createdBy: row.createdByEmployeeId, createdAt: row.createdAt.toISOString(),
      startedAt: iso(row.startedAt), startedBy: row.startedByEmployeeId,
      completedAt: iso(row.completedAt), completedBy: row.completedByEmployeeId,
      confirmedBy: row.confirmedByEmployeeId, confirmedAt: iso(row.confirmedAt),
      rejectionNote: row.rejectionNote,
      cancelledBy: row.cancelledByEmployeeId, cancelledAt: iso(row.cancelledAt),
    }))
    const announcements: Announcement[] = announcementRows.map((row) => ({
      id: row.id, establishmentId: tenantId, title: row.title, body: row.body,
      audience: row.audienceType === 'role'
        ? { type: 'role' as const, id: row.audienceRoleId }
        : row.audienceType === 'employee'
          ? { type: 'employee' as const, id: row.audienceEmployeeId }
          : { type: 'all' as const, id: null },
      requiresReadConfirmation: row.requiresReadConfirmation,
      publishedBy: row.publishedByEmployeeId,
      publishedAt: row.publishedAt.toISOString(),
      expiresAt: iso(row.expiresAt),
      reads: readRows
        .filter((read) => read.announcementId === row.id)
        .map((read) => ({ employeeId: read.employeeId, at: read.readAt.toISOString() })),
    }))
    const rules: CommissionRule[] = ruleRows.map((row) => ({
      id: row.id, establishmentId: tenantId,
      target: row.targetType === 'role'
        ? { type: 'role' as const, id: row.targetRoleId ?? '' }
        : { type: 'employee' as const, id: row.targetEmployeeId ?? '' },
      kind: row.kind as CommissionRule['kind'],
      percent: row.percent, fixedCents: row.fixedCents,
      effectiveFrom: row.effectiveFrom.toISOString(),
      effectiveTo: iso(row.effectiveTo), active: row.active,
      createdBy: row.createdByEmployeeId, createdAt: row.createdAt.toISOString(),
      deactivatedBy: row.deactivatedByEmployeeId, deactivatedAt: iso(row.deactivatedAt),
    }))
    const commissionEntries: CommissionEntry[] = commissionRows.map((row) => ({
      id: row.id, establishmentId: tenantId, saleId: row.saleId,
      employeeId: row.employeeId, ruleId: row.ruleId,
      saleAmountCents: row.saleAmountCents, amountCents: row.amountCents,
      status: row.status as CommissionEntry['status'],
      soldAt: row.soldAt.toISOString(), createdAt: row.createdAt.toISOString(),
      reversedBy: row.reversedByEmployeeId, reversedAt: iso(row.reversedAt),
      reversalReason: row.reversalReason as CommissionEntry['reversalReason'],
    }))
    const audit: TeamAuditEvent[] = [...auditRows]
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((row) => ({
        action: row.action, actorEmployeeId: row.actorEmployeeId,
        targetId: row.targetId, at: row.createdAt.toISOString(),
        details: auditDetails(row.details),
      }))

    return {
      tenantId,
      version: auditRows.length,
      team: { establishmentId: tenantId, roles, employees },
      ponto: { establishmentId: tenantId, entries, corrections, shifts, swaps },
      tarefas: { establishmentId: tenantId, tasks, announcements },
      comissoes: { establishmentId: tenantId, rules, entries: commissionEntries },
      audit,
    }
  }

  private roleFromRow(row: RoleRow, tenantId: string): TeamRole {
    return {
      id: row.id,
      name: row.name,
      permissions: sanitizePermissions(row.permissions),
      isOwner: row.isOwner || undefined,
      system: row.systemKey ? true : undefined,
      establishmentId: row.systemKey ? null : tenantId,
    }
  }

  // ---------- Escrita do agregado ----------

  async save(
    tenantId: string, expectedVersion: number,
    next: EquipeAggregate, audit: TeamAuditEvent, previous?: EquipeAggregate,
  ): Promise<void> {
    await this.withClient(tenantId, (client) => client.$transaction(async (tx) => {
      await this.lock(tx, tenantId)
      await this.saveWithClient(tx, tenantId, expectedVersion, next, audit, previous)
    }, { timeout: 30000 }))
  }

  /**
   * Persiste dentro de uma transação já aberta pelo chamador (checkout).
   * O chamador precisa segurar o advisory lock do tenant (o sync push já
   * segura) ou chamar save(), que abre transação e trava.
   */
  async saveWithClient(
    tx: EquipePrismaClient, tenantId: string, expectedVersion: number,
    next: EquipeAggregate, audit: TeamAuditEvent, previous?: EquipeAggregate,
  ): Promise<void> {
    const establishmentId = this.establishmentId
    if (next.tenantId !== tenantId
      || next.team.establishmentId !== tenantId
      || next.ponto.establishmentId !== tenantId
      || next.tarefas.establishmentId !== tenantId
      || next.comissoes.establishmentId !== tenantId) {
      throw new Error('Agregado pertence a outro estabelecimento.')
    }
    const establishment = await tx.establishment.findFirst({ where: { id: establishmentId } })
    if (!establishment) throw new EquipeEstablishmentMissingError()
    const currentVersion = await tx.equipeAuditEvent.count({ where: { establishmentId } })
    if (currentVersion !== expectedVersion) throw new EquipeConcurrencyError()

    const at = new Date(audit.at)
    // Diff contra o agregado carregado: só linha nova/alterada é
    // regravada. Sem previous (primeiro save/checkout antigo), tudo.
    // A versão otimista + advisory lock garantem que previous é o
    // estado atual do banco neste tenant.
    const changed = <T extends { id: string }>(before: T[] | undefined, after: T[]): T[] => {
      if (!before) return after
      const beforeById = new Map(before.map((row) => [row.id, JSON.stringify(row)]))
      return after.filter((row) => beforeById.get(row.id) !== JSON.stringify(row))
    }
    const existingRoles = await tx.equipeRole.findMany({ where: { establishmentId } })
    const nextRoleIds = new Set(next.team.roles.map((role) => role.id))
    for (const row of existingRoles) {
      if (row.archivedAt || nextRoleIds.has(row.id)) continue
      // Cargo saiu do agregado (delete do domínio): arquiva, nunca apaga.
      // Se um cargo novo reusou o nome, renomeia o arquivado para não
      // colidir com o @@unique([establishmentId, name]).
      const nameTaken = next.team.roles.some(
        (role) => role.id !== row.id && role.name.toLowerCase() === row.name.toLowerCase(),
      )
      await tx.equipeRole.updateMany({
        where: { id: row.id, establishmentId },
        data: {
          archivedAt: at, updatedAt: at,
          ...(nameTaken ? { name: `${row.name} (arquivado ${row.id.slice(0, 8)})` } : {}),
        },
      })
    }
    // Cargo ausente no banco entra mesmo sem diff: no primeiro uso o
    // previous é o agregado inicial em memória (cargos de sistema já
    // presentes), e sem semear as linhas o funcionário novo viola a FK
    // EquipeEmployee_establishmentId_roleId_fkey.
    const existingRoleIds = new Set(existingRoles.map((row) => row.id))
    const rolesToSave = changed(previous?.team.roles, next.team.roles)
    for (const role of next.team.roles) {
      if (!existingRoleIds.has(role.id) && !rolesToSave.some((r) => r.id === role.id)) {
        rolesToSave.push(role)
      }
    }
    for (const role of rolesToSave) {
      await this.upsert(tx.equipeRole, {
        id: role.id, establishmentId, name: role.name,
        permissions: sanitizePermissions(role.permissions),
        isOwner: role.isOwner === true,
        systemKey: role.system ? role.id : null,
        archivedAt: null, createdAt: at, updatedAt: at,
      }, ['createdAt'])
    }
    for (const employee of changed(previous?.team.employees, next.team.employees)) {
      await this.upsert(tx.equipeEmployee, {
        id: employee.id, establishmentId, roleId: employee.roleId,
        name: employee.name, email: employee.email,
        passwordHash: null, inviteTokenHash: null, inviteExpiresAt: null,
        status: employee.status,
        dailyHours: employee.schedule.dailyHours,
        weeklyHours: employee.schedule.weeklyHours,
        shiftStart: employee.schedule.shiftStart,
        shiftEnd: employee.schedule.shiftEnd,
        breakMinutes: employee.schedule.breakMinutes,
        daysOfWeek: [...employee.schedule.daysOfWeek],
        sessionVersion: employee.sessionVersion,
        lastLoginAt: null,
        deactivatedAt: date(employee.deactivatedAt),
        createdAt: new Date(employee.createdAt),
        updatedAt: new Date(employee.updatedAt),
      }, ['passwordHash', 'inviteTokenHash', 'inviteExpiresAt', 'lastLoginAt', 'createdAt'])
    }
    for (const entry of changed(previous?.ponto.entries, next.ponto.entries)) {
      await this.upsert(tx.equipeTimeEntry, {
        id: entry.id, establishmentId, employeeId: entry.employeeId,
        kind: entry.kind, clientAt: new Date(entry.clientAt),
        serverAt: date(entry.serverAt), correctedAt: date(entry.correctedAt),
        status: entry.status, source: entry.source,
        idempotencyKey: entry.idempotencyKey, createdAt: at, updatedAt: at,
      }, ['createdAt'])
    }
    for (const correction of changed(previous?.ponto.corrections, next.ponto.corrections)) {
      await this.upsert(tx.equipeTimeCorrection, {
        id: correction.id, establishmentId, employeeId: correction.employeeId,
        entryId: correction.entryId, proposedAt: new Date(correction.proposedAt),
        reason: correction.reason, status: correction.status,
        requestedAt: new Date(correction.requestedAt),
        decidedByEmployeeId: correction.decidedBy,
        decidedAt: date(correction.decidedAt), createdAt: at, updatedAt: at,
      }, ['createdAt'])
    }
    const existingShifts = await tx.equipeShift.findMany({ where: { establishmentId } })
    for (const shift of changed(previous?.ponto.shifts, next.ponto.shifts)) {
      const existing = existingShifts.find((row) => row.id === shift.id)
      await this.upsert(tx.equipeShift, {
        id: shift.id, establishmentId, employeeId: shift.employeeId,
        date: new Date(`${shift.date}T00:00:00.000Z`),
        startTime: shift.start, endTime: shift.end, kind: shift.kind,
        status: shift.status, note: shift.note,
        // cancelledAt não existe no domínio: preserva o já gravado e
        // registra a transição com o instante da auditoria.
        cancelledAt: existing?.cancelledAt
          ?? (shift.status === 'cancelled' ? at : null),
        createdAt: at, updatedAt: at,
      }, ['createdAt'])
    }
    const existingSwaps = await tx.equipeShiftSwap.findMany({ where: { establishmentId } })
    for (const swap of changed(previous?.ponto.swaps, next.ponto.swaps)) {
      const existing = existingSwaps.find((row) => row.id === swap.id)
      // targetRespondedAt não existe no domínio: registra a transição
      // para fora de pending_target com o instante da auditoria.
      const targetRespondedAt = existing?.targetRespondedAt
        ?? (existing && existing.status === 'pending_target' && swap.status !== 'pending_target'
          ? at : null)
      await this.upsert(tx.equipeShiftSwap, {
        id: swap.id, establishmentId, requesterId: swap.requesterId,
        targetId: swap.targetId, shiftId: swap.shiftId,
        targetShiftId: swap.targetShiftId, reason: swap.reason,
        status: swap.status, requestedAt: new Date(swap.requestedAt),
        targetRespondedAt,
        decidedByEmployeeId: swap.decidedBy, decidedAt: date(swap.decidedAt),
        createdAt: at, updatedAt: at,
      }, ['createdAt'])
    }
    for (const task of changed(previous?.tarefas.tasks, next.tarefas.tasks)) {
      await this.upsert(tx.equipeTask, {
        id: task.id, establishmentId, title: task.title,
        description: task.description,
        assigneeType: task.assignee.type,
        assigneeEmployeeId: task.assignee.type === 'employee' ? task.assignee.id : null,
        assigneeRoleId: task.assignee.type === 'role' ? task.assignee.id : null,
        priority: task.priority, dueAt: new Date(task.dueAt),
        status: task.status, requiresConfirmation: task.requiresConfirmation,
        createdByEmployeeId: task.createdBy,
        startedAt: date(task.startedAt), startedByEmployeeId: task.startedBy,
        completedAt: date(task.completedAt), completedByEmployeeId: task.completedBy,
        confirmedByEmployeeId: task.confirmedBy, confirmedAt: date(task.confirmedAt),
        rejectionNote: task.rejectionNote,
        cancelledByEmployeeId: task.cancelledBy, cancelledAt: date(task.cancelledAt),
        createdAt: new Date(task.createdAt), updatedAt: at,
      }, ['createdAt'])
    }
    for (const announcement of changed(previous?.tarefas.announcements, next.tarefas.announcements)) {
      await this.upsert(tx.equipeAnnouncement, {
        id: announcement.id, establishmentId, title: announcement.title,
        body: announcement.body, audienceType: announcement.audience.type,
        audienceRoleId: announcement.audience.type === 'role' ? announcement.audience.id : null,
        audienceEmployeeId: announcement.audience.type === 'employee' ? announcement.audience.id : null,
        requiresReadConfirmation: announcement.requiresReadConfirmation,
        publishedByEmployeeId: announcement.publishedBy,
        publishedAt: new Date(announcement.publishedAt),
        expiresAt: date(announcement.expiresAt), createdAt: at, updatedAt: at,
      }, ['createdAt'])
      if (announcement.reads.length) {
        await tx.equipeAnnouncementRead.createMany({
          data: announcement.reads.map((read) => ({
            id: `read-${announcement.id}-${read.employeeId}`,
            establishmentId, announcementId: announcement.id,
            employeeId: read.employeeId, readAt: new Date(read.at),
          })),
          skipDuplicates: true,
        })
      }
    }
    for (const rule of changed(previous?.comissoes.rules, next.comissoes.rules)) {
      await this.upsert(tx.equipeCommissionRule, {
        id: rule.id, establishmentId, targetType: rule.target.type,
        targetEmployeeId: rule.target.type === 'employee' ? rule.target.id : null,
        targetRoleId: rule.target.type === 'role' ? rule.target.id : null,
        kind: rule.kind, percent: rule.percent, fixedCents: rule.fixedCents,
        effectiveFrom: new Date(rule.effectiveFrom),
        effectiveTo: date(rule.effectiveTo), active: rule.active,
        createdByEmployeeId: rule.createdBy,
        deactivatedByEmployeeId: rule.deactivatedBy,
        deactivatedAt: date(rule.deactivatedAt),
        createdAt: new Date(rule.createdAt), updatedAt: at,
      }, ['createdAt'])
    }
    for (const entry of changed(previous?.comissoes.entries, next.comissoes.entries)) {
      await this.upsert(tx.equipeCommissionEntry, {
        id: entry.id, establishmentId, saleId: entry.saleId,
        employeeId: entry.employeeId, ruleId: entry.ruleId,
        saleAmountCents: entry.saleAmountCents, amountCents: entry.amountCents,
        status: entry.status, soldAt: new Date(entry.soldAt),
        reversedByEmployeeId: entry.reversedBy,
        reversedAt: date(entry.reversedAt), reversalReason: entry.reversalReason,
        createdAt: new Date(entry.createdAt), updatedAt: at,
      }, ['createdAt'])
    }
    await this.insertAudit(tx, audit)
  }

  /** Update condicional por (id, establishmentId); cria se ainda não existe. */
  private async upsert<Row>(
    delegate: EquipeDelegate<Row>, row: Data, preserveOnUpdate: string[] = [],
  ): Promise<void> {
    const { id, establishmentId, ...rest } = row
    const data: Data = { ...rest }
    for (const key of preserveOnUpdate) delete data[key]
    const updated = await delegate.updateMany({
      where: { id, establishmentId }, data,
    })
    if (updated.count === 0) await delegate.create({ data: row })
  }

  private async insertAudit(tx: EquipePrismaClient, audit: TeamAuditEvent): Promise<void> {
    await tx.equipeAuditEvent.create({
      data: {
        id: randomUUID(),
        establishmentId: this.establishmentId,
        actorEmployeeId: audit.actorEmployeeId,
        action: audit.action,
        targetType: audit.action.split('.')[0] || null,
        targetId: audit.targetId,
        details: audit.details,
        createdAt: new Date(audit.at),
      },
    })
  }

  // ---------- Credencial e convite (fora do agregado) ----------

  async findCredentialByEmail(
    tenantId: string, email: string,
  ): Promise<EquipeCredential | null> {
    return this.withClient(tenantId, async (client) => {
      const row = await client.equipeEmployee.findFirst({
        where: { establishmentId: this.establishmentId, email },
      })
      if (!row) return null
      return {
        employeeId: row.id, email: row.email, status: row.status,
        sessionVersion: row.sessionVersion, passwordHash: row.passwordHash,
      }
    })
  }

  /** Sem auditoria de propósito: login não pode subir a versão do agregado. */
  async touchEmployeeLogin(tenantId: string, employeeId: string, now: Date): Promise<void> {
    await this.withClient(tenantId, (client) => client.equipeEmployee.updateMany({
      where: { id: employeeId, establishmentId: this.establishmentId },
      data: { lastLoginAt: now, updatedAt: now },
    }))
  }

  /**
   * Grava o hash do token de convite (o token cru nunca é persistido).
   * Só funcionário 'invited'; reemitir invalida o token anterior.
   */
  async issueInvite(
    tenantId: string, employeeId: string, actorEmployeeId: string,
    inviteTokenHash: string, inviteExpiresAt: Date, now: Date,
  ): Promise<boolean> {
    return this.withClient(tenantId, (client) => client.$transaction(async (tx) => {
      await this.lock(tx, tenantId)
      const updated = await tx.equipeEmployee.updateMany({
        where: { id: employeeId, establishmentId: this.establishmentId, status: 'invited' },
        data: { inviteTokenHash, inviteExpiresAt, updatedAt: now },
      })
      if (updated.count !== 1) return false
      await this.insertAudit(tx, {
        action: 'employee.invite_issued', actorEmployeeId,
        targetId: employeeId, at: now.toISOString(),
        details: { inviteExpiresAt: inviteExpiresAt.toISOString() },
      })
      return true
    }, { timeout: 30000 }))
  }

  /**
   * Aceite do convite: define a senha (hash pronto do host), ativa o
   * funcionário e consome o token numa transação só. Token inválido,
   * expirado, já usado ou de funcionário não-convidado = null genérico.
   */
  async acceptInvite(
    tenantId: string, inviteTokenHash: string, passwordHash: string, now: Date,
  ): Promise<{ employeeId: string; email: string } | null> {
    return this.withClient(tenantId, (client) => client.$transaction(async (tx) => {
      await this.lock(tx, tenantId)
      const row = await tx.equipeEmployee.findFirst({ where: { inviteTokenHash } })
      if (!row || row.establishmentId !== this.establishmentId
        || row.status !== 'invited'
        || !row.inviteExpiresAt || row.inviteExpiresAt <= now) return null
      const updated = await tx.equipeEmployee.updateMany({
        where: { id: row.id, inviteTokenHash, status: 'invited' },
        data: {
          passwordHash, status: 'active',
          inviteTokenHash: null, inviteExpiresAt: null,
          // Mata qualquer token emitido antes da ativação.
          sessionVersion: row.sessionVersion + 1,
          updatedAt: now,
        },
      })
      if (updated.count !== 1) return null
      await this.insertAudit(tx, {
        action: 'employee.invite_accepted', actorEmployeeId: row.id,
        targetId: row.id, at: now.toISOString(), details: {},
      })
      return { employeeId: row.id, email: row.email }
    }, { timeout: 30000 }))
  }

  /**
   * Troca de senha já conferida pelo host (hash pronto): grava, sobe a
   * sessionVersion (mata todas as sessões) e audita, numa transação.
   * Só funcionário ativo; qualquer outra coisa = false.
   */
  async changePassword(
    tenantId: string, employeeId: string, passwordHash: string, now: Date,
  ): Promise<boolean> {
    return this.withClient(tenantId, (client) => client.$transaction(async (tx) => {
      await this.lock(tx, tenantId)
      const row = await tx.equipeEmployee.findFirst({
        where: { id: employeeId, establishmentId: this.establishmentId, status: 'active' },
      })
      if (!row) return false
      const updated = await tx.equipeEmployee.updateMany({
        where: { id: employeeId, establishmentId: this.establishmentId, status: 'active' },
        data: {
          passwordHash,
          sessionVersion: row.sessionVersion + 1,
          inviteTokenHash: null, inviteExpiresAt: null,
          updatedAt: now,
        },
      })
      if (updated.count !== 1) return false
      await this.insertAudit(tx, {
        action: 'employee.password_changed', actorEmployeeId: employeeId,
        targetId: employeeId, at: now.toISOString(),
        details: { sessionsRevoked: true },
      })
      return true
    }, { timeout: 30000 }))
  }

  // ---------- Checkout -> comissão ----------

  /**
   * Comissão de uma venda paga, dentro da transação do checkout (sync
   * push). Atribuição: o pedido só guarda attendantName (texto), então a
   * comissão só nasce quando exatamente UM funcionário ativo tem esse
   * nome (normalizado) — ambiguidade ou ausência = nenhuma comissão,
   * nunca chute. Sem regra vigente ou venda já comissionada, não grava
   * nada (nem auditoria, para não subir a versão a cada venda).
   * O chamador deve proteger com SAVEPOINT: erro aqui nunca pode
   * derrubar o checkout.
   */
  async applyCheckoutCommissionWithClient(
    tx: EquipePrismaClient, tenantId: string,
    order: { id: string; attendantName: string; totalCents: number; closedAt: string },
    now: string,
  ): Promise<CheckoutCommissionResult> {
    if (!Number.isInteger(order.totalCents) || order.totalCents <= 0) {
      return { applied: false, reason: 'invalid-amount' }
    }
    const aggregate = await this.loadWithClient(tx, tenantId)
    if (!aggregate) return { applied: false, reason: 'not-initialized' }
    const wanted = normalizeName(order.attendantName)
    const matches = aggregate.team.employees.filter(
      (employee) => employee.status === 'active' && normalizeName(employee.name) === wanted,
    )
    if (matches.length !== 1) return { applied: false, reason: 'no-unique-employee' }
    const employee = matches[0]
    const actor: Actor | null = actorFromEmployee(aggregate.team, employee.id)
    if (!actor) return { applied: false, reason: 'no-unique-employee' }
    const result = applyEquipeSaleCommission(aggregate, actor, {
      id: order.id, establishmentId: tenantId, employeeId: employee.id,
      amountCents: order.totalCents, status: 'paid', soldAt: order.closedAt,
    }, now)
    if (result.duplicate) return { applied: false, reason: 'duplicate' }
    if (!result.entryId) return { applied: false, reason: 'no-rule' }
    await this.saveWithClient(tx, tenantId, aggregate.version, result.aggregate, result.audit, aggregate)
    const entry = result.aggregate.comissoes.entries.find((e) => e.id === result.entryId)
    return {
      applied: true, entryId: result.entryId, employeeId: employee.id,
      amountCents: entry?.amountCents ?? 0,
    }
  }
}
