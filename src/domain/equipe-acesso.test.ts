import { describe, expect, it } from 'vitest'
import { resolveEquipeAccess } from './equipe-acesso'

describe('resolveEquipeAccess — feature FUTURE desligada por padrão', () => {
  it('só abre com Premium + AVAILABLE explícito', () => {
    expect(resolveEquipeAccess('Premium', 'AVAILABLE')).toBe('available')
  })

  it('Premium com FUTURE, ausente ou desconhecido fica em breve', () => {
    expect(resolveEquipeAccess('Premium', 'FUTURE')).toBe('em_breve')
    expect(resolveEquipeAccess('Premium')).toBe('em_breve')
    expect(resolveEquipeAccess('Premium', null)).toBe('em_breve')
    expect(resolveEquipeAccess('Premium', 'qualquer-coisa')).toBe('em_breve')
  })

  it('não-Premium é bloqueado com upgrade, mesmo se AVAILABLE', () => {
    expect(resolveEquipeAccess('Essencial', 'AVAILABLE')).toBe('upgrade')
    expect(resolveEquipeAccess('Pro', 'FUTURE')).toBe('upgrade')
    expect(resolveEquipeAccess(null, 'AVAILABLE')).toBe('upgrade')
    expect(resolveEquipeAccess(undefined)).toBe('upgrade')
  })

  it('DISABLED bloqueia todo mundo, inclusive Premium', () => {
    expect(resolveEquipeAccess('Premium', 'DISABLED')).toBe('indisponivel')
    expect(resolveEquipeAccess('Essencial', 'DISABLED')).toBe('indisponivel')
  })
})
