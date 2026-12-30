import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import type { RunView } from './index.ts'
import { OTHER, SHARED, account, bench } from './testing/router.ts'

const SECOND = `claude/mark/${OTHER}`
const NEWER = 'e'.repeat(64)
const DONE = { type: 'done', text: 'Mười hai.' }
const FAILED = { type: 'failed', error: 'Something went wrong.' }

const told = ({ requestedModel, choice }: RunView) => [requestedModel, choice?.source, choice?.reason]

async function ended(last: object, model: string | null = 'sonnet') {
  const s = await bench()
  const desk = await s.computer('Desk')
  const laptop = await s.computer('Laptop', [account('claude', OTHER, { label: 'n•••@e•••.com' })])
  await s.set({ machine: desk.machineId, models: { claude: 'opus', codex: 'gpt-6-luna' } })
  const codex = (await s.keyOf(desk, 'codex')).source
  const run = await s.start({ sessionId: 'talk', message: 'Đếm số trang', pick: { source: SHARED, model } })
  const [spec] = await s.claim(desk)
  assert.equal(spec?.id, run.id)
  await s.finish(desk, run.id, spec.leaseToken, last)
  const again = async (pick: SourcePick) => {
    const { status, body } = await s.post(`/api/runs/${run.id}/rerun`, { pick })
    return { status, code: body.error?.code, run: body.run }
  }
  return { ...s, desk, laptop, codex, first: run, again }
}

for (const [how, last] of [['finished', DONE], ['failed', FAILED]] as const) for (const pick of [{ source: SHARED, model: 'haiku' }, { agent: 'claude', model: 'haiku' }] as const)
  test(`work that ${how} runs again with another model on its own account, named by ${'source' in pick ? 'the account' : 'the agent'}, and is not called sent by hand`, async () => {
    const s = await ended(last)
    const { status, run } = await s.again(pick)
    assert.equal(status, 200)
    assert.notEqual(run.id, s.first.id)
    assert.deepEqual(told(run), ['haiku', SHARED, 'picked'])
    const [spec] = await s.claim(s.desk)
    assert.deepEqual([spec?.id, spec?.model], [run.id, 'haiku'])
    assert.match(spec?.prompt ?? '', /Đếm số trang/)
  })

for (const model of ['sonnet', null]) test(`a repeat on the same account without a model keeps ${model ? 'the one that ran' : 'the agent’s own'}`, async () => {
  const s = await ended(FAILED, model)
  assert.deepEqual(told((await s.again({ source: SHARED })).run), [model, SHARED, 'picked'])
})

test('a repeat may give the choice of the model back to the agent', async () => {
  const s = await ended(DONE)
  assert.deepEqual(told((await s.again({ source: SHARED, model: null })).run), [null, SHARED, 'picked'])
})

test('work that failed and goes to another account is sent by hand', async () => {
  const s = await ended(FAILED)
  const { run } = await s.again({ source: SECOND })
  assert.deepEqual([run.choice?.source, run.choice?.reason], [SECOND, 'sent_by_hand'])
})

test('finished work stays with its account and its computer', async () => {
  const s = await ended(DONE)
  for (const pick of [{ source: SECOND }, { source: SECOND, model: 'haiku' }, { source: s.codex }, { agent: 'codex', model: 'gpt-6-luna' }, { source: SHARED, model: 'haiku', machine: s.laptop.machineId }] as const) {
    const { status, code } = await s.again(pick)
    assert.deepEqual([status, code], [409, 'already_started'], JSON.stringify(pick))
  }
})

for (const [how, last] of [['finished', DONE], ['failed', FAILED]] as const) test(`work that ${how} leaves its account when its computer has another one now and only the agent and the computer are named`, async () => {
  const s = await ended(last)
  await s.poll(s.desk, [account('claude', NEWER, { label: 'k•••@e•••.com', fingerprint: NEWER })])
  const seen = (await s.records.snapshot(s.person.accountId)).records.find(r => String(r.collection) === 'agentAccounts' && r.data?.['source'] === `claude/mark/${NEWER}`)
  const connected = await s.post(`/api/machines/${s.desk.machineId}/accounts`, { agent: 'claude', method: seen?.data?.['method'], label: seen?.data?.['label'], person: seen?.data?.['person'] })
  assert.equal(connected.status, 200, JSON.stringify(connected.body))
  const { status, code, run } = await s.again({ agent: 'claude', machine: s.desk.machineId })
  if (how === 'finished') assert.deepEqual([status, code], [409, 'already_started'])
  else {
    assert.equal(status, 200)
    assert.deepEqual(told(run), ['sonnet', `claude/mark/${NEWER}`, 'sent_by_hand'])
  }
})
