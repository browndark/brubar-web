import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { classifyServerError } from './sync-errors.ts'

describe('classifyServerError', () => {
  it('maps deterministic database conflicts to 409, not 500', () => {
    for (const code of ['P2002', 'P2003', 'P2025']) {
      expect(classifyServerError(Object.assign(new Error('db'), { code }))).toMatchObject({ statusCode: 409, code: 'SYNC_CONFLICT' })
    }
  })

  it('maps validation failures to 400', () => {
    const zodError = z.object({ totalCents: z.number().int() }).safeParse({ totalCents: 10.5 })
    expect(zodError.success).toBe(false)
    if (!zodError.success) expect(classifyServerError(zodError.error)).toMatchObject({ statusCode: 400 })
    expect(classifyServerError(Object.assign(new Error('bad'), { name: 'PrismaClientValidationError' }))).toMatchObject({ statusCode: 400 })
    expect(classifyServerError(Object.assign(new Error('bad json'), { code: 'FST_ERR_CTP_INVALID_JSON_BODY' }))).toMatchObject({ statusCode: 400 })
  })

  it('keeps feature/conflict status codes and unknown errors as 500', () => {
    expect(classifyServerError(Object.assign(new Error('no'), { statusCode: 403 }))).toMatchObject({ statusCode: 403 })
    expect(classifyServerError(Object.assign(new Error('no'), { statusCode: 409 }))).toMatchObject({ statusCode: 409 })
    expect(classifyServerError(new Error('boom'))).toMatchObject({ statusCode: 500 })
  })
})
