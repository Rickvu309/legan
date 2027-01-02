import { createHash } from 'node:crypto'
import { HttpError, ToolRefused, type AccountId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { createAi } from './ai.ts'
import type { Asking } from './ask.ts'
import { once } from './calls.ts'
import { CANT_START_MS, LOST_MS } from './decide.ts'
import type { HeldBy, Progress, WaitingMessage } from './fromRuns.ts'
import type { Holding } from './keys.ts'
import { MESSAGES_PER_REQUEST } from './limits.ts'
import { firstRequest, whyNot, type First } from './mayWrite.ts'
import { countBeforeSend } from './requestUsage.ts'
import { toSubagent, WITH_MAIN } from './next.ts'
import { NotStarted } from './refused.ts'
import { talkStoppedText } from './askText.ts'
import { isStopped } from './reviews.ts'
import { settingOf } from './setting.ts'
import type { Agreed } from './wishes.ts'
import { requestAt } from './request.ts'
import { talkOf, type AskRow, type StoppedBy, type Store } from './store.ts'
import { tell, tellAnew } from './told.ts'
import { closed, missing, namesIn } from './tools.ts'
import { endsOfWork, type Follow, type Options, type WorkEnd } from './workEnds.ts'
import { againText, heldBackText, noneWaitsText, refusedBecause, sentText, startsNowText, takenBackText, whyHeld } from './workText.ts'

type Deps = {
  platform: Pick<Platform, 'db' | 'clock'>
  store: Store
  records: Pick<WorkspaceHandle, 'get'>
  machines: MachinesHandle
  runs: RunsHandle
  asking: Pick<Asking, 'allowed'>
  lookLater: (tx: Tx, accountId: AccountId, mainSession: string, at: Date) => Promise<void>
  follow: Follow
}
export type WorkItem = { waitsForConsent?: true; own?: readonly RunId[]; line: string; progress: Progress; isNewest: boolean; dueAt?: Date | null; heldSince?: Date; stoppedBy: StoppedBy | null; refusal?: string | null; waitsForOwn?: true; note?: string; task?: string; isTold?: boolean; isLost?: boolean }

export type SharedItem = Omit<WorkItem, 'line' | 'task' | 'isLost'> & { lines: string[]; tasks?: string[] }

export function shared(items: readonly WorkItem[]): SharedItem[] {
  const isToTell = ({ isTold, isLost }: WorkItem) => !isTold || !!isLost
  const toTell = Map.groupBy(items.filter(item => item.isNewest && isToTell(item)), ({ progress }) => progress.sessionId)
  return [...Map.groupBy(items, ({ progress }) => progress.runId).values()].map(its => {
    const ends = its.filter(({ isNewest }) => isNewest)
    const isTold = ends.every(item => item.isTold)
    const now = !ends.length ? its : isTold ? ends : ends.filter(isToTell)
    const { line: _, task: _task, isLost: _lost, ...one } = now[0]!
    const own = one.progress.files.filter(({ broughtBy }) => !broughtBy)
    const files = new Map([...now.flatMap(({ progress }) => progress.files), ...own].map(file => [file.path, file]))
    const note = now.find(item => item.note)?.note
    const isOneOfMore = ends.length > 1 || (now.some(isToTell) && (toTell.get(one.progress.sessionId)?.length ?? 0) > 1)
    return { ...one, isTold, ...(note && { note }), ...(isOneOfMore && { tasks: now.flatMap(({ task }) => task || []) }), lines: now.map(({ line }) => line), progress: now.length > 1 ? { ...one.progress, files: [...files.values()], isClean: now.every(({ progress }) => progress.isClean) } : one.progress }
  })
}

export type Working = {
  send(held: Holding, asked: string, message: string): Promise<string>
  check(tx: Tx, held: Holding, asked: string, message: string): Promise<string | null>
  sendAgreed: Agreed
  takeBack(held: Holding, asked: string): Promise<string>
  stopping: Asking['stopping']
}

const GOES_ON: ReadonlySet<string> = new Set(['queued', 'running', 'stopping', 'waiting_input'])
const MAY_BE_DONE: ReadonlySet<string> = new Set(['done', 'lost'])
const STOPPED: Readonly<Record<string, StoppedBy>> = { taken_back: 'main_agent', with_main: 'with_main' }
const no = (text: string) => new ToolRefused(text)
const itself = { text: null, question: null, error: null, files: [], isClean: true, asksWhat: false, stopAsked: false, isMoved: false, moved: null, requestId: null, writtenBy: null, repeats: null, lostAt: null, heardAt: null, kind: null, source: null, nextModel: null, issueId: null, documentId: null, projectId: null, factory: null, resetsAt: null } as const

const dueOf = ({ state, at }: HeldBy): Date => (state === 'lost' ? new Date(at.getTime() + LOST_MS) : at)

export type WorkDeps = { store: Pick<Store, 'works' | 'begun' | 'goesOnIn'>; runs: Pick<RunsHandle, 'chats' | 'line'>; follow: Follow }

export async function workItems(q: Queryable, deps: WorkDeps, accountId: AccountId, main: string, { these, ...options }: { these?: readonly AskRow[] } & Options = {}): Promise<WorkItem[]> {
  const { store, runs } = deps
  const rows = these ?? await store.works(q, accountId, main)
  if (!rows.length) return []
  const lines = new Map((await runs.line.of(q, accountId, main)).map(line => [line.id, line]))
  const its = rows.flatMap(row => { const line = lines.get(row.run); return line ? [{ line, row }] : [] })
  const held = await runs.line.held(q, accountId, [...new Set(its.flatMap(({ line: { state, session } }) => (state === 'waiting' ? [session] : [])))])
  const ends = await endsOfWork(q, deps, accountId, main, its, options)
  return its.flatMap(({ line, row }) => (line.state === 'started' ? startedItems(line, ends.get(line.id)) : [lineItem(line, held.get(line.session))]).map(item => ({ ...item, task: line.message, isTold: row.endedRun === item.progress.runId, isLost: !!options.anew?.has(item.progress.runId) })))
}

export const synthetic = ({ id, session, person, sentAt }: Pick<WaitingMessage, 'id' | 'session' | 'person' | 'sentAt'>, more: Partial<Progress> & Pick<Progress, 'state'>): Progress => ({
  ...itself, n: Infinity, files: [], runId: id as RunId, sessionId: session, person, createdAt: sentAt, endedAt: null, goesOn: false, cause: null, waits: null, reason: null, ...more,
})
const refusedItem = (line: WaitingMessage, reason: string | null): WorkItem => ({ line: line.id, progress: synthetic(line, { state: 'failed', endedAt: line.endedAt ?? line.sentAt, reason: 'work_refused', waits: refusedBecause(reason) }), isNewest: true, stoppedBy: null, refusal: reason })

function lineItem(line: WaitingMessage, held: HeldBy | undefined): WorkItem {
  if (line.state === 'refused' && line.reason !== WITH_MAIN) return refusedItem(line, line.reason)
  if (line.state === 'stopped' || line.state === 'refused') return { line: line.id, progress: synthetic(line, { state: 'stopped', endedAt: line.endedAt, reason: line.reason }), isNewest: true, stoppedBy: STOPPED[line.reason ?? ''] ?? 'person' }
  return { line: line.id, progress: synthetic(line, { state: 'queued', goesOn: true, ...(held && { cause: 'agent_not_ready' as const, waits: whyHeld(held), reason: held.state }) }), isNewest: true, dueAt: held ? dueOf(held) : null, ...(held && { heldSince: held.since }), stoppedBy: null }
}

function startedItems(line: WaitingMessage, end: WorkEnd | 'told' | null | undefined): WorkItem[] {
  if (end === 'told') return []
  if (!end) return line.reason === 'chat_deleted' ? [refusedItem(line, line.reason)] : []
  const { last, earlier, isCut, isWaiting, own, note } = end
  const before = earlier.map(progress => ({ line: line.id, progress, isNewest: false, stoppedBy: null }))
  if (isCut) return [...before, { line: line.id, progress: synthetic(line, { state: 'failed', endedAt: last.endedAt ?? line.sentAt, reason: 'chat_deleted' }), isNewest: true, stoppedBy: null, refusal: 'chat_deleted' }]
  return [...before, { line: line.id, progress: last, isNewest: true, stoppedBy: null, ...(isWaiting && { waitsForOwn: true as const }), own, ...(note && { note }) }]
}

export function createWorking({ platform: { db, clock }, store, records, machines, runs, asking, lookLater, follow }: Deps): Working {
  const { search, chats, line } = runs
  const ai = createAi({ platform: { db, clock }, machines, runs })

  async function costs(tx: Tx, accountId: AccountId, { person, from, asked }: { person: AccountId; from: RunId; asked: string }, at: RunId): Promise<void> {
    const [main, usual, place] = [await chats.asker(tx, accountId, from), await settingOf(records, accountId, { tx }), await chats.asker(tx, accountId, at)]
    if (!main || !usual || !place) return
    const own = (await chats.ownWords(tx, accountId, person, { run: await requestAt(tx, chats, accountId, from) })).flatMap(namesIn)
    await ai.checkCosts(tx, accountId, { source: place.source, account: place.account }, { main, usual, isNamed: own.includes(search.nameOf(asked)) })
  }

  line.mayStart(async (tx, accountId, message, run) => {
    if (message.writtenBy?.by !== 'agent' || message.from === null || toSubagent(message)) return
    if (await chats.wasStopped(tx, accountId, message.writtenBy.run)) throw new HttpError(409, WITH_MAIN, 'The chat that gave this work was stopped.')
    const [asked, person] = [message.session, message.person]
    const why = await whyNot(tx, { records, runs, store }, { accountId, main: message.from, person, to: { asked, kind: 'work', run: message.writtenBy.run, sentAt: message.sentAt } })
      ?? (await search.whole(tx, { workspace: accountId, person }, asked) ? null : 'chat_closed')
      ?? ((await chats.asker(tx, accountId, run.id))?.byHand ? null : 'not_for_work')
    if (why) throw new HttpError(409, why, refusedBecause(why))
    await costs(tx, accountId, { person, from: message.writtenBy.run, asked }, run.id).catch((error: unknown) => {
      throw error instanceof NotStarted ? new HttpError(409, error.answer.reason, error.answer.text) : error
    })
    await lookLater(tx, accountId, message.from, new Date(clock.now().getTime() + CANT_START_MS))
  })

  async function mayGive(tx: Tx, { workspace: accountId, person, runId }: Pick<Holding, 'workspace' | 'person' | 'runId'>, asked: string, before: ReadonlySet<string>): Promise<void> {
    const name = search.nameOf(asked)
    if (await store.isSubagent(tx, accountId, asked)) throw no(`${name} is a sub-agent. Only the chat that started it gives it work, by its short name there, such as A1.`)
    if (!await search.whole(tx, { workspace: accountId, person }, asked)) throw no(missing(name))
    const newest = (await chats.newest(tx, accountId, [asked])).get(asked)
    if (!newest || !(await chats.asker(tx, accountId, newest.runId))?.byHand) throw no(`${name} takes no work from other chats, because it is a build or a chat with its own rules. You can still ask it a question: send the message with the kind “ask”.`)
    if (before.has(asked)) throw no(`Your work comes from ${name}, so you can’t give work back to it. Do it here, or write in your answer what is left to do.`)
    await costs(tx, accountId, { person, from: runId, asked }, newest.runId)
  }

  async function mayGiveMore(tx: Tx, held: Pick<Holding, 'workspace' | 'person' | 'session' | 'runId'>, asked: string, first: First): Promise<void> {
    if (!first.isWhole) throw no('Legan can’t tell any more which chat this work came from, because an earlier turn is gone, so you can’t give work to another chat here. Do it here, or ask the person to go on with a new message.')
    if (await isStopped(tx, { accountId: held.workspace, main: held.session, asked, request: first.run })) throw no(talkStoppedText(search.nameOf(asked)))
    await mayGive(tx, held, asked, first.chats)
    if (await countBeforeSend(tx, runs.line, held.workspace, first.run) >= MESSAGES_PER_REQUEST) throw no(`This request of the person already sent ${MESSAGES_PER_REQUEST} messages to other chats, and that is the most for one request. Finish with what you have, or ask the person to go on with a new message.`)
  }

  async function putInLine(tx: Tx, { workspace: accountId, person, session: main, runId }: Pick<Holding, 'workspace' | 'person' | 'session' | 'runId'>, asked: string, message: string, request: RunId): Promise<RunId> {
    const before = (await store.works(tx, accountId, main)).filter(row => row.asked === asked && row.mainRun === runId).length
    const key = createHash('sha256').update(JSON.stringify(['work', runId, asked, message, before])).digest('hex')
    const { message: put } = await line.put(tx, accountId, { session: asked, person, from: main, writtenBy: { by: 'agent', run: runId }, key: `subagents:work:${key}`, countsFor: request, message: message.trim(), carries: [] })
    await store.addAsk(tx, accountId, { kind: 'work', mainSession: main, key, startedBy: person, mainRun: runId, requestRun: request, asked, talk: talkOf(main, asked), run: put.id as RunId, at: clock.now() })
    await lookLater(tx, accountId, main, new Date(clock.now().getTime() + CANT_START_MS))
    return put.id as RunId
  }

  const fits = (message: string): void => {
    if (message.length > chats.messageLimit) throw no(`The message is longer than ${chats.messageLimit.toLocaleString('en-US')} characters. Shorten it.`)
  }
  const saidWhy = (asked: string) => (error: unknown): never => {
    if (error instanceof HttpError && error.code === 'chat_deleted') throw no(missing(search.nameOf(asked)))
    throw error instanceof NotStarted ? no(error.answer.text) : error
  }

  const isGone = (held: HeldBy | undefined): held is HeldBy => !!held && dueOf(held) <= clock.now()

  async function previous(tx: Tx, { workspace: accountId, session: main, runId }: Holding, asked: string, message: string) {
    const known = new Map((await line.of(tx, accountId, main)).map(one => [one.id, one]))
    const gave = (await store.works(tx, accountId, main)).filter(row => row.asked === asked)
    const same = gave.filter(row => known.get(row.run)?.message === message.trim())
    const waiting = same.map(row => known.get(row.run)!).find(one => one.state === 'waiting')
    if (waiting || !same.length) return { waiting, hasIt: !!waiting }
    const items = new Map((await workItems(tx, { store, runs, follow }, accountId, main, { these: same, tx })).flatMap(item => (item.isNewest ? [[item.line, item] as const] : [])))
    const hasIt = ({ run, mainRun }: AskRow, state: string = items.get(run)?.progress.state ?? '') => GOES_ON.has(state) || (mainRun === runId && MAY_BE_DONE.has(state))
    const has = same.filter(row => hasIt(row))
    return { waiting, hasIt: has.length > 0, waitsForOwn: has.some(({ run }) => items.get(run)?.waitsForOwn) }
  }

  async function given(tx: Tx, held: Holding, asked: string, message: string): Promise<string> {
    const { workspace: accountId, session: main, runId } = held
    const name = search.nameOf(asked)
    const now = await asking.allowed(tx, held)
    const { waiting, hasIt, waitsForOwn } = await previous(tx, held, asked, message)
    const heldNow = async () => (await line.held(tx, accountId, [asked])).get(asked)
    if (waiting) {
      const before = await heldNow()
      await line.put(tx, accountId, waiting, { besideLost: isGone(before) })
      const after = await heldNow()
      if (isGone(after)) return heldBackText(name, after)
      await tellAnew(tx, accountId, main, waiting.id as RunId, 'cant_start')
      return before && !after ? startsNowText(name) : againText(name)
    }
    if (hasIt) return againText(name, waitsForOwn)
    await asking.allowed(tx, held, { asked, kind: 'work', run: runId })
    await mayGiveMore(tx, held, asked, now.first)
    const put = await putInLine(tx, held, asked, message, now.first.run)
    const waits = await heldNow()
    if (isGone(waits)) {
      await tell(tx, accountId, main, runId, [{ run: put, what: 'cant_start', hasWords: false }], clock.now())
      return heldBackText(name, waits)
    }
    return sentText(name, !!(await chats.newest(tx, accountId, [asked])).get(asked)?.goesOn)
  }

  return {
    async send(held, asked, message) {
      fits(message)
      return db.tx(async tx => {
        await store.hold(tx, held.workspace, held.session)
        return once(tx, held, () => given(tx, held, asked, message))
      }).catch(saidWhy(asked))
    },

    async check(tx, held, asked, message) {
      fits(message)
      await store.hold(tx, held.workspace, held.session)
      const { hasIt, waitsForOwn } = await previous(tx, held, asked, message)
      if (hasIt) return againText(search.nameOf(asked), waitsForOwn)
      await mayGiveMore(tx, held, asked, (await asking.allowed(tx, held)).first).catch(saidWhy(asked))
      return null
    },

    async sendAgreed({ accountId, person, main, asked, message, run }, { still, also }) {
      await db.tx(async tx => {
        await still(tx)
        const held = { workspace: accountId, person, session: main, runId: run }
        const first = await firstRequest(tx, chats, accountId, run)
        await mayGiveMore(tx, held, asked, first)
        await line.hold(tx, accountId, asked)
        await also(tx)
        await putInLine(tx, held, asked, message, first.run)
      })
    },

    async takeBack(held, asked) {
      const { workspace: accountId, person, session: main, runId } = held
      return db.tx(async tx => {
        await store.hold(tx, accountId, main)
        const own = await chats.asker(tx, accountId, runId)
        if (!own?.works || own.person !== person || own.sessionId !== main) throw closed()
        return once(tx, held, async () => {
          const rows = (await store.works(tx, accountId, main)).filter(row => row.asked === asked)
          const taken = await line.stop(tx, accountId, rows.map(({ run }) => run), 'taken_back')
          if (!taken.length) throw no(noneWaitsText(search.nameOf(asked)))
          return takenBackText(search.nameOf(asked), taken.length)
        })
      })
    },

    async stopping(tx, accountId, main, which) {
      const waits = new Set((await line.of(tx, accountId, main)).flatMap(({ id, state }) => (state === 'waiting' ? [id] : [])))
      const goes = await which((await store.works(tx, accountId, main)).filter(({ run }) => waits.has(run)), tx)
      return { chats: goes.map(({ asked }) => asked), questions: [], async end() {
        await line.stop(tx, accountId, goes.map(({ run }) => run), 'with_main')
      } }
    },
  }
}
