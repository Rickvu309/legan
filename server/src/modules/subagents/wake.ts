import { z } from 'zod'
import { HttpError, type AccountId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { BUILD, type Building } from './building.ts'
import { decide, whatOf, type Decision, type GoesOn, type MainRun, type SubRun, type Told, type What } from './decide.ts'
import type { BringHow, Brings, BroughtPart, BroughtRow, Progress, WaitingMessage } from './fromRuns.ts'
import { AFTER_A_RESTART, createGoesOn, endedBefore, endedByItsComputer, type Family } from './goesOn.ts'
import type { Ai } from './ai.ts'
import { deletedOf, deletedProgress, goneRun, goneSession, isDeleted, keepDeleted } from './deleted.ts'
import { createLater, LATER_TOPIC, type Later } from './later.ts'
import { mainStopped } from './mainStop.ts'
import { NOT_TAKEN_MS } from './limits.ts'
import { LONG_WAIT_MS, saysLongWait } from './longWait.ts'
import { shownEnd } from './askEnds.ts'
import { notesOn } from './askText.ts'
import { nextMessages, unreadAfter, unclearSays, unreadSays, type Next, type Unread } from './next.ts'
import { reviewNotes } from './reviews.ts'
import { hears, QUESTION_RULES, WORK_RULES } from './questions.ts'
import { originOf } from './request.ts'
import { SESSION, TALK, wakeId, type EveryStart, type StoppedBy, type Store } from './store.ts'
import { closedTo, openTitle } from './titles.ts'
import { dropHad, leaveOut, NOT_WOKEN, tell, toldOf, type Brought, type ToldRow } from './told.ts'
import { wishSays } from './consentText.ts'
import { isNews, wishesOf, type Wish } from './wishes.ts'
import { shared, synthetic, workItems, type WorkItem } from './work.ts'
import { createFollow, isEnd, joined, type Follow } from './workEnds.ts'
import { beforeOf, bringsAny, filesFor, notDone, notesOf, partsOf, wakeMessage, type Part } from './words.ts'

type Deps = { platform: Pick<Platform, 'db' | 'clock' | 'outbox' | 'log'>; store: Store; records: Pick<WorkspaceHandle, 'get'>; machines: Pick<MachinesHandle, 'fullUntil'>; runs: Pick<RunsHandle, 'start' | 'chats' | 'closedRuns' | 'askPerson' | 'reportEnd' | 'search' | 'asks' | 'line' | 'get'>; ai: Pick<Ai, 'check'>; askAgain: (chat: Chat) => Promise<void>; endNotTaken: (accountId: AccountId, run: RunId) => Promise<void>; endOver: Next['endOver']; mayRead: Next['mayRead']; building: () => Pick<Building, 'items' | 'textOf'> }
type Chat = { accountId: AccountId; main: string }
type Named = { name: string; title: string; isOwnTitle: boolean; from: readonly RunId[]; isAsked?: true; isWork?: true; isWish?: true; isDeleted?: true; isBuild?: true; waitsForOwn?: true }
const KEPT = new Set<ToldRow['what']>(['had_text', NOT_WOKEN])
type Said = ToldRow & { what: Exclude<ToldRow['what'], 'had_text' | typeof NOT_WOKEN> }
export type Seen = Family & { from: ReadonlyMap<RunId, readonly RunId[]>; lines: ReadonlyMap<RunId, readonly string[]>; tasks: ReadonlyMap<RunId, readonly string[]>; isNotWoken: boolean; wants: Wish[]; person: AccountId; turns: Progress[]; subs: SubRun[]; names: ReadonlyMap<string, Named>; told: (Said & { isRead: boolean })[]; had: (ToldRow & { toldIn: RunId })[]; notes: ReadonlyMap<RunId, string>; reviews: ReadonlySet<RunId>; resumed: ReadonlyMap<RunId | null, RunId>; unclear: ReadonlyMap<RunId | null, number>; gone: ReadonlySet<string>; hasOver: boolean; attempts: ReadonlyMap<string, string>; decision: Decision }

const IN_LINE = 'wait_'
export const isInLine = (run: string): boolean => run.startsWith(IN_LINE)
const CHAT_GONE = 'chat_deleted'
const MESSAGE_AFTER_A_RESTART = `${AFTER_A_RESTART} Finish what you were doing, and do what this message asks.`
const WISH = 'wish_'
const ENDED: ReadonlySet<string> = new Set(['done', 'failed', 'stopped'])
const WANTS = 'Legan wants to use another chat. Open this chat to say yes or no.'

const settingSchema = z.object({ subagents: z.object({ on: z.literal(true) }) })

const zoneSchema = z.object({ value: z.object({ workspace: z.object({ timeZone: z.string() }) }) })

export type Waiting = { name: string; title: string; session: string; state: 'works' | 'waits_for_place' | 'cant_start' | 'asks_main' | 'asks_you' | 'lost' | 'ended'; why?: string; until?: string; stoppedBy?: StoppedBy }
export type Waits = { subagents: Waiting[]; asked?: Waiting[]; ready: number; goesOn: GoesOn | null; until: string | null }

const stateOf = ({ state, cause, question, askedPerson }: SubRun, what: What | null): Waiting['state'] => {
  if (what === 'asks') return question === 'person' || askedPerson ? 'asks_you' : 'asks_main'
  if (state === 'lost') return 'lost'
  if (state === 'queued') return cause === 'computer_full' ? 'waits_for_place' : cause ? 'cant_start' : 'works'
  return what ? 'ended' : 'works'
}

const isUnread = ({ runId, sessionId }: Pick<Progress, 'runId' | 'sessionId'>): boolean => runId.startsWith(IN_LINE) && sessionId.startsWith(SESSION)

const shown = ({ name, title }: Named) => ({ name, title })

const GAVE_UP = 'Legan is at its plan limit. Send a message to go on.'

const madeBy = (its: Progress | undefined): RunId[] => [...new Set((its?.files ?? []).flatMap(({ broughtBy }) => broughtBy ?? []))]

const writerOf = ({ writtenBy }: Pick<WaitingMessage, 'writtenBy'>) => writtenBy && 'run' in writtenBy ? writtenBy.run ?? [] : []

class NotNow extends Error {}

function countsOf(end: { state: string; reason: string | null; goesOn: boolean } | undefined): Told['counts'] {
  if (!end || end.goesOn || end.state === 'done' || end.state === 'waiting_input') return 'yes'
  return end.reason === 'withdrawn' || end.reason === 'plan_limit' ? 'no' : 'unread'
}

const progressOf = ({ id, person, at, endedAt, state, reason }: Wish): Progress =>
  synthetic({ id, session: id, person, sentAt: at }, { state: 'failed', reason: 'work_refused', waits: wishSays({ state, reason }), endedAt })

const newsOf = ({ runId, createdAt, endedAt }: Progress, told: Seen['told'], about: 'failed' | 'stopped' = 'failed'): SubRun => ({
  run: runId, session: runId, state: about, isNewest: true, isAsked: true, each: true, cause: null, createdAt, lostAt: null, losses: 0, waitsSince: null, stoppedBy: null, question: null, askedPerson: true, endedAt, isReported: true, isHeld: false,
  told: told.flatMap(({ run, what, isRead }) => (run === runId && what === about ? [{ what, counts: isRead ? 'yes' as const : 'unread' as const }] : [])),
})

const waitsNow = (line: WaitingMessage): { progress: Progress; sub: SubRun } => {
  const progress = synthetic(line, { state: 'queued', goesOn: true })
  return { progress, sub: { run: progress.runId, session: line.session, state: 'queued', isNewest: true, isAsked: true, each: false, cause: null, createdAt: line.sentAt, lostAt: null, losses: 0, waitsSince: null, stoppedBy: null, question: null, askedPerson: true, endedAt: null, isReported: false, isHeld: false, told: [], dueAt: null } }
}

const unreadNews = (unread: Unread, told: Seen['told']): { progress: Progress; sub: SubRun } => {
  const progress = synthetic(unread.last, { state: 'failed', reason: 'work_refused', waits: unreadSays(unread), endedAt: unread.endedAt })
  const news = newsOf(progress, told)
  return { progress, sub: { ...news, session: unread.last.session, isNewest: false, each: false, isReported: told.some(({ run, what }) => run === progress.runId && what === 'reported'), stoppedBy: unread.stoppedBy } }
}

export function askedBy(starts: readonly EveryStart[], runs: readonly Progress[]): Map<RunId, EveryStart> {
  const byRun = new Map(starts.map(start => [start.run, start]))
  const asked = new Map<RunId, EveryStart>()
  for (const [i, run] of runs.entries()) {
    const before = runs[i - 1]
    const from = byRun.get(run.runId) ?? asked.get((run.repeats ?? endedBefore(run)) as RunId) ?? (before?.sessionId === run.sessionId && before.state === 'waiting_input' ? asked.get(before.runId) : undefined)
    if (from) asked.set(run.runId, from)
  }
  return asked
}

export function askedLast({ subs }: Pick<Seen, 'subs'>, session: string): SubRun | undefined {
  const its = subs.filter(sub => sub.session === session)
  const asked = its.filter(({ isAsked }) => isAsked)
  return asked.find(({ isNewest }) => isNewest) ?? asked.findLast(({ run }) => !isInLine(run)) ?? asked.at(-1) ?? its.find(({ isNewest }) => isNewest)
}

function isEarlier(seen: Seen, { runId, sessionId }: Progress): boolean {
  const named = seen.names.get(sessionId)
  if (!named || named.isAsked || named.isDeleted || named.isBuild || isInLine(runId)) return false
  const last = askedLast(seen, sessionId)
  return !!last && seen.subs.findIndex(({ run }) => run === runId) < seen.subs.indexOf(last)
}

export const partOf = (seen: Seen, run: RunId, what: What, hearsWords: Part['hears']): Part => {
  const { at, names, subs, notes, tasks, reviews, resumed, unclear } = seen
  const its = at.get(run)!
  const sub = subs.find(one => one.run === run)
  const note = notes.get(run)
  const maybeRead = [run, endedBefore(its), resumed.get(run) ?? null].reduce((sum, one) => sum + (unclear.get(one) ?? 0), 0)
  return { ...names.get(its.sessionId)!, ...(note && { note }), ...(tasks.has(run) && { tasks: tasks.get(run)! }), ...(maybeRead > 0 && { maybeRead: unclearSays(names.get(its.sessionId)!.name, maybeRead) }), ...(reviews.has(run) && { isReview: true as const }), ...((endedBefore(its) || resumed.has(run)) && { wentOn: true as const }), ...(isUnread(its) && { isUnread: true as const }), ...(isEarlier(seen, its) && { isEarlier: true as const }), what, run: its, stoppedBy: sub?.stoppedBy ?? null, asksPerson: sub?.question === 'person', hears: hearsWords }
}

export const workingOf = ({ decision, names }: Seen): BroughtPart[] =>
  decision.ready.length || decision.working.length ? notDone([...new Set(decision.working)].flatMap(session => names.get(session) ?? [])) : []

const hadIn = ({ told }: Seen, run: RunId | null): RunId[] =>
  told.filter(({ what, hasWords: words, toldIn, isRead }) => isRead && words && toldIn !== run && (what === 'done' || what === 'failed')).map(one => one.run)

function hadBefore({ names, subs }: Seen, had: readonly RunId[]): BroughtPart[] {
  const sessions = new Set(subs.filter(sub => had.includes(sub.run)).map(sub => sub.session))
  return beforeOf([...names].filter(([session]) => sessions.has(session)).map(([, named]) => named))
}

export const rowsFor = (seen: Seen, items: readonly { run: RunId; what: What; hears: Part['hears'] }[], brought: ReadonlySet<RunId>): BroughtRow[] =>
  items.map(({ run, what, hears: some }) => ({ run, what: some === 'later' ? 'held' : what, hasWords: brought.has(run), times: what === 'lost' ? seen.subs.find(sub => sub.run === run)!.losses + 1 : 1, ...(some !== 'later' && { from: seen.from.get(run) ?? [] }), ...(isEnd(what) && seen.lines.has(run) && { lines: seen.lines.get(run)! }) }))

export function createWakeUp({ platform, store, records, machines, runs, askAgain, endNotTaken, endOver, mayRead, ai, building }: Deps) {
  const { db, clock, outbox, log } = platform
  const later = createLater(platform)

  async function isOpen(q: Queryable, { accountId, main }: Chat, person: AccountId | undefined, tx?: Tx): Promise<boolean> {
    if (!store.on(accountId) || person !== accountId) return false
    const options = tx ? { tx } : {}
    const setting = await records.get(accountId, 'settings', 'computer', options)
    return settingSchema.safeParse(setting?.data).success && !!(await records.get(accountId, 'agentSessions', main, options))?.data
  }

  async function mainRun(q: Queryable, chat: Chat, turns: readonly Progress[], told: readonly ToldRow[], { tx, isOwn = false }: { tx?: Tx; isOwn?: boolean }): Promise<MainRun> {
    const last = turns.at(-1)
    const now = clock.now()
    const isAtLimit = last?.state === 'failed' && last.reason === 'plan_limit'
    const known = last?.source ? [await machines.fullUntil(q, chat.accountId, { source: last.source, model: last.nextModel }, now), (await runs.chats.limit(q, chat.accountId, last.source, last.nextModel, now))?.resetsAt] : []
    const until = [...known, isAtLimit ? last.resetsAt : null].flatMap(at => (at ? [new Date(at)] : [])).toSorted((a, b) => b.getTime() - a.getTime())[0] ?? null
    return { isOpen: await isOpen(q, chat, last?.person, tx), state: last?.state ?? 'stopped', goesOn: !!last?.goesOn && last.state !== 'waiting_input', stopAsked: !!last?.stopAsked, isWake: last?.writtenBy?.by === 'legan', limitedWakes: turns.slice(turns.findLastIndex(turn => turn.writtenBy?.by !== 'legan' || turn.state !== 'failed' || turn.reason !== 'plan_limit') + 1).map(turn => turn.createdAt),
      withdrawnAt: last && !isOwn ? (await runs.chats.withdrawnAfter(q, chat.accountId, chat.main, last.runId)).at : null, waits: last?.state === 'queued' && last.cause !== null, isAtLimit, until, endedAt: last?.endedAt ?? null, isReported: told.some(({ run, what }) => run === last?.runId && what === 'reported'), isWaitTold: told.some(({ run, what, at }) => run === last?.runId && what === 'long_wait' && (until?.getTime() ?? 0) <= at.getTime() + LONG_WAIT_MS) }
  }

  async function read(q: Queryable, chat: Chat, { tx, repeats = null, alsoAlone = false, isOwn = false, again = null, worksOf = null }: { tx?: Tx; isOwn?: boolean; repeats?: RunId | null; alsoAlone?: boolean; again?: RunId | null; worksOf?: ReadonlySet<RunId> | null } = {}): Promise<Seen | null> {
    const { accountId, main } = chat
    const { starts, hasAsked, hasWished, hasDeleted, hasBuilt } = await store.every(q, accountId, main)
    const [first] = starts
    const asks = hasAsked ? await store.asks(q, accountId, main) : []
    const given = hasAsked ? await store.works(q, accountId, main) : []
    const rowOf = new Map(given.map(row => [row.run as string, row]))
    const wishes = hasWished ? await wishesOf(q, accountId, main) : []
    const built = hasBuilt ? await building().items(accountId, main, tx) : []
    const answered = wishes.filter(isNews).map(wish => ({ wish, progress: progressOf(wish) }))
    const deleted = hasDeleted ? await deletedOf(q, accountId, main) : []
    const gone = deleted.map(row => ({ row, progress: deletedProgress(row) }))
    if (!first && !asks.length && !given.length && !wishes.length && !deleted.length && !built.length && !alsoAlone) return null
    const askByRun = new Map(asks.map(one => [one.run, one]))
    const firsts = [...new Map(starts.toReversed().map(start => [start.session, start])).values()].toReversed()
    const loaded = await runs.chats.progress(q, accountId, [main, ...firsts.map(({ session }) => session), ...asks.map(({ talk }) => talk)])
    const rows = await toldOf(q, accountId, main)
    const ends = await runs.chats.endsOf(q, accountId, [...new Set(rows.flatMap(({ toldIn }) => toldIn ?? []))])
    const countsIn = (run: RunId | null) => countsOf(run ? ends.get(run) : undefined)
    const toldEnds = rows.filter(({ what, toldIn }) => toldIn && isEnd(what))
    const anew = new Set<string>(toldEnds.flatMap(({ run, toldIn }) => (toldIn === again || toldIn === repeats || countsIn(toldIn) !== 'yes' ? [run] : [])))
    const [known, heard] = [new Set(loaded.map(({ runId }) => runId)), new Set(toldEnds.flatMap(({ run }) => (anew.has(run) ? [] : [run])))]
    const missing = starts.flatMap(({ run }) => (known.has(run) || heard.has(run) ? [] : [run]))
    const older = missing.length ? await runs.chats.following(q, accountId, missing) : []
    const works = shared(await workItems(q, { store, runs, follow }, accountId, main, { these: worksOf ? given.filter(({ mainRun: from }) => worksOf.has(from)) : given, told: rows, anew, ...(tx && { tx }) }))
    const all = (older.length ? joined(older, loaded) : loaded).flatMap((run): Progress[] => {
      const row = askByRun.get(run.runId)
      return row ? [shownEnd(row, run, clock.now())] : run.sessionId.startsWith(TALK) ? [] : [run]
    })
    const cleanRuns = new Set(all.filter(({ isClean }) => isClean).map(({ runId }) => runId))
    const names = new Map<string, Named>([
      ...firsts.map(({ session, title, run, mainRun: from, number }) => [session, { name: `A${number}`, title, isOwnTitle: cleanRuns.has(run), from: [run, from] }] as const),
      ...asks.map(({ talk, asked }) => [talk, { name: runs.search.nameOf(asked), title: '', isOwnTitle: false, from: [], isAsked: true }] as const),
      ...works.map(({ progress: { sessionId: asked } }) => [asked, { name: runs.search.nameOf(asked), title: '', isOwnTitle: false, from: [], isAsked: true, isWork: true, ...(works.some(one => one.waitsForOwn && one.progress.sessionId === asked) && { waitsForOwn: true }) }] as const),
      ...answered.map(({ wish: { id, asked } }) => [id, { name: runs.search.nameOf(asked), title: '', isOwnTitle: false, from: [], isAsked: true, isWish: true }] as const),
      ...deleted.map(({ session, number, title, mainRun: from }) => [session, { name: `A${number}`, title: title ?? '', isOwnTitle: true, from: [from], isDeleted: true }] as const),
      ...built.map(({ order, key, title, run }) => [`${BUILD}${order}`, { name: key || 'A deleted work order', title, isOwnTitle: false, from: run ? [run] : [], isBuild: true }] as const),
    ])
    const turns = all.filter(({ sessionId }) => sessionId === main)
    const order = [...names.keys()]
    const parts = all.filter(({ sessionId }) => sessionId !== main).toSorted((a, b) => order.indexOf(a.sessionId) - order.indexOf(b.sessionId))
    const ended = new Set<RunId | null>(turns.flatMap(({ runId, state }) => (ENDED.has(state) ? [runId] : [])))
    const isStillToWrite = ({ run, hasWords, toldIn }: ToldRow) => isDeleted(run) && hasWords && ended.has(toldIn)
    const written = rows.filter((row): row is Said => !KEPT.has(row.what) && (!repeats || row.toldIn !== repeats) && !isStillToWrite(row))
    const told = written.filter(({ toldIn }) => !toldIn || !ends.get(toldIn)?.asksWhat).map(row => ({ ...row, isRead: countsIn(row.toldIn) === 'yes' }))
    const asked = askedBy(starts, parts)
    const byRun = new Map(starts.map(start => [start.run, start]))
    const newest = new Map(parts.map(run => [run.sessionId, run.runId]))
    const messages = first ? await nextMessages(q, runs, chat, clock.now()) : null
    const resumed = new Map(parts.flatMap(run => { const by = endedByItsComputer(run) && messages?.after.get(run.runId); return by ? [[by.run, run.runId] as const] : [] }))
    const wentOn = new Set<RunId | null>([...parts.map(endedBefore), ...resumed.values()])
    const unread = (messages?.ended ?? []).filter(({ last, reason }) => reason !== CHAT_GONE && names.has(last.session) && !names.get(last.session)!.isDeleted).map(one => unreadNews(one, told))
    const starting = parts.flatMap(run => (newest.get(run.sessionId) === run.runId && ENDED.has(run.state) ? messages?.goes.get(run.sessionId)?.slice(0, 1) ?? [] : [])).map(waitsNow)
    const startsNext = new Set(starting.map(({ sub }) => sub.session))
    const isFollowed = (run: Progress, i: number) => !!messages?.goes.has(run.sessionId) || parts.slice(i + 1).some(next => next.sessionId === run.sessionId && asked.has(next.runId))
    const workOf = new Map<RunId, Pick<WorkItem, 'isNewest' | 'isTold' | 'dueAt' | 'heldSince' | 'stoppedBy'> & { isBuild: boolean }>([...works.map(one => [one.progress.runId, { ...one, isBuild: false }] as const), ...built.map(one => [one.progress.runId, { ...one, isTold: true, isBuild: true }] as const)])
    const subs = [...parts, ...[...works, ...built].map(({ progress }) => progress)].map((run, i, every): SubRun => {
      const work = workOf.get(run.runId)
      const mine = told.filter(one => one.run === run.runId && !(work?.isNewest && !work.isTold && isEnd(one.what)))
      const own = mine.filter(one => !(run.lostAt && one.at < run.lostAt && (one.what === 'lost' || one.what === 'reported')) && !(work?.heldSince && one.at < work.heldSince && one.what === 'cant_start'))
      const lost = mine.find(({ what }) => what === 'lost')
      const askRow = askByRun.get(run.runId)
      const start = byRun.get(run.runId) ?? byRun.get(endedBefore(run)!)
      const from = askRow ? { each: true } : work ? { each: work.isBuild } : asked.get(run.runId)
      const isByMain = !!run.writtenBy?.chat
      const earlier = every.slice(0, i).flatMap(({ sessionId, question }) => (sessionId === run.sessionId && question ? [question] : []))
      return {
        ...(start?.mainStop && { mainStop: start.mainStop }),
        run: run.runId, session: run.sessionId, state: run.state, isNewest: !!askRow || (work ? work.isNewest : newest.get(run.sessionId) === run.runId && !startsNext.has(run.sessionId)), ...(work?.dueAt !== undefined && { dueAt: work.dueAt }), isAsked: !!from || (!work && newest.get(run.sessionId) === run.runId && !!messages?.goes.has(run.sessionId) && !ENDED.has(run.state)), ...(wentOn.has(run.runId) && { wentOn: true }), each: !!from?.each && (!!askRow || !!work || !isFollowed(run, i)), cause: askRow ? 'agent_not_ready' : run.cause, createdAt: run.createdAt, lostAt: run.lostAt, losses: lost ? lost.times - Number(own.includes(lost)) : 0,
        waitsSince: own.find(({ what }) => what === 'waits')?.at ?? null,
        stoppedBy: askRow ? askRow.stoppedBy ?? (run.reason === 'ask_too_late' ? 'main_agent' : null) : work?.stoppedBy ?? start?.stoppedBy ?? null,
        question: run.state !== 'waiting_input' ? null : isByMain && !work ? hears({ question: run.question ?? '', isByLegan: run.asksWhat, earlier }) : 'person',
        ...(work && !work.isBuild && { tellsQuestion: true }), askedPerson: !isByMain || own.some(({ what }) => what === 'asked_person'),
        endedAt: run.endedAt,
        isReported: own.some(({ what }) => what === 'reported'),
        isHeld: own.some(({ what }) => what === 'held'),
        told: own.flatMap(({ what, toldIn }) => (what === 'held' || what === 'asked_person' || what === 'waits' || what === 'reported' || what === 'long_wait' ? [] : [{ what, counts: countsIn(toldIn) }])),
      }
    })
    for (const { progress } of answered) subs.push(newsOf(progress, told))
    for (const { row, progress } of gone) subs.push({ ...newsOf(progress, told, 'stopped'), session: row.session, each: row.each, stoppedBy: 'person', isReported: told.some(({ run, what }) => run === progress.runId && what === 'reported') })
    subs.push(...[...starting, ...unread].map(({ sub }) => sub))
    const family = { main: await mainRun(q, chat, turns, told, { ...(tx && { tx }), isOwn }), turns, subs, next: new Map((messages?.over ?? []).flatMap(({ session, messages: waiting, isRestart }) => (isRestart ? [[session, waiting.at(-1)!] as const] : []))), at: new Map([...all, ...[...works, ...answered, ...gone, ...built, ...starting, ...unread].map(({ progress }) => progress)].map(run => [run.runId, run])), asked }
    const decision = decide(family.main, subs, clock.now())
    const person = first?.startedBy ?? asks[0]?.startedBy ?? given[0]?.startedBy ?? built[0]?.progress.person ?? wishes[0]?.person ?? deleted[0]?.person ?? turns.at(-1)?.person
    if (!person) return null
    const [notes, rounds] = worksOf ? [new Map<RunId, string>(), new Map<RunId, string>()] : [notesOn(asks, await runs.asks.read(q, accountId, asks.map(({ run }) => run))), await reviewNotes(q, { db, records, runs, store }, accountId, main, asks, tx)]
    for (const { note, progress } of works) if (note) notes.set(progress.runId, note)
    const writers = (run: Progress) => [...messages?.inside.get(run.sessionId)?.filter(one => one.run === run.runId) ?? [], ...(newest.get(run.sessionId) === run.runId ? messages?.goes.get(run.sessionId) ?? [] : [])]
    const from = new Map<RunId, readonly RunId[]>([
      ...parts.map(run => [run.runId, [askByRun.get(run.runId)?.mainRun ?? asked.get(run.runId)?.mainRun ?? [], writers(run).flatMap(writerOf)].flat()] as const),
      ...works.map(({ lines, progress }) => [progress.runId, lines.map(line => rowOf.get(line)!.mainRun)] as const),
      ...wishes.map(({ id, run }) => [id as RunId, [run]] as const),
      ...gone.map(({ row, progress }) => [progress.runId, [row.mainRun]] as const),
      ...built.map(one => [one.progress.runId, [one.mainRun]] as const),
      ...[...messages?.goes.values() ?? [], ...(messages?.ended ?? []).map(({ last }) => [last])].flat().map(message => [message.id as RunId, [writerOf(message)].flat()] as const),
    ])
    for (const [run, round] of rounds) notes.set(run, [notes.get(run), round].filter(Boolean).join(' '))
    return { from, tasks: new Map(works.flatMap(({ tasks, progress }) => (tasks?.length ? [[progress.runId, tasks] as const] : []))), lines: new Map(works.flatMap(({ lines, isNewest, progress }) => (isNewest ? [[progress.runId, lines] as const] : []))), isNotWoken: rows.some(({ run, what }) => what === NOT_WOKEN && run === turns.at(-1)?.runId), wants: wishes.filter(({ state }) => state === 'open'), person, ...family, names, told, had: rows.flatMap(({ toldIn, ...row }) => (row.what === 'had_text' && toldIn ? [{ ...row, toldIn }] : [])), resumed, unclear: new Map([...Map.groupBy([...messages?.inside.values() ?? []].flat().filter(({ state }) => state === 'unclear'), ({ run }) => run)].map(([run, unknown]) => [run, unknown.length])), gone: new Set((messages?.ended ?? []).flatMap(({ last, reason }) => (reason === CHAT_GONE && last.state === 'refused' && last.run === null ? [last.session] : []))), attempts: new Map(built.flatMap(({ progress, attempt }) => (attempt ? [[progress.runId, attempt] as const] : []))), hasOver: !!messages?.over.length, notes, reviews: new Set(asks.flatMap(({ run, review }) => (review ? [run] : []))), decision }
  }

  const follow: Follow = createFollow({ clock, runs, read })
  const goOn = createGoesOn({ platform, store, records, runs, ai, read })

  async function readable(seen: Seen, words: readonly RunId[], { accountId, person, documentId }: Pick<Parameters<Brings['ready']>[0], 'accountId' | 'person' | 'documentId'>, tx?: Tx) {
    const about = [...new Set([...words.filter(run => !run.startsWith(IN_LINE) && !run.startsWith(WISH) && !isDeleted(run)).flatMap(run => [run, ...madeBy(seen.at.get(run))]), ...[...seen.names.values()].flatMap(({ from }) => from)])]
    const options = tx ? { tx } : {}
    const outside = await runs.chats.outsideNow(accountId, about, options)
    const closed = await closedTo(runs, { accountId, person, documentId }, about, options)
    const names = new Map([...seen.names].map(([session, named]) => {
      const isOwnTitle = named.isOwnTitle && !named.from.some(run => outside.has(run))
      return [session, { ...named, isOwnTitle, title: named.isDeleted && !isOwnTitle ? '' : openTitle(named, closed) ?? '' }]
    }))
    const at = new Map([...seen.at].map(([run, its]) => [run, { ...its, files: its.files.filter(({ broughtBy }) => !broughtBy || !closed.has(broughtBy)) }]))
    const isOutside = (run: RunId) => outside.has(run) || madeBy(at.get(run)).some(one => outside.has(one))
    const hearsOf = (run: RunId, what: What, how: BringHow): Part['hears'] => {
      const its = at.get(run)!
      if (its.person !== person) return 'other'
      if (!bringsAny({ what, run: its })) return 'words'
      if (closed.has(run)) return 'closed'
      return how === 'all' || (its.isClean && !isOutside(run)) ? 'words' : how === 'keep_the_web' ? 'later' : 'never'
    }
    for (const run of words) {
      const attempt = seen.attempts.get(run)
      const its = attempt && !closed.has(run) ? at.get(run) : undefined
      if (!attempt || !its || (its.state !== 'done' && its.state !== 'failed')) continue
      const text = await building().textOf(accountId, attempt, tx)
      at.set(run, { ...its, text, error: text })
    }
    return { seen: { ...seen, names, at }, closed, hears: hearsOf }
  }

  const brings: Omit<Brings, 'atTake'> = {
    looks: about => looksFor(about),
    rules: (sessionId, { by }, before) => (!sessionId.startsWith(SESSION) ? WORK_RULES
      : by === 'agent' && before && endedByItsComputer({ ...before, stopAsked: before.stop_requested_at !== null }) ? `${QUESTION_RULES}\n${MESSAGE_AFTER_A_RESTART}` : QUESTION_RULES),
    async ready(to, how, tx) {
      const found = await read(tx ?? db, { accountId: to.accountId, main: to.sessionId }, { ...(tx && { tx }), repeats: to.repeats })
      if (!found) return null
      const had = hadIn(found, null)
      const { seen, closed, hears: words } = await readable(found, [...found.decision.ready.map(({ run }) => run), ...had], to, tx)
      const items = seen.decision.ready.map(({ run, what }) => ({ run, what, hears: words(run, what, how) }))
      const parts = items.map(({ run, what, hears: some }) => partOf(seen, run, what, some))
      const brought = new Set(parts.filter(part => part.hears === 'words' && bringsAny(part)).map(part => part.run.runId))
      return {
        rows: rowsFor(seen, items, brought),
        carries: [...new Set([...brought].flatMap(run => [run, ...madeBy(seen.at.get(run))]))],
        files: filesFor(parts).flat(),
        parts: [...partsOf(parts), ...workingOf(seen)],
        before: hadBefore(seen, had.filter(run => !closed.has(run))),
        notes: notesOf(parts),
        heldBack: items.some(({ hears: some }) => some === 'later'),
      }
    },
    hold: (tx, { accountId, sessionId }) => store.hold(tx, accountId, sessionId),
    async told(tx, { accountId, sessionId }, run, rows) {
      await tell(tx, accountId, sessionId, run, rows, clock.now())
      await store.goesOn(tx, accountId, sessionId, { run, from: [...new Set(rows.flatMap(row => row.from ?? []))].filter(from => from !== run) })
      await store.workEnded(tx, accountId, sessionId, rows.flatMap(row => (row.lines ?? []).map(line => ({ line, run: row.run }))))
    },
    async again(to, run) {
      const found = await read(db, { accountId: to.accountId, main: to.sessionId }, { again: run })
      if (!found) return null
      const order = found.subs.map(sub => sub.run)
      const had = hadIn(found, run)
      const gone = found.had.filter(row => row.toldIn === run && found.at.has(row.run)).map(row => ({ ...row, what: 'stopped' as const }))
      const told = found.told.filter((row): row is typeof row & { what: Brought } => row.toldIn === run && found.at.has(row.run) && !gone.some(one => one.run === row.run) && !['asked_person', 'waits', 'reported', 'long_wait'].includes(row.what))
      const rows = [...told, ...gone].toSorted((a, b) => order.indexOf(a.run) - order.indexOf(b.run))
      const { seen, closed, hears: words } = await readable(found, [...rows.map(row => row.run), ...had], to)
      const files = filesFor(rows.map(({ run: sub, what, hasWords: some }) => ({ what: what === 'held' ? 'done' : what, name: seen.names.get(seen.at.get(sub)!.sessionId)!.name, run: seen.at.get(sub)!, hears: some ? 'words' : 'never' })))
      const parts = rows.flatMap(({ run: sub, what, hasWords: some }, i) => {
        const now = what === 'held' ? whatOf(seen.subs.find(one => one.run === sub)!, clock.now()) : what
        if (!now) return []
        const judged = words(sub, now, 'all')
        const isHere = some || !bringsAny({ what: now, run: seen.at.get(sub)! })
        return [{ sub, given: files[i]!.length, ...partOf(seen, sub, now, what === 'held' ? 'later' : isHere || judged === 'closed' ? judged : 'never') }]
      })
      const deleted = rows.flatMap(row => (row.hasWords && isDeleted(row.run) ? [goneSession(row.run)] : []))
      const leftBehind = deleted.length ? (await runs.chats.progress(db, to.accountId, deleted)).map(({ runId }) => runId) : []
      return {
        parts: [...partsOf(parts), ...workingOf(seen)],
        before: hadBefore(seen, had.filter(one => !closed.has(one))),
        notes: notesOf(parts),
        carries: parts.flatMap(({ sub, what, hears: some }) => (some === 'words' && bringsAny({ what, run: seen.at.get(sub)! }) ? [sub, ...madeBy(seen.at.get(sub))] : [])),
        withheld: [...leftBehind, ...rows.flatMap(row => madeBy(found.at.get(row.run)).filter(one => closed.has(one))), ...rows.flatMap(row => (row.hasWords && words(row.run, row.what === 'held' ? 'done' : row.what, 'all') !== 'words' ? [row.run] : []))],
      }
    },
    isSubagent: store.isSubagent,
    mayGoOn: (tx, accountId, main, person) => isOpen(tx, { accountId, main }, person, tx),
    broughtTo: async (q, accountId, main, run) => (await toldOf(q, accountId, main)).filter(row => row.toldIn === run && row.hasWords && !isDeleted(row.run)).map(row => row.run),
    deletedIn: async (tx, accountId, main, run) => (await toldOf(tx, accountId, main)).filter(row => row.toldIn === run && row.hasWords && isDeleted(row.run)).map(row => row.run),
    async leftOut(tx, accountId, main, run, runIds) {
      await leaveOut(tx, accountId, main, run, runIds)
      const gone = await dropHad(tx, accountId, main, [run], runIds)
      await tell(tx, accountId, main, run, gone.map(one => ({ run: one, what: 'stopped', hasWords: false })), clock.now())
    },
    unreadAfter,
    mayRead,
    async concerns(q, accountId, sessionId) {
      return store.kinOf(q, accountId, sessionId)
    },
  }

  async function wake(chat: Chat, seen: Seen): Promise<void> {
    const { accountId, main } = chat
    const baseOf = ({ turns, decision }: Seen) => turns.at(decision.withdraw ? -2 : -1)
    const base = baseOf(seen)
    const last = seen.turns.at(-1)
    if (!base || !last) return
    const times = (await runs.chats.withdrawnAfter(db, accountId, main, base.runId)).times + Number(seen.decision.withdraw)
    const { person } = seen
    const { run: requestRun, last: request, isWhole } = await originOf(db, runs.chats, accountId, last.runId)
    const isOwn = isWhole && request?.sessionId === main && request.person === person
    const { hears: words, seen: { at } } = await readable(seen, seen.decision.ready.map(({ run }) => run), { accountId, person, documentId: base.documentId })
    const ready = seen.decision.ready.map(({ run, what }) => {
      const { text, files, sessionId } = at.get(run)!
      const { isAsked = false, isWork = false, isWish = false, isBuild = false, isDeleted: isGone = false } = seen.names.get(sessionId) ?? {}
      return { what, isAsked, isWork, isWish, isBuild, isDeleted: isGone, hasFound: what === 'done' && words(run, what, 'all') === 'words' && !!(text?.trim() || files.length) }
    })
    const chosen: string[] = []
    for (const id of isOwn ? request.chosen : []) if ((await records.get(accountId, 'documents', id))?.data) chosen.push(id)
    await runs.start(accountId, {
      sessionId: main, requestId: wakeId(requestRun, times ? `${base.runId}:${times}` : base.runId), message: wakeMessage(ready, seen.decision.working.length > 0), startedBy: person, writtenBy: { by: 'legan' },
      kind: base.kind === 'document' ? 'document' : 'chat', issueId: base.issueId, documentId: base.documentId, projectId: base.projectId, sources: chosen, chosen,
      ...(seen.decision.withdraw && last.moved && { pick: last.moved }),
    }, {
      still: async tx => {
        await store.hold(tx, accountId, main)
        const now = await read(tx, chat, { tx, isOwn: seen.decision.withdraw })
        if (!now?.decision.start || baseOf(now)?.runId !== base.runId) throw new NotNow()
      },
    })
  }

  async function ask(chat: Chat): Promise<void> {
    await db.tx(async tx => {
      await store.hold(tx, chat.accountId, chat.main)
      const open = (await read(tx, chat, { tx }))?.decision.askPerson ?? []
      for (const run of open) await runs.askPerson(tx, chat.accountId, run)
      await tell(tx, chat.accountId, chat.main, null, open.map(run => ({ run, what: 'asked_person', hasWords: true })), clock.now())
    })
  }

  const zoneOf = async (tx: Tx, accountId: AccountId): Promise<unknown> => zoneSchema.safeParse((await records.get(accountId, 'storeValues', 'settings', { tx }))?.data).data?.value.workspace.timeZone

  async function report(chat: Chat, alsoAlone = false): Promise<void> {
    const { accountId, main } = chat
    await db.tx(async tx => {
      await store.hold(tx, accountId, main)
      const seen = await read(tx, chat, { tx, alsoAlone })
      const last = seen?.turns.at(-1)
      if (!last || !seen || !(seen.decision.report || seen.decision.tellWait) || !(await records.get(accountId, 'agentSessions', main, { tx }))?.data) return
      if (seen.decision.tellWait) {
        await runs.reportEnd(tx, accountId, last.runId, saysLongWait(seen.decision.until!, await zoneOf(tx, accountId)))
        return tell(tx, accountId, main, null, [{ run: last.runId, what: 'long_wait', hasWords: false }], seen.decision.until!)
      }
      await runs.reportEnd(tx, accountId, last.runId, last.writtenBy?.by === 'legan' && last.reason === 'plan_limit' ? GAVE_UP : undefined)
      const news = new Set([last.runId, ...seen.decision.ready.map(({ run }) => run)])
      await tell(tx, accountId, main, null, [...news].map(run => ({ run, what: 'reported', hasWords: false })), clock.now())
    })
  }

  async function tellWants(chat: Chat): Promise<boolean> {
    const { accountId, main } = chat
    return db.tx(async tx => {
      await store.hold(tx, accountId, main)
      const seen = await read(tx, chat, { tx })
      const last = seen?.turns.at(-1)
      const isNew = !!seen?.wants.some(({ id }) => !seen.told.some(({ run, what }) => run === id && what === 'reported'))
      if (!last || last.goesOn || !isNew || !(await records.get(accountId, 'agentSessions', main, { tx }))?.data) return false
      await runs.reportEnd(tx, accountId, last.runId, WANTS, true)
      await tell(tx, accountId, main, null, [last.runId, ...seen!.wants.map(({ id }) => id as RunId)].map(run => ({ run, what: 'reported', hasWords: false })), clock.now())
      return true
    })
  }

  async function tellGivers({ accountId, main }: Chat, past: Set<string>): Promise<void> {
    for (const giver of await store.giversOf(db, accountId, main)) if (!past.has(giver)) await look(accountId, giver, false, past)
  }

  async function look(accountId: AccountId, sessionId: string, alsoAlone = false, past: Set<string> = new Set()): Promise<void> {
    const chat = { accountId, main: await store.mainOf(db, accountId, sessionId) ?? sessionId }
    past.add(chat.main)
    await askAgain(chat)
    const first = await read(db, chat, { alsoAlone })
    let seen = first && await goOn(chat, first, () => clock.now()) ? await read(db, chat, { alsoAlone }) : first
    if (seen?.hasOver) {
      await endOver(chat)
      seen = await read(db, chat, { alsoAlone })
    }
    if (!seen) return
    const last = seen.turns.at(-1)
    const over = seen.had.flatMap(({ toldIn }) => (toldIn !== last?.runId || ENDED.has(last.state) ? [toldIn] : []))
    if (over.length) await db.tx(tx => dropHad(tx, accountId, chat.main, over))
    const { decision: { start, report: isOver, tellWait, askPerson, lookAt } } = seen
    if (lookAt) await db.tx(tx => later.add(tx, accountId, chat.main, lookAt))
    if (askPerson.length) await ask(chat)
    if (!start && seen.wants.length && await tellWants(chat)) return tellGivers(chat, past)
    if (!start) {
      if (isOver || tellWait) await report(chat, alsoAlone)
      return tellGivers(chat, past)
    }
    await wake(chat, seen).catch(async (error: unknown) => {
      if (error instanceof NotNow) return
      if (!(error instanceof HttpError) || error.status >= 500) throw error
      log.warn('subagents.not_woken', { code: error.code })
      if (last) await db.tx(async tx => {
        await store.hold(tx, accountId, chat.main)
        await tell(tx, accountId, chat.main, null, [{ run: last.runId, what: NOT_WOKEN, hasWords: false }], clock.now())
      })
      await report(chat)
      await tellGivers(chat, past)
    })
  }

  async function looksFor({ accountId, sessionId, waits: hindered, given }: Parameters<Brings['looks']>[0]): Promise<void> {
    if (given) {
      later.isDue({ accountId, sessionId, at: new Date(new Date(given.at).getTime() + NOT_TAKEN_MS).toISOString(), since: given.at })
      await endNotTaken(accountId, given.run)
    }
    const main = hindered && await store.mainOf(db, accountId, sessionId)
    if (main) await db.tx(tx => tell(tx, accountId, main, null, [{ run: hindered.run, what: 'waits', hasWords: false }], new Date(hindered.since)))
    return look(accountId, sessionId)
  }

  async function waits(accountId: AccountId, person: AccountId, main: string): Promise<Waits | null> {
    const seen = await read(db, { accountId, main })
    if (!seen || seen.person !== person) return null
    const { decision: { ready, goesOn, until } } = seen
    const all = seen.subs.filter(sub => sub.isNewest && !seen.names.get(sub.session)?.isWish && !seen.names.get(sub.session)?.isBuild && !isDeleted(sub.run)).map((sub): Waiting => {
      const stoppedBy = sub.stoppedBy === 'with_main' && sub.mainStop && sub.mainStop !== seen.turns.at(-1)?.runId ? null : sub.stoppedBy
      const { state, waits: why, resetsAt, person: its } = seen.at.get(sub.run)!
      return { session: sub.session, ...shown(seen.names.get(sub.session)!), state: stateOf(sub, whatOf(sub, clock.now())), ...(state === 'queued' && why && its === person && { why }), ...(resetsAt && its === person && { until: resetsAt }), ...(stoppedBy && { stoppedBy }) }
    })
    if (!all.length && !seen.subs.some(sub => seen.names.get(sub.session)?.isBuild)) return null
    const isAsked = ({ session }: Waiting) => !!seen.names.get(session)?.isAsked
    const asked = all.filter(isAsked)
    return { subagents: all.filter(one => !isAsked(one)), ...(asked.length > 0 && { asked }), ready: ready.filter(({ run, what, session }) => !isUnread(seen.at.get(run)!) && !seen.names.get(session)?.isWish && (what === 'done' || what === 'failed')).length, goesOn, until: until?.toISOString() ?? null }
  }

  async function questionFor(q: Queryable, chat: Chat, session: string, tx?: Tx): Promise<SubRun['question']> {
    const seen = await read(q, chat, tx ? { tx } : {})
    return seen?.subs.find(sub => sub.session === session && sub.isNewest)?.question ?? null
  }

  async function keepIfWaited(tx: Tx, accountId: AccountId, main: string, session: string): Promise<void> {
    const seen = await read(tx, { accountId, main }, { tx })
    const named = seen?.names.get(session)
    if (!seen || !named || seen.main.state === 'stopped' || seen.main.stopAsked) return
    const ready = new Set(seen.decision.ready.map(({ run }) => run))
    const turn = seen.turns.find(({ goesOn, state }) => goesOn && state !== 'waiting_input')
    const inTurn = new Map(seen.told.flatMap(one => (turn && one.toldIn === turn.runId ? [[one.run, one] as const] : [])))
    const isBrought = (run: RunId) => inTurn.has(run)
    const isAwaited = (sub: SubRun) => ready.has(sub.run) || (sub.isNewest && !ENDED.has(sub.state))
    const its = seen.subs.filter(sub => sub.session === session && sub.isAsked && !mainStopped(sub) && (isAwaited(sub) || isBrought(sub.run)))
    const start = (await store.latest(tx, accountId, main)).find(row => row.session === session)
    const hadMessage = seen.gone.has(session)
    if ((!its.length && !hadMessage) || !start) return
    const { seen: open } = await readable(seen, [], { accountId, person: start.startedBy, documentId: seen.turns.at(-1)?.documentId ?? null }, tx)
    const { title, isOwnTitle } = open.names.get(session)!
    await keepDeleted(tx, accountId, main, { session, person: start.startedBy, mainRun: start.from[1]!, number: start.number, title: isOwnTitle && title ? title : null, each: its.some(({ each }) => each), at: clock.now() })
    const hadText = its.some(({ run }) => inTurn.get(run)?.hasWords)
    const hasWords = turn?.state === 'queued' && hadText
    if (turn && hadText && !hasWords) await tell(tx, accountId, main, turn.runId, [{ run: goneRun(session), what: 'had_text', hasWords: true }], clock.now())
    if (turn && (hasWords || (!hadMessage && !its.some(isAwaited)))) await tell(tx, accountId, main, turn.runId, [{ run: goneRun(session), what: 'stopped', hasWords }], clock.now())
  }

  return {
    follow,
    keepIfWaited,
    waits,
    questionFor,
    brings,
    look,
    later,
    read,
    readable,
    listen() {
      outbox.on<Later>(LATER_TOPIC, async ({ payload }) => {
        const { accountId, sessionId, at } = payload
        if (later.isDue(payload)) return look(accountId, sessionId)
        await db.tx(tx => later.add(tx, accountId, sessionId, new Date(at)))
      })
    },
  }
}

export type WakeUp = ReturnType<typeof createWakeUp>
