import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StartInput } from './index.ts'
import { agreedBefore } from './prompt.ts'
import { CLAUDE, newAccount, setup } from './testing/setup.ts'

const CHANGE = 'Take out Rule 3'
const YES = 'Go ahead'
const AGAIN = 'Try again'
const OTHER_YES = 'Yes, do that'
const PLAN = 'inputs/plan.md'
const FIRST = 'What Legan proposed just before the person’s last words: count the pages.'
const SECOND = 'What Legan proposed just before the person’s last words: number the rules.'
const REQUESTS = { first: 'channels:inb_1', second: 'channels:inb_2' }

const CANCELLED = {
  'a plain request': CHANGE,
  'a yes to a proposal': YES,
  'a second try at agreed work': AGAIN,
  'a yes whose proposal is gone': YES,
} as const
type Cancelled = keyof typeof CANCELLED
const MOMENTS = ['before pickup', 'after pickup'] as const
const NEXTS = ['Count the rules', 'Continue', 'a yes to a new proposal', 'Continue after that yes was cancelled too'] as const

const lineFor = (words: readonly string[], goesOn: boolean) => {
  const [several, leave] = words.length > 1 ? [true, 'leave them undone, unless the new request names them.'] : [false, 'leave it undone, unless the new request names it.']
  return goesOn
    ? `If the new request only tells you to go on, such as “Continue”, it means ${several ? 'the last one' : 'this one'}: do it now. In every other case ${leave}`
    : leave.replace('leave', 'Leave')
}

async function conversation(where: 'A' | 'B') {
  const s = await setup()
  const account = newAccount()
  const a = await s.pair(account, 'A')
  const b = await s.pair(account, 'B')
  await s.poll(a.token)
  await s.poll(b.token)
  const proposals = new Map<string, string | null>([[REQUESTS.first, FIRST], [REQUESTS.second, SECOND]])
  s.runs.material(async (_tx, { requestId }) => {
    const text = proposals.get(requestId)
    return text === undefined ? null : text === null ? 'gone' : { text, given: [] }
  })
  const send = (message: string, more: Partial<StartInput> = {}) => s.start(account, { sessionId: 'ses-notes', message, ...more })
  const take = async (computer = a) => {
    const [run] = (await s.poll(computer.token, [], [CLAUDE], { closes: true })).flatMap(command => (command.type === 'run' ? [command.run] : []))
    return run ?? null
  }
  const report = async (events: object[], run = take()) => {
    const taken = await run
    assert.ok(taken)
    assert.equal((await s.report(a.token, taken.id, taken.leaseToken, events.map((event, i) => ({ seq: i + 1, ...event })))).status, 200)
  }
  const cancel = async (when: typeof MOMENTS[number], message: string, more: Partial<StartInput> = {}) => {
    const { id } = await send(message, more)
    const taken = when === 'after pickup' ? await take() : null
    await s.runs.stop(account, id)
    if (when === 'after pickup') await report([{ type: 'stopped' }], Promise.resolve(taken))
    assert.equal((await s.runs.get(account, id))?.state, 'stopped')
  }
  const file = async (source: 'run' | 'upload' = 'run') => [{ fileId: (await s.files.put(account, { name: 'plan.md', body: Buffer.from('Rule 3'), source, ...(source === 'run' && { outside: false }) })).id, path: PLAN }]
  const computer = where === 'A' ? a : b
  const follow = async (message: string, more: Partial<StartInput> = {}) => {
    const { id } = await send(message, { machineId: computer.machineId, ...more })
    const run = await take(computer)
    return { run, view: await s.runs.get(account, id) }
  }
  await send('Begin')
  await report([{ type: 'started', sessionId: 'agent-notes' }, { type: 'done', text: 'Ready', files: [] }])
  return { ...s, account, proposals, send, report, cancel, file, follow }
}

function expected(cancelled: Cancelled, when: typeof MOMENTS[number], next: typeof NEXTS[number]) {
  if (next === 'a yes to a new proposal') return { says: 'leave it, with the new proposal', goesOn: false, material: SECOND }
  if (next === 'Continue after that yes was cancelled too') return { says: 'go on with the last yes and its proposal', goesOn: true, material: agreedBefore({ words: OTHER_YES, asked: null }, SECOND) }
  if (cancelled === 'a plain request') return { says: 'one line about going on, no proposal', goesOn: true, material: null }
  if (cancelled === 'a yes to a proposal') return { says: 'one line about going on, with what was agreed', goesOn: true, material: agreedBefore({ words: YES, asked: null }, FIRST) }
  if (cancelled === 'a second try at agreed work' && when === 'before pickup') return { says: 'one line about going on, no proposal', goesOn: true, material: null }
  return null
}

for (const where of ['A', 'B'] as const) for (const cancelled of Object.keys(CANCELLED) as Cancelled[]) for (const when of MOMENTS) for (const next of NEXTS) {
  const expects = expected(cancelled, when, next)
  test(`${cancelled} cancelled ${when}, then ${next} on ${where}: ${expects?.says ?? 'Legan asks for the whole request'}`, async () => {
    const s = await conversation(where)
    const words: string[] = [CANCELLED[cancelled]]
    if (cancelled === 'a second try at agreed work') {
      await s.send(YES, { requestId: REQUESTS.first })
      await s.report([{ type: 'failed', error: 'No network' }])
    }
    const isGone = cancelled === 'a yes whose proposal is gone'
    if (isGone && when === 'before pickup') s.proposals.set(REQUESTS.first, null)
    await s.cancel(when, words[0]!, { inputs: await s.file(), ...(words[0] === YES && { requestId: REQUESTS.first }) })
    if (isGone) s.proposals.set(REQUESTS.first, null)
    if (next === 'Continue after that yes was cancelled too') {
      await s.cancel(when, OTHER_YES, { requestId: REQUESTS.second })
      words.push(OTHER_YES)
    }
    const message = next === 'a yes to a new proposal' ? OTHER_YES : next === 'Count the rules' ? next : 'Continue'
    const { run, view } = await s.follow(message, message === OTHER_YES ? { requestId: REQUESTS.second } : {})
    if (!expects) {
      assert.equal(run, null)
      assert.equal(view?.state, 'waiting_input')
      assert.match(view.question ?? '', /write the whole request in one sentence/)
      return
    }
    assert.ok(run)
    assert.equal(!!run.resumeSessionId, where === 'A')
    const listed = words.map(word => `> ${word}`).join('\n\n')
    const { goesOn, material } = expects
    assert.ok(run.prompt.endsWith(`${words.length > 1 ? 'so they were' : 'so it was'} not done:\n${listed}\n${lineFor(words, goesOn)}\n\nThe new request:\n${message}${material ? `\n\n${material}` : ''}`), run.prompt)
    assert.equal(run.prompt.split('do it now').length, goesOn ? 2 : 1)
    assert.deepEqual(run.inputs.map(file => file.path), [PLAN])
  })
}

for (const where of ['A', 'B'] as const) for (const when of MOMENTS) for (const next of ['Count the rules', 'Continue']) test(`a yes with an uploaded file cancelled ${when}, then ${next} on ${where}: Legan asks for the whole request`, async () => {
  const s = await conversation(where)
  await s.cancel(when, YES, { inputs: await s.file('upload'), requestId: REQUESTS.first })
  const { run, view } = await s.follow(next)
  assert.equal(run, null)
  assert.equal(view?.state, 'waiting_input')
  assert.match(view.question ?? '', /write the whole request in one sentence/)
})

test('a message that the person did not write takes up no work the person agreed to', async () => {
  for (const by of ['person', 'agent', 'legan'] as const) {
    const { runs, account, send, cancel, follow, platform } = await conversation('A')
    const writer = await send('Compare', { sessionId: 'ses-writer' })
    await runs.stop(account, writer.id)
    await cancel('before pickup', YES, { requestId: REQUESTS.first })
    const { run, view } = await follow(AGAIN, by === 'person' ? {} : { writtenBy: by === 'agent' ? { by, run: writer.id } : { by } })
    const heard = !!run?.prompt.includes(FIRST)
    assert.equal(heard, by === 'person', by)
    if (by !== 'person') assert.equal(view?.state, 'waiting_input', by)
    await platform.close()
  }
})

test('a message that the person did not write goes on with no agreed work, also where the agent still knows it', async () => {
  for (const by of ['person', 'agent', 'legan'] as const) {
    const { runs, account, send, report, follow, platform } = await conversation('A')
    const writer = await send('Compare', { sessionId: 'ses-writer' })
    await runs.stop(account, writer.id)
    await send(YES, { requestId: REQUESTS.first })
    await report([{ type: 'started', sessionId: 'agent-notes' }, { type: 'text', text: 'I read the rules' }, { type: 'failed', error: 'No network' }])
    const { run, view } = await follow(AGAIN, by === 'person' ? {} : { writtenBy: by === 'agent' ? { by, run: writer.id } : { by } })
    assert.equal(!!run?.resumeSessionId, by === 'person', by)
    assert.equal(view?.state, by === 'person' ? 'running' : 'waiting_input', by)
    await platform.close()
  }
})
