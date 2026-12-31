import { z } from 'zod'

// Erro determinístico (dado inválido, conflito de unicidade/FK) não é falha
// interna: responder 500 fazia o cliente tratar como transitório e reenviar
// o lote inteiro para sempre, travando a fila atrás do item problemático.
export type ClassifiedServerError = { statusCode: number; error: string; code?: string; details?: Array<{ path: string; message: string }> }

const PRISMA_CONFLICT_CODES = new Set(['P2002', 'P2003', 'P2025'])

export function classifyServerError(error: unknown): ClassifiedServerError {
  const fastifyError = error as { code?: string; statusCode?: number; name?: string }
  if (fastifyError?.code === 'FST_ERR_CTP_INVALID_JSON_BODY') return { statusCode: 400, error: 'JSON inválido.' }
  if (error instanceof z.ZodError) {
    return { statusCode: 400, error: 'Dados inválidos.', details: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })) }
  }
  if (fastifyError?.statusCode === 403) return { statusCode: 403, error: 'Feature unavailable.', code: 'FEATURE_NOT_AVAILABLE' }
  if (fastifyError?.statusCode === 409) return { statusCode: 409, error: 'Conflito entre alterações da comanda.', code: 'SYNC_CONFLICT' }
  if (fastifyError?.code && PRISMA_CONFLICT_CODES.has(fastifyError.code)) {
    return { statusCode: 409, error: 'Conflito entre alterações da comanda.', code: 'SYNC_CONFLICT' }
  }
  if (fastifyError?.name === 'PrismaClientValidationError') return { statusCode: 400, error: 'Dados inválidos.' }
  return { statusCode: 500, error: 'Erro interno temporário.' }
}
