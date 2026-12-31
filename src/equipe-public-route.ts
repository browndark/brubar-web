// Brubar Equipe — rota pública do funcionário, fora da sessão da loja.
//
//   /equipe                  login/aceite digitando o código da loja
//   /equipe/<slug>           idem, com o estabelecimento pré-preenchido
//   /equipe/<slug>?convite=<token>   link de convite do gestor
//
// O slug é o publicSlug do tenant (o mesmo do cardápio público /menu):
// identificador público, nunca credencial. Quem decide acesso é o
// servidor em /api/equipe/* (gate Premium + feature, credencial no
// banco isolado do tenant); esta rota só monta a tela employee-only,
// sem ler sessão/localStorage da loja e sem cair para o proprietário
// bootstrap. Segmento extra (/equipe/a/b) não é rota do funcionário.

export type EquipePublicRoute = { tenantSlug?: string }

/** Slug canônico: minúsculas, sem espaços nas pontas (publicSlug nasce assim). */
export function normalizeEquipeTenantSlug(value: string | undefined | null): string {
  return (value ?? '').trim().toLowerCase()
}

export function parseEquipePublicRoute(pathname: string): EquipePublicRoute | null {
  const parts = pathname.split('/').filter(Boolean)
  if (parts[0] !== 'equipe' || parts.length > 2) return null
  if (parts.length === 1) return {}
  let slug: string
  try {
    slug = normalizeEquipeTenantSlug(decodeURIComponent(parts[1]))
  } catch {
    return null
  }
  // Slug fora do formato do publicSlug não pré-preenche nada: a tela
  // abre e o funcionário digita o código; o servidor continua mandando.
  if (!/^[a-z0-9][a-z0-9-]{0,119}$/.test(slug)) return {}
  return { tenantSlug: slug }
}

/**
 * Link de convite para o gestor repassar por canal privado. O token é
 * de uso único e a tela de aceite o remove da URL ao abrir; sem slug
 * conhecido, o link vai sem estabelecimento e o funcionário digita.
 */
export function buildEquipeInviteLink(
  origin: string,
  tenantSlug: string | undefined,
  inviteToken: string,
): string {
  const slug = normalizeEquipeTenantSlug(tenantSlug)
  const path = slug ? `/equipe/${encodeURIComponent(slug)}` : '/equipe'
  return `${origin.replace(/\/+$/, '')}${path}?convite=${encodeURIComponent(inviteToken)}`
}
