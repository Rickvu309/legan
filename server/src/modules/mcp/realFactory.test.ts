import assert from 'node:assert/strict'
import { AsyncResource } from 'node:async_hooks'
import { test } from 'node:test'
import { z } from 'zod'
import type { Tx } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import { factory, type FactoryHandle } from '../factory/index.ts'
import { refusal } from './answers.ts'
import { MISSING } from './scope.ts'
import { bench } from './testing/bench.ts'
import type { AgentTool, Outcome, WriteCall } from './types.ts'

const input = { project: z.string(), title: z.string().default('Remind clients') }
const body = [{ id: 'b', type: 'p' as const, text: 'Words' }]

test('a real planning action of a connection and the page at the same moment both end, and the action is held to the scope', async t => {
  let during: (() => Promise<void>) | null = null
  let told: unknown[] = []
  const b = await bench(t, {
    tools: (_platform, use): AgentTool[] => {
      const plan: FactoryHandle['plan'] = use(factory).plan
      return [{
        name: 'plan', title: 'Plan', words: 'Plans.', app: 'factory', level: 'act', writes: true, destructive: false, idempotent: true, input,
        async write({ project, title }: { project: string; title: string }, call: WriteCall) {
          const { still, done, ...who } = call.actorFor({ projects: [project] })
          await plan.createRequirement({
            ...who,
            async still(tx: Tx, about?: Readonly<Record<string, readonly string[]>>) {
              await still(tx, about)
              const now = during
              during = null
              await now?.()
            },
            async done(tx: Tx, touched: Outcome['records'] | null) {
              told = [...touched ?? []]
              await done(tx, touched)
            },
          }, { requestId: call.key, project, title, body })
          return { records: [], facts: {} }
        },
        answer: async () => ({ text: 'Planned', data: {} }),
      } as unknown as AgentTool]
    },
  })
  const owner = await b.c.person()
  await b.put(owner.workspace, [
    ['storeValues', 'settings', { value: { features: { factory: { enabled: true } } } }],
    ...['launch', 'later'].map(id => ['projects', id, { name: id, team: null, members: [] }] as const),
  ])
  const page = async (requestId: string) => (await b.c.visit(owner, 'POST', '/factory/requirements', { requestId, project: 'launch', title: 'Of the page', body })).status
  const { use } = await b.connect(owner, { projects: ['launch'] })
  const count = async () => (await b.records.everyId(owner.workspace, 'requirements')).length
  let asked: Promise<number> | undefined
  during = AsyncResource.bind(async () => {
    asked = page('page')
    await untilWaiting(b.c.platform, 1)
  })
  const sent = await use('plan', { project: 'launch' })
  assert.equal(sent.content[0].text, 'Planned')
  assert.equal(await asked, 200)
  assert.equal(told.length, 1)
  assert.equal(await count(), 2)
  assert.deepEqual(await use('plan', { project: 'later' }), refusal(MISSING))
  assert.equal(await count(), 2)
  const many = await Promise.all(Array.from({ length: 8 }, async (_, at) => [(await use('plan', { project: 'launch', title: `Tool ${at}` })).isError, await page(`many-${at}`)]))
  assert.deepEqual(many, many.map(() => [undefined, 200]))
  assert.equal(await count(), 18)
})

test('an action of the Factory on a record outside is answered like one on a missing record, before the action says a word about it', async t => {
  const tried: string[] = []
  const about = { id: z.string(), named: z.boolean().default(true) }
  const b = await bench(t, {
    tools: (_platform, use): AgentTool[] => {
      const plan: FactoryHandle['plan'] = use(factory).plan
      return [{
        name: 'approve', title: 'Approve', words: 'Approves.', app: 'factory', level: 'act', writes: true, destructive: false, idempotent: true, input: about,
        async write({ id, named }: { id: string; named: boolean }, call: WriteCall) {
          const actor = call.actorFor(named ? { blueprints: [id] } : {})
          tried.push(id)
          await plan.approveBlueprint(actor, id, { requestId: call.key, marks: { [id]: 'an earlier one' } })
          return { records: [], facts: {} }
        },
        answer: async () => ({ text: 'Approved', data: {} }),
      } as unknown as AgentTool]
    },
  })
  const owner = await b.c.person()
  await b.put(owner.workspace, [
    ['storeValues', 'settings', { value: { features: { factory: { enabled: true } } } }],
    ...['launch', 'later'].map(id => ['projects', id, { name: id, team: null, members: [] }] as const),
  ])
  const blueprints = { near: 'launch', away: 'later', gone: 'launch' }
  await b.records.mutate<string>(owner.workspace, 'server:factory', [
    ...Object.entries(blueprints).map(([id, project], at) => ({ mutationId: `factory:${id}`, collection: 'blueprints', id, op: 'put' as const, data: { project, key: `BP-${at + 1}`, title: id, body: [], requirements: [], approved: null } })),
    { mutationId: 'factory:drop', collection: 'blueprints', id: 'gone', op: 'delete' as const },
  ])
  const { use } = await b.connect(owner, { projects: ['launch'] })
  for (const id of ['away', 'gone', 'nowhere']) assert.deepEqual(await use('approve', { id }), refusal(MISSING), id)
  assert.match((await use('approve', { id: 'near' })).content[0].text, /^BP-1 /)
  assert.deepEqual(tried, ['away', 'gone', 'nowhere', 'near'])
  for (const id of ['near', 'away']) assert.match((await use('approve', { id, named: false })).content[0].text, /^Something went wrong in Legan/, id)
  assert.equal(tried.length, 4)
})
