import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import type { RunSpec } from '../machines/index.ts'
import type { StartInput } from './index.ts'
import { setup } from './testing/setup.ts'
import { writeInside, type Inside } from './testing/turns.ts'

const CHAT = 'ses-1'
const AGENT = { from: 'ses-2' }

async function desk() {
  const s = await setup()
  const { accountId: me } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(me)
  const ruled: string[] = []
  s.runs.promptRules(async (_account, run) => {
    ruled.push(run.message)
    return null
  })
  const now = () => s.platform.clock.now()
  const next = async (): Promise<RunSpec> => {
    s.platform.clock.advance(1000)
    const [spec] = await s.claim(token)
    assert.ok(spec)
    return spec
  }
  const begin = async (message: string, more: Partial<StartInput> = {}) => {
    s.platform.clock.advance(1000)
    await s.start(me, { sessionId: CHAT, message, ...more })
    return next()
  }
  const tells = async (spec: RunSpec, seq: number, ...events: object[]) => {
    s.platform.clock.advance(1000)
    const at = now().toISOString()
    assert.equal((await s.report(token, spec.id, spec.leaseToken, events.map((event, i) => ({ seq: seq + i, at, ...event })))).status, 200)
  }
  const inside = (spec: RunSpec, message: string, more: Inside = {}) => {
    s.platform.clock.advance(1000)
    return writeInside(s.platform.db, spec.id, message, { at: now(), ...more })
  }
  const fails = (spec: RunSpec) => tells(spec, 1, { type: 'started' }, { type: 'failed', error: 'It broke.' })
  const again = async (spec: RunSpec) => {
    await s.runs.rerun(me, spec.id as never, { requestId: `again-${spec.id}`, startedBy: me })
    return next()
  }
  const shown = async () => ((await s.records.get(me, 'agentSessions', CHAT))!.data as unknown as AgentSession).activities.map(({ type, body, inside: isInside, by }) => [type, body, ...(isInside ? ['inside'] : []), ...(by ? [by] : [])])
  const write = (collection: string, id: string, data: Record<string, unknown> | null) =>
    s.records.mutate(me, 'browser', [{ mutationId: `${id}-${now().getTime()}`, collection, id, op: data ? 'put' : 'delete', ...(data && { data }) }])
  return { ...s, me, token, ruled, begin, tells, inside, fails, again, next, shown, write }
}

const request = (prompt: string): string => prompt.slice(prompt.indexOf('\n\n---\n\n') + 7)
const THESE = 'These messages came while an earlier attempt worked on that request, oldest first. They belong to it too:'

test('a message that was read stands between the steps where it was read, also after the next turn', async () => {
  const s = await desk()
  const spec = await s.begin('Write the offer')
  await s.tells(spec, 1, { type: 'started' }, { type: 'text', text: 'I look at the prices.' })
  await s.inside(spec, 'In euros')
  await s.inside(spec, 'The prices changed', AGENT)
  for (const state of ['handed', 'unclear', 'own_waiting']) await s.inside(spec, `It is ${state}`, { state })
  await s.tells(spec, 3, { type: 'text', text: 'Now in euros.' })
  await s.tells(spec, 4, { type: 'done', text: 'Written.' })
  const shown = [['prompt', 'Write the offer'], ['thought', 'I look at the prices.'], ['prompt', 'In euros', 'inside'], ['prompt', 'The prices changed', 'inside', { by: 'agent', chat: 'ses-2' }], ['thought', 'Now in euros.'], ['response', 'Written.']]
  assert.deepEqual(await s.shown(), shown)
  await s.begin('And now?')
  assert.deepEqual(await s.shown(), [...shown, ['prompt', 'And now?']])
})

test('a new conversation hears what the person and an agent wrote inside an earlier turn, in order', async () => {
  const s = await desk()
  const spec = await s.begin('Write the offer')
  await s.inside(spec, 'In euros')
  await s.inside(spec, 'The prices changed', AGENT)
  await s.inside(spec, 'Nobody read this', { state: 'unclear' })
  await s.tells(spec, 1, { type: 'started' }, { type: 'done', text: 'Written.' })
  const { prompt } = await s.begin('In euros')
  assert.ok(request(prompt).endsWith('Person: Write the offer\nPerson: In euros\nAgent: The prices changed\nYou: Written.\n\nIn euros'), prompt)
  assert.ok(!prompt.includes(THESE))
})

for (const later of ['In euros', 'Write the offer']) test(`trying again brings “${later}” from inside each earlier attempt, after the request and once`, async () => {
  const s = await desk()
  await s.tells(await s.begin('Hello'), 1, { type: 'started' }, { type: 'done', text: 'Hi.' })
  const first = await s.begin('Write the offer')
  await s.inside(first, later)
  await s.fails(first)
  const second = await s.again(first)
  await s.inside(second, 'The prices changed', AGENT)
  await s.inside(second, 'Nobody read this', { state: 'unclear' })
  assert.ok(request(second.prompt).endsWith(`Person: Hello\nYou: Hi.\n\nWrite the offer\n\n${THESE}\nPerson: ${later}`), second.prompt)
  await s.fails(second)
  const third = await s.again(second)
  assert.ok(request(third.prompt).endsWith(`Person: Hello\nYou: Hi.\n\nWrite the offer\n\n${THESE}\nPerson: ${later}\nAgent: The prices changed`), third.prompt)
  assert.match(third.prompt, /A message that starts with “Agent:” came from another AI agent/)
  assert.deepEqual(s.ruled, ['Hello', 'Write the offer', `Write the offer\n${later}`, `Write the offer\n${later}`])
})

test('a new attempt that is written again before it starts keeps the messages from inside the earlier one', async () => {
  const s = await desk()
  await s.write('documents', 'doc-a', { title: 'Cost table', body: [{ type: 'p', text: 'Draft total' }] })
  const first = await s.begin('Write the offer', { sources: ['doc-a'] })
  await s.inside(first, 'In euros')
  await s.fails(first)
  await s.runs.rerun(s.me, first.id as never, { requestId: 'again', startedBy: s.me })
  await s.write('documents', 'doc-a', null)
  await s.outbox()
  assert.equal((await s.claim(s.token)).length, 0)
  const { prompt } = await s.next()
  assert.doesNotMatch(prompt, /Draft total/)
  assert.ok(prompt.endsWith(`Write the offer\n\n${THESE}\nPerson: In euros`), prompt)
})

test('a skill that the person named inside an earlier attempt stays theirs when it is tried again', async () => {
  const s = await desk()
  const first = await s.begin('Write the offer')
  await s.inside(first, 'Use $invoice')
  await s.fails(first)
  const second = await s.again(first)
  assert.equal(second.noSkills, false)
  await s.inside(second, 'Use $prices', AGENT)
  await s.fails(second)
  assert.deepEqual((await s.again(second)).noSkills, ['invoice'])
})
