// Brubar Equipe (Premium) — porta de entrada das telas.
// A feature nasce FUTURE no catálogo e desligada: a tela só abre com
// plano Premium E status AVAILABLE explícito. Qualquer outro caso é
// bloqueio (upgrade, em breve ou indisponível), nunca abertura por
// omissão. Isto é apresentação; o backend revalida entitlement e
// permissão em toda rota — esconder menu não é segurança.
//
// Nota: equipeAvailable() (equipe.ts) trata FUTURE como disponível para
// Premium porque nasceu para o portal/domínio; a porta das telas é mais
// estrita de propósito, para a feature continuar desligada até a
// homologação mudar o status para AVAILABLE.

import type { PlanFeatureStatus } from './subscription-plans.ts'

export type EquipeAccess = 'available' | 'upgrade' | 'em_breve' | 'indisponivel'

/**
 * Resolve o acesso às telas do Equipe.
 * - DISABLED: indisponível para todo mundo, inclusive Premium.
 * - Não-Premium: bloqueado com upgrade (mesmo com a feature FUTURE,
 *   a tela avisa que o recurso está em preparação).
 * - Premium sem AVAILABLE (FUTURE/ausente/desconhecido): em breve.
 * - Premium + AVAILABLE: liberado.
 * Sem status informado, o padrão é FUTURE (desligado).
 */
export function resolveEquipeAccess(
  planName: string | null | undefined,
  featureStatus?: PlanFeatureStatus | string | null,
): EquipeAccess {
  if (featureStatus === 'DISABLED') return 'indisponivel'
  if (planName !== 'Premium') return 'upgrade'
  if (featureStatus !== 'AVAILABLE') return 'em_breve'
  return 'available'
}
