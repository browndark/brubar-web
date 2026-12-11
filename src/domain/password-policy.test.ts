import { describe, expect, it } from 'vitest'
import { getPasswordPolicyFailures, isPasswordPolicySatisfied } from './password-policy'

describe('password policy', () => {
  it('accepts a password meeting all requirements at exactly eight characters', () => {
    expect(isPasswordPolicySatisfied('Abcdef1!')).toBe(true)
    expect(getPasswordPolicyFailures('Abcdef1!')).toEqual([])
  })

  it('requires a minimum length, uppercase letter, number, and special character', () => {
    expect(getPasswordPolicyFailures('abcdef1!')).toContain('Uma letra maiúscula')
    expect(getPasswordPolicyFailures('Abcdefgh!')).toContain('Um número')
    expect(getPasswordPolicyFailures('Abcdefg1')).toContain('Um caractere especial')
    expect(getPasswordPolicyFailures('Ab1!')).toContain('Pelo menos 8 caracteres')
  })
})
