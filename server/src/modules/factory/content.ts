import type { MiddlewareHandler } from 'hono'
import { z } from 'zod'
import type { Block, Criterion, PriorityId } from '../../../../shared/index.ts'
import { takesUpTo, type Env } from '../../platform/index.ts'

const MAX_BODY_BYTES = 400_000
const MAX_RECORD_REQUEST = 2_000_000

export const oneRecord: MiddlewareHandler<Env> = takesUpTo(MAX_RECORD_REQUEST, 'This is too large to save. Split it in two.')

const SEEN = /[^\p{White_Space}\p{Cc}\p{Default_Ignorable_Code_Point}]/u
const NO_TITLE = 'Give it a title.'

const blocks = z
  .array(z.looseObject({ id: z.string().min(1).max(128), type: z.string().min(1).max(32) }))
  .max(5000)
  .refine(value => Buffer.byteLength(JSON.stringify(value)) <= MAX_BODY_BYTES, 'The text is too long. Split it in two.')

export const recordId: z.ZodType<string> = z.string().regex(/^(?!\s)[^\p{Cc}\p{Cs}]{1,128}$/u)
export const requestId: z.ZodType<string> = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,100}$/)
export const versionInput: z.ZodType<number> = z.number().int().positive().max(2_147_483_647)
export const title: z.ZodType<string, string> = z.string().trim().min(1, { error: NO_TITLE, abort: true }).max(300).refine(text => SEEN.test(text), NO_TITLE)
export const longText: z.ZodType<string> = z.string().max(20_000)
export const body: z.ZodType<Block[]> = blocks.transform(value => value as unknown as Block[])
export const criteria: z.ZodType<Criterion[]> = z
  .array(z.object({ id: z.string().min(1).max(64), text: z.string().trim().max(2000) }))
  .max(100)
  .transform(list => list.filter(item => item.text))
  .refine(list => new Set(list.map(item => item.id)).size === list.length, 'Two criteria have the same id.')
export const labels: z.ZodType<string[]> = z.array(z.string().trim().min(1).max(80)).max(50).transform(list => [...new Set(list)])
export const links: z.ZodType<string[]> = z.array(recordId).max(200).transform(list => [...new Set(list)])
export const place = { parent: recordId.nullish(), order: z.number().finite().optional() }
export const priority: z.ZodType<PriorityId> = z.enum(['none', 'urgent', 'high', 'medium', 'low'])
