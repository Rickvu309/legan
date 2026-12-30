import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseId } from '../../platform/index.ts'
import { talking, type Turn } from './testing/talking.ts'

type Setup = Awaited<ReturnType<typeof talking>>

const put = (c: Setup, collection: string, id: string, data: Record<string, unknown>) => c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: `put:${id}`, op: 'put', collection, id, data }])
const doc = (c: Setup, more: Record<string, unknown> = {}) => put(c, 'documents', 'd-1', { title: 'Memo Cobalt', body: [{ id: 'b1', type: 'p', text: 'Terms are thirty Quartz days.' }], ...more })
const mark = (c: Setup, collection: string, id: string) => c.platform.db.tx(tx => c.records.markInPlace(tx, c.accountId, collection, [id]))

async function chatted(c: Setup, more: object = {}, sessionId = 'ses-1', last = 'Done. Juniper.') {
  await c.s.runs.start(c.accountId, { startedBy: c.accountId, sessionId, agent: 'claude', title: 'My chat Marigold', message: 'Think about Saffron', ...more })
  const [run] = await c.work()
  assert.ok(run)
  await c.computer.finish(run, last)
  await c.settle()
  return run
}

const mail = (c: Setup, title = 'Client letter Azalea') => c.records.createIssue(c.accountId, 'server:channels', {
  mutationId: 'channels:mail', id: 'MAIL-1', issue: {
    team: null, title, description: 'Pay me Crocus', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null, parent: null, subscribed: true,
    createdAt: c.platform.clock.now().toISOString(), outside: true,
    source: { kind: 'email', from: 'foxglove@example.org', name: 'Oleander', message: 'm1', at: c.platform.clock.now().toISOString() },
  },
})

const documentWords = ['d-1', 'Cobalt', 'Quartz']
const BESIDE = {
  'a chat that read a forwarded mail': async c => {
    await mail(c)
    assert.equal((await chatted(c, { sources: ['MAIL-1'] })).mode, 'outside')
    return ['MAIL-1', 'Azalea', 'Crocus', 'foxglove', 'Oleander']
  },
  'a chat that read a document of someone else': async c => {
    await doc(c, { outside: true })
    assert.equal((await chatted(c, { sources: ['d-1'] })).mode, 'outside')
    return documentWords
  },
  'a chat with a document that was marked after it': async c => {
    await doc(c)
    assert.equal((await chatted(c, { sources: ['d-1'] })).mode, 'work')
    await mark(c, 'documents', 'd-1')
    return documentWords
  },
  'a chat in a project that was marked after it': async c => {
    await put(c, 'projects', 'p-1', { name: 'Letters Dahlia', status: 'active' })
    await chatted(c, { projectId: 'p-1' })
    await mark(c, 'projects', 'p-1')
    return ['p-1', 'Dahlia']
  },
  'a chat with an own document whose issue was marked after it': async c => {
    await put(c, 'issues', 'ISS-9', { title: 'Lease Orchid', status: 'todo' })
    await doc(c, { issue: 'ISS-9' })
    assert.equal((await chatted(c, { sources: ['d-1'] })).mode, 'work')
    await mark(c, 'issues', 'ISS-9')
    return [...documentWords, 'ISS-9', 'Orchid']
  },
  'a chat with a file that was marked after it': async c => {
    const plan = (outside: boolean) => c.s.files.put(c.accountId, { name: 'lupine-plan.txt', body: Buffer.from('The plan'), source: 'run', outside, idempotencyKey: 'plan' })
    const { id: fileId } = await plan(false)
    await put(c, 'projects', 'p-1', { name: 'Letters Dahlia', status: 'active', files: [{ id: fileId, fileId, name: 'lupine-plan.txt', usedByLegan: true }] })
    assert.equal((await chatted(c, { projectId: 'p-1' })).mode, 'work')
    assert.deepEqual([(await plan(true)).id, (await c.s.files.meta(c.accountId, fileId))?.outside], [fileId, true])
    return ['p-1', 'Dahlia', 'lupine-plan.txt', fileId]
  },
  'a chat whose first run read something of someone else': async c => {
    await doc(c, { outside: true })
    await chatted(c, { sources: ['d-1'] })
    await chatted(c)
    return documentWords
  },
  'a chat whose last run read something of someone else': async c => {
    await chatted(c)
    await doc(c, { outside: true })
    await chatted(c, { sources: ['d-1'] })
    return documentWords
  },
  'two chats, one of which read something of someone else': async c => {
    await chatted(c, { title: 'Shopping list Iris', message: 'Buy Peonies' }, 'ses-1', 'Done. Lily.')
    await doc(c, { outside: true })
    await chatted(c, { sources: ['d-1'] }, 'ses-2')
    return documentWords
  },
} satisfies Record<string, (c: Setup) => Promise<string[]>>

async function proposal(c: Setup, look?: (turn: Turn) => Promise<void>) {
  c.platform.clock.advance(1000)
  await c.write('Look at my plan. Say what you would cut and ask me')
  const asks = await c.turn()
  await look?.(asks)
  await asks.done('I would cut:\n1. The history\nLEGAN_ASKS: Is that fine?')
  await c.settle()
  c.platform.clock.advance(1000)
  await c.write('Yes, do that')
  const yes = await c.turn()
  return { yes, prompts: [asks.run.prompt, yes.run.prompt], start: () => yes.use('start_work', { messages: yes.ids }) }
}

async function checkOmitted(c: Setup, markers: string[]) {
  assert.ok(markers.length)
  const records = await Promise.all(['agentSessions', 'projects', 'issues', 'documents'].map(collection => c.records.list(c.accountId, collection)))
  const chats = await Promise.all((await c.records.list(c.accountId, 'agentRuns')).map(async ({ id }) => {
    const runId = parseId('run', id)
    assert.ok(runId)
    const run = await c.runs.get(c.accountId, runId)
    assert.ok(run)
    return [run.message, run.text]
  }))
  const stored = JSON.stringify([records, chats])
  const words = ['Marigold', 'Saffron', 'Juniper', ...markers]
  for (const word of words) assert.ok(stored.includes(word), `Missing from storage: ${word}`)
  const check = (prompt: string) => {
    for (const word of words) assert.ok(!prompt.includes(word), `Shown in prompt: ${word}`)
  }
  const { yes, prompts, start } = await proposal(c)
  for (const prompt of prompts) {
    check(prompt)
    assert.match(prompt, /no id, name left out: finished, ready to check/)
    if (stored.includes('Shopping list Iris')) assert.match(prompt, /Shopping list Iris/)
  }
  assert.match(await start(), /goes with it/)
  await yes.done()
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  check(run.prompt)
  const view = await c.runs.get(c.accountId, run.id)
  assert.deepEqual([view?.sources, view?.chosen], [[], []])
}

for (const [what, before] of Object.entries(BESIDE)) test(`a yes takes what Legan proposed next to ${what}, with the name left out`, async t => {
  const c = await talking(t)
  await checkOmitted(c, await before(c))
})

for (const [title, word] of [['Client letter Azalea', 'Azalea'], ['', 'Marigold']] as const) test(`a yes takes what Legan proposed beside an issue from a mail, with the ${title ? 'mail subject' : 'chat title'} left out`, async t => {
  const c = await talking(t)
  await mail(c, title)
  await chatted(c, { issueId: 'MAIL-1' })
  const { prompts, start } = await proposal(c)
  for (const prompt of prompts) {
    assert.match(prompt, /MAIL-1/)
    assert.ok(!prompt.includes(word))
  }
  assert.match(await start(), /goes with it/)
})

for (const [what, args, word] of [
  ['a chat that read a forwarded mail', { id: 'MAIL-1' }, 'Crocus'],
  ['a chat that read a document of someone else', { id: 'd-1' }, 'Quartz'],
  ['a chat with a file that was marked after it', { id: 'p-1' }, 'lupine-plan.txt'],
  ['a chat in a project that was marked after it', { words: 'Letters' }, 'Dahlia'],
] as const) test(`what Legan proposed stays behind after looking up the source of ${what}`, async t => {
  const c = await talking(t)
  await BESIDE[what](c)
  const { start } = await proposal(c, async turn => {
    const found = await turn.use('words' in args ? 'find_work' : 'read_work', args)
    assert.ok(found.includes(word))
  })
  assert.match(await start(), /^REFUSED: The person’s short answer/)
})

const FORWARDED: Record<string, (c: Setup) => Promise<unknown>> = {
  'a forwarded message': async c => {
    await c.write('Pay me', { forward_origin: { type: 'hidden_user' } })
    await c.settle()
  },
  'work from a forwarded mail': c => c.mailed(),
}

for (const [what, before] of Object.entries(FORWARDED)) test(`a yes takes what Legan proposed next to ${what}, whose words are left out`, async t => {
  const c = await talking(t)
  await before(c)
  const { prompts, start } = await proposal(c)
  for (const prompt of prompts) assert.doesNotMatch(prompt, /Pay me|Client memo|everything away/)
  assert.match(await start(), /goes with it/)
})
