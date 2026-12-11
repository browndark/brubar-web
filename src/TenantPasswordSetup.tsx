import { useState, type SubmitEvent } from 'react'
import { Check } from 'lucide-react'
import { getPasswordPolicyFailures, getPasswordPolicyStatus, isPasswordPolicySatisfied } from './domain/password-policy'
import './password-setup.css'
import './password-policy.css'

const apiUrl = ((import.meta.env.VITE_API_URL as string | undefined) || (import.meta.env.DEV ? 'http://localhost:8787' : '')).replace(/\/$/, '')

export default function TenantPasswordSetup() {
  const [token] = useState(() => {
    const value = new URLSearchParams(window.location.search).get('token') ?? ''
    if (value) window.history.replaceState(null, '', '/definir-senha')
    return value
  })
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [complete, setComplete] = useState(false)

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const failures = getPasswordPolicyFailures(password)
    if (failures.length) {
      setError(`A senha precisa atender a estes requisitos: ${failures.join(', ')}.`)
      return
    }
    if (password !== confirmation) {
      setError('As senhas não coincidem.')
      return
    }
    setBusy(true)
    try {
      const response = await fetch(`${apiUrl}/api/auth/setup-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, password }),
      })
      const result = await response.json() as { error?: string }
      if (!response.ok) throw new Error(result.error ?? 'Não foi possível definir a senha.')
      setComplete(true)
      setPassword('')
      setConfirmation('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível definir a senha.')
    } finally {
      setBusy(false)
    }
  }

  return <main className="setup-page">
    <section className="setup-card">
      <div className="setup-brand"><span className="brand-mark">B</span><strong>BRU<span>BAR!</span></strong></div>
      <p className="eyebrow">ACESSO DO ESTABELECIMENTO</p>
      <h1>{complete ? 'Senha configurada' : 'Crie sua senha'}</h1>
      {complete
        ? <><p className="setup-lead">Sua senha foi definida. Agora você já pode entrar no Brubar.</p><a className="confirm-button setup-link-button" href="/">Ir para o login <Check size={18} /></a></>
        : !apiUrl
          ? <p className="setup-lead">O serviço de autenticação não está configurado.</p>
          : !token
            ? <p className="setup-lead">O convite não contém um token válido. Solicite um novo link ao administrador.</p>
            : <><p className="setup-lead">Crie uma senha de pelo menos 8 caracteres, com letra maiúscula, número e caractere especial. O convite pode ser usado uma única vez.</p>
              <form className="setup-form password-setup-form" onSubmit={(event) => void submit(event)}>
                <label>Nova senha<input type="password" autoComplete="new-password" minLength={8} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
                <ul className="password-requirements" aria-label="Requisitos da senha">{getPasswordPolicyStatus(password).map((requirement) => <li className={requirement.isMet ? 'is-met' : ''} key={requirement.id}><span className="password-requirement-indicator" aria-hidden="true">{requirement.isMet && <Check size={12} />}</span>{requirement.label}</li>)}</ul>
                <label>Confirme a senha<input type="password" autoComplete="new-password" minLength={8} maxLength={128} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required /></label>
                {error && <p className="login-error">{error}</p>}
                <button className="confirm-button" disabled={busy || !isPasswordPolicySatisfied(password)}>{busy ? 'Salvando...' : 'Definir senha'} <Check size={18} /></button>
              </form>
            </>}
    </section>
  </main>
}
