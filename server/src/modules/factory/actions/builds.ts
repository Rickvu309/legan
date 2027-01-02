import { z } from 'zod'
import type { CheckTry, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { HttpError, newId, type Tx } from '../../../platform/index.ts'
import type { Reader } from '../../workspace/index.ts'
import { recordScope } from '../access.ts'
import { keyOf, type About, type ActAs, type Builder } from '../actor.ts'
import { attemptFor, CHANGED, startInput } from '../attempts.ts'
import { readBuild, type BuildRead } from '../buildRead.ts'
import { buildsOfChat, stopChatBuilds, type ChatBuilds, type Only } from '../chatBuilds.ts'
import { recordId, requestId } from '../content.ts'
import type { Factory } from '../context.ts'
import { factIn } from '../feedback.ts'
import { createJoined } from '../joined.ts'
import { checksInput, runChecksIn } from '../press.ts'
import { createOrderPresses, pressInput, type ChatGuard, type Connections, type Pressed } from '../presses.ts'
import { idFrom, notFound } from '../store.ts'
import { tryChecksIn, tryInput } from '../tries.ts'
import { stopBuilds } from '../unwanted.ts'
import { guarded } from './guarded.ts'

const actionInput = z.object({ requestId })
const goOnInput = actionInput.partial()

type Action = z.input<typeof actionInput>
type Said<T extends object> = Promise<T & { isNew: boolean }>

export type BuildActions = {
  start(by: Builder, order: string, input: z.input<typeof startInput>): Said<{ attempt: WorkAttempt }>
  startMany(by: Builder, input: z.input<typeof pressInput>): Said<{ press: Pressed }>
  runChecks(by: Builder, attempt: string, input: z.input<typeof checksInput>): Said<{ attempt: WorkAttempt }>
  tryChecks(by: Builder, input: z.input<typeof tryInput>): Said<{ tried: CheckTry }>
  stop(by: Builder, attempt: string, input: Action): Said<{ stopped: boolean }>
  stopAll(by: Builder, project: string, input: Action): Said<{ stopped: string[]; removed: string[] }>
  stopChat(by: Builder, chat: string, input: Action & Only): Said<{ stopped: string[]; removed: string[] }>
  leaveLine(by: Builder, order: string, input: Action): Said<{ workOrder: WorkOrder; left: boolean }>
  goOn(by: Builder, hold: string, input: z.input<typeof goOnInput>): Said<{ hold: string }>
  read(tx: Tx, reader: Reader, attempt: string): Promise<BuildRead>
  ofChat(tx: Tx, reader: Reader, chat: string): Promise<ChatBuilds>
  connections(act: ActAs): void
  fromLine(guard: ChatGuard): void
}

export function createBuildActions(factory: Factory, connections: Connections): BuildActions {
  const { records, runs, store, orders, starts, holds } = factory
  const { press, prepareAll, stopAll } = createOrderPresses(factory)
  const joined = createJoined()

  const together = async <T>(by: Builder, key: string, ask: () => Promise<{ answer: T; isNew: boolean }>): Promise<{ answer: T; isNew: boolean }> => {
    if (by.still || by.mayBuild) return ask()
    let isFirst = false
    const { answer, isNew } = await joined(by.workspace, keyOf(by, key), () => {
      isFirst = true
      return ask()
    })
    return { answer, isNew: isNew && isFirst }
  }

  const act = <T>(by: Builder, name: string, given: string, input: Action, aboutOf: (id: string, tx: Tx) => About | Promise<About>, make: (tx: Tx, id: string) => Promise<T>, options = { whileOff: true }) => {
    const id = idFrom(given)
    const { requestId: request } = actionInput.parse(input)
    return store.onceAsked(by, { about: async tx => aboutOf(id, tx) }, `${name}:${id}:${records.replayKey(by, request)}`, tx => make(tx, id), options)
  }

  return {
    start: async (by, given, input) => {
      const id = idFrom(given)
      const asked = startInput.parse(input)
      await store.forAction(by, { records: [['workOrders', id]] }, async () => undefined)
      const key = `attempt:${id}:${records.replayKey(by, asked.requestId)}`
      const begin = async () => {
        const prepared = await starts.prepare(by.workspace, id, asked)
        return store.onceAsked(by, { about: { workOrders: [id] } }, key, tx => starts.start(tx, by.workspace, by.person, id, asked, prepared, { by }))
      }
      const { answer: attempt, isNew } = await together(by, key, () => begin().catch((error: unknown) => {
        if (error instanceof HttpError && error.code === CHANGED) return begin()
        throw error
      }))
      return { attempt, isNew }
    },
    startMany: async (by, input) => {
      const asked = pressInput.parse(input)
      await store.forAction(by, { projects: [asked.project], records: asked.orders.map(id => ['workOrders', id]) }, async () => undefined)
      const pick = runs.readPick(asked.pick)
      const key = `order-press:${records.replayKey(by, asked.requestId)}`
      const { answer, isNew } = await together(by, key, async () => {
        const prepared = await prepareAll(by.workspace, asked)
        return store.onceAsked(by, { about: { projects: [asked.project], workOrders: asked.orders } }, key, tx => press(tx, by.workspace, by.person, asked, pick, prepared, by))
      })
      return { press: answer, isNew }
    },
    runChecks: async (by, given, input) => {
      const id = idFrom(given)
      const asked = checksInput.parse(input)
      const request = records.replayKey(by, asked.requestId)
      const { answer: attempt, isNew } = await store.onceAsked(by, { about: { workAttempts: [id] } }, `press:${id}:${request}`, async tx => attemptFor(runs, tx, by, await runChecksIn(factory, tx, by, id, { ...asked, requestId: request })))
      return { attempt, isNew }
    },
    tryChecks: async (by, input) => {
      const asked = tryInput.parse(input)
      const request = records.replayKey(by, asked.requestId)
      const { machines } = factory
      const requireComputer = async (tx: Tx, id: string) => {
        const { machine } = await machines.followed(tx, by.workspace, by.person, { machine: id })
        if (!await machines.usableComputer(tx, by.workspace, by.person, machine)) throw new HttpError(409, machines.removed.reason, machines.removed.text)
      }
      const { answer: tried, isNew } = await store.onceAsked(by, {
        about: { computers: [asked.machine] },
        async resolve(tx) {
          await requireComputer(tx, asked.machine)
          return []
        },
        async replay(tx, response) {
          const prior = z.object({ machine: recordId }).safeParse(response)
          if (!prior.success) throw notFound()
          if (prior.data.machine !== asked.machine) await requireComputer(tx, prior.data.machine)
        },
      }, `try:${request}`, tx => tryChecksIn(factory, tx, by, { ...asked, requestId: request }))
      return { tried, isNew }
    },
    stop: async (by, given, input) => {
      const { answer, isNew } = await act(by, 'stop', given, input, async (id, tx) => {
        const attempt = await factIn(records, tx, by.workspace, 'workAttempts', id)
        return { workAttempts: [id], ...(attempt && { workOrders: [attempt.order], projects: [attempt.project] }) }
      }, async (tx, id) => {
        const attempt = await factIn(records, tx, by.workspace, 'workAttempts', id)
        const starter = attempt && (await runs.buildStarters(tx, by.workspace, [id])).get(id)
        if (!attempt || (starter && starter !== by.person)) throw notFound()
        await by.mayBuild?.(tx, { order: attempt.order, project: attempt.project, repository: attempt.repository })
        const stopped = await stopBuilds(factory, tx, by.workspace, [attempt])
        await store.tell(tx, by.workspace, 'workOrders', stopped.map(one => one.order))
        return { stopped: stopped.length > 0 }
      })
      return { ...answer, isNew }
    },
    stopAll: async (by, project, input) => {
      const { answer, isNew } = await act(by, 'stop-all', project, input, id => ({ projects: [id] }), (tx, id) => stopAll(tx, by, id))
      return { ...answer, isNew }
    },
    stopChat: async (by, chat, { runs: asked, orders: only, ...input }) => {
      const { answer, isNew } = await act(by, 'stop-chat', chat, input, id => ({ chats: [id] }), (tx, id) => stopChatBuilds(factory, tx, by, id, { ...(asked && { runs: asked }), ...(only && { orders: only }) }))
      return { ...answer, isNew }
    },
    leaveLine: async (by, order, input) => {
      let left = true
      const { answer: workOrder, isNew } = await act(by, 'leave-line', order, input, id => ({ workOrders: [id] }), async (tx, id) => {
        await store.askFor(tx, by, id)
        const now = await orders.leaveLine(tx, by, id)
        left = now.left
        return now.workOrder
      })
      return { workOrder, left, isNew }
    },
    goOn: async (by, given, input) => {
      const { requestId: request = newId('req') } = goOnInput.parse(input)
      const { answer, isNew } = await act(by, 'go-on', given, { requestId: request }, async (id, tx) => {
        const held = await holds.behind(tx, by.workspace, id)
        return { projects: [...new Set(held.map(one => one.project))], workOrders: [...new Set(held.map(one => one.order))] }
      }, async (tx, id) => {
        const held = by.mayBuild || by.agent ? await holds.behind(tx, by.workspace, id) : []
        for (const { order, project, repository } of held) await by.mayBuild?.(tx, { order, project, repository })
        await holds.goOn(tx, by, id)
        await store.tell(tx, by.workspace, 'workOrders', held.filter(one => one.state === 'queued').map(one => one.order))
        return { hold: id }
      }, { whileOff: false })
      return { ...answer, isNew }
    },
    ...guarded(store, {
      async read(tx: Tx, reader: Reader, given: string) {
        const id = idFrom(given)
        await store.requireOpen(tx, reader, recordScope('workAttempts', id))
        return readBuild(factory, tx, reader, id)
      },
      ofChat: (tx: Tx, reader: Reader, chat: string) => buildsOfChat(factory, tx, reader.workspace, idFrom(chat)),
    }),
    connections(given) {
      if (connections.act) throw new Error('The connections are registered already.')
      connections.act = given
    },
    fromLine(guard) {
      if (connections.chats) throw new Error('The guard of the chats is registered already.')
      connections.chats = guard
    },
  }
}
