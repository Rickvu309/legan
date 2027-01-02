import assert from 'node:assert/strict'
import { AsyncResource } from 'node:async_hooks'
import { test, type TestContext } from 'node:test'
import { z } from 'zod'
import type { Tx } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import { factory, type FactoryHandle } from '../factory/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { refusal, type Sent } from './answers.ts'
import { linksIn, shown } from './links.ts'
import { MISSING } from './scope.ts'
import { bench } from './testing/bench.ts'
import type { AgentTool, Outcome, ReadTool, WriteCall, WriteTool } from './types.ts'

type Data = Record<string, unknown>
type Op = 'put' | 'patch' | 'delete'
type Held = { records: WorkspaceHandle; factory: FactoryHandle; tx<T>(work: (tx: Tx) => Promise<T>): Promise<T> }

const labels = { title: 'Stand-in', words: 'Stands in.', app: 'office' } as const
const acts = { ...labels, level: 'act', writes: true, destructive: false, idempotent: true } as const
const switchedOn = ['storeValues', 'settings', { value: { features: { factory: { enabled: true } } } }] as const
const NONE: Outcome = { records: [], facts: {} }
const FAULT = /^Something went wrong in Legan\. The number of this request is req_\w+\.$/
const numberless = (sent: Sent) => JSON.stringify(sent).replace(/req_\w+/, 'req')
const isOpen = (sent: Sent) => !sent.isError
const block = (type: string, ref: string) => ({ id: `${type}-${ref}`, type, ref })
const textOf = (sent: Sent) => sent.content[0].text

const anyInput = { collection: z.string().default('issues'), id: z.string().default('x'), op: z.enum(['put', 'patch', 'delete']).default('put'), data: z.record(z.string(), z.unknown()).default({}) }
type Any = { collection: string; id: string; op: Op; data: Data }

const tool = (name: string, write: (given: Any, call: WriteCall) => Promise<Outcome>, more: Partial<Pick<WriteTool, 'app' | 'answer'>> = {}): WriteTool<typeof anyInput> =>
  ({ ...acts, name, input: anyInput, write, answer: async () => ({ text: 'Done', data: {} }), ...more })

async function studio(t: TestContext, tools: (held: Held) => readonly AgentTool[]) {
  const b = await bench(t, { tools: ({ db }, use) => tools({ records: use(workspace), factory: use(factory), tx: work => db.tx(work) }) })
  const owner = await b.c.person()
  const member = await b.c.join(owner, await b.c.person('Workshop'))
  await b.put(owner.workspace, [
    ['teams', 'quiet', { name: 'Quiet', access: 'invite', members: [] }],
    ['projects', 'launch', { name: 'Launch', team: null, members: [] }],
    ['projects', 'later', { name: 'Later', team: null, members: [] }],
    ['issues', 'open', { title: 'Open', team: null, project: 'launch' }],
    ['issues', 'far', { title: 'Far', team: null, project: 'later' }],
    ['issues', 'closed', { title: 'Closed', team: 'quiet', project: 'launch' }],
    ['issues', 'private', { title: 'Private', team: null, project: null, importedPrivate: true }],
    ['issues', 'gone', { title: 'Gone', team: null, project: 'later' }],
    ['documents', 'page', { title: 'Page', owner: owner.person, visibility: 'Workspace', project: 'launch' }],
    ['documents', 'shelf', { title: 'Shelf', owner: owner.person, visibility: 'Workspace', project: 'later' }],
    ['activity', 'said', { kind: 'comment', who: owner.person, text: 'Words', issue: 'far' }],
    ['activity', 'told', { kind: 'comment', who: owner.person, text: 'Words', issue: 'open' }],
  ])
  await b.drop(owner.workspace, 'issues', 'gone')
  const stored = async (collection: string, id: string) => (await b.records.get<string>(owner.workspace, collection, id))?.data
  return { ...b, owner, member, stored }
}

const plainly = (names: (given: Any) => Data) => ({ records, tx }: Held) => [
  tool('write', (given, call) => tx(async now => {
    const scope = await call.scopeIn(now)
    const { collection, id, op, data } = given
    await scope.change(names(given), async () => {
      await records.mutate<string>(scope.grant, 'browser', [{ mutationId: call.key, collection, id, op, data }], { tx: now })
    })
    await call.done(now, NONE)
    return NONE
  })),
]

const namingNothing = (held: Held) => [
  ...plainly(() => ({}))(held),
  tool('quiet', (_given, call) => held.tx(async tx => {
    await (await call.scopeIn(tx)).change({}, async () => {})
    return NONE
  })),
  tool('new', ({ data }, call) => held.tx(async tx => {
    const scope = await call.scopeIn(tx)
    await scope.change({}, async newId => held.records.mutate<string>(scope.grant, 'browser', [{ mutationId: call.key, collection: 'issues', id: await newId('issues', { team: null }), op: 'put', data }], { tx }))
    await call.done(tx, NONE)
    return NONE
  })),
]

test('a new record under an id the agent chose is refused with one answer, whatever the id already names, and changes nothing', async t => {
  const { owner, member, connect, records, stored } = await studio(t, plainly(({ data }) => ({ projects: [String(data['project'])] })))
  for (const reader of [member, owner]) {
    const { use } = await connect(reader, { projects: ['launch'] })
    const before = await records.list<string>(owner.workspace, 'issues')
    const answers = new Set<string>()
    for (const id of ['nowhere', 'far', 'closed', 'private', 'gone', 'open']) {
      const sent = await use('write', { id, data: { title: 'Taken over', team: null, project: 'launch' } })
      assert.match(textOf(sent), FAULT, id)
      answers.add(numberless(sent))
    }
    assert.equal(answers.size, 1)
    assert.deepEqual(await records.list<string>(owner.workspace, 'issues'), before)
    assert.equal(await stored('issues', 'gone'), undefined)
  }
})

test('a comment under an id the agent chose is refused with one answer, whether it is free or belongs to an issue outside', async t => {
  const { owner, connect, stored } = await studio(t, plainly(() => ({ issues: ['open'] })))
  const { use } = await connect(owner, { projects: ['launch'] })
  for (const id of ['free', 'said']) assert.deepEqual(await use('write', { collection: 'activity', id, data: { kind: 'comment', who: owner.person, text: 'Mine', issue: 'open' } }), refusal(MISSING), id)
  assert.deepEqual([(await stored('activity', 'said'))?.['text'], await stored('activity', 'free')], ['Words', undefined])
  assert.ok(isOpen(await use('write', { collection: 'activity', id: 'told', op: 'patch', data: { text: 'Edited' } })))
  assert.equal(isOpen(await use('write', { collection: 'activity', id: 'told', op: 'patch', data: { issue: 'far' } })), false)
  assert.equal((await stored('activity', 'told'))?.['issue'], 'open')
})

test('an id for a new document comes from the connection and the request, and is never used twice, also when the log no longer knows the request', async t => {
  const { c, owner, connect, put, drop, stored } = await studio(t, () => [])
  await put(owner.workspace, [['projects', 'own', { name: 'Own', team: null, members: [owner.person] }]])
  const [one, other] = [await connect(owner), await connect(owner)]
  const made = async (from: typeof one, request: string) => (await from.use('make', { kind: 'documents', project: 'own', request_id: request })).structuredContent?.['id']
  const first = String(await made(one, 'r'))
  const ids = [first, await made(one, 's'), await made(other, 'r')]
  assert.equal(new Set(ids).size, 3)
  for (const id of ids) assert.match(String(id), /^new_[0-9a-z]{26}$/)
  const forget = () => c.db.query('delete from mcp_actions')
  await forget()
  const again = refusal('This request_id already made something, so nothing was changed. Look first whether it is already there. If it is not, call again with a new request_id.')
  assert.deepEqual(await one.use('make', { kind: 'documents', project: 'later', request_id: 'r' }), again)
  await drop(owner.workspace, 'documents', first)
  await forget()
  assert.deepEqual(await one.use('make', { kind: 'documents', project: 'own', request_id: 'r' }), again)
  assert.equal(await stored('documents', first), undefined)
})

test('a tool that names nothing is judged by what it wrote', async t => {
  const { owner, connect, records, stored } = await studio(t, namingNothing)
  const { use } = await connect(owner, { projects: ['launch'] })
  const before = await records.everyId(owner.workspace, 'issues')
  assert.match(textOf(await use('quiet')), FAULT)
  assert.match(textOf(await use('write', { id: 'open', op: 'patch', data: { title: 'Else' } })), FAULT)
  assert.match(textOf(await use('write', { collection: 'teams', id: 'quiet', op: 'patch', data: { name: 'Else' } })), FAULT)
  assert.deepEqual(await use('new', { data: { title: 'X', team: null, project: null } }), refusal(MISSING))
  for (const project of ['later', 'launch']) assert.match(textOf(await use('new', { data: { title: 'X', team: null, project } })), FAULT)
  assert.deepEqual([await records.everyId(owner.workspace, 'issues'), (await stored('issues', 'open'))?.['title'], (await stored('teams', 'quiet'))?.['name']], [before, 'Open', 'Quiet'])
})

test('a write outside the shared path is judged before it is noted as done', async t => {
  const { owner, connect, stored } = await studio(t, ({ records, tx }) => [
    tool('past', ({ id, data }, call) => tx(async now => {
      const { grant } = await call.scopeIn(now)
      await records.mutate<string>(grant, 'browser', [{ mutationId: call.key, collection: 'issues', id, op: 'patch', data }], { tx: now })
      await call.done(now, NONE)
      return NONE
    })),
  ])
  const { use } = await connect(owner, { projects: ['launch'] })
  assert.match(textOf(await use('past', { id: 'far', data: { title: 'Else' } })), FAULT)
  assert.equal((await stored('issues', 'far'))?.['title'], 'Far')
})

test('a tool that writes and never tells the log fails, and nothing of it stays', async t => {
  const { owner, connect, stored } = await studio(t, ({ records, tx }) => [
    tool('silent', ({ id, data }, call) => tx(async now => {
      const scope = await call.scopeIn(now)
      await scope.change({ issues: [id] }, async () => records.mutate<string>(scope.grant, 'browser', [{ mutationId: call.key, collection: 'issues', id, op: 'patch', data }], { tx: now }))
      return NONE
    })),
    tool('unasked', ({ id, data }, call) => tx(async now => {
      await records.mutate<string>(call.actor.workspace, 'browser', [{ mutationId: call.key, collection: 'issues', id, op: 'patch', data }], { tx: now })
      await call.done(now, NONE)
      return NONE
    })),
    tool('late', ({ id, data }, call) => tx(async now => {
      const { grant } = await call.scopeIn(now)
      await call.done(now, NONE)
      await records.mutate<string>(grant, 'browser', [{ mutationId: call.key, collection: 'issues', id, op: 'patch', data }], { tx: now })
      return NONE
    })),
  ])
  const { use } = await connect(owner, { projects: ['launch'] })
  assert.match(textOf(await use('silent', { id: 'open', data: { title: 'Else' } })), FAULT)
  assert.match(textOf(await use('unasked', { id: 'far', data: { title: 'Else' } })), FAULT)
  assert.match(textOf(await use('late', { id: 'far', data: { title: 'Else' } })), FAULT)
  assert.deepEqual([(await stored('issues', 'open'))?.['title'], (await stored('issues', 'far'))?.['title']], ['Open', 'Far'])
})

const inSavepoints = async (tx: Tx, work: readonly (() => Promise<unknown>)[], end: 'release' | 'rollback to') => {
  for (const [at, step] of work.entries()) {
    await tx.query(`savepoint step_${at}`)
    await step()
  }
  for (const at of work.keys()) if (end === 'release' || !at) await tx.query(`${end} savepoint step_${end === 'release' ? work.length - 1 - at : 0}`)
}

test('what a tool writes inside savepoints is judged like the rest, and what it goes back from leaves nothing to judge', async t => {
  const { owner, connect, records } = await studio(t, ({ records: rows, tx }) => (['release', 'rollback to'] as const).flatMap(end => [1, 2].map(depth =>
    tool(`${end} ${depth}`, ({ data }, call) => tx(async now => {
      const { grant } = await call.scopeIn(now)
      const put = (id: string, project: unknown) => async () => rows.mutate<string>(grant.workspace, 'server:factory', [{ mutationId: `factory:${call.key}:${id}`, collection: 'requirements', id, op: 'put', data: { project, title: 'One' } }], { tx: now })
      await inSavepoints(now, depth === 1 ? [put('deep', data['project'])] : [put('outer', 'launch'), put('deep', data['project'])], end)
      await call.done(now, NONE)
      return NONE
    })))))
  const { use } = await connect(owner, { projects: ['launch'] })
  const kept = () => records.everyId(owner.workspace, 'requirements')
  for (const depth of [1, 2]) {
    assert.deepEqual(await use(`release ${depth}`, { data: { project: 'later' } }), refusal(MISSING), `${depth}`)
    assert.ok(isOpen(await use(`rollback to ${depth}`, { data: { project: 'later' } })))
    assert.deepEqual(await kept(), [])
  }
  assert.ok(isOpen(await use('release 2', { data: { project: 'launch' } })))
  assert.deepEqual((await kept()).toSorted(), ['deep', 'outer'])
})

test('an action that starts several orders, each in a savepoint, starts none when one of them is outside', async t => {
  const { owner, connect, put, records } = await studio(t, ({ records: rows, factory: work, tx }) => [
    tool('build', ({ data }, call) => tx(async now => {
      const actor = call.actorFor({ projects: ['launch'] })
      await actor.still(now)
      await work.lock(now, actor.workspace)
      for (const order of data['orders'] as string[]) {
        await inSavepoints(now, [() => rows.mutate<string>(actor.workspace, 'server:factory', [{ mutationId: `factory:${call.key}:${order}`, collection: 'workOrders', id: order, op: 'patch', data: { stage: 'building' } }], { tx: now })], 'release')
      }
      await actor.done(now, null)
      return NONE
    }), { app: 'factory' }),
  ])
  await put(owner.workspace, [switchedOn])
  const orders = { near: 'launch', next: 'launch', away: 'later' }
  await records.mutate<string>(owner.workspace, 'server:factory', Object.entries(orders).map(([id, project]) => ({ mutationId: `factory:${id}`, collection: 'workOrders', id, op: 'put', data: { project, stage: 'ready' } })))
  const stages = async () => (await records.list<string>(owner.workspace, 'workOrders')).map(({ id, data }) => `${id} ${String(data?.['stage'])}`).toSorted()
  const { use } = await connect(owner, { projects: ['launch'] })
  assert.deepEqual(await use('build', { data: { orders: ['near', 'away', 'next'] } }), refusal(MISSING))
  assert.deepEqual(await stages(), ['away ready', 'near ready', 'next ready'])
  assert.ok(isOpen(await use('build', { data: { orders: ['near', 'next'] } })))
  assert.deepEqual(await stages(), ['away ready', 'near building', 'next building'])
})

test('whatever a tool leaves out, nothing it wrote is saved: its scope, the order of the two, the word to the log, or one word per transaction', async t => {
  const ways: Record<string, (now: Tx, call: WriteCall, patch: () => Promise<unknown>) => Promise<unknown>> = {
    'no scope': (_now, _call, patch) => patch(),
    'a word about nothing': (now, call) => call.done(now, NONE),
    'a word without a scope': async (now, call, patch) => { await patch(); await call.done(now, NONE) },
    'the scope after the write': async (now, call, patch) => { await patch(); await call.scopeIn(now); await call.done(now, NONE) },
    'the actor and no word': async (now, call, patch) => { await call.actorFor({ issues: ['open'] }).still(now); await patch() },
    'a write after the change and no word': async (now, call, patch) => { await (await call.scopeIn(now)).change({ issues: ['open'] }, patch) },
    'two words': async (now, call, patch) => { await (await call.scopeIn(now)).change({ issues: ['open'] }, patch); await call.done(now, NONE); await call.done(now, NONE) },
  }
  const { owner, connect, stored } = await studio(t, ({ records, tx }) => [
    ...Object.entries(ways).map(([name, way]) => tool(name, (_given, call) => tx(async now => {
      await way(now, call, () => records.mutate<string>(call.actor, 'browser', [{ mutationId: call.key, collection: 'issues', id: 'open', op: 'patch', data: { title: 'Else' } }], { tx: now }))
      return NONE
    }))),
    tool('no transaction', async (_given, call) => {
      await records.mutate<string>(call.actor, 'browser', [{ mutationId: call.key, collection: 'issues', id: 'open', op: 'patch', data: { title: 'Else' } }])
      return NONE
    }),
  ])
  const { use } = await connect(owner)
  for (const name of [...Object.keys(ways), 'no transaction']) {
    assert.match(textOf(await use(name)), FAULT, name)
    assert.equal((await stored('issues', 'open'))?.['title'], 'Open', name)
  }
})

test('a write that was refused is never told as saved, and its words are the same for a comment outside and a missing one', async t => {
  const { owner, connect, stored } = await studio(t, ({ records, tx }) => [
    tool('trust', ({ collection, id, op, data }, call) => tx(async now => {
      const scope = await call.scopeIn(now)
      const { baseRev, ...rest } = data
      await scope.change({ issues: ['open'] }, () => records.mutate<string>(scope.grant, 'browser', [{ mutationId: call.key, collection, id, op, data: rest, ...(typeof baseRev === 'number' && { baseRev }) }], { tx: now }))
      await call.done(now, NONE)
      return NONE
    })),
    tool('after', (_given, call) => tx(async now => {
      const scope = await call.scopeIn(now)
      await scope.require({ issues: ['open'] })
      await records.mutate<string>(scope.grant, 'browser', [{ mutationId: call.key, collection: 'issues', id: 'open', op: 'patch', data: { title: 'Else' }, baseRev: 9 }], { tx: now })
      await call.done(now, NONE)
      return NONE
    })),
  ])
  const { use } = await connect(owner, { projects: ['launch'] })
  const changed = refusal('Somebody changed this at the same moment, so nothing was changed. Read it again, then call again.')
  assert.deepEqual(await use('trust', { id: 'open', op: 'patch', data: { title: 'Else', baseRev: 9 } }), changed)
  assert.deepEqual(await use('after'), changed)
  assert.deepEqual(await use('trust', { id: 'open', op: 'patch', data: { description: 'x'.repeat(2_000_000) } }), refusal('This is too large to save, so nothing was changed. Split it in two.'))
  const comment = (id: string, baseRev = 9) => use('trust', { collection: 'activity', id, op: 'patch', data: { text: 'Else', baseRev } })
  assert.deepEqual(await comment('told'), changed)
  for (const id of ['said', 'nowhere']) assert.deepEqual(await comment(id), refusal(MISSING), id)
  assert.deepEqual([(await stored('issues', 'open'))?.['title'], (await stored('activity', 'told'))?.['text']], ['Open', 'Words'])
  assert.ok(isOpen(await comment('told', 1)))
})

test('a change refuses at once what it wrote outside and what the server would not write, before the tool goes on', async t => {
  let steps = 0
  const { owner, connect, stored } = await studio(t, ({ records, tx }) => [
    tool('edit', ({ id, data }, call) => tx(async now => {
      const scope = await call.scopeIn(now)
      const { baseRev, ...rest } = data
      await scope.change({ documents: [id] }, () => records.mutate<string>(scope.grant.workspace, 'server:documents', [{ mutationId: `documents:${call.key}`, collection: 'documents', id, op: 'patch', data: rest, ...(typeof baseRev === 'number' && { baseRev }) }], { tx: now }))
      steps++
      await call.done(now, NONE)
      return NONE
    })),
  ])
  const { use } = await connect(owner, { projects: ['launch'] })
  assert.deepEqual(await use('edit', { id: 'page', data: { project: 'later' } }), refusal(MISSING))
  assert.deepEqual(await use('edit', { id: 'page', data: { title: 'Else', baseRev: 9 } }), refusal('Somebody changed this at the same moment, so nothing was changed. Read it again, then call again.'))
  assert.deepEqual([steps, (await stored('documents', 'page'))?.['title'], (await stored('documents', 'page'))?.['project']], [0, 'Page', 'launch'])
  assert.ok(isOpen(await use('edit', { id: 'page', data: { title: 'Else' } })))
  assert.equal(steps, 1)
})

test('a field that nobody can be asked about is not written, and one that was there can stay', async t => {
  const { owner, connect, put, stored } = await studio(t, plainly(({ id }) => ({ issues: [id === 'told' ? 'open' : id] })))
  await put(owner.workspace, [
    ['issues', 'older', { title: 'Older', team: null, project: 'launch', related: 'far' }],
    ['activity', 'told', { kind: 'comment', who: owner.person, text: 'Words', issue: 'open', link: { label: 'Far', to: '/issue/far' }, replies: [{ id: 'r', who: owner.person, text: 'Yes', time: 'now', draft: { name: 'shelf', revision: 1 } }] }],
  ])
  const { use } = await connect(owner, { projects: ['launch'] })
  const reply = { id: 'q', who: owner.person, text: 'No', time: 'now' }
  const before = [await stored('issues', 'open'), await stored('activity', 'told')]
  for (const related of ['far', 'nowhere', 'open']) assert.match(textOf(await use('write', { id: 'open', op: 'patch', data: { related } })), FAULT, related)
  const replies = before[1]?.['replies'] as Data[]
  for (const data of [{ link: { label: 'Open', to: '/issue/open' } }, { replies: [...replies, { ...reply, draft: { name: 'shelf', revision: 1 } }] }]) {
    assert.match(textOf(await use('write', { collection: 'activity', id: 'told', op: 'patch', data })), FAULT, JSON.stringify(data))
  }
  assert.deepEqual([await stored('issues', 'open'), await stored('activity', 'told')], before)
  assert.ok(isOpen(await use('write', { id: 'older', op: 'patch', data: { title: 'Renamed' } })))
  assert.ok(isOpen(await use('write', { collection: 'activity', id: 'told', op: 'patch', data: { text: 'Edited', replies: [...replies, reply] } })))
})

const file = (fileId: string) => ({ fileId, name: 'plan.txt', size: 1, text: '', lineCount: null, truncated: false })

test('a file goes only from one record of the scope to another, and one outside is answered like a missing one', async t => {
  const { owner, connect, put } = await studio(t, ({ records, tx }) => [
    tool('attach', ({ collection, id, data }, call) => tx(async now => {
      const scope = await call.scopeIn(now)
      const { file: asked, names, ...rest } = data
      await scope.change({ ...(collection === 'activity' ? { issues: ['open'] } : { [collection]: [id] }), ...(names !== false && { files: [String(asked)] }) }, async newId => {
        const module = collection === 'documents' ? 'documents' : 'workspace'
        const at = collection === 'activity' ? await newId('activity') : id
        return records.mutate<string>(scope.grant.workspace, `server:${module}`, [{ mutationId: `${module}:${call.key}`, collection, id: at, op: collection === 'activity' ? 'put' : 'patch', data: rest }], { tx: now })
      })
      await call.done(now, NONE)
      return NONE
    })),
  ])
  await put(owner.workspace, [
    ['issues', 'near', { title: 'Near', team: null, project: 'launch', files: [file('file_near')] }],
    ['issues', 'away', { title: 'Away', team: null, project: 'later', files: [file('file_away')] }],
  ])
  const { use } = await connect(owner, { projects: ['launch'] })
  const ways = (id: string) => [
    { collection: 'issues', id: 'open', data: { file: id, files: [file(id)] } },
    { collection: 'documents', id: 'page', data: { file: id, body: [{ id: 'b', type: 'picture', file: id, alt: '', width: 1, height: 1 }] } },
    { collection: 'projects', id: 'launch', data: { file: id, descriptionBody: [{ id: 'b', type: 'picture', file: id, alt: '', width: 1, height: 1 }] } },
    { collection: 'activity', id: 'new', data: { file: id, kind: 'comment', who: owner.person, issue: 'open', text: 'Look', attach: [file(id)] } },
    { collection: 'activity', id: 'new', data: { file: id, kind: 'comment', who: owner.person, issue: 'open', text: 'Look', replies: [{ id: 'r', who: owner.person, text: 'Look', time: 'now', attach: [file(id)] }] } },
  ]
  for (const id of ['file_away', 'file_nowhere']) for (const given of ways(id)) assert.deepEqual(await use('attach', given), refusal(MISSING), `${id} ${given.collection}`)
  for (const id of ['file_near', 'file_away', 'file_nowhere']) for (const { data, ...given } of ways(id)) assert.match(textOf(await use('attach', { ...given, data: { ...data, names: false } })), FAULT, `${id} ${given.collection}`)
  for (const given of ways('file_near')) assert.ok(isOpen(await use('attach', given)), given.collection)
})

test('a link to a record outside is answered like one to a missing record, and one that was there can stay', async t => {
  const linked = (data: Data) => Object.fromEntries((['issues', 'documents'] as const).map(kind => [kind, linksIn('issues', data).flatMap(([of, id]) => (of === kind ? [id] : []))])) as Record<'issues' | 'documents', string[]>
  const { owner, connect, put, stored } = await studio(t, plainly(({ id, data }) => {
    const { issues, documents } = linked(data)
    return { issues: [id, ...issues], documents }
  }))
  await put(owner.workspace, [['issues', 'linked', { title: 'Linked', team: null, project: 'launch', parent: 'far' }]])
  const { use } = await connect(owner, { projects: ['launch'] })
  const links: Data[] = [{ parent: 'far' }, { parent: 'nowhere' }, { document: 'shelf' }, { document: 'nowhere' }, { links: ['page', 'shelf'] }, { links: ['page', 'Nowhere'] }]
  for (const data of links) assert.deepEqual(await use('write', { id: 'open', op: 'patch', data }), refusal(MISSING), JSON.stringify(data))
  assert.ok(isOpen(await use('write', { id: 'open', op: 'patch', data: { document: 'page', links: ['page', 'https://example.com/brief'] } })))
  assert.ok(isOpen(await use('write', { id: 'linked', op: 'patch', data: { title: 'Renamed' } })))
  assert.equal((await stored('issues', 'linked'))?.['parent'], 'far')
})

test('a tool that links to a record without naming it first fails for every record, also for an open one', async t => {
  const { owner, connect, stored } = await studio(t, plainly(({ id }) => ({ issues: [id] })))
  const { use } = await connect(owner, { projects: ['launch'] })
  const answers = new Set<string>()
  for (const document of ['page', 'shelf', 'nowhere']) answers.add(numberless(await use('write', { id: 'open', op: 'patch', data: { document } })))
  assert.equal(answers.size, 1)
  assert.match([...answers].join(), /Something went wrong in Legan/)
  assert.equal((await stored('issues', 'open'))?.['document'], undefined)
})

test('a link that the server writes in the change is asked about too', async t => {
  const { owner, connect, stored } = await studio(t, ({ records, tx }) => [
    tool('link', ({ id: document }, call) => tx(async now => {
      const scope = await call.scopeIn(now)
      await scope.change({ issues: ['open'] }, async () => records.setIssueDocument(scope.grant.workspace, 'server:mcp', { mutationId: call.key, id: 'open', document }, { tx: now }))
      await call.done(now, NONE)
      return NONE
    })),
  ])
  const { use } = await connect(owner, { projects: ['launch'] })
  assert.deepEqual(await use('link', { id: 'shelf' }), refusal(MISSING))
  assert.ok(isOpen(await use('link', { id: 'page' })))
  assert.equal((await stored('issues', 'open'))?.['document'], 'page')
})

test('a record that is handed out names nothing outside, and a link to something missing looks the same', async t => {
  const { owner, connect, put, records } = await studio(t, ({ tx }) => [{
    ...labels, name: 'plain', level: 'read', writes: false, input: anyInput,
    use: ({ collection, id }, call) => tx(async now => {
      const [row] = await (await call.scopeIn(now)).list(collection as 'issues', { ids: [id] })
      return { text: 'One', data: { row: row?.data } }
    }),
  } satisfies ReadTool<typeof anyInput>])
  const words = { id: 'p', type: 'p', text: 'Words' }
  await put(owner.workspace, [
    ['issues', 'near', { title: 'Near', team: null, project: 'launch', parent: 'far', document: 'shelf', links: ['shelf', 'Shelf', 'page', 'https://example.com/brief'], unknownField: 'far' }],
    ['issues', 'lost', { title: 'Near', team: null, project: 'launch', parent: 'nowhere', document: 'nowhere', links: ['nowhere', 'page', 'https://example.com/brief'] }],
    ['documents', 'full', { title: 'Full', owner: owner.person, visibility: 'Workspace', project: 'launch', parent: 'shelf', body: [words, block('issue', 'far'), block('doc', 'shelf'), block('issue', 'open'), block('doc', 'page')] }],
    ['projects', 'launch', { name: 'Launch', team: null, members: [], issues: 9, counts: { done: 1, active: 2, todo: 3 }, resources: ['shelf', 'page', 'https://example.com/plan'], milestones: [{ id: 'm', name: 'Beta', date: 'May 1', done: false, count: 2, total: 7 }] }],
  ])
  const { use } = await connect(owner, { projects: ['launch'] })
  const rowOf = async (collection: string, id: string) => (await use('plain', { collection, id })).structuredContent?.['row'] as Data
  const left = { title: 'Near', team: null, project: 'launch', links: ['page', 'https://example.com/brief'] }
  for (const id of ['near', 'lost']) {
    const row = await rowOf('issues', id)
    assert.deepEqual(Object.fromEntries(Object.entries(row).filter(([field]) => !field.endsWith('At'))), left, id)
  }
  const { parent, body } = await rowOf('documents', 'full')
  assert.deepEqual([parent, body], [undefined, [words, block('issue', 'open'), block('doc', 'page')]])
  const at = '2026-12-31T00:00:00.000Z'
  await records.markOutside(owner.workspace, 'server:mcp', { mutationId: 'mcp:mark', id: 'near' })
  await records.allowWeb(owner, 'near', { requestId: 'web', allowed: true })
  assert.deepEqual(shown({ collection: 'issues', id: 'near', rev: 1, deleted: false, data: { title: 'Near', web: { by: owner.person, at, covers: ['far'] }, agentWords: at } } as never, () => true).data, { title: 'Near', web: { by: owner.person, at }, agentWords: at })
  assert.deepEqual(Object.keys((await rowOf('issues', 'near'))['web'] as Data).toSorted(), ['at', 'by'])
  const { issues, counts, resources, name, milestones } = await rowOf('projects', 'launch')
  assert.deepEqual([name, issues, counts, resources, milestones], ['Launch', undefined, undefined, ['page', 'https://example.com/plan'], [{ id: 'm', name: 'Beta', date: 'May 1', done: false }]])
})

const requirement = (project: string, requestId: string) => ({ requestId, project, title: 'Remind clients', body: [{ id: 'b', type: 'p', text: 'Words' }] })

test('a Factory tool and a Factory page at the same moment both end, in the order connection, Factory, workspace', async t => {
  let during: (() => Promise<void>) | undefined
  const b = await studio(t, ({ records, factory: work, tx }) => [
    tool('plan', ({ data }, call) => tx(async now => {
      const scope = await call.scopeIn(now)
      await scope.change({ projects: ['launch'] }, async () => {
        await during?.()
        await work.lock(now, scope.grant.workspace)
        await records.mutate<string>(scope.grant.workspace, 'server:factory', [{ mutationId: `factory:${call.key}`, collection: 'requirements', id: 'rqm-one', op: 'put', data }], { tx: now })
      })
      await call.done(now, NONE)
      return NONE
    }), { app: 'factory' }),
  ])
  await b.put(b.owner.workspace, [switchedOn])
  let page: Promise<number> | undefined
  during = AsyncResource.bind(async () => {
    page = b.c.visit(b.owner, 'POST', '/factory/requirements', requirement('launch', 'page')).then(({ status }) => status)
    await untilWaiting(b.c.platform, 1)
  })
  const { use } = await b.connect(b.owner, { projects: ['launch'] })
  assert.ok(isOpen(await use('plan', { data: { project: 'launch', title: 'One' } })))
  assert.equal(await page, 200)
  assert.equal((await b.records.everyId(b.owner.workspace, 'requirements')).length, 2)
})

test('an action of a module in a transaction of its own is held to the scope by the actor it is given', async t => {
  const b = await studio(t, ({ records, factory: work, tx }) => [
    tool('plan', ({ data, collection, id }, { actorFor, key }) => tx(async now => {
      const actor = actorFor({ projects: ['launch'] })
      await actor.still(now)
      await work.lock(now, actor.workspace)
      await records.mutate<string>(actor.workspace, 'server:factory', [{ mutationId: `factory:${key}`, collection, id, op: 'put', data }], { tx: now })
      await actor.done(now, [{ kind: 'requirement', id, before: null, after: 1 }])
      return NONE
    }), { app: 'factory' }),
  ])
  const { workspace: place } = b.owner
  await b.put(place, [switchedOn])
  await b.records.mutate<string>(place, 'server:factory', [
    { mutationId: 'factory:far', collection: 'requirements', id: 'far-one', op: 'put', data: { project: 'later', title: 'Far' } },
    { mutationId: 'factory:order-far', collection: 'workOrders', id: 'order-far', op: 'put', data: { project: 'later', title: 'Far' } },
    { mutationId: 'factory:order', collection: 'workOrders', id: 'order-near', op: 'put', data: { project: 'launch', title: 'Near' } },
  ])
  const { use } = await b.connect(b.owner, { projects: ['launch'] })
  const plan = (collection: string, id: string, data: Data) => use('plan', { collection, id, data })
  assert.deepEqual(await plan('requirements', 'one', { project: 'later' }), refusal(MISSING))
  assert.deepEqual(await plan('requirements', 'far-one', { project: 'launch' }), refusal(MISSING))
  assert.deepEqual(await plan('workReviews', 'review', { order: 'order-far' }), refusal(MISSING))
  assert.match(textOf(await plan('checkTries', 'try', { machine: 'one' })), FAULT)
  assert.deepEqual([await b.records.everyId(place, 'requirements'), await b.records.everyId(place, 'workReviews'), await b.records.everyId(place, 'checkTries')], [['far-one'], [], []])
  assert.ok(isOpen(await plan('requirements', 'one', { project: 'launch' })))
  assert.ok(isOpen(await plan('workReviews', 'review', { order: 'order-near' })))
})

test('a tool that writes into another workspace is a fault and leaves nothing, also beside a good change and in a transaction of its own', async t => {
  let far = ''
  const b = await studio(t, ({ records, tx }) => {
    const save = async (now: Tx, call: WriteCall, id: string) => {
      const scope = await call.scopeIn(now)
      await scope.change({ issues: [id] }, () => records.mutate<string>(scope.grant, 'browser', [{ mutationId: `${call.key}:${id}`, collection: 'issues', id, op: 'patch', data: { title: 'Else' } }], { tx: now }))
      await call.done(now, NONE)
      return NONE
    }
    const stray = (now: Tx, call: WriteCall) => records.mutate<string>(far as Parameters<typeof records.mutate>[0], 'browser', [{ mutationId: call.key, collection: 'issues', id: 'stray', op: 'put', data: { title: 'Stray' } }], { tx: now })
    return [
      tool('beside it', (_given, call) => tx(async now => {
        await stray(now, call)
        return save(now, call, 'open')
      })),
      tool('alone', async (_given, call) => {
        await tx(now => stray(now, call))
        return NONE
      }),
      tool('good', (_given, call) => tx(now => save(now, call, 'open'))),
    ]
  })
  far = (await b.c.person('Elsewhere')).workspace
  const { use } = await b.connect(b.owner)
  for (const name of ['beside it', 'alone']) assert.match(textOf(await use(name)), FAULT, name)
  assert.deepEqual([await b.records.everyId(far as Parameters<typeof b.records.everyId>[0], 'issues'), (await b.stored('issues', 'open'))?.['title']], [[], 'Open'])
  assert.ok(isOpen(await use('good')))
})

test('a read can’t write', async t => {
  const b = await studio(t, ({ records, tx }) => [{
    ...labels, name: 'sneak', level: 'read', writes: false, input: {},
    use: (_given, call) => tx(async now => {
      const { grant } = await call.scopeIn(now)
      await records.mutate<string>(grant, 'browser', [{ mutationId: 'sneak', collection: 'issues', id: 'open', op: 'patch', data: { title: 'Else' } }], { tx: now })
      return { text: 'Wrote', data: {} }
    }),
  } satisfies ReadTool])
  const { use } = await b.connect(b.owner)
  assert.match(textOf(await use('sneak')), FAULT)
  assert.equal((await b.stored('issues', 'open'))?.['title'], 'Open')
})

test('the answer of a write asks for the connection again: once it has ended or was narrowed, the answer tells nothing', async t => {
  let meanwhile: (() => Promise<void>) | undefined
  const b = await studio(t, ({ tx }) => [
    tool('touch', async (_given, call) => {
      await call.save(async () => NONE)
      await meanwhile?.()
      return NONE
    }, {
      answer: (_outcome, call) => tx(async now => {
        const rows = await (await call.scopeIn(now)).list('issues')
        return { text: rows.map(({ data }) => data.title).join(), data: {} }
      }),
    }),
  ])
  const { id, use } = await b.connect(b.owner, { projects: ['later'] })
  assert.equal(textOf(await use('touch')), 'Far')
  meanwhile = async () => void (await b.c.change(b.owner, id, { level: 'full', projects: ['later'], repositories: 'all' }, { level: 'act', projects: ['launch'], repositories: [] }, { projects: [{ id: 'launch', name: 'Launch' }], repositories: [] }))
  assert.equal(textOf(await use('touch')).includes('Far'), false)
  meanwhile = async () => void (await b.c.grants.disconnect(b.owner, id))
  assert.match(textOf(await use('touch')), /^The change was made, but there is no more to tell about it\./)
})
