import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { EquipeApp, EquipeAuthPanel, type EquipeSection } from './EquipeApp'
import { equipeFixtureData, equipeFixturePortal } from './equipe-fixtures'
import { SYSTEM_ROLES } from './domain/equipe'

const NOW = '2026-12-29T21:00:00.000Z'

function render(props: Parameters<typeof EquipeApp>[0]) {
  return renderToStaticMarkup(<EquipeApp now={NOW} {...props} />)
}

const available = (initialSection: EquipeSection) => render({
  planName: 'Premium',
  featureStatus: 'AVAILABLE',
  data: equipeFixtureData,
  portal: equipeFixturePortal,
  initialSection,
})

describe('EquipeApp — bloqueio antes de qualquer dado', () => {
  it('não-Premium vê upgrade e nenhum dado da equipe', () => {
    const html = render({ planName: 'Pro', featureStatus: 'AVAILABLE', data: equipeFixtureData, onUpgrade: () => {} })
    expect(html).toContain('exclusiva do Premium')
    expect(html).toContain('Ver planos e solicitar upgrade')
    expect(html).toContain('em preparação')
    expect(html).not.toContain('Garçom Exemplo')
    expect(html).not.toContain('Visão geral')
  })

  it('Premium com feature FUTURE (padrão) vê em breve, sem dados', () => {
    for (const featureStatus of ['FUTURE', undefined] as const) {
      const html = render({ planName: 'Premium', featureStatus, data: equipeFixtureData })
      expect(html).toContain('Em breve no seu Premium')
      expect(html).toContain('continua desligado')
      expect(html).not.toContain('Garçom Exemplo')
    }
  })

  it('DISABLED mostra indisponível até para Premium', () => {
    const html = render({ planName: 'Premium', featureStatus: 'DISABLED', data: equipeFixtureData })
    expect(html).toContain('indisponível')
    expect(html).not.toContain('Garçom Exemplo')
  })
})

describe('EquipeApp — menu e seções (Premium + AVAILABLE)', () => {
  it('menu tem as dez seções de gestão mais o portal', () => {
    const html = available('visao-geral')
    for (const label of [
      'Visão geral', 'Funcionários', 'Cargos e permissões', 'Ponto', 'Escalas',
      'Tarefas', 'Comunicados', 'Comissões', 'Desempenho', 'Auditoria',
      'Portal do funcionário',
    ]) {
      expect(html).toContain(label)
    }
  })

  it('visão geral conta só o que veio nos dados', () => {
    const html = available('visao-geral')
    expect(html).toContain('Funcionários ativos')
    expect(html).toContain('1 convite(s) pendente(s)')
    expect(html).toContain('1 atrasada(s)')
    expect(html).toContain('R$')
  })

  it('funcionários lista nome, cargo e status', () => {
    const html = available('funcionarios')
    expect(html).toContain('Garçom Exemplo')
    expect(html).toContain('Convidado')
    expect(html).toContain('17:00 às 23:00')
  })

  it('cargos mostra permissões por categoria e negação por padrão', () => {
    const html = available('cargos')
    expect(html).toContain('Negação por padrão')
    expect(html).toContain('Financeiro nunca vem por padrão')
    expect(html).toContain('Garçom')
    expect(html).toContain('Entregador (exemplo)')
    expect(html).toContain('Personalizado')
  })

  it('ponto traz o aviso de não homologado e pendências', () => {
    const html = available('ponto')
    expect(html).toContain('Não é relógio eletrônico homologado')
    expect(html).toContain('Offline pendente')
    expect(html).toContain('Correções aguardando decisão')
    expect(html).toContain('6h00')
  })

  it('escalas, tarefas e comunicados renderizam os registros', () => {
    expect(available('escalas')).toContain('Folga')
    const tarefas = available('tarefas')
    expect(tarefas).toContain('Conferir mesas do salão (exemplo)')
    expect(tarefas).toContain('Atrasada')
    const comunicados = available('comunicados')
    expect(comunicados).toContain('Horário de fim de ano (exemplo)')
    expect(comunicados).toContain('leitura confirmada por 1 pessoa(s)')
  })

  it('comissões e desempenho mostram valores reais; auditoria mostra o evento', () => {
    expect(available('comissoes')).toContain('5% por venda')
    expect(available('desempenho')).toContain('Ticket médio')
    const auditoria = available('auditoria')
    expect(auditoria).toContain('employee.created')
    expect(auditoria).toContain('Dona Exemplo')
  })

  it('portal reutiliza o EquipePortal com dados próprios', () => {
    const html = available('portal')
    expect(html).toContain('Olá, Garçom Exemplo!')
    expect(html).toContain('Minhas tarefas')
  })

  it('sem dados, estado vazio honesto em vez de métrica inventada', () => {
    const html = render({ planName: 'Premium', featureStatus: 'AVAILABLE', data: {} })
    expect(html).toContain('Nenhum dado de equipe ainda')
    expect(html).toContain('Nenhum número é estimado')
    const desempenho = render({ planName: 'Premium', featureStatus: 'AVAILABLE', data: {}, initialSection: 'desempenho' })
    expect(desempenho).toContain('Sem dados de desempenho')
  })

  it('sem data via props, abre carregando do servidor (não inventa zero)', () => {
    const html = render({ planName: 'Premium', featureStatus: 'AVAILABLE' })
    expect(html).toContain('Carregando dados da equipe')
    expect(html).toContain('aria-busy="true"')
    expect(html).not.toContain('Funcionários ativos')
  })

  it('bloqueado não mostra login nem aceite de convite', () => {
    for (const props of [
      { planName: 'Pro', featureStatus: 'AVAILABLE' },
      { planName: 'Premium', featureStatus: 'FUTURE' },
      { planName: 'Premium', featureStatus: 'DISABLED' },
    ]) {
      const html = render(props)
      expect(html).not.toContain('Entrar como funcionário')
      expect(html).not.toContain('Aceitar convite')
      expect(html).not.toContain('Carregando dados da equipe')
    }
  })

  it('ações de escrita aparecem por seção quando Premium + AVAILABLE', () => {
    expect(available('funcionarios')).toContain('Novo funcionário')
    expect(available('funcionarios')).toContain('Criar funcionário')
    expect(available('funcionarios')).toContain('Desativar')
    expect(available('funcionarios')).toContain('Revogar sessões')
    expect(available('cargos')).toContain('Novo cargo personalizado')
    expect(available('cargos')).toContain('Criar cargo')
    // Cargo de sistema não ganha Editar/Excluir; o personalizado ganha.
    expect(available('cargos')).toContain('Excluir')
    expect(available('ponto')).toContain('Registrar ponto agora')
    expect(available('ponto')).toContain('Solicitar correção')
    expect(available('ponto')).toContain('Aprovar correção')
    expect(available('ponto')).toContain('Confirmar ponto offline')
    expect(available('escalas')).toContain('Novo turno ou folga')
    expect(available('escalas')).toContain('Criar turno')
    expect(available('escalas')).toContain('Solicitar troca de turno')
    expect(available('tarefas')).toContain('Nova tarefa')
    expect(available('tarefas')).toContain('Distribuir tarefa')
    expect(available('tarefas')).toContain('Iniciar tarefa')
    expect(available('comunicados')).toContain('Novo comunicado')
    expect(available('comunicados')).toContain('Publicar comunicado')
    expect(available('comunicados')).toContain('Marcar como lido')
    expect(available('comissoes')).toContain('Nova regra de comissão')
    expect(available('comissoes')).toContain('Desativar regra')
  })

  it('bloqueado (não-Premium/FUTURE/DISABLED) não oferece nenhuma escrita', () => {
    const writeLabels = [
      'Criar funcionário', 'Criar cargo', 'Registrar ponto agora',
      'Distribuir tarefa', 'Publicar comunicado', 'Criar regra de comissão',
      'Novo turno ou folga',
    ]
    for (const props of [
      { planName: 'Pro', featureStatus: 'AVAILABLE' },
      { planName: 'Premium', featureStatus: 'FUTURE' },
      { planName: 'Premium', featureStatus: undefined },
      { planName: 'Premium', featureStatus: 'DISABLED' },
    ]) {
      const html = render({ ...props, data: equipeFixtureData, initialSection: 'funcionarios' })
      for (const label of writeLabels) expect(html).not.toContain(label)
      expect(html).not.toContain('<form')
    }
  })

  it('ator sem permissão da ação não vê o formulário dela (apresentação)', () => {
    const waiter = SYSTEM_ROLES.find((role) => role.id === 'waiter')!
    const actor = { employeeId: 'func-garcom', role: waiter, active: true }
    // Garçom não tem tasks.assign/announcements.publish/employees.manage:
    // as seções de gestão já bloqueiam, e nenhum formulário vaza.
    for (const initialSection of ['funcionarios', 'tarefas', 'comunicados'] as const) {
      const html = render({
        planName: 'Premium', featureStatus: 'AVAILABLE',
        data: equipeFixtureData, actor, initialSection,
      })
      expect(html).toContain('Sem permissão')
      expect(html).not.toContain('<form')
    }
  })

  it('visão geral não vaza comissão nem equipe para ator sem permissão', () => {
    const waiter = SYSTEM_ROLES.find((role) => role.id === 'waiter')!
    const html = render({
      planName: 'Premium', featureStatus: 'AVAILABLE',
      data: equipeFixtureData,
      actor: { employeeId: 'func-garcom', role: waiter, active: true },
      initialSection: 'visao-geral',
    })
    expect(html).toContain('Sem permissão financeira')
    expect(html).not.toContain('R$')
  })

  it('funcionários oferece reemitir convite e botões têm contexto acessível', () => {
    const html = available('funcionarios')
    expect(html).toContain('Reemitir convite')
    expect(html).toContain('aria-label="Editar')
    expect(html).toContain('scope="col"')
  })

  it('ator sem permissão financeira não abre Comissões', () => {
    const waiter = SYSTEM_ROLES.find((role) => role.id === 'waiter')!
    const html = render({
      planName: 'Premium',
      featureStatus: 'AVAILABLE',
      data: equipeFixtureData,
      actor: { employeeId: 'func-garcom', role: waiter, active: true },
      initialSection: 'comissoes',
    })
    expect(html).toContain('Sem permissão para comissões')
    expect(html).not.toContain('5% por venda')
  })
})

describe('EquipeApp — employeeOnly (rota pública /equipe)', () => {
  it('sem plano no cliente não bloqueia por FUTURE: servidor confirma', () => {
    const html = render({ employeeOnly: true, tenantSlug: 'bar-do-bruno', initialSection: 'portal' })
    expect(html).toContain('Meu acesso de funcionário')
    expect(html).toContain('Carregando dados da equipe')
    expect(html).not.toContain('Em breve no seu Premium')
    expect(html).not.toContain('exclusiva do Premium')
    expect(html).not.toContain('Proprietário (conta da loja)')
  })
})

describe('EquipeAuthPanel — login e aceite de convite', () => {
  const noop = async () => null

  it('login pede estabelecimento, e-mail e senha', () => {
    const html = renderToStaticMarkup(
      <EquipeAuthPanel tenantSlug="bar-do-bruno" onLogin={noop} onAcceptInvite={noop} />)
    expect(html).toContain('Entrar como funcionário')
    expect(html).toContain('bar-do-bruno')
    expect(html).toContain('autoComplete="current-password"')
    expect(html).toContain('Aceitar convite')
  })

  it('com token de convite, abre no aceite com o código preenchido', () => {
    const html = renderToStaticMarkup(
      <EquipeAuthPanel tenantSlug="bar-do-bruno" initialInviteToken="token-convite-123"
        onLogin={noop} onAcceptInvite={noop} />)
    expect(html).toContain('Aceitar convite e definir senha')
    expect(html).toContain('token-convite-123')
    expect(html).toContain('pelo menos 8 caracteres')
    expect(html).not.toContain('Entrar como funcionário')
  })
})
