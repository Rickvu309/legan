import { z } from 'zod'
import type { FactKind, Outcome } from './types.ts'

const KINDS = ['issue', 'project', 'document', 'comment', 'run', 'requirement', 'blueprint', 'work_order', 'test_case', 'test_run', 'feedback', 'theme'] as const

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,500}$/)
const revision = z.int().nonnegative().nullable()
const records = z.array(z.strictObject({ kind: z.enum(KINDS), id, before: revision, after: revision }))

const factOf = (kind: FactKind) => (kind === 'id' ? id : kind === 'number' ? z.number() : kind === 'boolean' ? z.boolean() : z.enum(kind))

export function checked(outcome: Outcome, facts: Readonly<Record<string, FactKind>> = {}): Outcome {
  const { data, error } = z.strictObject({ records, facts: z.strictObject(Object.fromEntries(Object.entries(facts).map(([name, kind]) => [name, factOf(kind).optional()]))) }).safeParse(outcome)
  if (!data) throw new Error(`An outcome may hold known kinds, ids, revisions and the facts that its tool declares, and nothing else (${error.issues.map(({ code }) => code).join(', ')}).`)
  return data as Outcome
}
