// Brubar Equipe (Premium) — fundação RBAC.
// Regra central: negação por padrão. Permissão só existe se estiver
// explicitamente concedida ao cargo. Esconder menu não é segurança:
// o backend deve chamar can()/assertCan() em toda rota protegida.

export const EQUIPE_FEATURE_KEY = 'brubar_equipe'

export type PermissionCategory = 'operacional' | 'financeiro' | 'administrativo'

export const PERMISSIONS = [
  // Operacional
  { key: 'tables.view', category: 'operacional', name: 'Visualizar mesas' },
  { key: 'orders.create', category: 'operacional', name: 'Criar pedidos' },
  { key: 'orders.edit', category: 'operacional', name: 'Editar pedidos' },
  { key: 'orders.cancel', category: 'operacional', name: 'Cancelar pedidos' },
  { key: 'tables.transfer', category: 'operacional', name: 'Transferir mesas' },
  { key: 'kitchen.update', category: 'operacional', name: 'Atualizar preparo' },
  { key: 'service.finish', category: 'operacional', name: 'Finalizar atendimentos' },
  // Financeiro
  { key: 'comanda.values.view', category: 'financeiro', name: 'Visualizar valores da comanda atendida' },
  { key: 'payments.register', category: 'financeiro', name: 'Registrar pagamentos' },
  { key: 'discounts.apply', category: 'financeiro', name: 'Aplicar descontos autorizados' },
  { key: 'cash.open_close', category: 'financeiro', name: 'Abertura e fechamento de caixa' },
  { key: 'cash.own.view', category: 'financeiro', name: 'Consultar movimentações do próprio caixa' },
  { key: 'revenue.view', category: 'financeiro', name: 'Consultar faturamento geral' },
  { key: 'reports.financial.view', category: 'financeiro', name: 'Visualizar relatórios financeiros' },
  { key: 'refunds.request', category: 'financeiro', name: 'Solicitar estornos' },
  { key: 'refunds.approve', category: 'financeiro', name: 'Aprovar estornos' },
  { key: 'prices.change', category: 'financeiro', name: 'Alterar preços' },
  // Administrativo
  { key: 'employees.manage', category: 'administrativo', name: 'Gerenciar funcionários' },
  { key: 'roles.manage', category: 'administrativo', name: 'Criar e editar cargos' },
  { key: 'permissions.configure', category: 'administrativo', name: 'Configurar permissões' },
  { key: 'schedules.configure', category: 'administrativo', name: 'Configurar escalas' },
  { key: 'timeclock.corrections.approve', category: 'administrativo', name: 'Aprovar correções de ponto' },
  { key: 'tasks.assign', category: 'administrativo', name: 'Distribuir tarefas' },
  { key: 'announcements.publish', category: 'administrativo', name: 'Publicar comunicados' },
  { key: 'performance.view', category: 'administrativo', name: 'Consultar indicadores de desempenho' },
  // Separada de reports.financial.view: ver relatório não autoriza criar
  // nem desativar regra que gera dinheiro para alguém.
  { key: 'commissions.configure', category: 'administrativo', name: 'Configurar regras de comissão' },
] as const

export type PermissionKey = typeof PERMISSIONS[number]['key']
const ALL_KEYS = new Set<string>(PERMISSIONS.map((p) => p.key))

export function isPermissionKey(value: unknown): value is PermissionKey {
  return typeof value === 'string' && ALL_KEYS.has(value)
}

/** Filtra qualquer entrada externa: só permissões conhecidas sobrevivem. */
export function sanitizePermissions(input: unknown): PermissionKey[] {
  if (!Array.isArray(input)) return []
  return [...new Set(input.filter(isPermissionKey))]
}

export type Role = {
  id: string
  name: string
  permissions: PermissionKey[]
  isOwner?: boolean
  system?: boolean
}

const all = PERMISSIONS.map((p) => p.key) as PermissionKey[]

export const SYSTEM_ROLES: Role[] = [
  { id: 'owner', name: 'Proprietário', permissions: all, isOwner: true, system: true },
  {
    id: 'manager', name: 'Gerente', system: true,
    permissions: all.filter((k) => k !== 'roles.manage' && k !== 'permissions.configure' && k !== 'prices.change'),
  },
  {
    id: 'supervisor', name: 'Supervisor', system: true,
    permissions: ['tables.view', 'orders.create', 'orders.edit', 'orders.cancel', 'tables.transfer', 'kitchen.update', 'service.finish', 'comanda.values.view', 'tasks.assign', 'performance.view'],
  },
  {
    id: 'waiter', name: 'Garçom', system: true,
    // Vê o valor da comanda que atende; nunca o faturamento geral.
    permissions: ['tables.view', 'orders.create', 'orders.edit', 'tables.transfer', 'service.finish', 'comanda.values.view'],
  },
  { id: 'cook', name: 'Cozinheiro', system: true, permissions: ['kitchen.update'] },
  { id: 'bartender', name: 'Bartender', system: true, permissions: ['kitchen.update', 'orders.create'] },
  {
    id: 'cashier', name: 'Caixa', system: true,
    // Registra pagamento e fecha o próprio caixa; não altera preço nem vê relatórios gerais.
    permissions: ['tables.view', 'comanda.values.view', 'payments.register', 'cash.open_close', 'cash.own.view', 'refunds.request'],
  },
  { id: 'assistant', name: 'Auxiliar', system: true, permissions: ['tables.view'] },
]

export type Actor = { employeeId: string; role: Role; active: boolean }

/** Negação por padrão: inativo, sem cargo ou permissão desconhecida = não pode. */
export function can(actor: Actor | null | undefined, permission: string): boolean {
  if (!actor?.active || !actor.role || !isPermissionKey(permission)) return false
  if (actor.role.isOwner) return true
  return actor.role.permissions.includes(permission)
}

export function assertCan(actor: Actor | null | undefined, permission: string): void {
  if (!can(actor, permission)) throw new Error('Sem permissão para esta ação.')
}

/**
 * Hierarquia de delegação: ninguém concede permissão que não possui,
 * e só o proprietário concede cargos de proprietário.
 */
export function canGrant(actor: Actor, targetPermissions: unknown): boolean {
  if (!actor.active) return false
  const wanted = sanitizePermissions(targetPermissions)
  if (actor.role.isOwner) return true
  return wanted.every((key) => actor.role.permissions.includes(key))
}

export function assertCanGrant(actor: Actor, targetPermissions: unknown): PermissionKey[] {
  const wanted = sanitizePermissions(targetPermissions)
  if (!canGrant(actor, wanted)) throw new Error('Você não pode conceder permissões superiores às suas.')
  return wanted
}

/** Funcionário não altera as próprias permissões nem o próprio cargo. */
export function canEditEmployee(actor: Actor, targetEmployeeId: string): boolean {
  if (actor.employeeId === targetEmployeeId) return false
  return can(actor, 'employees.manage')
}

/** O último proprietário ativo nunca pode ser desativado ou rebaixado. */
export function canDeactivate(actor: Actor, target: Actor, allActors: Actor[]): boolean {
  if (!can(actor, 'employees.manage') && !actor.role.isOwner) return false
  if (target.role.isOwner) {
    const activeOwners = allActors.filter((a) => a.active && a.role.isOwner)
    if (activeOwners.length <= 1) return false
    if (!actor.role.isOwner) return false
  }
  return true
}

/** Entitlement: Equipe só no Premium, validado pelo catálogo de planos. */
export function equipeAvailable(planName: string | null | undefined, featureStatus?: string | null): boolean {
  if (featureStatus === 'DISABLED') return false
  if (featureStatus === 'AVAILABLE') return planName === 'Premium'
  return planName === 'Premium'
}
