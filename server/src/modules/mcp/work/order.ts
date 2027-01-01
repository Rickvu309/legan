import { z } from 'zod'
import { AGENT_IDS } from '../../../platform/agents/agentList.ts'
import { ToolRefused, type Tx } from '../../../platform/index.ts'
import { NAMES } from '../kinds/factory.ts'
import { MISSING } from '../scope.ts'
import type { JudgedActor, Outcome, Parts, WorkTarget, WriteCall, WriteTool } from '../types.ts'
import { answerRun, choices } from './issue.ts'

const labels = { app: 'factory', level: 'act', writes: true, destructive: false, idempotent: true } as const
const attemptId = z.string().trim().min(1).max(128)
const checks = { id: attemptId, install: z.string().trim().min(1).max(2000).optional() }
const resume = { id: attemptId }

type OrderParts = Pick<Parts, 'factory' | 'platform' | 'records' | 'runs' | 'machines'>

function checkedBy(actor: JudgedActor, check: (tx: Tx) => Promise<void>): JudgedActor {
  return {
    ...actor,
    async still(tx, about) {
      await actor.still(tx, about)
      await check(tx)
    },
  }
}

export function orderTargets({ factory: { builds, read }, platform: { db }, records, runs, machines }: OrderParts): readonly WorkTarget[] {
  const { computerNamed, requireModel } = choices(machines)

  const locate = (call: WriteCall, asked: string) => db.tx(async tx => {
    const scope = await call.scopeIn(tx)
    const { workspace } = call.actor
    const explicit = NAMES.attempt.test(asked)
    const found = await read.idOf(tx, call.actor, explicit ? 'attempt' : 'work_order', asked)
    if (!found) throw new ToolRefused(MISSING)
    const order = explicit ? found.split(':')[0]! : found
    await scope.require({ workOrders: [order] })
    const current = (await records.get(workspace, 'workOrders', order, { tx }))?.data
    const attempt = explicit ? found : current?.latestAttempt
    const line = !explicit && current?.line && !current.line.left ? current.line.press : null
    const before = { workOrders: [order], ...(attempt && { workAttempts: [attempt] }) }
    await scope.require(before)
    const data = attempt ? (await records.get(workspace, 'workAttempts', attempt, { tx }))?.data : null
    return { order, attempt, line, before, data }
  })

  const runChecks: WriteTool<typeof checks> = {
    ...labels, name: 'run_checks', title: 'Run checks', input: checks, facts: { attempt: 'id', install: 'boolean', already: 'boolean', different: 'boolean', state: ['running', 'done', 'failed'] },
    words: 'Repeat internet checks for an attempt id. Give install (the install command) to reinstall and run all.',
    write: ({ id: asked, install }, call) => call.act(async ({ actorFor, key }) => {
      const { before, attempt } = await locate(call, asked)
      if (!attempt) throw new ToolRefused(MISSING)
      const pressIn = async (tx: Tx) => (await records.get(call.actor.workspace, 'workAttempts', attempt, { tx }))?.data?.press
      let previous: string | undefined
      const actor = checkedBy(actorFor(before), async tx => {
        previous = (await pressIn(tx))?.run
      })
      return builds.runChecks({
        ...actor,
        async done(tx: Tx, touched: Outcome['records'] | null) {
          const press = await pressIn(tx)
          if (!press) throw new Error('The checks have no run.')
          const facts = { attempt, install: press.install, already: previous === press.run, different: press.install !== !!install, state: press.state }
          await actorFor(before, facts).done(tx, touched)
        },
      }, attempt, { requestId: key, install })
    }),
    async answer({ facts }) {
      const mode = facts['install'] ? 'installation and all checks' : 'internet checks only'
      const attempt = facts['attempt']
      if (facts['already']) {
        const again = facts['different'] ? ' Ask again for the other kind with a new request_id when these checks end.' : ''
        return { text: `Checks were already running for ${attempt}: ${mode}. Nothing new was started.${again}`, data: facts }
      }
      const result = facts['state'] === 'failed' ? 'Checks failed' : facts['state'] === 'done' ? 'Checks finished' : 'Started checks'
      return { text: `${result} for ${attempt}: ${mode}.`, data: facts }
    },
  }
  const goOn: WriteTool<typeof resume> = {
    ...labels, name: 'go_on', title: 'Go on', input: resume,
    words: 'Resume builds on the same hold as this attempt id.',
    write: ({ id: asked }, call) => call.act(async ({ actorFor, key }) => {
      const { before, attempt, data } = await locate(call, asked)
      const hold = data?.hold?.id
      if (!attempt || !hold) throw new ToolRefused('This attempt is not on hold.')
      const actor = checkedBy(actorFor(before), async tx => {
        const current = await records.get(call.actor.workspace, 'workAttempts', attempt, { tx })
        if (current?.data?.hold?.id !== hold) throw new ToolRefused('This attempt is no longer on that hold.')
      })
      return builds.goOn(actor, hold, { requestId: key })
    }),
    answer: async () => ({ text: 'Released the hold.', data: {} }),
  }

  const starting = (actor: JudgedActor, orders: string[]): JudgedActor => ({
    ...actor,
    async done(tx, touched) {
      const changed = new Map(touched?.map(one => [one.id, one]))
      const rows = await records.list(actor.workspace, 'workOrders', { tx, ids: orders, fields: ['latestAttempt', 'line'] })
      const byId = new Map(rows.map(row => [row.id, row]))
      const started = rows.flatMap(({ id, data }) => changed.has(id) && !data?.line && data?.latestAttempt ? [data.latestAttempt] : [])
      const attempts = await records.list(actor.workspace, 'workAttempts', { tx, ids: started, fields: ['order'] })
      const made = new Map(attempts.map(({ id, rev, data }) => [data?.order, { kind: 'attempt', id, before: null, after: rev }]))
      const result: Outcome['records'][number][] = []
      for (const order of orders) {
        const row = byId.get(order)
        if (!row) throw new ToolRefused(MISSING)
        result.push(changed.get(order) ?? { kind: 'work_order', id: order, before: row.rev, after: row.rev })
        const attempt = made.get(order)
        if (attempt) result.push(attempt)
      }
      await actor.done(tx, result)
    },
  })

  return [{
    kind: 'work_order', app: 'factory', tools: [runChecks, goOn],
    start: ({ ids, agent, model, computer }, call) => call.act(async ({ actorFor, key }) => {
      const program = AGENT_IDS.find(one => one === agent)
      if (!program && (model || computer)) throw new ToolRefused('Give the agent with a model or computer.')
      const machine = computer === null ? null : await computerNamed(call.actor, computer)
      const pick = program && { agent: program, model, machine }
      const batch = await db.tx(async tx => {
        const scope = await call.scopeIn(tx)
        const found = await read.idsOf(tx, call.actor, 'work_order', ids)
        const orders = found.filter(one => one !== null)
        if (orders.length !== ids.length) throw new ToolRefused(MISSING)
        await scope.require({ workOrders: orders })
        if (new Set(orders).size !== orders.length) throw new ToolRefused('Give each work order once.')
        const project = (await records.get(call.actor.workspace, 'workOrders', orders[0]!, { tx }))?.data?.project
        if (!project) throw new ToolRefused(MISSING)
        if (program && model) await requireModel(tx, call.actor, { model, machine, source: null }, program)
        return { orders, project }
      })
      const { orders, project } = batch
      const actor = starting(actorFor({ workOrders: orders, projects: [project] }), orders)
      const input = { requestId: key, pick }
      return orders.length === 1 ? builds.start(actor, orders[0]!, input) : builds.startMany(actor, { ...input, orders, project })
    }),

    async answer({ id: asked, text }, call) {
      const { before, data } = await locate(call, asked)
      if (!data?.run) throw new ToolRefused(MISSING)
      return answerRun(runs, { id: data.run, text }, call, before)
    },

    stop: (asked, call) => call.act(async ({ actorFor, key }) => {
      const { order, before, line, attempt } = await locate(call, asked)
      if (line) {
        const actor = checkedBy(actorFor(before), async tx => {
          const current = (await records.get(call.actor.workspace, 'workOrders', order, { tx }))?.data?.line
          if (current?.press !== line || current.left) throw new ToolRefused('This order is no longer in that line.')
        })
        return builds.leaveLine(actor, order, { requestId: key })
      }
      if (!attempt) throw new ToolRefused('This work order has no build to stop.')
      return builds.stop(actorFor(before), attempt, { requestId: key })
    }),

    async tell(did, { records: touched }, call) {
      if (did === 'answer') return null
      const orders = touched.filter(one => one.kind === 'work_order')
      const started = touched.filter(one => one.kind === 'attempt').map(one => one.id)
      await db.tx(async tx => {
        const scope = await call.scopeIn(tx)
        if ((await scope.keep(orders, one => ({ workOrders: [one.id] }))).length !== orders.length) throw new ToolRefused(MISSING)
      })
      if (did === 'stop') {
        const [order] = orders
        const text = !order ? 'The build had already ended.' : order.before === order.after ? 'Asked the build to stop.' : 'Took the order out of line.'
        return { text, data: { stopped: !!order } }
      }
      const built = new Set(started.map(one => one.split(':')[0]))
      const waiting = orders.filter(one => one.before !== one.after && !built.has(one.id)).map(one => one.id)
      const refused = orders.filter(one => one.before === one.after).map(one => one.id)
      const text = [started.length && `Started: ${started.join(', ')}.`, waiting.length && `In line: ${waiting.join(', ')}.`, refused.length && `Refused: ${refused.join(', ')}. Read each order before trying again.`].filter(Boolean).join('\n')
      return { text, data: { started, waiting, refused, next: [...started, ...waiting] } }
    },
  }]
}
