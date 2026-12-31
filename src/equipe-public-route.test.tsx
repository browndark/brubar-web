import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  buildEquipeInviteLink, normalizeEquipeTenantSlug, parseEquipePublicRoute,
} from './equipe-public-route'
import EquipePublicApp from './EquipePublicApp'

describe('rota pública do funcionário (/equipe)', () => {
  it('/equipe abre sem slug; /equipe/<slug> pré-preenche normalizado', () => {
    expect(parseEquipePublicRoute('/equipe')).toEqual({})
    expect(parseEquipePublicRoute('/equipe/')).toEqual({})
    expect(parseEquipePublicRoute('/equipe/bar-do-bruno-a1b2c3'))
      .toEqual({ tenantSlug: 'bar-do-bruno-a1b2c3' })
    expect(parseEquipePublicRoute('/equipe/Bar-Do-Bruno-A1B2C3'))
      .toEqual({ tenantSlug: 'bar-do-bruno-a1b2c3' })
  })

  it('outras rotas e segmento extra não são a entrada do funcionário', () => {
    expect(parseEquipePublicRoute('/')).toBeNull()
    expect(parseEquipePublicRoute('/crm')).toBeNull()
    expect(parseEquipePublicRoute('/menu/bar-do-bruno')).toBeNull()
    expect(parseEquipePublicRoute('/equipe/bar-do-bruno/extra')).toBeNull()
    expect(parseEquipePublicRoute('/equipes')).toBeNull()
  })

  it('slug fora do formato abre a tela sem pré-preencher (servidor manda)', () => {
    expect(parseEquipePublicRoute('/equipe/%20')).toEqual({})
    expect(parseEquipePublicRoute('/equipe/-bar')).toEqual({})
    expect(parseEquipePublicRoute('/equipe/bar%2Foutro')).toEqual({})
    expect(normalizeEquipeTenantSlug('  Bar-Do-Bruno ')).toBe('bar-do-bruno')
  })

  it('link de convite aponta para /equipe/<slug>?convite= com escape', () => {
    expect(buildEquipeInviteLink('https://brubar.example/', 'bar-do-bruno', 'tok en/+'))
      .toBe('https://brubar.example/equipe/bar-do-bruno?convite=tok%20en%2F%2B')
    expect(buildEquipeInviteLink('https://brubar.example', undefined, 'abc'))
      .toBe('https://brubar.example/equipe?convite=abc')
  })

  it('shell público não é a loja: acesso do funcionário, gate no servidor', () => {
    const html = renderToStaticMarkup(<EquipePublicApp tenantSlug="bar-do-bruno" />)
    expect(html).toContain('Acesso do funcionário')
    expect(html).toContain('sem precisar')
    expect(html).toContain('plano Premium')
    expect(html).toContain('Carregando dados da equipe')
    // Nada da operação da loja (mesas/pedidos/caixa) nesta entrada.
    expect(html).not.toContain('Mesas')
    expect(html).not.toContain('Gestão da equipe')
  })
})
