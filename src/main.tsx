import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import TenantAppRoot from './TenantAppRoot.tsx'
import CrmApp from './CrmApp.tsx'
import TenantPasswordSetup from './TenantPasswordSetup.tsx'
import CrmProfileSetup from './CrmProfileSetup.tsx'
import SupportSession from './SupportSession.tsx'
import PublicMenuApp from './PublicMenuApp.tsx'
import TenantQrCodeView from './TenantQrCodeView.tsx'
import './app-shortcuts.css'
import PrivacyPolicyPage from './PrivacyPolicyPage.tsx'
import './public-menu.css'

const pathParts = window.location.pathname.split('/').filter(Boolean)
const pathname = window.location.pathname.replace(/\/+$/, '') || '/'
document.title = pathname.startsWith('/crm') ? 'Brubar CRM' : 'Brubar'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {pathname === '/privacidade'
      ? <PrivacyPolicyPage />
      : pathname === '/crm/ativar'
      ? <CrmProfileSetup />
      : pathname === '/crm'
      ? <CrmApp />
      : pathname === '/definir-senha'
        ? <TenantPasswordSetup />
        : window.location.pathname === '/acesso-suporte'
          ? <SupportSession />
        : window.location.pathname === '/qr'
          ? <TenantQrCodeView />
        : pathParts[0] === 'menu' && pathParts[1]
          ? <PublicMenuApp slug={decodeURIComponent(pathParts[1])} />
          : pathParts[0] === 'pedido' && pathParts[1] && pathParts[2]
            ? <PublicMenuApp slug={decodeURIComponent(pathParts[1])} orderId={decodeURIComponent(pathParts[2])} />
        : <TenantAppRoot />}
  </StrictMode>,
)
