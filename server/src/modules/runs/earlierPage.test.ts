import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import { pickFromPage } from './earlierPage.ts'
import { orderBench } from './testing/order.ts'

const OPUS: SourcePick = { agent: 'claude', model: 'opus' }

async function atAddress(model: string | null) {
  const s = await orderBench()
  const source = await s.keySource()
  await s.send({}, { more: { models: model === null ? {} : { claude: model }, routes: { chat: { agent: 'claude', source, model: null } } } })
  const write = async (pick: SourcePick) => {
    const { status, body } = await s.post('/api/runs/resolve', { kind: 'chat', sessionId: 'talk', pick })
    assert.equal(status, 200)
    return body as unknown as { chosen: { source: string; model: string | null; modelChosen?: true } | null }
  }
  return { s, source, write }
}

test('an earlier page that sends the default model without saying so starts work at the address as before', async () => {
  const { s, source, write } = await atAddress('opus')
  const { chosen } = await write(OPUS)
  assert.deepEqual([chosen?.source, !!chosen?.modelChosen], [source, false])
  const run = await s.start({ sessionId: 'talk', pick: OPUS, chosen: 'by the person in the app' })
  assert.deepEqual([run.choice?.source, !!run.choice?.modelChosen, run.queuedCause], [source, false, null])
})

test('another model than the default of the settings is still a choice, and so is one that an agent names', async () => {
  const { s, source, write } = await atAddress('haiku')
  assert.notEqual((await write(OPUS)).chosen?.source, source)
  const same = await atAddress('opus')
  const run = await same.s.start({ sessionId: 'talk', pick: OPUS })
  assert.equal(run.choice?.modelChosen, true)
  assert.ok(s)
})

test('only a default that is an own address makes a model without a mark a default', () => {
  const computers = [{ agents: [{ id: 'claude', name: 'Claude Code', version: null, model: 'sonnet' }] }] as Parameters<typeof pickFromPage>[1]['computers']
  const about = (source: string | null, model?: string, latest: { agent: string } | null = null) => ({ kind: 'chat' as const, computers, latest, settings: { agent: 'claude', models: model ? { claude: model } : {}, routes: { chat: { agent: 'claude', source, model: null } } } })
  const address = 'asrc_01KDVDNA00H42MS09RE90TT8H7/1'
  const isDefault = (pick: SourcePick, given: ReturnType<typeof about>) => !!pickFromPage(pick, given).usualModel
  assert.equal(isDefault(OPUS, about(address, 'opus')), true)
  assert.equal(isDefault(OPUS, about('claude/mark/one', 'opus')), false)
  assert.equal(isDefault(OPUS, about(address, 'haiku')), false)
  assert.equal(isDefault(OPUS, about(address, 'opus', { agent: 'claude' })), false)
  assert.equal(isDefault({ source: address, model: 'opus' }, about(address, 'opus')), false)
  assert.deepEqual([isDefault({ agent: 'claude', model: 'sonnet' }, about(address)), isDefault(OPUS, about(address))], [true, false])
})
