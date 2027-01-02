import type { AccountId, Platform, Queryable, RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import { decide } from './decide.ts'
import type { Progress, WaitingMessage } from './fromRuns.ts'
import type { AskRow, GoesOnRow, Store } from './store.ts'
import { toldOf, type ToldRow } from './told.ts'
import type { Seen } from './wake.ts'

type About = { accountId: AccountId; asked: string; own: ReadonlySet<RunId>; turns: ReadonlySet<RunId> }
export type Ends = { waits: boolean; askedIn: RunId[]; isLeft: boolean }
export type Follow = (q: Queryable, about: About, tx?: Tx) => Promise<Ends | null>
type Read = (q: Queryable, chat: { accountId: AccountId; main: string }, options: { tx?: Tx; worksOf: ReadonlySet<RunId> }) => Promise<Seen | null>
type Started = { line: WaitingMessage & { run: RunId }; endedRun: RunId | null }
export type Options = { told?: readonly ToldRow[]; anew?: ReadonlySet<string>; isShown?: boolean; tx?: Tx }
type Deps = { store: Pick<Store, 'begun' | 'goesOnIn'>; runs: Pick<RunsHandle, 'chats' | 'line'>; follow: Follow }
export type WorkEnd = { last: Progress; isCut: boolean; isWaiting: boolean; own: readonly RunId[]; note: string | null; earlier: Progress[] }

const ENDED: ReadonlySet<string> = new Set(['done', 'failed', 'stopped'])
const LEFT = {
  person: 'The person wrote in that chat meanwhile, so the rest may be in its answer to them. Read it with read_chat.',
  agent: 'That chat did other work meanwhile, so the rest may be in its answer there. Read it with read_chat.',
  nobody: 'Legan couldn’t start the next turn of that chat, so this may not be all of it. Read it with read_chat.',
}

export const isEnd = (what: string): boolean => ENDED.has(what)
const isGoing = ({ goesOn, state }: Progress): boolean => goesOn && state !== 'waiting_input'
export function joined(more: readonly Progress[], turns: readonly Progress[]): Progress[] {
  const all = new Map([...turns, ...more].map(turn => [turn.runId, turn]))
  return [...Map.groupBy(all.values(), ({ sessionId }) => sessionId).values()].flatMap(its => its.toSorted((a, b) => a.n - b.n))
}

function ownTurns(turns: readonly Progress[], first: ReadonlySet<RunId>, goesOn: readonly GoesOnRow[]): Progress[] {
  const from = new Map(goesOn.map(row => [row.run, row.from]))
  const own: Progress[] = []
  const isOwn = (run: string | null) => own.some(({ runId }) => runId === run)
  for (const [i, turn] of turns.entries()) {
    const before = turns[i - 1]
    if (first.has(turn.runId) || isOwn(turn.repeats) || (before?.state === 'waiting_input' && own.at(-1) === before) || (turn.writtenBy?.by === 'legan' && from.get(turn.runId)?.some(isOwn))) own.push(turn)
  }
  return own
}

export function createFollow({ clock, runs, read }: { clock: Platform['clock']; runs: { chats: Pick<RunsHandle['chats'], 'following'> }; read: Read }): Follow {
  return async (q, { accountId, asked, own, turns }, tx) => {
    const seen = await read(q, { accountId, main: asked }, { ...(tx && { tx }), worksOf: own })
    if (!seen) return null
    const isOf = (run: RunId) => !!seen.from.get(run)?.some(from => own.has(from))
    const unknown = [...new Set(seen.told.flatMap(({ run, toldIn }) => (toldIn && isOf(run) && !turns.has(toldIn) ? [toldIn] : [])))]
    const isNext = unknown.length > 0 && (await runs.chats.following(q, accountId, unknown)).some(isGoing)
    const { canWake, open } = decide(seen.main, seen.subs.filter(({ run }) => isOf(run)), clock.now())
    return {
      waits: isNext || (canWake && open !== null && !(seen.isNotWoken && open !== 'goes_on')), isLeft: open !== null,
      askedIn: canWake ? seen.wants.flatMap(({ run }) => (own.has(run) ? [run] : [])) : [],
    }
  }
}

const withoutEnd = (turn: Progress): Progress => ({ ...turn, state: 'running', endedAt: null, text: null, error: null, reason: null, files: [] })

function withFiles(own: readonly Progress[], endedRun: RunId | null): Progress[] {
  let before: Progress[] = []
  return own.map(turn => {
    const all = [...before, turn]
    const files = new Map(all.flatMap(({ runId, files: made }) => made.map(file => [file.path, runId === turn.runId ? file : { ...file, broughtBy: runId }] as const)))
    before = turn.runId === endedRun ? [] : all
    return { ...turn, files: [...files.values()], isClean: all.every(({ isClean }) => isClean) }
  })
}

const firstOf = ({ line, endedRun }: Started): Set<RunId> => new Set([line.run, ...(endedRun ? [endedRun] : [])])
const isTurn = (run: string): boolean => !run.startsWith('wait_')

async function loadedFor(q: Queryable, { runs }: Pick<Deps, 'runs'>, accountId: AccountId, sessions: readonly string[], wanted: readonly RunId[]): Promise<Map<string, Progress[]>> {
  const turns = Map.groupBy(await runs.chats.progress(q, accountId, sessions), ({ sessionId }) => sessionId)
  await addTo(q, { runs }, accountId, turns, wanted)
  return turns
}

async function addTo(q: Queryable, { runs }: Pick<Deps, 'runs'>, accountId: AccountId, turns: Map<string, Progress[]>, wanted: readonly RunId[]): Promise<void> {
  const known = new Set([...turns.values()].flat().map(({ runId }) => runId))
  const missing = [...new Set(wanted)].filter(run => !known.has(run))
  const more = missing.length ? await runs.chats.following(q, accountId, missing) : []
  for (const [session, its] of Map.groupBy(more, ({ sessionId }) => sessionId)) turns.set(session, joined(its, turns.get(session) ?? []))
}

function reachedFrom(first: readonly RunId[], goesOn: readonly GoesOnRow[]): RunId[] {
  const reached = new Set(first)
  for (const { run, from } of goesOn) if (from.some(one => reached.has(one))) reached.add(run)
  return [...reached]
}

export async function endsOfWork(q: Queryable, { store, runs, follow }: Deps, accountId: AccountId, main: string, works: readonly { line: WaitingMessage; row: Pick<AskRow, 'endedRun'> }[], { told: known, anew = new Set(), isShown = false, tx }: Options = {}): Promise<Map<string, WorkEnd | 'told' | null>> {
  const ends = new Map<string, WorkEnd | 'told' | null>()
  const started = works.flatMap(({ line, row: { endedRun } }): Started[] => (line.state === 'started' && line.run ? [{ line: { ...line, run: line.run }, endedRun }] : []))
  if (!started.length) return ends
  const told = known ?? await toldOf(q, accountId, main)
  const wasTold = (run: string, which: (what: string) => boolean) => told.some(row => row.run === run && row.toldIn !== null && which(row.what))
  const hasEnd = (run: string) => wasTold(run, isEnd) || started.some(({ endedRun }) => endedRun === run)
  const isWhole = ({ endedRun }: Started) => !endedRun || anew.has(endedRun)
  const wantedOf = (one: Started) => (isWhole(one) ? [...firstOf(one)] : isShown && one.endedRun ? [one.endedRun] : [])
  const turns = await loadedFor(q, { runs }, accountId, started.map(({ line }) => line.session), started.flatMap(wantedOf).filter(isTurn))
  const turnsOf = ({ line }: Started) => turns.get(line.session) ?? []
  const isSettled = (one: Started) => !isWhole(one) && ownTurns(turnsOf(one), firstOf(one), []).at(-1)?.runId === one.endedRun
  const isPast = (one: Started) => !isWhole(one) && one.endedRun !== one.line.id && !turnsOf(one).some(({ runId }) => runId === one.endedRun)
  const open = started.filter(one => !isSettled(one) && !isPast(one))
  const goesOn = open.length ? await store.goesOnIn(q, accountId, open.map(({ line }) => line.session)) : []
  await addTo(q, { runs }, accountId, turns, open.flatMap(one => reachedFrom([...firstOf(one)], goesOn)).filter(isTurn))
  const ownOf = (one: Started) => ownTurns(turnsOf(one), firstOf(one), goesOn)
  const mayGoOn = open.filter(one => {
    const last = ownOf(one).at(-1)
    return !!last && !last.goesOn && one.endedRun !== last.runId && one.line.reason !== 'chat_deleted'
  })
  const begun = mayGoOn.length ? await store.begun(q, accountId, mayGoOn.map(({ line }) => line.session), mayGoOn.flatMap(one => ownOf(one).map(({ runId }) => runId))) : new Set<RunId>()
  const wrote = new Map<string, ReadonlySet<RunId>>()
  const isWriting = async ({ line: { session } }: Started, own: readonly Progress[]): Promise<boolean> => {
    if (own.some(({ runId }) => begun.has(runId))) return true
    if (!wrote.has(session)) wrote.set(session, new Set((await runs.line.of(q, accountId, session)).flatMap(({ writtenBy }) => writtenBy && 'run' in writtenBy ? writtenBy.run ?? [] : [])))
    return own.some(({ runId }) => wrote.get(session)!.has(runId))
  }
  for (const one of started) {
    const { line } = one
    if (isPast(one)) {
      ends.set(line.id, 'told')
      continue
    }
    const its = withFiles(ownOf(one), one.endedRun)
    const last = its.at(-1)
    if (!last) {
      ends.set(line.id, null)
      continue
    }
    const own = new Set(its.map(({ runId }) => runId))
    const [isHeard, before, all] = [one.endedRun === last.runId, its.slice(0, -1), turnsOf(one)]
    const followed = mayGoOn.includes(one) && await isWriting(one, its) ? await follow(q, { accountId, asked: line.session, own, turns: new Set(all.map(({ runId }) => runId)) }, tx) : null
    const takers = all.filter(({ runId }) => !own.has(runId) && goesOn.some(({ run, from }) => run === runId && from.some(by => own.has(by))))
    const reader = takers.findLast(turn => all.indexOf(turn) > all.indexOf(all.find(({ runId }) => runId === last.runId)!) && (turn.state === 'done' || turn.state === 'waiting_input'))
    const askedIn = last.state === 'done' ? followed?.askedIn ?? [] : []
    const isCut = line.reason === 'chat_deleted' && !isHeard
    const isWaiting = !isCut && !isHeard && !last.goesOn && (takers.some(isGoing) || !!followed?.waits || askedIn.length > 0)
    const isAsking = isWaiting && its.slice(before.findLastIndex(({ runId }) => wasTold(runId, what => what === 'asks')) + 1).some(({ runId }) => askedIn.includes(runId))
    const left = reader ? reader.writtenBy ? 'agent' : 'person' : followed?.isLeft ? 'nobody' : null
    ends.set(line.id, {
      isCut, isWaiting, own: [...own], note: !isWaiting && (!isHeard || anew.has(last.runId)) && left ? LEFT[left] : null,
      earlier: (isWaiting && !isAsking ? its : before).flatMap(turn => (hasEnd(turn.runId) ? [turn] : wasTold(turn.runId, what => what === 'asks' || what === 'lost') ? [withoutEnd(turn)] : [])),
      last: isWaiting ? { ...withoutEnd(last), state: isAsking ? 'waiting_input' : 'running', question: null, goesOn: true, ...(!isAsking && { runId: line.id as RunId }) } : last,
    })
  }
  return ends
}
