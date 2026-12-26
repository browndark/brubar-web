import { describe, expect, it } from 'vitest'
import { getLanguage, translateText } from './i18n'

describe('i18n do dispositivo', () => {
  it('padrao e portugues do Brasil', () => {
    expect(getLanguage()).toBe('pt-BR')
  })
  it('traduz textos principais da interface', () => {
    expect(translateText('Mesas')).toBe('Tables')
    expect(translateText('Configurações')).toBe('Settings')
    expect(translateText('Salvar alterações')).toBe('Save changes')
    expect(translateText('Idioma')).toBe('Language')
  })
  it('traduz textos com valores dinamicos', () => {
    expect(translateText('Mesa 2')).toBe('Table 2')
    expect(translateText('3 comanda(s)')).toBe('3 tab(s)')
    expect(translateText('Pix de R$ 25,00')).toBe('Pix of R$ 25,00')
  })
  it('nao altera dados do usuario', () => {
    expect(translateText('Petisco teste')).toBe('Petisco teste')
    expect(translateText('Bar do Bruno (teste)')).toBe('Bar do Bruno (teste)')
  })
})
