// Brubar Equipe — entrada pública do funcionário (/equipe[/<slug>]).
//
// Fora da sessão da loja de propósito: este shell não importa o app do
// tenant, não lê localStorage da loja (slug/entitlements/sessão) e
// monta o EquipeApp em modo employeeOnly — sem proprietário bootstrap,
// sem CSRF da loja. Sem sessão de funcionário, a tela é login/aceite
// de convite; com cookie de funcionário válido, abre o portal dele.
// Plano/feature quem confirma é o servidor a cada rota /api/equipe/*:
// Premium + AVAILABLE libera; FUTURE em produção, não-Premium e
// assinatura inativa bloqueiam lá, mesmo com esta página aberta.

import { EquipeApp } from './EquipeApp'
import type { EquipeApi } from './equipe-api'
import './equipe.css'

export default function EquipePublicApp({ tenantSlug, api }: {
  tenantSlug?: string
  /** Cliente injetável (teste/homologação); padrão: fetch same-origin. */
  api?: EquipeApi
}) {
  return (
    <main className="equipe-public">
      <header className="equipe-public-head">
        <p className="equipe-eyebrow">BRUBAR EQUIPE · PREMIUM</p>
        <h1>Acesso do funcionário</h1>
        <p>
          Entre com a sua conta individual do estabelecimento — sem precisar
          da sessão da loja. Recebeu um convite do gestor? Aceite pelo link
          ou pelo código e defina a sua senha.
        </p>
      </header>
      <EquipeApp
        employeeOnly
        tenantSlug={tenantSlug}
        initialSection="portal"
        api={api}
      />
      <footer className="equipe-public-foot">
        <p>
          O acesso é exclusivo de estabelecimentos no plano Premium com o
          Brubar Equipe liberado; o servidor confirma isso a cada entrada.
          Esqueceu a senha? Peça ao gestor do estabelecimento.
        </p>
      </footer>
    </main>
  )
}
