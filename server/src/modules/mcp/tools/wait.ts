import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import type { RunMove, WaitingItem } from '../../../../../shared/index.ts'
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
const NEEDS = 'waiting'
const FOR_ANSWER = { own: 'Waiting for an answer' }
const FOR_COMPUTER = { own: 'Waiting for a computer' }
const AHEAD = / (?:This is next|1 job is ahead|\d+ jobs are ahead)\.$/
const ALL_NEEDS: Find = { kind: 'waiting', words: '', status: null, project: null, assignee: null, changedSince: null, archived: false }

type Seen = { mark: unknown; text: string; data: Readonly<Record<string, unknown>>; goesOnAs?: string | undefined }
type State = { kind: string; id: string; after?: string | undefined; status: string; rev: number | null; deliveryRev?: number | null; facts: Readonly<Record<string, Fact>>; next: readonly string[]; isChat?: boolean }
type Going = { id: string; state: string; moving?: { next?: string } | null }
type Moved = { moving?: RunMove | null | undefined }
type Queued = { state: string; queuedReason: string | null }
type Look = { tx: Tx; scope: Scope; actor: Call['actor'] }
type Built = 'work_order' | 'attempt' | 'delivery'

const BUILT: readonly Built[] = ['delivery', 'attempt', 'work_order']

const digest = (value: unknown, length = 22): string => createHash('sha256').update(JSON.stringify(value)).digest('base64url').slice(0, length)
const nameOf = (id: string): string => digest(id, 11)

const waitsOf = (run: Queued | null, { grant }: Scope): Fact => {
  if (run?.state === 'waiting_input') return FOR_ANSWER
  if (run?.state !== 'queued') return null
  return (grant.projects === 'all' ? run.queuedReason : run.queuedReason?.replace(AHEAD, '')) || FOR_COMPUTER
}

function moveOf(moved: Moved | null, work: 'work' | 'build'): string | null {
  const { state, waits, computer, text } = moved?.moving ?? {}
  if (state === 'stopping' || state === 'starting') return waits ? `Waiting to move to ${computer}. ${waits.text}` : `Moving to ${computer}.`
  return state === 'refused' ? [`This didn’t move to ${computer}, and the ${work} has stopped.`, text].filter(Boolean).join(' ') : null
}

const countOf = (items: readonly unknown[]): string => (items.length === 1 ? 'A message waits' : `${items.length} messages wait`)

function messagesIn(line: readonly WaitingItem[], isOwn: boolean): string | null {
  if (!isOwn) return `${countOf(line)}.`
  const [refused, paused, waiting] = (['refused', 'paused', 'waiting'] as const).map(state => line.filter(one => one.state === state)) as [WaitingItem[], WaitingItem[], WaitingItem[]]
  const isBehind = line.slice(0, line.findIndex(({ state }) => state === 'paused')).some(({ state }) => state === 'refused')
  return [
    ...new Set(refused.map(({ says }) => `A message wasn’t sent. ${says || 'Legan couldn’t start it.'}`)),
    ...(paused.length ? [`${countOf(paused)}, because ${isBehind ? `a message before ${paused.length === 1 ? 'it' : 'them'} wasn’t sent` : 'you stopped Legan'}.`] : []),
    ...(waiting.length ? [`${countOf(waiting)}.`] : []),
  ].join(' ')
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

function seenOf({ kind, id, after, status, rev, deliveryRev, facts, next, isChat }: State): Seen {
  const told = Object.entries(facts).filter(([, fact]) => fact)
  return {
    mark: [kind, id, status, rev, deliveryRev, told.map(([name, fact]) => [name, typeof fact === 'string' ? fact.replace(AHEAD, '') : fact])],
    text: [
      after && `${after} went on as ${id}.`,
      lineOf(kind, { id }, status, rev === null ? null : { own: `revision ${rev}` }),
      ...told.map(([name, fact]) => factLine(name, fact)),
      `Read next: ${next.join(', ')}`,
    ].filter(Boolean).join('\n'),
    data: { kind, id, ...(after && { after }), status, rev, ...Object.fromEntries(told.map(([name, fact]) => [name, shownFact(fact)])), next },
    goesOnAs: isChat ? undefined : id,
  }
}

type WaitParts = Pick<ToolParts, 'platform' | 'records' | 'runs' | 'factory' | 'kinds'>

function looksWith({ platform: { db }, records, runs, factory: { read: reads } }: WaitParts, find: NonNullable<RecordKind['find']>) {
  const inTx = <T>(call: Call, work: (look: Look) => Promise<T>): Promise<T> =>
    db.tx(async tx => work({ tx, scope: await call.scopeIn(tx), actor: call.actor }), { endsAt: performance.now() + LOOK_MS })

  async function runState({ tx, scope, actor: { workspace, person } }: Look, asked: string): Promise<State | null> {
    if (await runs.search.onlyNamed(tx, workspace)) throw new ToolRefused(ONLY_NAMED)
    const openOf = (ids: readonly string[]) => scope.keep(ids, id => ({ runs: [id] }))
    const chatOf = async (id: string) => (await records.get(workspace, 'agentSessions', id, { tx }))?.data
    const askedRun = parseId('run', asked)
    const first = askedRun && (await openOf([askedRun])).length ? await runs.get(workspace, askedRun, { tx }) : null
    if (askedRun && !first) return null
    const chat = await chatOf(first?.sessionId ?? asked)
    const later = first ? goesOnAs(first, chat?.runs ?? []) : (chat?.runs ?? []).map(({ id }) => id)
    const last = parseId('run', (await openOf(later)).at(-1) ?? '')
    const run = last ? await runs.get(workspace, last, { tx }) : first
    if (!run) return null
    const line = first ? [] : chat?.line ?? []
    const isOwn = line.length > 0 && (await runs.askedBy(tx, workspace, run.id))?.person === person
    return {
      kind: 'run', id: run.id, after: first && first.id !== run.id ? first.id : undefined, rev: null, next: [run.id], isChat: !first,
      status: run.moving?.state === 'starting' ? 'stopping' : run.state,
      facts: { waits: waitsOf(run, scope), move: moveOf(run, 'work'), messages: line.length ? messagesIn(line, isOwn) : null },
    }
  }

  const newestOf = async ({ tx, actor }: Look, order: string, field: 'latestAttempt' | 'latestDelivery'): Promise<string | null> =>
    (await records.list(actor.workspace, 'workOrders', { tx, ids: [order], fields: [field] }))[0]?.data?.[field] ?? null

  const isOpen = async ({ scope }: Look, kind: Built, id: string): Promise<boolean> => (await scope.keep([id], one => ({ [PLACES[kind]]: [one] }))).length > 0

  const states: Record<Built, (look: Look, id: string) => Promise<State | null>> = {
    async work_order(look, id) {
      const { tx, actor, scope } = look
      const found = await reads.workOrder(tx, actor, id, async orders => new Set(await scope.keep(orders, one => ({ workOrders: [one] }))))
      if (!found) return null
      const { order, rev, cannotStart, inLine } = found
      const { stage, latestAttempt, latestDelivery, line } = order
      const run = latestAttempt ? await runs.buildOf(tx, actor.workspace, { order: id, attempt: order.attempts }) : null
      const deliveryRev = latestDelivery ? (await records.get(actor.workspace, 'workDeliveries', latestDelivery, { tx }))?.rev ?? null : null
      const start = line ? inLine : stage === 'ready' ? cannotStart : null
      const waits = stage === 'needs_input' ? FOR_ANSWER : stage === 'queued' ? waitsOf({ queuedReason: null, ...run, state: 'queued' }, scope) : start && (line?.why.kind === 'refused' ? start : { own: start })
      return {
        kind: 'work_order', id, status: stage, rev, deliveryRev, facts: { waits, move: moveOf(run, 'build') }, next: [id, ...(latestAttempt ? [latestAttempt] : []), ...(latestDelivery ? [latestDelivery] : [])],
      }
    },

    async attempt(look, asked) {
      const { tx, actor, scope } = look
      const read = (id: string) => reads.attempt(tx, actor, id)
      const first = await read(asked)
      if (!first) return null
      const { attempt, rev } = await read(await newestOf(look, first.attempt.order, 'latestAttempt') ?? asked) ?? first
      const { id, state } = attempt
      const run = state === 'queued' ? await runs.buildOf(tx, actor.workspace, { order: attempt.order, attempt: attempt.n }) : null
      return {
        kind: 'attempt', id, after: id === asked ? undefined : asked, status: state, rev, next: [id],
        facts: { waits: waitsOf({ queuedReason: null, ...run, state }, scope), move: moveOf(attempt, 'build') },
      }
    },

    async delivery(look, asked) {
      const { tx, actor, scope } = look
      const read = (id: string) => reads.delivery(tx, actor, id)
      const first = await read(asked)
      if (!first) return null
      const { delivery, rev } = await read(await newestOf(look, first.delivery.order, 'latestDelivery') ?? asked) ?? first
      const { id, state } = delivery
      const runId = state === 'queued' ? parseId('run', delivery.run) : null
      const run = runId ? await runs.get(actor.workspace, runId, { tx }) : null
      return {
        kind: 'delivery', id, after: id === asked ? undefined : asked, status: state, rev, next: [id],
        facts: { waits: waitsOf({ queuedReason: null, ...run, state }, scope) },
      }
    },
  }

  async function needsNow(call: Call): Promise<Seen> {
    const look = await find(ALL_NEEDS, call.actor)
    const open = (await inTx(call, ({ scope, tx }) => look(scope, tx))).filter(({ status }) => status !== 'working')
    const shown = open.slice(0, MOST_NEEDS)
    return {
      mark: open.map(({ id, status, changedAt, facts }) => JSON.stringify([id, status, changedAt, facts])).toSorted(),
      text: [`${open.length} ${open.length === 1 ? 'thing needs' : 'things need'} the person.`, ...shown.map(({ id, status, facts = {} }) => [lineOf('waiting', { id }, status), ...Object.entries(facts).map(([name, fact]) => factLine(name, fact))].join(' | ')), ...(open.length > MOST_NEEDS ? [`Only ${MOST_NEEDS} of them are listed here. To see all, use find with the kind waiting.`] : [])].join('\n'),
      data: { kind: 'waiting', total: open.length, ...(open.length > MOST_NEEDS && { cut: true }), items: shown.map(({ id, status, facts = {} }) => ({ ...Object.fromEntries(Object.entries(facts).map(([name, fact]) => [name, shownFact(fact)])), id, status })) },
    }
  }

  return async (asked: string | undefined, call: Call): Promise<Seen> => {
    if (asked === undefined) return needsNow(call)
    const kind = BUILT.find(one => NAMES[one].test(asked))
    const { workspace, person } = call.actor
    const state = await inTx(call, async look => {
      if (!kind) return runState(look, asked)
      const id = await reads.idOf(look.tx, look.actor, kind, asked).catch((e: unknown) => { throw new ToolRefused(`PROBE idOf ${String(e)}`) })
      if (workspace !== person) {
        const open = id ? await isOpen(look, kind, id) : null
        const projects = await look.scope.keep(['launch'], one => ({ projects: [one] }))
        const state = id ? await states[kind](look, id).then(x => JSON.stringify(x), e => String(e)) : null
        throw new ToolRefused(`PROBE ${asked} id=${id} open=${open} projects=${projects.join()} state=${state}`)
      }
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
      const asked = id ?? NEEDS
      const [before, ...names] = cursor.given() ?? []
      const given = names.includes(nameOf(asked)) ? before : undefined
      const answerOf = ({ mark, text, data, goesOnAs: later = asked }: Seen): Answer => {
        const now = digest(mark)
        const changed = given === undefined ? null : now !== given
        const next = cursor.next([now, ...new Set([asked, later].map(nameOf))])
        const lead = changed === null ? `${before === undefined ? '' : 'This cursor was for something else. '}How it stands now:` : changed ? 'Changed:' : 'Nothing changed. Wait again with the new cursor.'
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
            if (isLast || digest(seen.mark) !== given) return answerOf(seen)
            const woken = AbortSignal.any([signal, late.signal, changed.signal])
            if (!woken.aborted) await once(woken, 'abort')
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
