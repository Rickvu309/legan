import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunFile, StartInput } from './index.ts'
import { newAccount } from './testing/setup.ts'
import { bench } from './testing/router.ts'

const KINDS: Record<'message' | 'document' | 'factory_chat', Partial<StartInput>> = { message: { kind: 'message', issueId: 'iss-1' }, document: { documentId: 'doc-1' }, factory_chat: { factory: { record: null } } }

async function waiting(input: Partial<StartInput>) {
  const base = await bench()
  const s = { ...base, accountId: base.person.accountId }
  const desk = await s.computer('Desk')
  const asked = await s.start({ sessionId: 'talk', ...input })
  const [spec] = await s.claim(desk)
  await s.finish(desk, asked.id, spec!.leaseToken, { type: 'question', text: 'Which floor?' })
  const file = async (name: string, accountId = s.accountId): Promise<RunFile> => ({ fileId: (await s.files.put(accountId, { name, body: new TextEncoder().encode(name), source: 'channel' })).id, path: `inputs/${name}` })
  return { ...s, desk, asked, file }
}

for (const [kind, input] of Object.entries(KINDS)) test(`${kind}: files with an answer reach the work, which goes on as the same kind of work`, async () => {
  const s = await waiting(input)
  const inputs = [await s.file('lease.txt'), await s.file('plan.txt')]
  const run = await s.runs.answer(s.accountId, s.asked.id, { text: 'See the lease', inputs })
  assert.equal(run.choice?.kind, kind)
  assert.deepEqual([run.sessionId, run.agent, run.issueId, run.documentId, run.factory], [s.asked.sessionId, s.asked.agent, s.asked.issueId, s.asked.documentId, s.asked.factory])
  const [spec] = await s.claim(s.desk)
  assert.equal(spec?.id, run.id)
  assert.deepEqual(spec?.inputs.map(given => given.path), ['inputs/lease.txt', 'inputs/plan.txt'])
})

test('an answer takes only files of its own workspace, and nothing when a newer run has started', async () => {
  const s = await waiting(KINDS.message)
  const theirs = await s.file('theirs.txt', newAccount())
  await assert.rejects(s.runs.answer(s.accountId, s.asked.id, { text: 'This', inputs: [theirs] }), { code: 'file_not_found' })
  assert.equal((await s.runs.get(s.accountId, s.asked.id))?.state, 'waiting_input')
  assert.deepEqual(await s.claim(s.desk), [])
  const mine = await s.file('lease.txt')
  const newer = await s.start({ sessionId: 'talk', ...KINDS.message })
  const [spec] = await s.claim(s.desk)
  await s.finish(s.desk, newer.id, spec!.leaseToken)
  await assert.rejects(s.runs.answer(s.accountId, s.asked.id, { text: 'This', inputs: [mine] }), { code: 'run_superseded' })
  assert.deepEqual(await s.claim(s.desk), [])
})
