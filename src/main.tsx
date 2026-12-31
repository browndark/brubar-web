import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import DemoApp from './DemoApp.tsx'

const pathname = window.location.pathname.replace(/\/+$/, '') || '/'
document.title = pathname.startsWith('/crm') ? 'Brubar CRM'
  : pathname === '/equipe' || pathname.startsWith('/equipe/') ? 'Brubar Equipe'
  : 'Brubar'

const root = createRoot(document.getElementById('root')!)
if (pathname === '/demo' || window.location.hash.startsWith('#demo')) {
  root.render(<StrictMode><DemoApp /></StrictMode>)
} else {
  void import('./AppRoutes.tsx').then(({ default: AppRoutes }) => {
    root.render(<StrictMode><AppRoutes /></StrictMode>)
  })
}
