const requirements = [
  { id: 'length', label: 'Pelo menos 8 caracteres', isMet: (value: string) => value.length >= 8 },
  { id: 'uppercase', label: 'Uma letra maiúscula', isMet: (value: string) => /\p{Lu}/u.test(value) },
  { id: 'number', label: 'Um número', isMet: (value: string) => /\p{N}/u.test(value) },
  { id: 'special', label: 'Um caractere especial', isMet: (value: string) => /[^\p{L}\p{N}\s]/u.test(value) },
] as const

export function getPasswordPolicyStatus(value: string) {
  return requirements.map(({ id, label, isMet }) => ({ id, label, isMet: isMet(value) }))
}

export function getPasswordPolicyFailures(value: string) {
  return getPasswordPolicyStatus(value).filter((requirement) => !requirement.isMet).map(({ label }) => label)
}

export function isPasswordPolicySatisfied(value: string) {
  return getPasswordPolicyFailures(value).length === 0
}
