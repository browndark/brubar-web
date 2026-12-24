import { useEffect, useState } from 'react'
import App from './App.tsx'
import { logoutTenant } from './sync'

export default function TenantAppRoot() {
  const [entered, setEntered] = useState(() => localStorage.getItem('brubar-app-entered') === 'true')
  const [supportMode, setSupportMode] = useState(() => localStorage.getItem('brubar-support-mode') === 'true')
  useEffect(() => {
    const updateSession = () => {
      setEntered(localStorage.getItem('brubar-app-entered') === 'true')
      setSupportMode(localStorage.getItem('brubar-support-mode') === 'true')
    }
    window.addEventListener('brubar-tenant-session', updateSession)
    return () => window.removeEventListener('brubar-tenant-session', updateSession)
  }, [])
  return <>
    <App />
    {entered && <a className="qr-shortcut" href="/qr">Cardápio QR</a>}
    {supportMode && <aside className="support-mode-banner"><strong>Modo de suporte — sessão temporária</strong><span>As alterações são feitas no ambiente deste cliente.</span><button onClick={() => { logoutTenant(); window.location.replace('/') }}>Encerrar suporte</button></aside>}
  </>
}
