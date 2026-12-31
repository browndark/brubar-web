// Brubar Equipe — fixtures de exemplo, tipadas pelo domínio.
// SÓ para homologação visual e teste das telas. Nomes e valores são
// fictícios, nada disto é ligado ao app nem representa cliente real.
// O portal da fixture passa por buildEmployeePortal(), então a filtragem
// por permissão é a do domínio, não uma imitação.

import { SYSTEM_ROLES } from './domain/equipe'
import type { TeamState } from './domain/equipe-funcionarios'
import type { PontoEscalasState } from './domain/equipe-ponto-escalas'
import type { TarefasComunicadosState } from './domain/equipe-tarefas-comunicados'
import type { ComissoesState } from './domain/equipe-comissoes-desempenho'
import { buildEmployeePortal } from './domain/equipe-portal'
import type { EquipeAppData } from './EquipeApp'

const EST = 'est-exemplo'
const schedule = {
  dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
  breakMinutes: 30, daysOfWeek: [2, 3, 4, 5, 6, 0],
}

export const equipeFixtureTeam: TeamState = {
  establishmentId: EST,
  roles: [
    ...SYSTEM_ROLES.map((role) => ({ ...role, permissions: [...role.permissions], establishmentId: null })),
    {
      id: 'entregador', name: 'Entregador (exemplo)', establishmentId: EST,
      permissions: ['tables.view', 'service.finish'],
    },
  ],
  employees: [
    {
      id: 'func-dono', establishmentId: EST, name: 'Dona Exemplo', email: 'dona@exemplo.local',
      roleId: 'owner', status: 'active', schedule, sessionVersion: 1,
      createdAt: '2026-12-01T12:00:00.000Z', updatedAt: '2026-12-01T12:00:00.000Z', deactivatedAt: null,
    },
    {
      id: 'func-garcom', establishmentId: EST, name: 'Garçom Exemplo', email: 'garcom@exemplo.local',
      roleId: 'waiter', status: 'active', schedule, sessionVersion: 1,
      createdAt: '2026-12-02T12:00:00.000Z', updatedAt: '2026-12-02T12:00:00.000Z', deactivatedAt: null,
    },
    {
      id: 'func-caixa', establishmentId: EST, name: 'Caixa Exemplo', email: 'caixa@exemplo.local',
      roleId: 'cashier', status: 'invited', schedule, sessionVersion: 1,
      createdAt: '2026-12-03T12:00:00.000Z', updatedAt: '2026-12-03T12:00:00.000Z', deactivatedAt: null,
    },
  ],
}

export const equipeFixturePonto: PontoEscalasState = {
  establishmentId: EST,
  entries: [
    {
      id: 'ponto-1', establishmentId: EST, employeeId: 'func-garcom', kind: 'clock_in',
      clientAt: '2026-12-28T20:00:00.000Z', serverAt: '2026-12-28T20:00:00.000Z',
      correctedAt: null, status: 'confirmed', source: 'online', idempotencyKey: 'fixture-1',
    },
    {
      id: 'ponto-2', establishmentId: EST, employeeId: 'func-garcom', kind: 'clock_out',
      clientAt: '2026-12-29T02:00:00.000Z', serverAt: '2026-12-29T02:00:00.000Z',
      correctedAt: null, status: 'confirmed', source: 'online', idempotencyKey: 'fixture-2',
    },
    {
      id: 'ponto-3', establishmentId: EST, employeeId: 'func-garcom', kind: 'clock_in',
      clientAt: '2026-12-29T20:05:00.000Z', serverAt: null,
      correctedAt: null, status: 'pending_offline', source: 'offline', idempotencyKey: 'fixture-3',
    },
  ],
  corrections: [
    {
      id: 'correcao-1', establishmentId: EST, employeeId: 'func-garcom', entryId: 'ponto-1',
      proposedAt: '2026-12-28T19:55:00.000Z', reason: 'Cheguei antes e esqueci de registrar (exemplo).',
      status: 'pending', requestedAt: '2026-12-29T12:00:00.000Z', decidedBy: null, decidedAt: null,
    },
  ],
  shifts: [
    {
      id: 'turno-1', establishmentId: EST, employeeId: 'func-garcom', date: '2026-12-30',
      start: '17:00', end: '23:00', kind: 'work', status: 'scheduled', note: null,
    },
    {
      id: 'turno-2', establishmentId: EST, employeeId: 'func-garcom', date: '2026-12-31',
      start: '17:00', end: '23:00', kind: 'day_off', status: 'scheduled', note: 'Folga combinada (exemplo).',
    },
  ],
  swaps: [],
}

export const equipeFixtureTarefas: TarefasComunicadosState = {
  establishmentId: EST,
  tasks: [
    {
      id: 'tarefa-1', establishmentId: EST, title: 'Conferir mesas do salão (exemplo)',
      description: 'Antes da abertura.', assignee: { type: 'employee', id: 'func-garcom' },
      priority: 'high', dueAt: '2026-12-29T19:00:00.000Z', status: 'pending',
      requiresConfirmation: true, createdBy: 'func-dono', createdAt: '2026-12-29T12:00:00.000Z',
      startedAt: null, startedBy: null, completedAt: null, completedBy: null,
      confirmedBy: null, confirmedAt: null, rejectionNote: null, cancelledBy: null, cancelledAt: null,
    },
  ],
  announcements: [
    {
      id: 'comunicado-1', establishmentId: EST, title: 'Horário de fim de ano (exemplo)',
      body: 'Confira sua escala antes de confirmar presença.',
      audience: { type: 'all', id: null }, requiresReadConfirmation: true,
      publishedBy: 'func-dono', publishedAt: '2026-12-29T12:00:00.000Z', expiresAt: null,
      reads: [{ employeeId: 'func-garcom', at: '2026-12-29T13:00:00.000Z' }],
    },
  ],
}

export const equipeFixtureComissoes: ComissoesState = {
  establishmentId: EST,
  rules: [
    {
      id: 'regra-1', establishmentId: EST, target: { type: 'role', id: 'waiter' },
      kind: 'percent', percent: 5, fixedCents: null,
      effectiveFrom: '2026-12-01T00:00:00.000Z', effectiveTo: null, active: true,
      createdBy: 'func-dono', createdAt: '2026-12-01T12:00:00.000Z',
      deactivatedBy: null, deactivatedAt: null,
    },
  ],
  entries: [
    {
      id: 'comissao-1', establishmentId: EST, saleId: 'venda-exemplo-1', employeeId: 'func-garcom',
      ruleId: 'regra-1', saleAmountCents: 10000, amountCents: 500, status: 'accrued',
      soldAt: '2026-12-28T23:00:00.000Z', createdAt: '2026-12-28T23:00:00.000Z',
      reversedBy: null, reversedAt: null, reversalReason: null,
    },
  ],
}

export const equipeFixtureData: EquipeAppData = {
  team: equipeFixtureTeam,
  ponto: equipeFixturePonto,
  tarefas: equipeFixtureTarefas,
  comissoes: equipeFixtureComissoes,
  commissionSummaries: [
    { employeeId: 'func-garcom', accruedCents: 500, reversedCents: 0, netCents: 500, salesCount: 1 },
  ],
  performance: [
    {
      employeeId: 'func-garcom', salesCount: 1, salesAmountCents: 10000, attendancesCount: 1,
      averageTicketCents: 10000, tasksCompleted: 0, tasksCompletedOnTime: 0,
      workedMinutes: 360, commissionNetCents: 500,
    },
  ],
  audit: [
    {
      action: 'employee.created', actorEmployeeId: 'func-dono', targetId: 'func-garcom',
      at: '2026-12-02T12:00:00.000Z', details: { roleId: 'waiter', status: 'invited' },
    },
  ],
  periodLabel: 'dezembro de 2026 (exemplo)',
}

/** Portal do garçom da fixture, montado pelo domínio (só dados próprios). */
export const equipeFixturePortal = buildEmployeePortal(
  equipeFixtureTeam,
  'func-garcom',
  'Premium',
  {
    shifts: equipeFixturePonto.shifts.map((shift) => ({ ...shift })),
    tasks: [{
      id: 'tarefa-1', establishmentId: EST, assigneeEmployeeId: 'func-garcom',
      title: 'Conferir mesas do salão (exemplo)', status: 'aberta', dueAt: '2026-12-29T19:00:00.000Z',
    }],
    announcements: [{
      id: 'comunicado-1', establishmentId: EST, title: 'Horário de fim de ano (exemplo)',
      body: 'Confira sua escala.', audience: 'todos', publishedAt: '2026-12-29T12:00:00.000Z',
    }],
    sales: [{ id: 'venda-exemplo-1', establishmentId: EST, employeeId: 'func-garcom', amountCents: 10000, at: '2026-12-28T23:00:00.000Z' }],
    commissions: [{ id: 'comissao-1', establishmentId: EST, employeeId: 'func-garcom', amountCents: 500, kind: 'comissao', at: '2026-12-28T23:00:00.000Z' }],
  },
  'AVAILABLE',
)
