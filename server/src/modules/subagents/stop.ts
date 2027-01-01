import type { AccountId, Platform, RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Asking } from './ask.ts'
import { once } from './calls.ts'
import type { Holding } from './keys.ts'
import type { Next } from './next.ts'
import type { StartRow, StoppedBy, Store } from './store.ts'

type Deps = { platform: Pick<Platform, 'db'>; store: Store; runs: Pick<RunsHandle, 'chats' | 'line' | 'stopTogether'>; next: Pick<Next, 'waiting' | 'stop'>; others: readonly Pick<Asking, 'stop'>[] }
type Which = (rows: readonly StartRow[], tx: Tx) => readonly StartRow[] | Promise<readonly StartRow[]>

type Stopped = { chats: number; unread: number }
type More = { main?: boolean; also?: (tx: Tx) => Promise<void> }

const ofOne = (session: string, person: AccountId): Which => rows => rows.filter(row => row.session === session && row.startedBy === person)

export function createStop({ platform, store, runs, next, others }: Deps) {
  async function stopIn(tx: Tx, accountId: AccountId, mainSession: string, by: StoppedBy, which: Which, { main = false, also }: More = {}): Promise<Stopped> {
    await store.hold(tx, accountId, mainSession)
    const found = async () => which(await store.latest(tx, accountId, mainSession), tx)
    let rows = await found()
    if (!rows.length && !also) return { chats: 0, unread: 0 }
    const waiting = await next.waiting(tx, { accountId, main: mainSession }, rows.map(row => row.session))
    if (waiting.size) {
      await runs.line.lockChats(tx, accountId, [...rows.map(row => row.session), ...(main ? [mainSession] : [])])
      rows = await found()
    }
    const newest = await runs.chats.newest(tx, accountId, [...rows.map(row => row.session), ...(main ? [mainSession] : [])])
    const goes = [...newest.values()].filter(run => run.goesOn && !(run.sessionId === mainSession && run.state === 'waiting_input'))
    const stopped = new Set(goes.map(run => run.sessionId))
    let unread = 0
    const endWaiting = async (session: string) => {
      const { length } = await next.stop(tx, accountId, waiting.get(session) ?? [], by)
      unread += length
      if (length) stopped.add(session)
    }
    await runs.stopTogether(tx, accountId, goes.map(run => run.runId), async ({ asked }) => {
      await endWaiting(goes.find(run => run.runId === asked)!.sessionId)
      return true
    })
    for (const session of waiting.keys()) await endWaiting(session)
    await store.stopped(tx, accountId, rows.filter(row => by === 'with_main' || stopped.has(row.session)).map(row => row.run), by)
    await also?.(tx)
    return { chats: rows.filter(row => stopped.has(row.session)).length, unread }
  }
  const stopThose = (...[accountId, mainSession, by, which, more]: [AccountId, string, StoppedBy, Which, More?]): Promise<number> => platform.db.tx(async tx => (await stopIn(tx, accountId, mainSession, by, which, more)).chats)

  return {
    async stop(accountId: AccountId, person: AccountId, mainSession: string, session: string, by: Exclude<StoppedBy, 'with_main'>): Promise<boolean> {
      return await stopThose(accountId, mainSession, by, ofOne(session, person)) > 0
    },
    async stopFor(held: Holding, session: string, says: (ended: { isStopped: boolean; unread: number }) => string): Promise<string> {
      const { workspace: accountId, person, session: main } = held
      return platform.db.tx(async tx => {
        await store.hold(tx, accountId, main)
        return once(tx, held, async () => {
          const { chats, unread } = await stopIn(tx, accountId, main, 'main_agent', ofOne(session, person))
          return says({ isStopped: chats > 0, unread })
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
      if (main) await stopThose(accountId, main, 'person', rows => rows.filter(row => row.session === sessionId), { also: tx => store.forget(tx, accountId, main, sessionId) })
    },
  }
}
