import type { AccountId, Platform, RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import { once } from './calls.ts'
import type { Holding } from './keys.ts'
import type { StartRow, StoppedBy, Store } from './store.ts'

type Asked = Pick<StartRow, 'mainRun' | 'startedBy'>
type Other = { stop(accountId: AccountId, main: string, which: (row: Asked, tx: Tx) => boolean | Promise<boolean>): Promise<void> }
type Deps = { platform: Pick<Platform, 'db'>; store: Store; runs: Pick<RunsHandle, 'chats' | 'stopTogether'>; others: readonly Other[] }
type Which = (rows: readonly StartRow[], tx: Tx) => readonly StartRow[] | Promise<readonly StartRow[]>

type More = { main?: boolean; also?: (tx: Tx) => Promise<void> }

export function createStop({ platform, store, runs, others }: Deps) {
  async function stopIn(tx: Tx, accountId: AccountId, mainSession: string, by: StoppedBy, which: Which, { main = false, also }: More = {}): Promise<number> {
    await store.hold(tx, accountId, mainSession)
    const rows = await which(await store.latest(tx, accountId, mainSession), tx)
    if (!rows.length && !also) return 0
    const newest = await runs.chats.newest(tx, accountId, [...rows.map(row => row.session), ...(main ? [mainSession] : [])])
    const goes = [...newest.values()].filter(run => run.goesOn && !(run.sessionId === mainSession && run.state === 'waiting_input'))
    await runs.stopTogether(tx, accountId, goes.map(run => run.runId), () => true)
    const stopped = new Set(goes.map(run => run.sessionId))
    await store.stopped(tx, accountId, rows.filter(row => by === 'with_main' || stopped.has(row.session)).map(row => row.run), by)
    await also?.(tx)
    return rows.filter(row => stopped.has(row.session)).length
  }
  const stopThose = (...[accountId, mainSession, by, which, more]: [AccountId, string, StoppedBy, Which, More?]): Promise<number> => platform.db.tx(tx => stopIn(tx, accountId, mainSession, by, which, more))

  return {
    async stop(accountId: AccountId, person: AccountId, mainSession: string, session: string, by: Exclude<StoppedBy, 'with_main'>, held?: Holding): Promise<boolean> {
      const which: Which = rows => rows.filter(row => row.session === session && row.startedBy === person)
      if (!held) return await stopThose(accountId, mainSession, by, which) > 0
      return platform.db.tx(async tx => {
        await store.hold(tx, accountId, mainSession)
        return await once(tx, held, async () => String(await stopIn(tx, accountId, mainSession, by, which) > 0)) === 'true'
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
