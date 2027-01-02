import type { Mutation, Origin, Outcome, Policy, RefusalReason } from './index.ts'
import { LIMITS } from './limits.ts'

const MUTATION_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const ORIGIN = /^(browser|server:[a-z][a-z0-9_-]{0,63})$/

export class WorkspaceError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'WorkspaceError'
    this.code = code
  }
}

const REFUSALS: Record<RefusalReason, string> = {
  forbidden: 'You can’t make this change.',
  identifier_taken: 'This identifier is taken. Choose another.',
  invalid_mutation: 'The change is not a put, patch or delete with an object for its data.',
  invalid_collection: 'The collection name is not allowed.',
  invalid_id: 'The record id is not allowed.',
  too_deep: `A record's data may be nested at most ${LIMITS.recordLevels} levels deep.`,
  too_large: `A record's data may be at most ${LIMITS.recordBytes} bytes.`,
  not_found: 'No record has this id.',
  deleted: 'This record was deleted.',
  server_owned: 'Only the server may change this record or field.',
  taken_out: 'The list names someone who is no longer in it.',
  switched_off: 'This feature is turned off in Settings, so nothing in it can change.',
  agent_not_open: 'This agent isn’t open to you yet. Choose another agent.',
  order_refused: 'This order of accounts can’t be used. Load the page again, then try again.',
}

export function refused(reason: RefusalReason, message = REFUSALS[reason]): Outcome {
  return { status: 'refused', reason, message }
}

export function checkBatch(origin: Origin, mutations: readonly Mutation[], rules: ReadonlyMap<string, Policy>, writer: string | null): void {
  if (typeof origin !== 'string' || !ORIGIN.test(origin)) throw new WorkspaceError('invalid_origin', 'The origin must be browser or server:<module>.')
  if (!Array.isArray(mutations)) throw new WorkspaceError('invalid_mutations', 'Send a list of mutations.')
  if (mutations.length > LIMITS.mutationsPerBatch) {
    throw new WorkspaceError('too_many_mutations', `Send at most ${LIMITS.mutationsPerBatch} mutations at once.`)
  }
  for (const m of mutations) {
    if (typeof m?.mutationId !== 'string' || !MUTATION_ID.test(m.mutationId)) {
      throw new WorkspaceError('invalid_mutation_id', 'Every mutation needs a mutationId of letters, digits and _.:- up to 128 characters.')
    }
  }
  if (origin === 'browser') return
  const module = origin.slice('server:'.length)
  for (const m of mutations) {
    if (!m.mutationId.startsWith(`${module}:`)) {
      throw new WorkspaceError('invalid_mutation_id', `A mutation from ${origin} needs a mutationId that starts with ${module}:, so keys of different modules never collide.`)
    }
    const owner = typeof m.collection === 'string' ? rules.get(m.collection)?.owner : undefined
    if ((writer ?? module) !== owner) {
      throw new WorkspaceError('not_owner', owner
        ? `${module} may not write ${m.collection}, which ${owner} owns; call ${owner}'s functions instead.`
        : `No module owns ${String(m.collection)}; its owner claims it with workspace.policy before the server writes it.`)
    }
  }
}
