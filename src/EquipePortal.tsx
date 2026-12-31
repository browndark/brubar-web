// Brubar Equipe (Premium) — Fase 3: componente inicial do portal.
// Só apresentação: recebe o resultado já filtrado de buildEmployeePortal().
// Não busca dado nenhum e não decide permissão; quem decide é o domínio
// (e, na integração, o backend a partir da sessão autenticada).
// Renderizado pela seção Portal do EquipeApp; dados reais vêm de GET /api/equipe/portal.

import { Lock } from 'lucide-react'
import type { PortalResult } from './domain/equipe-portal'

const money = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

const ENTRY_KIND: Record<string, string> = {
  entrada: 'Entrada', intervalo_inicio: 'Início do intervalo',
  intervalo_fim: 'Fim do intervalo', saida: 'Saída',
}
const TASK_STATUS: Record<string, string> = {
  aberta: 'Aberta', em_andamento: 'Em andamento', concluida: 'Concluída',
}

function dateTime(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return iso
  return new Date(ms).toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}

function dateOnly(isoDate: string): string {
  const [year, month, day] = isoDate.split('-')
  return year && month && day ? `${day}/${month}/${year}` : isoDate
}

export function EquipePortal({ portal }: { portal: PortalResult }) {
  if (portal.blocked) {
    return (
      <section aria-label="Brubar Equipe">
        <h2><Lock size={18} /> Brubar Equipe</h2>
        <p>
          {portal.reason === 'sem_premium'
            ? 'Gestão de equipe, cargos, ponto e escalas é exclusiva do plano Premium. Solicite o upgrade para liberar.'
            : 'Seu acesso ao portal não está ativo. Fale com o gestor do estabelecimento.'}
        </p>
      </section>
    )
  }

  const { employee, sections, schedule, timeEntries, shifts, tasks, announcements, performance, commissions } = portal
  return (
    <section aria-label="Portal do funcionário">
      <header>
        <h2>Olá, {employee.name}!</h2>
        <p>{employee.roleName} · Turno {schedule.shiftStart} às {schedule.shiftEnd}</p>
      </header>
      <nav aria-label="Seções do portal">
        {sections.map((section) => (
          <span key={section.key}>{section.name}</span>
        ))}
      </nav>
      <div>
        <h3>Minha escala</h3>
        {shifts.length === 0
          ? <p>Nenhum turno escalado.</p>
          : (
            <ul>
              {shifts.map((shift) => (
                <li key={shift.id}>
                  {dateOnly(shift.date)} · {shift.kind === 'day_off' ? 'Folga' : `${shift.start} às ${shift.end}`}
                  {shift.status === 'cancelled' ? ' (cancelado)' : ''}
                </li>
              ))}
            </ul>
          )}
      </div>
      <div>
        <h3>Meu ponto</h3>
        {timeEntries.length === 0
          ? <p>Nenhuma batida registrada.</p>
          : <ul>{timeEntries.map((entry) => <li key={entry.id}>{ENTRY_KIND[entry.kind] ?? entry.kind} · {dateTime(entry.at)}</li>)}</ul>}
      </div>
      <div>
        <h3>Minhas tarefas</h3>
        {tasks.length === 0
          ? <p>Nenhuma tarefa para você.</p>
          : <ul>{tasks.map((task) => <li key={task.id}>{task.title} ({TASK_STATUS[task.status] ?? task.status}){task.dueAt ? ` · prazo ${dateTime(task.dueAt)}` : ''}</li>)}</ul>}
      </div>
      <div>
        <h3>Comunicados</h3>
        {announcements.length === 0
          ? <p>Nenhum comunicado.</p>
          : <ul>{announcements.map((a) => <li key={a.id}><strong>{a.title}</strong> — {a.body}</li>)}</ul>}
      </div>
      <div>
        <h3>Meu desempenho</h3>
        <p>{performance.salesCount} atendimento(s)
          {performance.ownSalesCents !== null && <> · {money(performance.ownSalesCents)} em vendas suas</>}
        </p>
        {commissions && <p>Minhas comissões: {money(commissions.totalCents)}</p>}
      </div>
    </section>
  )
}
