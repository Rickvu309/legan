import type { ChatBuild } from '../../../../shared/index.ts'
import { HttpError, newId, type AccountId, type Platform, type RunId, type Tx } from '../../platform/index.ts'
import type { FactoryHandle } from '../factory/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { createAi, type AskedAi } from './ai.ts'
import { buildStore, type BuildRow } from './buildStore.ts'
import { buildText, failedMoveText, failedText, leftText, refusedText, tooManyText, whyInLine } from './buildText.ts'
import { CANT_START_MS } from './decide.ts'
import { forBuilds } from './forWork.ts'
import type { Progress } from './fromRuns.ts'
import { AT_ONCE, PER_REQUEST } from './limits.ts'
import { NotStarted, refused } from './refused.ts'
import { originOf } from './request.ts'
import { buildSettingOf, type Setting } from './setting.ts'
import type { Which } from './stop.ts'
import type { StoppedBy, Store } from './store.ts'
import { closed } from './tools.ts'
import { synthetic } from './work.ts'

export type BuildChat = { workspace: AccountId; session: string; run: RunId; project: string; call?: string | undefined }
type Builds = FactoryHandle['builds']
type OfChat = Awaited<ReturnType<Builds['ofChat']>>
type Attempt = OfChat['builds'][number]
type Line = OfChat['waiting'][number]
type By = Parameters<Builds['startMany']>[0]
export type NamedOrder = Pick<NonNullable<Awaited<ReturnType<FactoryHandle['read']['workOrder']>>>['order'], 'id' | 'key' | 'title' | 'repository' | 'project'>
export type BuildItem = { progress: Progress; order: string; project: string; key: string; title: string; attempt: string | null; run: RunId | null; isNewest: boolean; hasProject: boolean; isLive: boolean; mayReturn: boolean; computer: string | null; movesTo: string | null; dueAt?: Date | null; stoppedBy: StoppedBy | null; stoppedAt: Date | null; startedBy: AccountId; press: string; mainRun: RunId; leftBy: AccountId | null }

type Deps = {
  platform: Pick<Platform, 'db' | 'clock'>
  store: Pick<Store, 'on'>
  records: Pick<WorkspaceHandle, 'get'>
  machines: MachinesHandle
  runs: RunsHandle
  factory: Pick<FactoryHandle, 'builds' | 'lock' | 'read'>
  lookLater: (tx: Tx, accountId: AccountId, mainSession: string, at: Date) => Promise<void>
}

type ShownBuild = Omit<ChatBuild, 'withChat'> & { withChatAt: Date | null }

export const BUILD = 'build:'
const LIVE: ReadonlySet<string> = new Set(['queued', 'running', 'stopping', 'waiting_input'])
const STOPPABLE: ReadonlySet<string> = new Set(['queued', 'running', 'waiting_input', 'lost'])
const SHOWN = 60
const OFF = 'Sub-agents are turned off, and starting builds from a chat belongs to them. The person can turn them on in Settings, or build the work order on its page.'

const readerOf = (accountId: AccountId) => ({ workspace: accountId, person: accountId })
const asOf = <T>(db: Platform['db'], tx: Tx | undefined, work: (tx: Tx) => Promise<T>): Promise<T> => (tx ? work(tx) : db.tx(work))
const idOf = (line: Pick<Line, 'press'>): RunId => `wait_${line.press}` as RunId

function itemOf(row: BuildRow, attempt: Attempt | undefined, line: Line | undefined, runsNow: ReadonlyMap<RunId, Progress>, isNewest: boolean, isWaiting: boolean, hasProject: boolean): BuildItem | null {
  const named = attempt ?? line
  if (!named) return null
  const { order, project, key } = named
  const base = { id: '', session: `${BUILD}${order}`, person: row.startedBy, sentAt: row.at }
  const item = { order, project, key, title: hasProject ? named.title : '', isNewest, hasProject, mayReturn: false, stoppedBy: row.stoppedBy, stoppedAt: row.stoppedAt, startedBy: row.startedBy, press: row.press, mainRun: row.mainRun, leftBy: line?.leftBy ?? null, computer: attempt?.computer ?? null, movesTo: attempt?.movesTo ?? null }
  if (attempt) {
    const its = runsNow.get(attempt.run)
    const { state } = attempt
    const progress = synthetic({ ...base, id: attempt.run }, {
      state, goesOn: LIVE.has(state), isClean: false, cause: its?.cause ?? null, waits: state === 'failed' ? failedText({ reason: its?.reason ?? null, resetsAt: its?.resetsAt ?? null }) : state === 'stopped' ? attempt.failedMove && failedMoveText(attempt.failedMove) : its?.waits ?? null,
      stopAsked: its?.stopAsked ?? false, createdAt: its?.createdAt ?? row.at, endedAt: LIVE.has(state) ? null : its?.endedAt ?? row.at, lostAt: its?.lostAt ?? null,
    })
    return { ...item, progress, attempt: attempt.attempt, run: attempt.run, mayReturn: state === 'lost' && its?.goesOn === true, isLive: LIVE.has(state) && (its?.goesOn !== false || attempt.movesTo !== null) }
  }
  const { press, why, leftBy } = line!
  const isRefused = why?.kind === 'refused'
  const isStuck = isRefused || why?.kind === 'not_merged' || why?.kind === 'unseen'
  const id = idOf({ press })
  if (isWaiting) return { ...item, attempt: null, run: null, isLive: true, dueAt: isStuck ? new Date(row.at.getTime() + CANT_START_MS) : null, progress: synthetic({ ...base, id }, { state: 'queued', goesOn: true, ...(isStuck && { cause: 'agent_not_ready' as const }), waits: whyInLine(why) }) }
  return { ...item, attempt: null, run: null, isLive: false, progress: synthetic({ ...base, id }, { state: isRefused ? 'failed' : 'stopped', endedAt: row.at, ...(isRefused ? { reason: 'work_refused', waits: refusedText(why.text) } : !row.stoppedBy && { waits: leftText(leftBy, row.startedBy) }) }) }
}

const isStoppable = ({ attempt, isLive, movesTo, progress: { state, stopAsked } }: Pick<BuildItem, 'attempt' | 'isLive' | 'movesTo'> & { progress: Pick<Progress, 'state' | 'stopAsked'> }): boolean => (attempt ? (STOPPABLE.has(state) && !stopAsked) || movesTo !== null : isLive)

export function inSight<T extends Parameters<typeof isStoppable>[0]>(items: readonly T[], most: number): T[] {
  const isGoing = (item: T) => item.isLive || isStoppable(item)
  const ended = items.filter(item => !isGoing(item))
  const hidden = new Set(ended.slice(0, Math.max(0, items.length - most)))
  return items.filter(item => !hidden.has(item))
}

export function createBuilding({ platform: { db, clock }, store, records, machines, runs, factory, lookLater }: Deps) {
  const { chats } = runs
  const { builds } = factory

  async function requestOf(tx: Tx, { workspace: accountId, session, run }: BuildChat): Promise<RunId> {
    const main = await chats.asker(tx, accountId, run)
    if (!main?.works || main.person !== accountId || main.sessionId !== session) throw closed()
    if (!(await records.get(accountId, 'agentSessions', session, { tx }))?.data) throw closed()
    const { run: request, isWhole } = await originOf(tx, chats, accountId, run)
    if (!isWhole) throw refused('unknown_request', 'Legan can’t tell any more which message of the person this belongs to, because an earlier turn is gone. Ask the person to go on with a new message.')
    return request
  }

  async function usualOf(tx: Tx, accountId: AccountId): Promise<Setting & { machine?: string }> {
    const usual = await buildSettingOf(records, accountId, { tx })
    if (!store.on(accountId) || !usual) throw refused('off', OFF)
    return usual
  }

  const allowed = async (tx: Tx, chat: BuildChat) => ({ request: await requestOf(tx, chat), usual: await usualOf(tx, chat.workspace) })

  async function items(accountId: AccountId, main: string, given?: Tx): Promise<BuildItem[]> {
    return asOf(db, given, async tx => {
      const rows = await buildStore.of(tx, accountId, main)
      if (!rows.length) return []
      const { builds: attempts, waiting, left } = await builds.ofChat(tx, readerOf(accountId), main).catch((error: unknown) => {
        if (error instanceof HttpError && error.status === 404) return { builds: [], waiting: [], left: [] }
        throw error
      })
      const queued = attempts.filter(({ press }) => rows.some(row => row.press === press))
      const runsNow = new Map((await chats.progress(tx, accountId, queued.map(({ session }) => session))).map(run => [run.runId, run]))
      const there = new Set<string>()
      for (const id of new Set([...attempts, ...waiting, ...left].map(({ project }) => project))) if (id && (await records.get(accountId, 'projects', id, { tx }))?.data) there.add(id)
      const newest = new Map(rows.map(({ order, press }) => [order, press]))
      return rows.flatMap(row => {
        const isIts = ({ press, order }: { press: string | null; order: string }) => press === row.press && order === row.order
        const line = waiting.find(isIts)
        const [attempt, its] = [attempts.findLast(isIts), line ?? left.find(isIts)]
        return itemOf(row, attempt, its, runsNow, newest.get(row.order) === row.press, !!line, there.has((attempt ?? its)?.project ?? '')) ?? []
      })
    })
  }

  const listed = async (accountId: AccountId, main: string): Promise<BuildItem[]> => (await items(accountId, main)).filter(({ key, isNewest, hasProject }) => key && isNewest && hasProject)

  const textOf = (accountId: AccountId, attempt: string, given?: Tx): Promise<string | null> => asOf(db, given, async tx => {
    try {
      return buildText(await builds.read(tx, readerOf(accountId), attempt))
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return null
      throw error
    }
  })

  const heldBy = (chat: BuildChat, check?: (tx: Tx) => Promise<unknown>): NonNullable<By['still']> => async tx => {
    await factory.lock(tx, chat.workspace)
    if (!(await runs.holdRunning(tx, chat.workspace, chat.run))) throw closed()
    await check?.(tx)
  }

  async function chosenFor(chat: BuildChat, order: NamedOrder, asked: AskedAi | null) {
    const { workspace: accountId } = chat
    const { usual, request } = await db.tx(tx => allowed(tx, chat))
    if (!order.repository) return null
    const ai = createAi({ platform: { db, clock }, machines, runs, work: forBuilds(order.repository) })
    const about = { carries: [], main: { source: null, account: null, mark: {} }, session: null, person: accountId, message: (await chats.ownWords(db, accountId, accountId, { run: request })).join('\n') }
    const chosen = await ai.choose(accountId, asked, { ...about, usual }, await ai.known(db, accountId))
    const { source, account, model, machine, mark, note } = chosen
    return {
      note: note ?? null,
      pick: { source, ...(model && { model, ...(!chosen.modelChosen && { usualModel: true as const }) }), ...(account && { account }), ...(machine && { machine }), ...(mark.picked && { pickedAccount: true as const }) },
      check: (tx: Tx, now: Awaited<ReturnType<typeof usualOf>>) => ai.check(tx, accountId, chosen, { main: about.main, usual: now, message: about.message, session: null }),
    }
  }

  async function mayStart(tx: Tx, { workspace: accountId, session, run }: BuildChat, press: string, order: string, request: RunId): Promise<void> {
    const going = (await items(accountId, session, tx)).filter(({ isLive, mayReturn }) => isLive || mayReturn)
    if (going.length >= AT_ONCE) throw refused('too_many_now', tooManyText(going.flatMap(({ mayReturn, key }) => (mayReturn ? [key] : []))))
    if (await buildStore.ofRequest(tx, accountId, request) >= PER_REQUEST) throw refused('too_many_for_request', `This request of the person already started ${PER_REQUEST} builds, and that is the most for one request. Ask the person to go on with a new message.`)
    await buildStore.add(tx, accountId, { press, order, mainSession: session, mainRun: run, requestRun: request, startedBy: accountId, at: clock.now() })
  }

  return {
    items,
    listed,
    textOf,

    async shown(accountId: AccountId, person: AccountId, main: string): Promise<ShownBuild[]> {
      return inSight((await listed(accountId, main)).filter(({ startedBy }) => startedBy === person), SHOWN).map(item => {
        const { order, attempt, press, isLive, progress: { state, lostAt }, stoppedBy, stoppedAt, leftBy } = item
        const line = attempt ? null : state === 'failed' ? 'refused' : isLive ? 'waits' : 'out'
        const isStopped = stoppedBy === 'with_main' && state !== 'done' && state !== 'failed'
        return { order, attempt, line, stops: isStoppable(item), withChatAt: isStopped ? stoppedAt : null, ...(line === 'refused' && { press }), ...(leftBy && leftBy !== person && { leftBy }), ...(state === 'lost' && lostAt && { lostAt: lostAt.toISOString() }) }
      })
    },

    async isOpen(tx: Tx, accountId: AccountId): Promise<boolean> {
      const { enabled, mayBuild } = await factory.read.access(tx, readerOf(accountId))
      return enabled && mayBuild
    },

    orderNamed: (chat: BuildChat, key: string): Promise<NamedOrder | null> => db.tx(async tx => {
      await allowed(tx, chat)
      const reader = readerOf(chat.workspace)
      const id = await factory.read.idOf(tx, reader, 'work_order', key)
      const order = id && (await factory.read.workOrder(tx, reader, id))?.order
      return order && order.project === chat.project ? order : null
    }),

    async usual(chat: BuildChat) {
      return (await db.tx(tx => allowed(tx, chat))).usual
    },

    async start(chat: BuildChat, order: NamedOrder, asked: AskedAi | null, requestId: string = newId('req')) {
      const { workspace: accountId, session, project } = chat
      const ai = await chosenFor(chat, order, asked)
      let request: RunId | null = null
      const by: By = {
        ...readerOf(accountId), askedBy: chat.run,
        still: heldBy(chat, async tx => void (request = await requestOf(tx, chat))),
        async mayBuild(tx, { order: id, project: its, press }) {
          if (its !== project) throw new HttpError(409, 'not_here', 'That work order is in another project.')
          if (!press || !id || !request) return
          try {
            await mayStart(tx, chat, press, id, request)
            const now = await usualOf(tx, accountId)
            await ai?.check(tx, now)
          } catch (error) {
            throw error instanceof NotStarted ? new HttpError(409, error.answer.reason, error.answer.text) : error
          }
        },
        done: tx => lookLater(tx, accountId, session, new Date(clock.now().getTime() + CANT_START_MS)),
      }
      const { press } = await builds.startMany(by, { requestId, project, orders: [order.id], ...(ai && { pick: ai.pick }) })
      return { refused: press.refused[0] ?? null, note: ai?.note ?? null }
    },

    async stopOne(chat: BuildChat, order: NamedOrder, requestId: string = newId('req')): Promise<boolean> {
      const { workspace: accountId, session } = chat
      let presses: string[] = []
      const by: By = {
        ...readerOf(accountId),
        still: heldBy(chat, async tx => {
          presses = (await items(accountId, session, tx)).flatMap(one => (one.order === order.id && (one.isLive || one.progress.state === 'lost') ? [one.press] : []))
        }),
        done: async (tx, _touched, isNew) => void (isNew && await buildStore.stopped(tx, accountId, presses, 'main_agent', clock.now())),
      }
      const { stopped, removed } = await builds.stopChat(by, session, { requestId, orders: [order.id] })
      return stopped.length + removed.length > 0
    },

    async stop(accountId: AccountId, main: string, which: Which): Promise<void> {
      const meant = await db.tx(async tx => which(await buildStore.of(tx, accountId, main), tx))
      if (!meant.length) return
      const all = new Set(meant.map(({ press }) => press))
      let presses: string[] = []
      const by: By = {
        ...readerOf(accountId),
        async still(tx) {
          await factory.lock(tx, accountId)
          presses = (await items(accountId, main, tx)).flatMap(item => (all.has(item.press) && isStoppable(item) ? [item.press] : []))
        },
        done: tx => buildStore.stopped(tx, accountId, presses, 'with_main', clock.now()),
      }
      await builds.stopChat(by, main, { requestId: newId('req'), runs: [...new Set(meant.map(({ mainRun }) => mainRun))] })
    },

    async removed(accountId: AccountId, main: string): Promise<void> {
      if (!(await buildStore.of(db, accountId, main)).length) return
      await builds.stopChat({ ...readerOf(accountId), done: tx => buildStore.forget(tx, accountId, main) }, main, { requestId: newId('req') })
    },
  }
}

export type Building = ReturnType<typeof createBuilding>
