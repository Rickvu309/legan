import type { Hono } from 'hono'
import type { SubagentsChat } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type Env, type Platform } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { createStop } from './stop.ts'
import { requestOf, type Store } from './store.ts'
import type { Waits } from './wake.ts'

type Deps = {
  platform: Pick<Platform, 'db'>
  accounts: Pick<IdentityHandle, 'requireAccount'>
  store: Store
  runs: Pick<RunsHandle, 'chats'>
  waits: (accountId: AccountId, person: AccountId, mainSession: string) => Promise<Waits | null>
  stops: Pick<ReturnType<typeof createStop>, 'stop' | 'stopAll'>
}

const notHere = () => new HttpError(404, 'not_here', 'This chat has no sub-agents.')

export function createChatRoutes({ platform: { db }, accounts, store, runs, waits, stops }: Deps) {
  async function usedFor(accountId: AccountId, main: string) {
    const turns = await runs.chats.progress(db, accountId, [main])
    const last = turns.at(-1)
    if (!last) return { all: 0, cached: 0, notCounted: 0 }
    const request = requestOf(last)
    const own = turns.filter(turn => requestOf(turn) === request).map(({ runId }) => runId)
    return runs.chats.used(db, accountId, [...own, ...await store.runsOf(db, accountId, request)])
  }

  async function chatOf(accountId: AccountId, session: string): Promise<SubagentsChat | null> {
    const main = await store.mainOf(db, accountId, session)
    if (main) {
      const row = (await store.every(db, accountId, main)).findLast(start => start.session === session)
      return row?.startedBy === accountId ? { subagent: { of: main, stoppedBy: row.stoppedBy } } : null
    }
    const seen = await waits(accountId, accountId, session)
    return seen && { main: { ...seen, used: await usedFor(accountId, session) } }
  }

  return (app: Hono<Env>): void => {
    app.get('/subagents/chats/:id', async c => {
      const accountId = await accounts.requireAccount(c)
      const chat = store.on(accountId) ? await chatOf(accountId, c.req.param('id')) : null
      if (!chat) throw notHere()
      return c.json(chat, 200, { 'cache-control': 'no-store' })
    })
    app.post('/subagents/chats/:id/stop', async c => {
      const accountId = await accounts.requireAccount(c)
      const session = c.req.param('id')
      const main = await store.mainOf(db, accountId, session)
      if (!main) throw notHere()
      return c.json({ stopped: await stops.stop(accountId, accountId, main, session, 'person') ? 1 : 0 })
    })
    app.post('/subagents/chats/:id/stop-all', async c => {
      const accountId = await accounts.requireAccount(c)
      const session = c.req.param('id')
      if (await store.kinOf(db, accountId, session) !== 'main') throw notHere()
      return c.json({ stopped: await stops.stopAll(accountId, accountId, session) })
    })
  }
}
