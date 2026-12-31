import type { AccountId, Module, RunId } from '../../platform/index.ts'
import { machines } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { findAndRead } from './findAndRead.ts'
import { createStart, type StartAnswer, type StartAsk, type Subagent } from './start.ts'
import { createStop } from './stop.ts'
import { createStore, wakeId } from './store.ts'

export type ListedSubagent = Subagent & { state: string; goesOn: boolean; clean: boolean }

export type SubagentsHandle = {
  start(accountId: AccountId, ask: StartAsk): Promise<StartAnswer>
  list(accountId: AccountId, run: RunId): Promise<ListedSubagent[]>
  stop(accountId: AccountId, person: AccountId, mainSession: string, session: string, by: 'person' | 'main_agent'): Promise<boolean>
  stopAll(accountId: AccountId, person: AccountId, mainSession: string): Promise<number>
  wakeId(requestRun: string, name: string): string
}

export const subagents: Module<SubagentsHandle> = {
  name: 'subagents',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const work = use(runs)
    const { mode, accounts } = platform.config.subagents
    if (mode !== 'off') work.search.openFor(mode === 'on' ? 'all' : accounts)
    const store = createStore(platform)
    const { afterDeletion, afterMain, stop, stopAll } = createStop({ platform, store, runs: work })
    platform.outbox.on<Parameters<typeof afterMain>[0]>('runs.stopped.subagents', ({ payload }) => afterMain(payload))
    platform.outbox.on<Parameters<typeof afterDeletion>[0]>('runs.removed.subagents', ({ payload }) => afterDeletion(payload))
    const records = use(workspace)
    const handle: SubagentsHandle = {
      start: createStart({ platform, store, records, machines: use(machines), runs: work }),
      async list(accountId, run) {
        const main = await work.chats.asker(platform.db, accountId, run)
        if (!main) return []
        const rows = (await store.latest(platform.db, accountId, main.sessionId)).filter(row => row.startedBy === main.person)
        const sessions = rows.map(row => row.session)
        const [newest, outside] = await Promise.all([work.chats.newest(platform.db, accountId, sessions), work.chats.holdOutside(platform.db, accountId, sessions)])
        return rows.flatMap(({ session, title, number }) => {
          const its = newest.get(session)
          return its ? [{ session, title, number, run: its.runId, state: its.state, goesOn: its.goesOn, clean: !outside.has(session) }] : []
        })
      },
      stop,
      stopAll,
      wakeId,
    }
    return {
      ...handle,
      ...findAndRead({ platform, records, work, store, subagents: handle }),
      erase: { personal: { subagents_starts: { person: 'started_by' }, subagents_runs: { person: 'person_id' } } },
    }
  },
}
