import { useEffect, useState, type SubmitEvent } from 'react'
import { ArrowRight, Check } from 'lucide-react'
import { getPasswordPolicyFailures, getPasswordPolicyStatus, isPasswordPolicySatisfied } from './domain/password-policy'
import './crm.css'
import './crm-lifecycle.css'
import './password-policy.css'

const apiUrl = ((import.meta.env.VITE_API_URL as string | undefined) || (import.meta.env.DEV ? 'http://localhost:8787' : '')).replace(/\/$/, '')

export default function CrmProfileSetup() {
  const [setupToken] = useState(() => new URL(window.location.href).searchParams.get('token') ?? '')
  const [complete, setComplete] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [newPassword, setNewPassword] = useState('')

  useEffect(() => {
    window.history.replaceState(null, '', '/crm/ativar')
  }, [])

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const password = String(data.get('password') ?? '')
    const failures = getPasswordPolicyFailures(password)
    if (failures.length) {
      setError(`A senha precisa atender a estes requisitos: ${failures.join(', ')}.`)
      return
    }
    if (password !== data.get('confirmPassword')) {
      setError('As senhas não conferem.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`${apiUrl}/api/crm/profiles/setup-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: setupToken, password }),
      })
      const result = await response.json() as { error?: string }
      if (!response.ok) throw new Error(result.error ?? 'Não foi possível ativar o perfil.')
      setComplete(true)
      setNewPassword('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível ativar o perfil.')
    } finally {
      setBusy(false)
    }
  }

  return <main className="crm-page">
    <section className="crm-login">
      <div className="crm-brand"><span className="brand-mark">B</span><strong>BRU<span>BAR!</span></strong></div>
      <p className="eyebrow">PERFIL DO CRM</p>
      <h1>{complete ? 'Perfil ativado' : 'Defina sua senha'}</h1>
      {complete
        ? <p className="crm-muted">Seu acesso ao CRM está pronto. Entre pela página do CRM com seu e-mail e a senha criada.</p>
        : !setupToken
          ? <p className="crm-error">O convite está inválido. Solicite um novo link ao perfil mestre.</p>
          : <form className="crm-profile-setup" onSubmit={(event) => void submit(event)}>
            <p className="crm-muted">Crie uma senha de pelo menos 8 caracteres, com letra maiúscula, número e caractere especial. O convite pode ser usado uma vez e expira em 24 horas.</p>
            <label>Nova senha<input name="password" type="password" minLength={8} maxLength={128} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /></label>
            <ul className="password-requirements" aria-label="Requisitos da senha">{getPasswordPolicyStatus(newPassword).map((requirement) => <li className={requirement.isMet ? 'is-met' : ''} key={requirement.id}><span className="password-requirement-indicator" aria-hidden="true">{requirement.isMet && <Check size={12} />}</span>{requirement.label}</li>)}</ul>
            <label>Confirme a senha<input name="confirmPassword" type="password" minLength={8} maxLength={128} autoComplete="new-password" required /></label>
            {error && <p className="crm-error">{error}</p>}
            <button className="confirm-button" disabled={busy || !isPasswordPolicySatisfied(newPassword)}>{busy ? 'Ativando...' : 'Ativar perfil'} <ArrowRight size={17} /></button>
          </form>}
      {complete && <a className="crm-profile-login-link" href="/crm">Ir para o login do CRM</a>}
    </section>
  </main>
}
