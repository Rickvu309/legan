import type { AccountId, Module, RunId, Tx } from '../../platform/index.ts'
import { BUILD_ENDED_TOPIC, factory } from '../factory/index.ts'
import { identity } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { createChatRoutes } from './chat.ts'
import { findAndRead } from './findAndRead.ts'
import { createAsking } from './ask.ts'
import { createBuilding } from './building.ts'
import { buildTools } from './buildTools.ts'
import type { Holding } from './keys.ts'
import { createWorking } from './work.ts'
import { createStart, type StartAnswer, type StartAsk, type Subagent } from './start.ts'
import { createStop } from './stop.ts'
import { createStore, wakeId } from './store.ts'
import { closedTo, openTitle } from './titles.ts'
import { createWakeUp, type Waits } from './wake.ts'
import { createConsent, createSend } from './consent.ts'
import { createWishes } from './wishes.ts'

export type ListedSubagent = Omit<Subagent, 'title'> & { title: string | null; state: string; goesOn: boolean; clean: boolean; isOfOther: boolean }

export type SubagentsHandle = {
  start(accountId: AccountId, ask: StartAsk, done?: (tx: Tx, note: string | undefined) => Promise<void>): Promise<StartAnswer>
  list(accountId: AccountId, run: RunId): Promise<ListedSubagent[]>
  stop(accountId: AccountId, person: AccountId, mainSession: string, session: string, by: 'person' | 'main_agent', held?: Holding): Promise<boolean>
  stopAll(accountId: AccountId, person: AccountId, mainSession: string): Promise<number>
  wakeId(requestRun: string, name: string): string
  waits(accountId: AccountId, person: AccountId, mainSession: string): Promise<Waits | null>
}

export const subagents: Module<SubagentsHandle> = {
  name: 'subagents',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const work = use(runs)
    const { mode, accounts } = platform.config.subagents
    if (mode !== 'off') work.search.openFor(mode === 'on' ? 'all' : accounts)
    const store = createStore(platform)
    const records = use(workspace)
    const wakeUp = createWakeUp({ platform, store, records, machines: use(machines), runs: work, askAgain: chat => asking.again(chat), building: () => building })
    const asking = createAsking({ platform, store, records, machines: use(machines), runs: work, lookLater: wakeUp.later.add })
    const giving = createWorking({ platform, store, records, machines: use(machines), runs: work, asking, lookLater: wakeUp.later.add })
    const plans = use(factory)
    const building = createBuilding({ platform, store, records, machines: use(machines), runs: work, factory: plans, lookLater: wakeUp.later.add })
    platform.outbox.on<{ accountId: AccountId; askedBy: RunId }>(BUILD_ENDED_TOPIC, async ({ payload: { accountId, askedBy } }) => {
      const main = await work.chats.asker(platform.db, accountId, askedBy)
      if (main) await wakeUp.look(accountId, main.sessionId)
    })
    work.brings(wakeUp.brings)
    wakeUp.listen()
    const { afterDeletion, afterMain, stop, stopAll: stopEvery } = createStop({ platform, store, runs: work, others: [asking, giving, building] })
    const wishes = createWishes({ platform, store, records, runs: work, send: createSend({ asking, giving }), lookLater: wakeUp.later.add })
    const consent = createConsent({ db: platform.db, runs: work, wishes, asking, giving })
    const stopAll: SubagentsHandle['stopAll'] = async (accountId, person, mainSession) => {
      const count = await stopEvery(accountId, person, mainSession)
      await wishes.stopped(accountId, mainSession)
      return count
    }
    platform.outbox.on<Parameters<typeof afterMain>[0]>('runs.stopped.subagents', async ({ payload }) => {
      await afterMain(payload)
      await wishes.stopped(payload.accountId, payload.sessionId, payload.runId)
    })
    platform.outbox.on<Parameters<typeof afterDeletion>[0]>('runs.removed.subagents', async ({ payload }) => {
      const main = await store.mainOf(platform.db, payload.accountId, payload.sessionId)
      await asking.removed(payload.accountId, payload.sessionId)
      await building.removed(payload.accountId, payload.sessionId)
      await afterDeletion(payload)
      await wishes.removed(payload.accountId, payload.sessionId)
      if (main) await wakeUp.look(payload.accountId, main, true)
    })
    const handle: SubagentsHandle = {
      start: createStart({ platform, store, records, machines: use(machines), runs: work, lookLater: wakeUp.later.add }),
      async list(accountId, run) {
        const main = await work.chats.asker(platform.db, accountId, run)
        if (!main) return []
        const rows = (await store.latest(platform.db, accountId, main.sessionId)).filter(row => row.startedBy === main.person)
        const sessions = rows.map(row => row.session)
        const documentId = (await work.get(accountId, run))?.documentId ?? null
        const [newest, outside, closed] = await Promise.all([work.chats.newest(platform.db, accountId, sessions), work.chats.holdOutside(platform.db, accountId, sessions), closedTo(work, { accountId, person: main.person, documentId }, rows.flatMap(row => row.from))])
        return rows.flatMap(({ session, title, number, from }) => {
          const its = newest.get(session)
          return its ? [{ session, title: openTitle({ title, from }, closed), number, run: its.runId, state: its.state, goesOn: its.goesOn, clean: !outside.has(session), isOfOther: its.person !== main.person }] : []
        })
      },
      stop,
      stopAll,
      wakeId,
      waits: wakeUp.waits,
    }
    const tools = findAndRead({ platform, records, work, store, asking, giving, consent, subagents: handle, builds: { isOpen: building.isOpen, tools: chat => buildTools({ platform, runs: work, machines: use(machines), building }, chat) }, questionFor: (held, session) => wakeUp.questionFor(platform.db, { accountId: held.workspace, main: held.session }, session) })
    const chatRoutes = createChatRoutes({ platform, accounts: use(identity), store, runs: work, waits: wakeUp.waits, builds: building, wishes, stops: { stop, stopAll } })
    return {
      ...handle,
      routes(app) {
        tools.routes?.(app)
        chatRoutes(app)
      },
      erase: { personal: { subagents_starts: { person: 'started_by' }, subagents_runs: { person: 'person_id' }, subagents_asks: { person: 'started_by' }, subagents_wishes: { person: 'person_id' }, subagents_builds: { person: 'started_by' } } },
    }
  },
}
