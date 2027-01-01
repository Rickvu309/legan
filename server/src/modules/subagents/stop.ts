import type { AccountId, Platform, RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Asking } from './ask.ts'
import { once } from './calls.ts'
import type { Holding } from './keys.ts'
import type { Next } from './next.ts'
import { askedBy } from './wake.ts'
import type { StartRow, StoppedBy, Store } from './store.ts'

type Deps = { platform: Pick<Platform, 'db'>; store: Store; runs: Pick<RunsHandle, 'chats' | 'line' | 'stopTogether'>; next: Pick<Next, 'waiting' | 'stop'>; others: readonly Pick<Asking, 'stop'>[]; keepIfWaited: (tx: Tx, accountId: AccountId, main: string, session: string) => Promise<void> }
type Asked = Pick<StartRow, 'session' | 'startedBy' | 'mainRun'>
type Which = <One extends Asked>(ones: readonly One[], tx: Tx) => readonly One[] | Promise<readonly One[]>

export type Stopped = { chats: number; unread: number; isPersons: boolean }
type More = { main?: boolean; also?: (tx: Tx) => Promise<void> }

const ofOne = (session: string, person: AccountId): Which => rows => rows.filter(row => row.session === session && row.startedBy === person)

export function createStop({ platform, store, runs, next, others, keepIfWaited }: Deps) {
  async function stopIn(tx: Tx, accountId: AccountId, mainSession: string, by: StoppedBy, which: Which, { main = false, also }: More = {}): Promise<Stopped> {
    await store.hold(tx, accountId, mainSession)
    const waiting = (await next.waiting(tx, { accountId, main: mainSession })).map(message => ({ message, session: message.session, startedBy: message.person, mainRun: message.writtenBy?.by === 'agent' ? message.writtenBy.run : '' as RunId }))
    const ending = await which(waiting, tx)
    const sessions = [...new Set([...(await store.latest(tx, accountId, mainSession)).map(row => row.session), ...(main ? [mainSession] : [])])]
    if (waiting.length) await runs.line.lockChats(tx, accountId, sessions)
    const newest = await runs.chats.newest(tx, accountId, sessions)
    const rows = await which(await store.latest(tx, accountId, mainSession), tx)
    if (!rows.length && !ending.length && !also) return { chats: 0, unread: 0, isPersons: false }
    const isPersons = async (session: string, run: RunId) => !askedBy((await store.every(tx, accountId, mainSession)).starts, await runs.chats.progress(tx, accountId, [session])).has(run)
    const ofPerson = new Set<string>()
    if (by === 'main_agent') for (const { session } of rows) if (newest.get(session)?.goesOn && await isPersons(session, newest.get(session)!.runId)) ofPerson.add(session)
    const goes = [...newest.values()].filter(run => run.goesOn && !ofPerson.has(run.sessionId) && (run.sessionId === mainSession ? run.state !== 'waiting_input' : rows.some(row => row.session === run.sessionId)))
    const stopped = new Set(goes.map(run => run.sessionId))
    const ended = new Set<string>()
    const endMessages = async () => {
      for (const id of await next.stop(tx, accountId, ending.map(({ message }) => message.id), by)) ended.add(id)
    }
    await runs.stopTogether(tx, accountId, goes.map(run => run.runId), async ({ asked }) => {
      await endMessages()
      return asked === newest.get(mainSession)?.runId ? true : 'keeps_messages'
    })
    await endMessages()
    for (const { message } of ending) if (ended.has(message.id)) stopped.add(message.session)
    for (const { message } of waiting) if (!ending.some(one => one.message === message) && stopped.has(message.session)) await runs.line.put(tx, accountId, message)
    await store.stopped(tx, accountId, rows.filter(row => by === 'with_main' || (stopped.has(row.session) && !ofPerson.has(row.session))).map(row => row.run), by)
    await also?.(tx)
    return { chats: stopped.size - Number(stopped.has(mainSession)), unread: ended.size, isPersons: ofPerson.size > 0 }
  }
  const stopThose = (...[accountId, mainSession, by, which, more]: [AccountId, string, StoppedBy, Which, More?]): Promise<number> => platform.db.tx(async tx => (await stopIn(tx, accountId, mainSession, by, which, more)).chats)

  return {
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
      const stopped = await stopThose(accountId, mainSession, 'with_main', rows => rows.filter(row => row.startedBy === person), { main: true })
      for (const other of others) await other.stop(accountId, mainSession, row => row.startedBy === person)
      return stopped
    },
    async afterMain({ accountId, sessionId, runId }: { accountId: AccountId; sessionId: string; runId: RunId }): Promise<void> {
      for (const other of others) await other.stop(accountId, sessionId, async (row, tx) => (await runs.chats.notAfter(tx, accountId, runId, [row.mainRun])).has(row.mainRun))
      await stopThose(accountId, sessionId, 'with_main', async (rows, tx) => {
        const until = await runs.chats.notAfter(tx, accountId, runId, rows.map(row => row.mainRun))
        return rows.filter(row => until.has(row.mainRun))
      })
    },
    async afterDeletion({ accountId, sessionId }: { accountId: AccountId; sessionId: string }): Promise<void> {
      await stopThose(accountId, sessionId, 'with_main', rows => rows, { also: tx => store.forget(tx, accountId, sessionId) })
      const main = await store.mainOf(platform.db, accountId, sessionId)
      if (main) await stopThose(accountId, main, 'person', rows => rows.filter(row => row.session === sessionId), { also: async tx => {
        await keepIfWaited(tx, accountId, main, sessionId)
        await store.forget(tx, accountId, main, sessionId)
      } })
    },
  }
}
