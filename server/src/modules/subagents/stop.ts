import type { AccountId, Platform, RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Asking } from './ask.ts'
import type { Building } from './building.ts'
import { once } from './calls.ts'
import { endedBefore, endedByItsComputer } from './goesOn.ts'
import type { Holding } from './keys.ts'
import { stopWithMain } from './mainStop.ts'
import type { Next } from './next.ts'
import { isThere } from './talkPairs.ts'
import { askedBy } from './wake.ts'
import { SESSION, type StartRow, type StoppedBy, type Stopping, type Store } from './store.ts'

type Deps = { platform: Pick<Platform, 'db'>; store: Store; records: Pick<WorkspaceHandle, 'get'>; runs: Pick<RunsHandle, 'chats' | 'line' | 'stopTogether'>; next: Pick<Next, 'waiting' | 'stop'>; others: readonly Pick<Asking, 'stopping'>[]; builds: Pick<Building, 'stop'>; keepIfWaited: (tx: Tx, accountId: AccountId, main: string, session: string) => Promise<void> }
export type Asked = Pick<StartRow, 'startedBy' | 'mainRun'> & { session?: string }
export type Which = <One extends Asked>(ones: readonly One[], tx: Tx) => readonly One[] | Promise<readonly One[]>

export type Stopped = { chats: number; stopping: boolean; unread: number; mayHaveRead: boolean; isPersons: boolean; goesOn: boolean }
type More = { main?: boolean; mainRun?: RunId; withOthers?: boolean; also?: (tx: Tx) => Promise<void> }

const ofOne = (session: string, person: AccountId): Which => rows => rows.filter(row => row.session === session && row.startedBy === person)

export function createStop({ platform, store, records, runs, next, others, builds, keepIfWaited }: Deps) {
  async function stopIn(tx: Tx, accountId: AccountId, mainSession: string, by: StoppedBy, which: Which, { main = false, mainRun, withOthers = false, also }: More = {}): Promise<Stopped> {
    await store.hold(tx, accountId, mainSession)
    const waiting = (await next.waiting(tx, { accountId, main: mainSession })).map(message => ({ message, session: message.session, startedBy: message.person, mainRun: message.writtenBy?.by === 'agent' ? message.writtenBy.run : '' as RunId }))
    const ending = await which(waiting, tx)
    const ends: Stopping[] = []
    for (const other of withOthers ? others : []) ends.push(await other.stopping(tx, accountId, mainSession, which))
    const sessions = [...new Set([...(await store.latest(tx, accountId, mainSession)).map(row => row.session), ...(main ? [mainSession] : [])])]
    const beside = ends.flatMap(({ chats }) => chats)
    const questions = ends.flatMap(one => one.questions)
    if (waiting.length || beside.length) await runs.line.lockChats(tx, accountId, [...sessions, ...beside])
    const newest = await runs.chats.newest(tx, accountId, sessions)
    const candidates: StartRow[] = by === 'with_main' ? (await store.every(tx, accountId, mainSession)).starts : await store.latest(tx, accountId, mainSession)
    const latest = new Map(candidates.map(row => [row.session, row.run]))
    const selected = await which(candidates, tx)
    const rows = selected.filter(row => latest.get(row.session) === row.run)
    const endOthers = async () => {
      for (const one of ends.splice(0)) await one.end()
    }
    if (!selected.length && !ending.length && !also) {
      await endOthers()
      return { chats: 0, stopping: false, unread: 0, mayHaveRead: false, isPersons: false, goesOn: false }
    }
    const isPersons = async (session: string, run: RunId) => !askedBy((await store.every(tx, accountId, mainSession)).starts, await runs.chats.progress(tx, accountId, [session])).has(run)
    const ofPerson = new Set<string>()
    if (by === 'main_agent') for (const { session } of rows) if (newest.get(session)?.goesOn && await isPersons(session, newest.get(session)!.runId)) ofPerson.add(session)
    const goes = [...newest.values()].filter(run => run.goesOn && !ofPerson.has(run.sessionId) && (run.sessionId === mainSession ? run.state !== 'waiting_input' : rows.some(row => row.session === run.sessionId)))
    let stopping = false
    const stopped = new Set<string>()
    const sessionsByRun = new Map(goes.map(run => [run.runId, run.sessionId]))
    const ended = new Set<string>()
    const endMessages = async () => {
      await endOthers()
      for (const id of await next.stop(tx, accountId, ending.map(({ message }) => message.id), by)) ended.add(id)
    }
    await runs.stopTogether(tx, accountId, goes.map(run => run.runId), async ({ asked, alreadyStopping }) => {
      if (alreadyStopping) stopping = true
      else stopped.add(sessionsByRun.get(asked)!)
      await endMessages()
      return asked === newest.get(mainSession)?.runId ? true : 'keeps_messages'
    }, questions)
    await endMessages()
    const goesOn = by === 'main_agent' && !goes.length && ended.size > 0 && await runs.line.ownWaits(tx, accountId, ending[0]!.session) === 'goes'
    const canceled = by !== 'with_main' && ending.find(({ message }) => ended.has(message.id))
    if (canceled && !stopped.has(canceled.session)) {
      const turns = await runs.chats.progress(tx, accountId, [canceled.session])
      const last = turns.at(-1)
      if (last && endedByItsComputer(last) && !endedBefore(last)) {
        const { starts } = await store.every(tx, accountId, mainSession)
        if (askedBy(starts, turns).has(last.runId)) stopped.add(canceled.session)
      }
    }
    const affected = rows.filter(row => stopped.has(row.session)).map(row => row.run)
    if (by === 'with_main') await stopWithMain(tx, accountId, mainRun ?? newest.get(mainSession)?.runId, selected.map(row => row.run), affected)
    else await store.stopped(tx, accountId, affected, by)
    for (const { message } of ending) if (ended.has(message.id)) stopped.add(message.session)
    for (const { message } of waiting) if (!ending.some(one => one.message === message) && stopped.has(message.session)) await runs.line.put(tx, accountId, message)
    await also?.(tx)
    return { chats: stopped.size - Number(stopped.has(mainSession)), stopping, unread: ended.size, mayHaveRead: ending.some(({ message: { id, state } }) => state === 'handed' && !ended.has(id)), isPersons: ofPerson.size > 0, goesOn }
  }
  const stopThose = (...[accountId, mainSession, by, which, more]: [AccountId, string, StoppedBy, Which, More?]): Promise<number> => platform.db.tx(async tx => (await stopIn(tx, accountId, mainSession, by, which, more)).chats)

  return {
    async atTake(tx: Tx, accountId: AccountId, sessionId: string, writer: RunId): Promise<'goes' | 'stays' | 'back'> {
      if (!await runs.chats.wasStopped(tx, accountId, writer)) return 'goes'
      return sessionId.startsWith(SESSION) ? 'stays' : 'back'
    },
    async stop(accountId: AccountId, person: AccountId, mainSession: string, session: string, by: Exclude<StoppedBy, 'with_main'>): Promise<boolean> {
      return await stopThose(accountId, mainSession, by, ofOne(session, person)) > 0
    },
    async stopFor(held: Holding, session: string, says: (ended: Omit<Stopped, 'chats'> & { isStopped: boolean }) => string): Promise<string> {
      const { workspace: accountId, person, session: main } = held
      return platform.db.tx(async tx => {
        await store.hold(tx, accountId, main)
        return once(tx, held, async () => {
          const { chats, ...ended } = await stopIn(tx, accountId, main, 'main_agent', ofOne(session, person))
          return says({ isStopped: chats > 0, ...ended })
        })
      })
    },
    async stopAll(accountId: AccountId, person: AccountId, mainSession: string): Promise<number> {
      const which: Which = rows => rows.filter(row => row.startedBy === person)
      const chats = await stopThose(accountId, mainSession, 'with_main', which, { main: true, withOthers: true })
      await builds.stop(accountId, mainSession, which)
      return chats
    },
    async afterMain({ accountId, sessionId, runId }: { accountId: AccountId; sessionId: string; runId: RunId }): Promise<void> {
      let person: AccountId | undefined
      const which: Which = async (rows, tx) => {
        if (!rows.length) return rows
        person ??= (await runs.chats.asker(tx, accountId, runId))?.person
        const until = await runs.chats.notAfter(tx, accountId, runId, rows.map(row => row.mainRun))
        return rows.filter(row => row.startedBy === person && until.has(row.mainRun))
      }
      await stopThose(accountId, sessionId, 'with_main', which, { withOthers: true, mainRun: runId })
      await builds.stop(accountId, sessionId, which)
    },
    async afterDeletion({ accountId, sessionId }: { accountId: AccountId; sessionId: string }): Promise<void> {
      const ifGone = (main: string, by: StoppedBy, which: Which, also: (tx: Tx) => Promise<void>) => platform.db.tx(async tx => {
        await store.hold(tx, accountId, main)
        if (!await isThere({ records }, accountId, sessionId, { tx })) await stopIn(tx, accountId, main, by, which, { also })
      })
      await ifGone(sessionId, 'with_main', rows => rows, tx => store.forget(tx, accountId, sessionId))
      const main = await store.mainOf(platform.db, accountId, sessionId)
      if (main) await ifGone(main, 'person', rows => rows.filter(row => row.session === sessionId), async tx => {
        await keepIfWaited(tx, accountId, main, sessionId)
        await store.forget(tx, accountId, main, sessionId)
      })
    },
  }
}
