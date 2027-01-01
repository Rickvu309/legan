import { HttpError, type AccountId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { createAi } from './ai.ts'
import { CANT_START_MS, LOST_MS } from './decide.ts'
import type { Brings, HeldBy, Progress, WaitingMessage } from './fromRuns.ts'
import { endedByItsComputer, samePlace } from './goesOn.ts'
import { whyNot } from './mayWrite.ts'
import { NotStarted } from './refused.ts'
import { requestAt } from './request.ts'
import { settingOf } from './setting.ts'
import { SESSION, type EveryStart, type StoppedBy, type Store } from './store.ts'
import { refusedBecause } from './workText.ts'

type Deps = {
  platform: Pick<Platform, 'db' | 'clock'>
  store: Store
  records: Pick<WorkspaceHandle, 'get'>
  machines: MachinesHandle
  runs: RunsHandle
  lookLater: (tx: Tx, accountId: AccountId, mainSession: string, at: Date) => Promise<void>
}
type Chat = { accountId: AccountId; main: string }
export type Unread = { last: WaitingMessage; count: number; reason: string; endedAt: Date; stoppedBy: StoppedBy | null }
export type Over = { session: string; messages: WaitingMessage[]; reason: string; isRestart: boolean }
export type NextMessages = { inside: ReadonlyMap<string, WaitingMessage[]>; goes: ReadonlyMap<string, WaitingMessage[]>; over: Over[]; ended: Unread[]; after: ReadonlyMap<RunId, WaitingMessage> }

const TAKEN_BACK = 'taken_back'
const WITH_MAIN = 'with_main'
const PERSON_FIRST = 'person_first'
const ENDS: Readonly<Record<string, string>> = { failed: 'turn_failed', stopped: 'turn_stopped' }
const OVER: Partial<Record<HeldBy['state'], string>> = { ...ENDS, lost: 'turn_lost' }

const WHY: Readonly<Record<string, string>> = {
  turn_failed: 'its turn before that failed',
  turn_stopped: 'its turn before that was stopped',
  turn_lost: 'it lost contact with its computer',
  chat_stopped: 'the person stopped it',
  [WITH_MAIN]: 'it was stopped together with this chat',
  [PERSON_FIRST]: 'a message of the person waits in its chat first, and only they can let it start',
  turned_off: 'its AI is turned off in Legan',
  only_named: 'the person lets sub-agents use its AI only when they name it',
  costs: 'its AI may cost money for each use',
  plan_limit: 'its AI is at its plan limit',
  not_ready: 'its AI isn’t ready',
}

export const toSubagent = ({ session, from, writtenBy }: Pick<WaitingMessage, 'session' | 'from' | 'writtenBy'>): boolean => from !== null && writtenBy?.by === 'agent' && session.startsWith(SESSION)

export const unreadSays = ({ count, reason }: Pick<Unread, 'count' | 'reason'>): string =>
  `didn’t read ${count === 1 ? 'the message that you sent while it worked' : `the ${count} messages that you sent while it worked`}, because ${WHY[reason] ?? refusedBecause(reason)}. ${count === 1 ? 'Send it again if it is still needed.' : 'Send them again if they are still needed.'}`

export const unclearSays = (name: string, count: number): string =>
  `It isn’t known if ${name} read ${count === 1 ? 'the message' : `the last ${count} messages`} that you sent while it worked. Look at its result before you send ${count === 1 ? 'it' : 'them'} again.`

const no = (code: string) => new HttpError(409, code, refusedBecause(code))

const isOver = (held: HeldBy | undefined, now: Date): held is HeldBy =>
  !!held && !!OVER[held.state] && (held.state !== 'lost' || held.at.getTime() + LOST_MS <= now.getTime())

const unreadOf = (messages: readonly WaitingMessage[], reason: string, endedAt: Date): Unread =>
  ({ last: messages.at(-1)!, count: messages.length, reason, endedAt, stoppedBy: reason === WITH_MAIN ? WITH_MAIN : null })

export const unreadAfter: Brings['unreadAfter'] = (session, { state, reason, stop_requested_at: asked }) =>
  (session.startsWith(SESSION) && !endedByItsComputer({ state, reason, stopAsked: asked !== null }) ? ENDS[state] ?? null : null)

const brokeAfter = ({ session, sentAt }: WaitingMessage, turns: readonly Progress[]): string | null =>
  turns.flatMap(turn => (turn.sessionId === session && turn.endedAt && turn.endedAt > sentAt && !turn.isMoved && !(turn.state === 'stopped' && turn.stopAsked) && !endedByItsComputer(turn) ? ENDS[turn.state] ?? [] : [])).at(-1) ?? null

const grouped = <T>(all: readonly T[], keyOf: (one: T) => string): Map<string, T[]> => {
  const groups = new Map<string, T[]>()
  for (const one of all) groups.set(keyOf(one), [...groups.get(keyOf(one)) ?? [], one])
  return groups
}

export async function nextMessages(q: Queryable, { line, chats }: Pick<RunsHandle, 'line' | 'chats'>, { accountId, main }: Chat, now: Date): Promise<NextMessages> {
  const all = (await line.of(q, accountId, main)).filter(toSubagent)
  const waiting = grouped(all.filter(({ state }) => state === 'waiting'), ({ session }) => session)
  const held = await line.held(q, accountId, [...waiting.keys()])
  const turns = await chats.progress(q, accountId, [...waiting.keys()])
  const over = [...waiting].flatMap(([session, messages]): Over[] => {
    const by = held.get(session)
    const broke = new Map(messages.map(message => [message.id, brokeAfter(message, turns)]))
    const reason = isOver(by, now) ? OVER[by.state]! : [...broke.values()].find(Boolean)
    const last = isOver(by, now) && !by.isOwn && turns.find(({ runId }) => runId === by.run)
    return reason ? [{ session, reason, isRestart: !!last && endedByItsComputer(last), messages: messages.filter(({ id }) => isOver(by, now) || broke.get(id)) }] : []
  })
  const gone = new Set(over.flatMap(({ messages }) => messages.map(({ id }) => id)))
  const ended = all.filter(({ state, reason }) => (state === 'refused' || state === 'stopped') && reason !== TAKEN_BACK)
  const together = grouped(ended, ({ session, reason, endedAt }) => JSON.stringify([session, reason, endedAt]))
  return {
    inside: grouped(all.filter(({ state }) => state === 'handed' || state === 'read' || state === 'unclear'), ({ session }) => session),
    goes: new Map([...waiting].map(([session, messages]) => [session, messages.filter(({ id }) => !gone.has(id))] as const).filter(([, messages]) => messages.length)),
    over,
    after: new Map(all.flatMap(message => (message.startsAfter && (message.state === 'waiting' || message.state === 'started') ? [[message.startsAfter, message] as const] : []))),
    ended: [...together.values()].map(messages => unreadOf(messages, messages[0]!.reason ?? '', messages[0]!.endedAt ?? messages[0]!.sentAt)),
  }
}

export async function messagesOf(q: Queryable, { store, runs: { line } }: { store: Pick<Store, 'ofRequest'>; runs: Pick<RunsHandle, 'line'> }, accountId: AccountId, request: string): Promise<number> {
  const waiting = (await line.notStarted(q, accountId, request)).filter(toSubagent).map(({ key }) => key)
  return waiting.length + await store.ofRequest(q, accountId, request, true, waiting)
}

type FromMain = WaitingMessage & { from: string; writtenBy: { run: RunId } }
const fromMain = (message: WaitingMessage): message is FromMain => toSubagent(message)

export function createNext({ platform: { db, clock }, store, records, machines, runs, lookLater }: Deps) {
  const { chats, line } = runs
  const ai = createAi({ platform: { db, clock }, machines, runs })

  async function notStopped(tx: Tx, accountId: AccountId, { from: main, writtenBy }: FromMain, turns: readonly Progress[]): Promise<void> {
    const stopped = turns.findLast(turn => turn.sessionId === main && !turn.isMoved && (turn.stopAsked || turn.state === 'stopped'))
    if (stopped && (await chats.notAfter(tx, accountId, stopped.runId, [writtenBy.run])).size) throw no(WITH_MAIN)
  }

  async function allowed(tx: Tx, accountId: AccountId, { from: main, writtenBy, session, person }: FromMain, turn: { id: RunId; model: string | null }): Promise<EveryStart> {
    const its = (await store.every(tx, accountId, main)).starts.find(row => row.session === session)
    const why = its ? await whyNot(tx, { records, runs, store }, { accountId, main, person }) : 'chat_closed'
    if (!its || why) throw no(why ?? 'chat_closed')
    const [asker, usual, place] = [await chats.asker(tx, accountId, writtenBy.run), await settingOf(records, accountId, { tx }), await chats.asker(tx, accountId, turn.id)]
    if (!asker || !usual || !place?.source) throw no('not_ready')
    const own = (await chats.ownWords(tx, accountId, person, { run: await requestAt(tx, chats, accountId, writtenBy.run) })).join('\n')
    await ai.check(tx, accountId, { source: place.source, model: turn.model, ...(place.account && { account: place.account }) }, { session, main: asker, usual, message: own }).catch((error: unknown) => {
      throw error instanceof NotStarted ? new HttpError(409, error.answer.reason, error.answer.text) : error
    })
    return its
  }

  line.mayStart(async (tx, accountId, message, run) => {
    if (!fromMain(message)) return
    const { from: main, writtenBy, session, person, key, countsFor } = message
    const turns = await chats.progress(tx, accountId, [main, session])
    await notStopped(tx, accountId, message, turns)
    const broke = brokeAfter(message, turns)
    if (broke) throw no(broke)
    if (await line.ownWaits(tx, accountId, session)) throw no(PERSON_FIRST)
    const its = await allowed(tx, accountId, message, run)
    const now = clock.now()
    await store.add(tx, accountId, { session, run: run.id, title: its.title, mainRun: writtenBy.run, startedBy: person, mainSession: main, key, requestRun: countsFor ?? writtenBy.run, isNext: true, asked: [], each: its.each, at: now })
    await lookLater(tx, accountId, main, new Date(now.getTime() + CANT_START_MS))
  })

  line.startsAt(async (accountId, message, after) => {
    if (!toSubagent(message)) return null
    const ended = (await chats.progress(db, accountId, [message.session])).find(({ runId }) => runId === after)
    const place = ended && endedByItsComputer(ended) ? await samePlace(runs, db, accountId, after) : null
    return place && { pick: place.pick, mark: place.mark }
  })

  const end = async (tx: Tx, accountId: AccountId, over: readonly Over[]): Promise<void> => {
    await line.lockChats(tx, accountId, over.map(({ session }) => session))
    for (const { messages, reason } of over) await line.stop(tx, accountId, messages.map(({ id }) => id), reason)
  }

  return {
    async mayRead(tx: Tx, accountId: AccountId, message: WaitingMessage, turn: { id: RunId; model: string | null }): Promise<void> {
      if (!fromMain(message)) throw no('chat_closed')
      await notStopped(tx, accountId, message, await chats.progress(tx, accountId, [message.from]))
      await allowed(tx, accountId, message, turn)
    },

    of: (q: Queryable, chat: Chat): Promise<NextMessages> => nextMessages(q, runs, chat, clock.now()),

    end,

    async put(tx: Tx, { accountId, main }: Chat, { session, person, run, key, request, message }: { session: string; person: AccountId; run: RunId; key: string; request: RunId; message: string }): Promise<'now' | 'waits'> {
      const used = new Set((await line.of(tx, accountId, main)).filter(({ state }) => state !== 'waiting').map(one => one.key))
      let free = key
      for (let n = 2; used.has(free); n++) free = `${key}:${n}`
      const { isInside } = await line.put(tx, accountId, { session, person, from: main, writtenBy: { by: 'agent', run }, key: free, countsFor: request, message: message.trim(), carries: [] }, { now: true })
      await lookLater(tx, accountId, main, new Date(clock.now().getTime() + CANT_START_MS))
      return isInside ? 'now' : 'waits'
    },

    async endOver(chat: Chat): Promise<void> {
      await db.tx(async tx => {
        await store.hold(tx, chat.accountId, chat.main)
        await end(tx, chat.accountId, (await nextMessages(tx, runs, chat, clock.now())).over)
      })
    },

    async waiting(tx: Tx, { accountId, main }: Chat): Promise<WaitingMessage[]> {
      return (await line.of(tx, accountId, main)).filter(one => (one.state === 'waiting' || one.state === 'handed') && toSubagent(one))
    },

    async stop(tx: Tx, accountId: AccountId, ids: readonly string[], by: StoppedBy): Promise<string[]> {
      const reason = by === 'main_agent' ? TAKEN_BACK : by === 'with_main' ? WITH_MAIN : 'chat_stopped'
      return [...await line.stop(tx, accountId, ids, reason), ...await line.stopInside(tx, accountId, ids, reason)]
    },
  }
}

export type Next = ReturnType<typeof createNext>
