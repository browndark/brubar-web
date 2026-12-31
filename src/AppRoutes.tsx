import TenantAppRoot from './TenantAppRoot.tsx'
import CrmApp from './CrmApp.tsx'
import TenantPasswordSetup from './TenantPasswordSetup.tsx'
import CrmProfileSetup from './CrmProfileSetup.tsx'
import SupportSession from './SupportSession.tsx'
import PublicMenuApp from './PublicMenuApp.tsx'
import PrivacyPolicyPage from './PrivacyPolicyPage.tsx'
import EquipePublicApp from './EquipePublicApp.tsx'
import { parseEquipePublicRoute } from './equipe-public-route.ts'
import './app-shortcuts.css'
import './public-menu.css'

export default function AppRoutes() {
  const pathParts = window.location.pathname.split('/').filter(Boolean)
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/'
  // Acesso do funcionário fora da sessão da loja: /equipe[/<slug>].
  const equipeRoute = parseEquipePublicRoute(window.location.pathname)
  return equipeRoute
    ? <EquipePublicApp tenantSlug={equipeRoute.tenantSlug} />
    : pathname === '/privacidade'
      ? <PrivacyPolicyPage />
      : pathname === '/crm/ativar'
        ? <CrmProfileSetup />
        : pathname === '/crm'
          ? <CrmApp />
          : pathname === '/definir-senha'
            ? <TenantPasswordSetup />
            : window.location.pathname === '/acesso-suporte'
              ? <SupportSession />
              : pathParts[0] === 'menu' && pathParts[1]
                ? <PublicMenuApp slug={decodeURIComponent(pathParts[1])} />
                : pathParts[0] === 'pedido' && pathParts[1] && pathParts[2]
                  ? <PublicMenuApp slug={decodeURIComponent(pathParts[1])} orderId={decodeURIComponent(pathParts[2])} />
                  : <TenantAppRoot />
}
