import { z } from 'zod'
import type { FactKind, Outcome } from './types.ts'

type Records = Outcome['records']

const KINDS = [
  'issue', 'project', 'update', 'document', 'comment', 'run', 'requirement', 'blueprint', 'work_order', 'attempt', 'test_case', 'test_run', 'feedback', 'theme', 'suggestion',
  'thread', 'chat', 'notice', 'review', 'initiative', 'draft', 'library_item', 'bin_entry', 'personal_list',
] as const

const id = z.string().regex(/^(?!\s)\P{Cc}{1,128}$/u).refine(text => text.isWellFormed())
const revision = z.int().nonnegative().nullable()
const records = z.array(z.strictObject({ kind: z.enum(KINDS), id, before: revision, after: revision }))

const factOf = (kind: FactKind) => (kind === 'id' ? id : kind === 'number' ? z.number() : kind === 'boolean' ? z.boolean() : z.enum(kind))

export function joined(earlier: Records, later: Records): Records {
  const all = new Map(earlier.map(record => [`${record.kind} ${record.id}`, record]))
  for (const record of later) {
    const key = `${record.kind} ${record.id}`
    all.set(key, { ...record, before: (all.get(key) ?? record).before })
  }
  return [...all.values()]
}

export function checked(outcome: Outcome, facts: Readonly<Record<string, FactKind>> = {}): Outcome {
  const { data, error } = z.strictObject({ records, facts: z.strictObject(Object.fromEntries(Object.entries(facts).map(([name, kind]) => [name, factOf(kind).optional()]))) }).safeParse(outcome)
  if (!data) throw new Error(`An outcome may hold known kinds, ids, revisions and the facts that its tool declares, and nothing else (${error.issues.map(({ code }) => code).join(', ')}).`)
  return data as Outcome
}
