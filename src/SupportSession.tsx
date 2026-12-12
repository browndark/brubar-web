import { useEffect, useState } from 'react'
import { activateTenantLocalDatabase, type AdminUser } from './db'
import { setTenantSessionCsrf } from './sync'
import './support-session.css'

const apiUrl = ((import.meta.env.VITE_API_URL as string | undefined) || (import.meta.env.DEV ? 'http://localhost:8787' : '')).replace(/\/$/, '')

export default function SupportSession() {
  const [message, setMessage] = useState(() => {
    const url = new URL(window.location.href)
    return url.searchParams.has('token') && apiUrl ? 'Validando o acesso de suporte...' : 'Link de suporte inválido. Gere uma nova sessão pelo CRM.'
  })

  useEffect(() => {
    const url = new URL(window.location.href)
    const token = url.searchParams.get('token') ?? ''
    window.history.replaceState(null, '', '/acesso-suporte')
    if (!token || !apiUrl) return

    let active = true
    void fetch(`${apiUrl}/api/auth/session`, { headers: { authorization: `Bearer ${token}` }, credentials: 'include' })
      .then(async (response) => {
        const result = await response.json() as { tenantId?: string; publicSlug?: string; support?: boolean; csrfToken?: string; user?: Omit<AdminUser, 'passwordHash'>; error?: string }
        if (!response.ok || !result.tenantId || !result.publicSlug || !result.user || !result.support) throw new Error(result.error ?? 'Esta sessão não tem acesso de suporte.')
        await activateTenantLocalDatabase(result.tenantId, false)
        localStorage.removeItem('brubar-access-token')
        setTenantSessionCsrf(result.csrfToken ?? '')
        localStorage.setItem('brubar-tenant-id', result.tenantId)
        localStorage.setItem('brubar-public-slug', result.publicSlug)
        localStorage.setItem('brubar-support-mode', 'true')
        localStorage.setItem('brubar-authenticated-user', JSON.stringify({ ...result.user, passwordHash: '' }))
        if (active) window.location.replace('/')
      })
      .catch((cause: unknown) => {
        if (active) setMessage(cause instanceof Error ? cause.message : 'Não foi possível iniciar o acesso de suporte.')
      })
    return () => { active = false }
  }, [])

  return <main className="support-session-page"><section><span className="brand-mark">B</span><h1>Acesso de suporte Brubar</h1><p>{message}</p></section></main>
}
