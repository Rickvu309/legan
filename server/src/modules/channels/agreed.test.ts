import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { talking } from './testing/talking.ts'

const CUTS = 'I would cut:\n1. The history\n2. The proof'
type Proposal = { text: string; reads?: string }
async function propose(c: Awaited<ReturnType<typeof talking>>, { text, reads }: Proposal) {
  await c.write('Cut the memo to half a page. Ask me first.')
  const turn = await c.turn()
  if (reads) assert.match(await turn.use('read_work', { id: reads }), /Pay review for Birch/)
  await turn.done(`${text}\nLEGAN_ASKS: Is that fine?`)
  await c.settle()
  assert.match((await c.entries()).findLast(entry => entry.kind === 'question')?.text ?? '', /Is that fine\?$/)
  c.platform.clock.advance(1000)
}

async function agree(c: Awaited<ReturnType<typeof talking>>) {
  await c.write('Yes, do that')
  const turn = await c.turn()
  return { turn, told: await turn.use('start_work', { messages: turn.ids }) }
}
const TALK = '11111111-1111-4111-8111-111111111111'
const NEXT = '22222222-2222-4222-8222-222222222222'
const complete = (sessionId: string) => [{ seq: 1, type: 'started', sessionId }, { seq: 2, type: 'text', text: 'I begin.' }, { seq: 3, type: 'done', text: 'It is written.', files: [] }]
type C = Awaited<ReturnType<typeof talking>>
let n = 0
const put = (c: C) => c.s.records.mutate<string>(c.accountId, 'browser', [{ mutationId: `p${++n}`, op: 'put', collection: 'issues', id: 'PAY-1', data: { title: 'Pay review for Birch', description: 'April bonus figures', document: 'doc-birch', status: 'todo' } }])
const shut = (c: C) => c.s.records.mutate<string>(c.accountId, 'browser', [{ mutationId: `p${++n}`, op: 'patch', collection: 'issues', id: 'PAY-1', data: { importedPrivate: true } }])
async function first(c: C, proposal: Proposal) {
  assert.equal((await put(c))[0]?.status, 'applied')
  const [document] = await c.s.records.mutate<string>(c.accountId, 'browser', [{ mutationId: 'birch', op: 'put', collection: 'documents', id: 'doc-birch', data: { title: 'Birch allowances', issue: 'PAY-1', body: [{ type: 'p', text: 'Travel allowance in April' }] } }])
  assert.equal(document?.status, 'applied')
  await propose(c, proposal)
  const { turn, told } = await agree(c)
  assert.match(told, /goes with it/)
  await turn.done('All right.')
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  assert.equal((await c.computer.events(run, complete(TALK))).status, 200)
  await c.settle()
  return run
}
async function reply(c: C, text: string) {
  const { rows } = await c.platform.db.query<{ id: string }>("select telegram_message_id as id from channels_outbound where account_id = $1 and work_item_id = 'ISS-1' order by created_at desc, telegram_message_id desc limit 1", [c.accountId])
  c.platform.clock.advance(1000)
  await c.write(text, { reply_to_message: { message_id: Number(rows[0]?.id) } })
  await c.settle()
}
const READ: Proposal = { text: CUTS, reads: 'PAY-1' }
const NAMED: Proposal = { text: `${CUTS}\nas in PAY-1` }

function withoutPay(run: RunSpec) {
  assert.deepEqual(run.inputs, [])
  assert.doesNotMatch(JSON.stringify(run), /PAY-1|Pay review for Birch|April bonus figures|doc-birch|Birch allowances|Travel allowance in April|I would cut:|The history|The proof/)
}

for (const [what, proposal] of [['was made from', READ], ['names in its text', NAMED]] as const)
  for (const when of ['before the next request', 'while the next request waits', 'never'] as const)
    test(`the issue that a proposal ${what} is closed ${when}: the next request ${when === 'never' ? 'goes on in the conversation' : 'starts a new conversation'}`, async t => {
      const c = await talking(t)
      await first(c, proposal)
      if (when === 'before the next request') await shut(c)
      await reply(c, 'Make it shorter')
      if (when === 'while the next request waits') {
        await shut(c)
        assert.deepEqual(await c.work(), [])
      }
      const work = await c.work()
      assert.equal(work.length, 1)
      const [run] = work
      assert.ok(run)
      assert.equal(run.resumeSessionId, when === 'never' ? TALK : undefined)
      assert.match(run.prompt, /Make it shorter/)
      assert.doesNotMatch(run.prompt, /The history/)
      if (when !== 'never') withoutPay(run)
      assert.equal((await c.computer.events(run, complete(run.resumeSessionId ?? NEXT))).status, 200)
      await c.settle()
      await reply(c, 'And a title')
      const [next] = await c.work()
      assert.ok(next)
      assert.equal(next.resumeSessionId, when === 'never' ? TALK : NEXT)
      if (when !== 'never') withoutPay(next)
    })
