import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StartInput } from './index.ts'
import { CLAUDE, newAccount, setup } from './testing/setup.ts'

const CHANGE = 'Take out Rule 3'
const NEXT = 'Count the rules'
const PLAN = 'inputs/plan.md'
const STARTED = { seq: 1, type: 'started', sessionId: 'agent-notes' }
const LATE = { 'its end': [STARTED, { seq: 2, type: 'done', text: 'Rule 3 is out', files: [] }], 'its start': [STARTED], 'nothing': [] }

async function silent() {
  const s = await setup()
  const account = newAccount()
  const a = await s.pair(account, 'A')
  const b = await s.pair(account, 'B')
  await s.poll(a.token)
  await s.poll(b.token)
  const send = (message: string, more: Partial<StartInput> = {}) => s.start(account, { sessionId: 'ses-notes', message, ...more })
  const take = async (computer = a) => {
    const [run] = (await s.poll(computer.token, [], [CLAUDE], { closes: true })).flatMap(command => (command.type === 'run' ? [command.run] : []))
    assert.ok(run)
    return run
  }
  await send('Begin')
  const begin = await take()
  await s.report(a.token, begin.id, begin.leaseToken, [STARTED, { seq: 2, type: 'done', text: 'Ready', files: [] }])
  const { id: fileId } = await s.files.put(account, { name: 'plan.md', body: Buffer.from('Rule 3'), source: 'upload' })
  await send(CHANGE, { inputs: [{ fileId, path: PLAN }] })
  const run = await take()
  assert.equal(run.resumeSessionId, 'agent-notes')
  const report = async (events: object[]) => assert.equal((await s.report(a.token, run.id, run.leaseToken, events)).status, 200)
  await report([])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(account, run.id))?.state, 'lost')
  await s.poll(a.token, [run.id])
  const next = async (where: 'A' | 'B', late: keyof typeof LATE) => {
    await send(NEXT, { machineId: (where === 'A' ? a : b).machineId })
    if (LATE[late].length) await report(LATE[late])
    return take(where === 'A' ? a : b)
  }
  return { next }
}

for (const late of ['its end', 'its start'] as const) test(`a request whose computer reported ${late} late goes along again neither with its words nor with its file`, async () => {
  const { next } = await silent()
  const run = await next('A', late)
  assert.equal(run.resumeSessionId, 'agent-notes')
  assert.ok(run.prompt.endsWith(`\n\n---\n\n${NEXT}`), run.prompt)
  assert.deepEqual(run.inputs, [])
})

test('a request nobody reported on goes along with its words and its file', async () => {
  const { next } = await silent()
  const run = await next('A', 'nothing')
  assert.equal(run.resumeSessionId, 'agent-notes')
  assert.ok(run.prompt.includes(`Person: ${CHANGE}\n`), run.prompt)
  assert.deepEqual(run.inputs.map(file => file.path), [PLAN])
})

for (const late of ['its end', 'its start', 'nothing'] as const) test(`another computer gets the words and the file of a request without a mark, also when ${late === 'nothing' ? 'nobody reported on it' : `${late} came late`}`, async () => {
  const { next } = await silent()
  const run = await next('B', late)
  assert.equal(run.resumeSessionId, undefined)
  assert.ok(run.prompt.includes(`\nPerson: ${CHANGE}\n`), run.prompt)
  assert.doesNotMatch(run.prompt, /cancelled|not started|Rule 3 is out/)
  assert.deepEqual(run.inputs.map(file => file.path), [PLAN])
})
