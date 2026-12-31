import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { parseId, ToolRefused, type Tx } from '../../../platform/index.ts'
import type { Answer } from '../answers.ts'
import { NAMES, PLACES } from '../kinds/factory.ts'
import { factLine, lineOf, OUTSIDE, shownFact, type Fact } from '../kinds/facts.ts'
import { ONLY_NAMED } from '../kinds/runs.ts'
import { MISSING, type Scope } from '../scope.ts'
import type { Call, Find, ReadTool, RecordKind, ToolParts } from '../types.ts'

const WAIT_MS = 45_000
const ANSWER_MS = 55_000
const LOOK_MS = 8_000
const REST_MS = 500
const MOST_NEEDS = 20
const FOR_ANSWER = { own: 'Waiting for an answer' }
const FOR_COMPUTER = { own: 'Waiting for a computer' }
const AHEAD = / (?:This is next|1 job is ahead|\d+ jobs are ahead)\.$/
const ALL_NEEDS: Find = { kind: 'waiting', words: '', status: null, project: null, assignee: null, changedSince: null, archived: false }

type Mark = readonly (string | number | boolean | null)[]
type Seen = { mark: Mark; text: string; data: Readonly<Record<string, unknown>> }
type State = { kind: string; id: string; after?: string | undefined; status: string; rev: number | null; waits: Fact; next: readonly string[]; mark: Mark }
type Going = { id: string; state: string; moving?: { next?: string } | null }
type Queued = { state: string; queuedReason: string | null; queuedCause: string | null }
type Look = { tx: Tx; scope: Scope; actor: Call['actor'] }
type Built = 'work_order' | 'attempt' | 'delivery'

const BUILT: readonly Built[] = ['delivery', 'attempt', 'work_order']

const digest = (mark: Mark): string => createHash('sha256').update(JSON.stringify(mark)).digest('base64url').slice(0, 22)

const waitsOf = (run: Queued | null, { grant }: Scope): Fact => {
  if (run?.state === 'waiting_input') return FOR_ANSWER
  if (run?.state !== 'queued') return null
  return (grant.projects === 'all' ? run.queuedReason : run.queuedReason?.replace(AHEAD, '')) || FOR_COMPUTER
}

function goesOnAs(first: Going, runs: readonly Going[]): string[] {
  const ids: string[] = []
  let last = first
  for (const run of runs.slice(runs.findIndex(({ id }) => id === first.id) + 1)) {
    if (last.moving?.next ? last.moving.next !== run.id : last.state !== 'waiting_input') continue
    ids.push(run.id)
    last = run
  }
  return ids
}

const seenOf = ({ kind, id, after, status, rev, waits, next, mark }: State): Seen => ({
  mark,
  text: [
    after && `${after} went on as ${id}.`,
    lineOf(kind, { id }, status, rev === null ? null : { own: `revision ${rev}` }),
    waits && factLine('waits', waits),
    `Read next: ${next.join(', ')}`,
  ].filter(Boolean).join('\n'),
  data: { kind, id, ...(after && { after }), status, rev, ...(waits && { waits: shownFact(waits) }), next },
})

type WaitParts = Pick<ToolParts, 'platform' | 'records' | 'runs' | 'factory' | 'kinds'>

function looksWith({ platform: { db }, records, runs, factory: { read: reads } }: WaitParts, find: NonNullable<RecordKind['find']>) {
  const inTx = <T>(call: Call, work: (look: Look) => Promise<T>): Promise<T> =>
    db.tx(async tx => work({ tx, scope: await call.scopeIn(tx), actor: call.actor }), { endsAt: performance.now() + LOOK_MS })

  async function runState({ tx, scope, actor: { workspace } }: Look, asked: string): Promise<State | null> {
    if (await runs.search.onlyNamed(tx, workspace)) throw new ToolRefused(ONLY_NAMED)
    const openOf = (ids: readonly string[]) => scope.keep(ids, id => ({ runs: [id] }))
    const chatOf = async (id: string) => (await records.get(workspace, 'agentSessions', id, { tx }))?.data?.runs ?? []
    const askedRun = parseId('run', asked)
    const first = askedRun && (await openOf([askedRun])).length ? await runs.get(workspace, askedRun, { tx }) : null
    if (askedRun && !first) return null
    const later = first ? goesOnAs(first, await chatOf(first.sessionId)) : (await chatOf(asked)).map(({ id }) => id)
    const last = parseId('run', (await openOf(later)).at(-1) ?? '')
    const run = last ? await runs.get(workspace, last, { tx }) : first
    return run && {
      kind: 'run', id: run.id, after: first && first.id !== run.id ? first.id : undefined, status: run.state, rev: null, waits: waitsOf(run, scope), next: [run.id],
      mark: ['run', run.id, run.state, run.queuedCause],
    }
  }

  const newestOf = async ({ tx, actor }: Look, order: string, field: 'latestAttempt' | 'latestDelivery'): Promise<string | null> =>
    (await records.list(actor.workspace, 'workOrders', { tx, ids: [order], fields: [field] }))[0]?.data?.[field] ?? null

  const isOpen = async ({ scope }: Look, kind: Built, id: string): Promise<boolean> => (await scope.keep([id], one => ({ [PLACES[kind]]: [one] }))).length > 0

  async function newer<T>(look: Look, kind: Built, id: string, newest: string | null, read: (id: string) => Promise<T | null>): Promise<T | null> {
    return newest && newest !== id && (await isOpen(look, kind, newest)) ? read(newest) : null
  }

  const states: Record<Built, (look: Look, id: string) => Promise<State | null>> = {
    async work_order(look, id) {
      const { tx, actor, scope } = look
      const found = await reads.workOrder(tx, actor, id, async orders => new Set(await scope.keep(orders, one => ({ workOrders: [one] }))))
      if (!found) return null
      const { order, rev, cannotStart, inLine } = found
      const { stage, latestAttempt, latestDelivery, line } = order
      const run = latestAttempt && ['queued', 'running', 'needs_input'].includes(stage) ? await runs.buildOf(tx, actor.workspace, { order: id, attempt: order.attempts }) : null
      const delivery = latestDelivery ? (await records.get(actor.workspace, 'workDeliveries', latestDelivery, { tx }))?.rev ?? null : null
      const start = line ? inLine : stage === 'ready' ? cannotStart : null
      const waits = stage === 'needs_input' ? FOR_ANSWER : stage === 'queued' ? waitsOf({ queuedReason: null, queuedCause: null, ...run, state: 'queued' }, scope) : start && (line?.why.kind === 'refused' ? start : { own: start })
      return {
        kind: 'work_order', id, status: stage, rev, waits, next: [id, ...(latestAttempt ? [latestAttempt] : []), ...(latestDelivery ? [latestDelivery] : [])],
        mark: ['work_order', id, rev, delivery, run?.id ?? null, run?.queuedCause ?? null, cannotStart === null],
      }
    },

    async attempt(look, asked) {
      const { tx, actor, scope } = look
      const read = (id: string) => reads.attempt(tx, actor, id)
      const first = await read(asked)
      if (!first) return null
      const { attempt, rev } = await newer(look, 'attempt', asked, await newestOf(look, first.attempt.order, 'latestAttempt'), read) ?? first
      const { id, state } = attempt
      const run = state === 'queued' ? await runs.buildOf(tx, actor.workspace, { order: attempt.order, attempt: attempt.n }) : null
      return {
        kind: 'attempt', id, after: id === asked ? undefined : asked, status: state, rev, next: [id],
        waits: waitsOf({ queuedReason: null, queuedCause: null, ...run, state }, scope), mark: ['attempt', id, rev, run?.queuedCause ?? null],
      }
    },

    async delivery(look, asked) {
      const { tx, actor, scope } = look
      const read = (id: string) => reads.delivery(tx, actor, id)
      const first = await read(asked)
      if (!first) return null
      const { delivery, rev } = await newer(look, 'delivery', asked, await newestOf(look, first.delivery.order, 'latestDelivery'), read) ?? first
      const { id, state } = delivery
      const runId = state === 'queued' ? parseId('run', delivery.run) : null
      const run = runId ? await runs.get(actor.workspace, runId, { tx }) : null
      return {
        kind: 'delivery', id, after: id === asked ? undefined : asked, status: state, rev, next: [id],
        waits: waitsOf({ queuedReason: null, queuedCause: null, ...run, state }, scope), mark: ['delivery', id, rev, run?.queuedCause ?? null],
      }
    },
  }

  async function needsNow(call: Call): Promise<Seen> {
    const look = await find(ALL_NEEDS, call.actor)
    const open = (await inTx(call, ({ scope, tx }) => look(scope, tx))).filter(({ status }) => status !== 'working')
    const shown = open.slice(0, MOST_NEEDS)
    return {
      mark: ['waiting', ...open.map(({ id }) => id).toSorted()],
      text: [`${open.length} ${open.length === 1 ? 'thing needs' : 'things need'} the person.`, ...shown.map(({ id, status, facts = {} }) => [lineOf('waiting', { id }, status), ...Object.entries(facts).map(([name, fact]) => factLine(name, fact))].join(' | '))].join('\n'),
      data: { kind: 'waiting', total: open.length, items: shown.map(({ id, status, facts = {} }) => ({ ...Object.fromEntries(Object.entries(facts).map(([name, fact]) => [name, shownFact(fact)])), id, status })) },
    }
  }

  return async (asked: string | undefined, call: Call): Promise<Seen> => {
    if (asked === undefined) return needsNow(call)
    const kind = BUILT.find(one => NAMES[one].test(asked))
    const { workspace, person } = call.actor
    const state = await inTx(call, async look => {
      if (!kind) return runState(look, asked)
      const id = workspace === person ? await reads.idOf(look.tx, look.actor, kind, asked) : null
      return id && (await isOpen(look, kind, id)) ? states[kind](look, id) : null
    })
    if (!state) throw new ToolRefused(MISSING)
    return seenOf(state)
  }
}

export function waitTools(parts: WaitParts): readonly ReadTool[] {
  const find = parts.kinds.find(({ kind }) => kind === 'waiting')?.find
  if (!find) return []
  const lookAt = looksWith(parts, find)

  const input = {
    id: z.string().min(1).max(200).optional().describe('Of a run, chat, work order, attempt or delivery. Leave it out for anything that needs the person.'),
    cursor: z.string().max(400).optional().describe('From the answer before.'),
  }
  const wait: ReadTool<typeof input> = {
    name: 'wait', title: 'Wait for a change', app: 'office', level: 'read', writes: false, waits: { answerMs: ANSWER_MS }, input,
    words: `Wait up to 45 seconds until something changes. The first call answers at once: how it stands now, what it waits for, and a cursor. Give the cursor back to wait for the next change, and go on with each new cursor. After an answer to a question, a move or a next attempt it follows the work and names the new id. ${OUTSIDE}`,
    async use({ id }, call) {
      const { signal, cursor } = call
      const given = cursor.given()?.[0]
      const answerOf = ({ mark, text, data }: Seen): Answer => {
        const now = digest(mark)
        const changed = given === undefined ? null : now !== given
        const next = cursor.next([now])
        const lead = changed === null ? 'How it stands now:' : changed ? 'Changed:' : 'Nothing changed. Wait again with the new cursor.'
        return { text: [lead, text, `Cursor: ${next}`].join('\n'), data: { ...data, ...(changed !== null && { changed }), cursor: next } }
      }
      if (given === undefined) return answerOf(await lookAt(id, call))
      const late = new AbortController()
      const timer = setTimeout(() => late.abort(), WAIT_MS)
      let changed = new AbortController()
      try {
        const free = await parts.records.subscribe(call.actor.workspace, () => changed.abort())
        try {
          for (;;) {
            signal.throwIfAborted()
            changed = new AbortController()
            const rested = sleep(REST_MS)
            const isLast = late.signal.aborted
            const seen = await lookAt(id, call)
            const held = Promise.withResolvers<void>()
            if (!isLast && digest(seen.mark) === given) void parts.platform.db.tx(async tx => { await tx.query('select 1'); await held.promise }).catch(() => {})
            if (isLast || digest(seen.mark) !== given) return answerOf(seen)
            const woken = AbortSignal.any([signal, late.signal, changed.signal])
            if (!woken.aborted) await once(woken, 'abort').finally(() => held.resolve())
            await rested
          }
        } finally {
          free()
        }
      } finally {
        clearTimeout(timer)
      }
    },
  }
  return [wait]
}
