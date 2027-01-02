import type { AccountId, Module, Queryable, RunId, Tx } from '../../platform/index.ts'
import { BUILD_ENDED_TOPIC, factory } from '../factory/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { createAi } from './ai.ts'
import { createChatRoutes } from './chat.ts'
import { findAndRead } from './findAndRead.ts'
import { createAsking } from './ask.ts'
import { createAskFiles } from './askFiles.ts'
import { createBuilding } from './building.ts'
import { buildTools } from './buildTools.ts'
import type { Holding } from './keys.ts'
import { createLineGuard } from './lineGuard.ts'
import { createWorking } from './work.ts'
import { createStart, type Call, type Done, type StartAnswer, type StartAsk, type Subagent } from './start.ts'
import { createNext } from './next.ts'
import { createStop, type Stopped } from './stop.ts'
import { createStore, wakeId } from './store.ts'
import { closedTo, openTitle } from './titles.ts'
import { createInTurn } from './inTurn.ts'
import { createWakeUp, type Waits } from './wake.ts'
import { createConsent, createSend } from './consent.ts'
import { createTalkStop } from './reviews.ts'
import { createStillGoes } from './stillGoes.ts'
import { createMoveSuggestions } from './moveSuggestions.ts'
import { createWishes } from './wishes.ts'
import { chatsWaitingOn } from './workConsent.ts'
import { createTalks } from './talks.ts'
import { createTalkText } from './talkText.ts'

export type ListedSubagent = Omit<Subagent, 'title'> & { title: string | null; state: string; goesOn: boolean; clean: boolean; isOfOther: boolean; waiting: number; inside: Record<'handed' | 'read' | 'unclear', number> }

export type SubagentsHandle = {
  start(accountId: AccountId, ask: StartAsk, done?: Done, call?: Call): Promise<StartAnswer>
  list(accountId: AccountId, run: RunId): Promise<ListedSubagent[]>
  stop(accountId: AccountId, person: AccountId, mainSession: string, session: string, by: 'person' | 'main_agent'): Promise<boolean>
  stopFor(held: Holding, session: string, says: (ended: Omit<Stopped, 'chats'> & { isStopped: boolean }) => string): Promise<string>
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
    const talks = createTalks({ platform, store, records, runs: work, stillGoes: (...asked) => stillGoes(...asked), follow: (...asked) => wakeUp.follow(...asked) })
    const ai = createAi({ platform, machines: use(machines), runs: work })
    const wakeUp = createWakeUp({ platform, store, records, machines: use(machines), runs: work, ai, askAgain: async chat => {
      await asking.again(chat)
      await talks.refresh(chat.accountId, chat.main)
    }, endNotTaken: (accountId, run) => asking.endNotTaken(accountId, run), endOver: chat => next.endOver(chat), mayRead: (...asked) => next.mayRead(...asked), building: () => building })
    const lookLater: typeof wakeUp.later.add = async (tx, accountId, main, at) => {
      await wakeUp.later.add(tx, accountId, main, at)
      await talks.changed(tx, accountId, main)
    }
    const askFiles = createAskFiles({ platform, files: use(files), records })
    const asking = createAsking({ platform, store, records, machines: use(machines), runs: work, askFiles, lookLater })
    const next = createNext({ platform, store, records, machines: use(machines), runs: work, lookLater: wakeUp.later.add })
    const giving = createWorking({ platform, store, records, machines: use(machines), runs: work, asking, lookLater, follow: wakeUp.follow })
    const plans = use(factory)
    const building = createBuilding({ platform, store, records, machines: use(machines), runs: work, factory: plans, lookLater: wakeUp.later.add })
    plans.builds.fromLine(createLineGuard({ platform, store, records, machines: use(machines), runs: work }))
    platform.outbox.on<{ accountId: AccountId; askedBy: RunId }>(BUILD_ENDED_TOPIC, async ({ payload: { accountId, askedBy } }) => {
      const main = await work.chats.asker(platform.db, accountId, askedBy)
      if (main) await wakeUp.look(accountId, main.sessionId)
    })
    wakeUp.listen()
    talks.listen()
    records.onRightsMoved(talks.rightsMoved)
    work.onSettings(talks.settingsWritten)
    const { atTake, afterDeletion, afterMain, stop, stopFor, stopAll: stopEvery } = createStop({ platform, store, records, runs: work, next, others: [asking, giving], builds: building, keepIfWaited: wakeUp.keepIfWaited })
    work.brings({
      ...wakeUp.brings,
      atTake,
      async answered(tx, accountId, session) {
        if (!store.on(accountId)) return
        for (const main of await chatsWaitingOn(tx, accountId, session)) await talks.changed(tx, accountId, main)
      },
    })
    const moves = createMoveSuggestions({ platform, store, records, runs: work })
    const wishes = createWishes({ changed: talks.changed, platform, store, records, runs: work, askFiles, send: createSend({ asking, giving }), lookLater: wakeUp.later.add })
    const stillGoes = createStillGoes({ read: wakeUp.read, runs: work })
    const { stopTalk, afterAsked } = createTalkStop({ platform, store, runs: work, stillGoes, lookLater })
    const consent = createConsent({ db: platform.db, runs: work, wishes, asking, giving })
    const stopAll: SubagentsHandle['stopAll'] = async (accountId, person, mainSession) => {
      await wishes.stopped(accountId, mainSession)
      return stopEvery(accountId, person, mainSession)
    }
    platform.outbox.on<Parameters<typeof afterMain>[0]>('runs.stopped.subagents', async ({ payload }) => {
      await afterMain(payload)
      await wishes.stopped(payload.accountId, payload.sessionId, payload.runId)
      await afterAsked(payload)
    })
    platform.outbox.on<Parameters<typeof afterDeletion>[0]>('runs.removed.subagents', async ({ payload }) => {
      const main = await store.mainOf(platform.db, payload.accountId, payload.sessionId)
      await asking.removed(payload.accountId, payload.sessionId)
      await building.removed(payload.accountId, payload.sessionId)
      await afterDeletion(payload)
      await moves.removed(payload.accountId, payload.sessionId)
      await wishes.removed(payload.accountId, payload.sessionId)
      await talks.removed(payload.accountId, payload.sessionId)
      if (main) await wakeUp.look(payload.accountId, main, true)
    })
    const questionFor = (q: Queryable, accountId: AccountId, main: string, session: string, tx?: Tx) => wakeUp.questionFor(q, { accountId, main }, session, tx)
    const handle: SubagentsHandle = {
      start: createStart({ platform, store, records, machines: use(machines), runs: work, next, questionFor: (tx, ...asked) => questionFor(tx, ...asked, tx), lookLater: wakeUp.later.add }),
      async list(accountId, run) {
        const main = await work.chats.asker(platform.db, accountId, run)
        if (!main) return []
        const rows = (await store.latest(platform.db, accountId, main.sessionId)).filter(row => row.startedBy === main.person)
        const sessions = rows.map(row => row.session)
        const documentId = (await work.get(accountId, run))?.documentId ?? null
        const [newest, outside, closed, { goes, inside }] = await Promise.all([work.chats.newest(platform.db, accountId, sessions), work.chats.holdOutside(platform.db, accountId, sessions), closedTo(work, { accountId, person: main.person, documentId }, rows.flatMap(row => row.from)), next.of(platform.db, { accountId, main: main.sessionId })])
        return rows.flatMap(({ session, title, number, from }) => {
          const its = newest.get(session)
          const count = (state: string) => (inside.get(session) ?? []).filter(one => one.run === its?.runId && one.state === state).length
          return its ? [{ session, title: openTitle({ title, from }, closed), number, run: its.runId, state: its.state, goesOn: its.goesOn, clean: !outside.has(session), isOfOther: its.person !== main.person, waiting: goes.get(session)?.length ?? 0, inside: { handed: count('handed'), read: count('read'), unclear: count('unclear') } }] : []
        })
      },
      stop,
      stopFor,
      stopAll,
      wakeId,
      waits: wakeUp.waits,
    }
    const tools = findAndRead({ moves, platform, records, work, store, asking, askFiles, giving, consent, inTurn: createInTurn({ platform, store, runs: work, wakeUp }), subagents: handle, builds: { isOpen: building.isOpen, tools: chat => buildTools({ platform, runs: work, machines: use(machines), building }, chat) }, questionFor: (held, session) => questionFor(platform.db, held.workspace, held.session, session) })
    const chatRoutes = createChatRoutes({ moves, platform, accounts: use(identity), store, runs: work, waits: wakeUp.waits, builds: building, wishes, talks, talkText: createTalkText({ platform, store, runs: work, talks, askFiles, follow: wakeUp.follow }), stops: { stop, stopAll, stopTalk } })
    return {
      ...handle,
      routes(app) {
        tools.routes?.(app)
        chatRoutes(app)
      },
      erase: { personal: { subagents_starts: { person: 'started_by' }, subagents_runs: { person: 'person_id' }, subagents_builds: { person: 'started_by' }, subagents_asks: { person: 'started_by' }, subagents_move_suggestions: { person: 'person_id' }, subagents_wishes: { person: 'person_id' }, subagents_deleted: { person: 'person_id' }, subagents_reviews: { person: 'person_id' }, subagents_talks: { person: 'person_id' } } },
    }
  },
}
