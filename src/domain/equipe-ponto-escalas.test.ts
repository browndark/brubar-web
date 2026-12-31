import { describe, expect, it } from 'vitest'
import { SYSTEM_ROLES, type Actor } from './equipe'
import { createEmployee, createTeamState, type TeamState, type WorkSchedule } from './equipe-funcionarios'
import {
  PONTO_OPERACIONAL_AVISO, cancelShift, confirmOfflineEntry, createPontoEscalasState,
  createShift, decideShiftSwap, decideTimeCorrection, recordTimeEntry,
  rejectOfflineEntry, requestShiftSwap, requestTimeCorrection, respondShiftSwap,
  visibleEntries, visibleShifts, workedMinutes, type PontoEscalasState,
} from './equipe-ponto-escalas'

const NOW = '2026-12-29T20:00:00.000Z'
const schedule: WorkSchedule = {
  dailyHours: 6, weeklyHours: 36, shiftStart: '17:00', shiftEnd: '23:00',
  breakMinutes: 30, daysOfWeek: [1, 2, 3, 4, 5, 6],
}
const role = (id: string) => SYSTEM_ROLES.find((r) => r.id === id)!
const owner: Actor = { employeeId: 'own-1', role: role('owner'), active: true }
const manager: Actor = { employeeId: 'mgr-1', role: role('manager'), active: true }
const waiter: Actor = { employeeId: 'wai-1', role: role('waiter'), active: true }
const waiter2: Actor = { employeeId: 'wai-2', role: role('waiter'), active: true }

// Ativação de fixture: em produção quem ativa é o aceite do convite
// (senha definida); reactivateEmployee só vale para desativado.
const activate = (state: TeamState, id: string): TeamState => ({
  ...state,
  employees: state.employees.map((e) => (e.id === id ? { ...e, status: 'active' as const } : e)),
})

function team(): TeamState {
  let state = createTeamState('est-1')
  for (const [id, name, roleId] of [
    ['own-1', 'Bruno', 'owner'], ['mgr-1', 'Gerente', 'manager'],
    ['wai-1', 'Lucas', 'waiter'], ['wai-2', 'Ana', 'waiter'],
  ] as const) {
    state = createEmployee(owner, state, { id, name, email: `${id}@bar.com`, roleId, schedule }, NOW).state
    state = activate(state, id)
  }
  return state
}

function punch(state: PontoEscalasState, t: TeamState, id: string, kind: 'clock_in' | 'break_start' | 'break_end' | 'clock_out', at: string, source: 'online' | 'offline' = 'online') {
  return recordTimeEntry(waiter, t, state, {
    id, employeeId: 'wai-1', kind, clientAt: at, source, idempotencyKey: `k-${id}`,
  }, at).state
}

describe('Brubar Equipe Fase 4 — ponto operacional', () => {
  it('aviso deixa claro que não é relógio homologado', () => {
    expect(PONTO_OPERACIONAL_AVISO).toContain('Não é relógio eletrônico homologado')
  })

  it('online usa timestamp do servidor, não o do aparelho', () => {
    const { state } = recordTimeEntry(waiter, team(), createPontoEscalasState('est-1'), {
      id: 'p1', employeeId: 'wai-1', kind: 'clock_in',
      clientAt: '2026-12-29T10:00:00.000Z', source: 'online', idempotencyKey: 'k1',
    }, NOW)
    expect(state.entries[0].serverAt).toBe(NOW)
    expect(state.entries[0].status).toBe('confirmed')
  })

  it('sequência entrada/intervalo/saída calcula minutos sem o intervalo', () => {
    const t = team()
    let s = createPontoEscalasState('est-1')
    s = punch(s, t, 'p1', 'clock_in', '2026-12-29T20:00:00.000Z')
    s = punch(s, t, 'p2', 'break_start', '2026-12-29T22:00:00.000Z')
    s = punch(s, t, 'p3', 'break_end', '2026-12-29T22:30:00.000Z')
    s = punch(s, t, 'p4', 'clock_out', '2026-12-30T02:00:00.000Z')
    expect(workedMinutes(s, 'wai-1')).toBe(330)
    expect(() => punch(s, t, 'p5', 'break_start', '2026-12-30T03:00:00.000Z')).toThrow()
  })

  it('ninguém bate ponto por colega, outro tenant e idempotência', () => {
    const t = team()
    const s = createPontoEscalasState('est-1')
    expect(() => recordTimeEntry(waiter, t, s, {
      id: 'p1', employeeId: 'wai-2', kind: 'clock_in', clientAt: NOW, source: 'online', idempotencyKey: 'k1',
    }, NOW)).toThrow()
    expect(() => recordTimeEntry(waiter, t, s, {
      id: 'p1', employeeId: 'wai-1', kind: 'clock_in', clientAt: NOW, source: 'online', idempotencyKey: 'k1', establishmentId: 'est-2',
    }, NOW)).toThrow()
    const first = recordTimeEntry(waiter, t, s, {
      id: 'p1', employeeId: 'wai-1', kind: 'clock_in', clientAt: NOW, source: 'online', idempotencyKey: 'k1',
    }, NOW)
    const again = recordTimeEntry(waiter, t, first.state, {
      id: 'p2', employeeId: 'wai-1', kind: 'clock_in', clientAt: NOW, source: 'online', idempotencyKey: 'k1',
    }, NOW)
    expect(again.duplicate).toBe(true)
    expect(again.state.entries).toHaveLength(1)
  })

  it('offline fica pendente, fora do total, até gestor confirmar ou rejeitar', () => {
    const t = team()
    let s = punch(createPontoEscalasState('est-1'), t, 'p1', 'clock_in', '2026-12-29T20:00:00.000Z', 'offline')
    expect(s.entries[0].status).toBe('pending_offline')
    expect(s.entries[0].serverAt).toBeNull()
    expect(() => confirmOfflineEntry(waiter, t, s, 'p1', NOW)).toThrow()
    s = confirmOfflineEntry(manager, t, s, 'p1', '2026-12-29T21:00:00.000Z').state
    expect(s.entries[0].status).toBe('confirmed')
    expect(s.entries[0].serverAt).toBe('2026-12-29T21:00:00.000Z')
    const rejected = rejectOfflineEntry(manager, t,
      punch(createPontoEscalasState('est-1'), t, 'p9', 'clock_in', NOW, 'offline'), 'p9', NOW).state
    expect(rejected.entries[0].status).toBe('rejected')
    expect(() => recordTimeEntry(waiter, t, createPontoEscalasState('est-1'), {
      id: 'pf', employeeId: 'wai-1', kind: 'clock_in',
      clientAt: '2027-01-01T00:00:00.000Z', source: 'offline', idempotencyKey: 'kf',
    }, NOW)).toThrow(/futuro/)
  })

  it('correção exige aprovação de gestor e preserva original', () => {
    const t = team()
    let s = punch(createPontoEscalasState('est-1'), t, 'p1', 'clock_in', NOW)
    s = requestTimeCorrection(waiter, t, s, {
      id: 'c1', entryId: 'p1', proposedAt: '2026-12-29T19:45:00.000Z', reason: 'Cheguei antes',
    }, NOW).state
    expect(s.entries[0].correctedAt).toBeNull()
    expect(() => decideTimeCorrection(waiter, t, s, 'c1', true, NOW)).toThrow()
    expect(() => requestTimeCorrection(waiter2, t, s, {
      id: 'c2', entryId: 'p1', proposedAt: NOW, reason: 'Do colega',
    }, NOW)).toThrow()
    s = decideTimeCorrection(manager, t, s, 'c1', true, NOW).state
    expect(s.entries[0].correctedAt).toBe('2026-12-29T19:45:00.000Z')
    expect(s.entries[0].serverAt).toBe(NOW)
  })

  it('ator forjado, offline antigo/fora de ordem e correção distante são barrados', () => {
    const t = team()
    const forged: Actor = { employeeId: 'wai-1', role: role('manager'), active: true }
    let s = punch(createPontoEscalasState('est-1'), t, 'p1', 'clock_in', NOW, 'offline')
    expect(() => confirmOfflineEntry(forged, t, s, 'p1', NOW)).toThrow()
    expect(() => recordTimeEntry(waiter, t, createPontoEscalasState('est-1'), {
      id: 'old', employeeId: 'wai-1', kind: 'clock_in',
      clientAt: '2026-12-01T20:00:00.000Z', source: 'offline', idempotencyKey: 'k-old',
    }, NOW)).toThrow(/antigo demais/)
    expect(() => recordTimeEntry(waiter, t, s, {
      id: 'p2', employeeId: 'wai-1', kind: 'clock_out',
      clientAt: '2026-12-29T19:00:00.000Z', source: 'offline', idempotencyKey: 'k-p2',
    }, NOW)).toThrow(/fora de ordem/)
    s = confirmOfflineEntry(manager, t, s, 'p1', '2026-12-30T08:00:00.000Z').state
    // Confirmado no dia seguinte, o minuto conta da batida (20h), não da confirmação.
    s = punch(s, t, 'p3', 'clock_out', '2026-12-30T02:00:00.000Z')
    expect(workedMinutes(s, 'wai-1')).toBe(360)
    expect(() => requestTimeCorrection(waiter, t, s, {
      id: 'c9', entryId: 'p1', proposedAt: '2027-02-01T20:00:00.000Z', reason: 'Data errada',
    }, '2026-12-30T08:00:00.000Z')).toThrow()
  })

  it('visibilidade: garçom só o próprio ponto, gestor o time', () => {
    const t = team()
    let s = punch(createPontoEscalasState('est-1'), t, 'p1', 'clock_in', NOW)
    s = recordTimeEntry(waiter2, t, s, {
      id: 'p2', employeeId: 'wai-2', kind: 'clock_in', clientAt: NOW, source: 'online', idempotencyKey: 'k2',
    }, NOW).state
    expect(visibleEntries(waiter, s).map((e) => e.id)).toEqual(['p1'])
    expect(visibleEntries(manager, s)).toHaveLength(2)
    const scheduler: Actor = {
      employeeId: 'wai-1', active: true,
      role: { id: 'escalista', name: 'Escalista', permissions: ['schedules.configure'] },
    }
    expect(visibleEntries(scheduler, s).map((e) => e.id)).toEqual(['p1'])
  })
})

describe('Brubar Equipe Fase 4 — escalas', () => {
  it('só quem tem schedules.configure cria escala; garçom não', () => {
    const t = team()
    const s = createPontoEscalasState('est-1')
    const input = { id: 's1', employeeId: 'wai-1', date: '2026-12-30', start: '17:00', end: '23:00' }
    expect(() => createShift(waiter, t, s, input, NOW)).toThrow()
    expect(createShift(manager, t, s, input, NOW).state.shifts).toHaveLength(1)
  })

  it('conflito de sobreposição, virada de noite e folga no mesmo dia', () => {
    const t = team()
    let s = createShift(manager, t, createPontoEscalasState('est-1'), {
      id: 's1', employeeId: 'wai-1', date: '2026-12-30', start: '20:00', end: '02:00',
    }, NOW).state
    expect(() => createShift(manager, t, s, {
      id: 's2', employeeId: 'wai-1', date: '2026-12-31', start: '01:00', end: '05:00',
    }, NOW)).toThrow(/Conflito/)
    expect(() => createShift(manager, t, s, {
      id: 's3', employeeId: 'wai-1', date: '2026-12-30', start: '00:00', end: '23:59', kind: 'day_off',
    }, NOW)).toThrow(/Conflito/)
    s = createShift(manager, t, s, {
      id: 's4', employeeId: 'wai-1', date: '2027-01-01', start: '00:00', end: '23:59', kind: 'day_off',
    }, NOW).state
    expect(s.shifts).toHaveLength(2)
  })

  it('troca: colega aceita, gestor aprova, turnos trocam de dono', () => {
    const t = team()
    let s = createPontoEscalasState('est-1')
    s = createShift(manager, t, s, { id: 's1', employeeId: 'wai-1', date: '2026-12-30', start: '17:00', end: '23:00' }, NOW).state
    s = createShift(manager, t, s, { id: 's2', employeeId: 'wai-2', date: '2026-12-31', start: '17:00', end: '23:00' }, NOW).state
    s = requestShiftSwap(waiter, t, s, {
      id: 'sw1', shiftId: 's1', targetId: 'wai-2', targetShiftId: 's2', reason: 'Compromisso familiar',
    }, NOW).state
    expect(() => decideShiftSwap(manager, t, s, 'sw1', true, NOW)).toThrow()
    s = respondShiftSwap(waiter2, t, s, 'sw1', true, NOW).state
    s = decideShiftSwap(manager, t, s, 'sw1', true, NOW).state
    expect(s.shifts.find((x) => x.id === 's1')!.employeeId).toBe('wai-2')
    expect(s.shifts.find((x) => x.id === 's2')!.employeeId).toBe('wai-1')
    expect(visibleShifts(waiter, s).map((x) => x.id)).toEqual(['s2'])
    expect(visibleShifts(manager, s)).toHaveLength(2)
  })

  it('troca que gera conflito é barrada na aprovação e cancelar escala cancela troca', () => {
    const t = team()
    let s = createPontoEscalasState('est-1')
    s = createShift(manager, t, s, { id: 's1', employeeId: 'wai-1', date: '2026-12-30', start: '17:00', end: '23:00' }, NOW).state
    s = createShift(manager, t, s, { id: 's2', employeeId: 'wai-2', date: '2026-12-30', start: '18:00', end: '23:00' }, NOW).state
    s = requestShiftSwap(waiter, t, s, { id: 'sw1', shiftId: 's1', targetId: 'wai-2', reason: 'Preciso trocar' }, NOW).state
    s = respondShiftSwap(waiter2, t, s, 'sw1', true, NOW).state
    expect(() => decideShiftSwap(manager, t, s, 'sw1', true, NOW)).toThrow(/conflito/)
    s = cancelShift(manager, t, s, 's1', NOW).state
    expect(s.swaps[0].status).toBe('cancelled')
  })
})
