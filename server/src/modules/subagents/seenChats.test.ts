import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { heldWeb } from '../runs/testing/turns.ts'
import { desk } from './testing/desk.ts'

const MAIN = 'ses-main0000'

async function withResult(see: boolean, text = 'It is 700.') {
  const s = await desk()
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, subagents: { on: true } })
  await s.change('issues', 'OUT-1', 'put', { title: 'Mail', description: 'x', project: null, outside: true })
  await s.allowWeb('OUT-1')
  await s.chat('ses-budget00', [['How much?', 'The budget is 700.']], { title: 'Money' })
  const main = await s.begin(MAIN, 'Compare them')
  const answer = await s.subagents.start(s.me, { run: main.id as RunId, key: 'one', title: 'Part', task: 'Check it.' })
  assert.ok(answer.ok, JSON.stringify(answer))
  const sub = (await s.claim(s.token, [main.id])).find(one => one.id === answer.subagent.run)
  assert.ok(sub)
  if (see) assert.match(await s.use(sub, 'read_chat', { chat: 'chat-budget00' }), /The budget is 700/)
  await s.end(main, 'They work on it.')
  const finish = () => s.end(sub, text)
  const woken = async (): Promise<RunSpec> => {
    await finish()
    await s.platform.outbox.drain()
    const wake = (await s.claim()).find(one => one.sessionId === MAIN)
    assert.ok(wake, 'the main chat goes on')
    return wake
  }
  return { s, woken, finish }
}

for (const see of [true, false]) {
  test(`after a turn by itself with the result of a sub-agent that ${see ? 'read another chat' : 'read no other chat'}, mail ${see ? 'closes' : 'leaves open'} the web`, async () => {
    const { s, woken } = await withResult(see)
    const wake = await woken()
    assert.match(wake.prompt, /It is 700\./)
    assert.deepEqual([wake.mode, wake.web], ['work', true])
    await s.end(wake, 'So 700.')
    const next = await s.begin(MAIN, 'Mail go', { issueId: 'OUT-1', quoted: [[0, 4]] })
    assert.deepEqual([next.mode, next.web], ['outside', !see])
    assert.equal((await heldWeb(s.platform.db, next.id as RunId))?.note?.includes('text from your other chats') ?? false, see)
  })

  test(`a message with mail that gets the result of a sub-agent that ${see ? 'read another chat has no' : 'read no other chat keeps the'} web`, async () => {
    const { s, finish } = await withResult(see)
    await finish()
    const turn = await s.begin(MAIN, 'Mail go', { issueId: 'OUT-1', quoted: [[0, 4]] })
    assert.match(turn.prompt, /It is 700\./)
    assert.deepEqual([turn.mode, turn.web, /cannot use the web in this work/.test(turn.prompt)], ['outside', !see, see])
  })
}

test('what a sub-agent read in another chat goes from the main chat when that is deleted', async () => {
  const { s, woken } = await withResult(true)
  const deleted = new Set<string>()
  s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(id => deleted.has(id))))
  await s.end(await woken(), 'So 700.')
  const before = await s.begin(MAIN, 'And now?')
  assert.match(before.prompt, /So 700\./)
  await s.end(before, 'Fine.')
  deleted.add(((await s.records.get(s.me, 'agentSessions', 'ses-budget00'))!.data!['runs'] as { id: string }[])[0]!.id)
  assert.doesNotMatch((await s.begin(MAIN, 'And now?')).prompt, /700/)
})

for (const when of ['before the result is told', 'while the turn waits', 'before the turn is tried again'] as const) test(`what a sub-agent read in another chat is left out when that is deleted ${when}`, async () => {
  const { s, finish, woken } = await withResult(true)
  const deleted = new Set<string>()
  s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(id => deleted.has(id))))
  const remove = async () => deleted.add(((await s.records.get(s.me, 'agentSessions', 'ses-budget00'))!.data!['runs'] as { id: string }[])[0]!.id)
  let first: RunSpec | undefined
  if (when === 'before the turn is tried again') {
    first = await woken()
    assert.equal((await s.report(first, [{ type: 'started' }, { type: 'failed', error: 'No network' }])).status, 200)
  } else await finish()
  if (when !== 'while the turn waits') await remove()
  if (first) await s.runs.rerun(s.me, first.id as RunId, { requestId: 'again', startedBy: s.me })
  await s.platform.outbox.drain()
  if (when === 'while the turn waits') await remove()
  let spec: RunSpec | undefined
  for (let pass = 0; pass < 4 && !spec; pass++) {
    s.platform.clock.advance(60_000)
    spec = (await s.claim()).find(one => one.sessionId === MAIN)
  }
  assert.ok(spec)
  assert.doesNotMatch(spec.prompt, /700/)
  assert.match(spec.prompt, /are not here/)
})

for (const how of ['took over', 'quoted']) for (const again of [false, true]) test(`what a chat made of a chat that it ${how} is left out when its message${again ? ', which was tried again,' : ''} is deleted`, async () => {
  const s = await desk()
  const deleted = new Set<string>()
  s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(id => deleted.has(id))))
  const old = await s.begin('ses-old00000', 'Ana earns 700')
  let last = old
  if (again) {
    assert.equal((await s.report(old, [{ type: 'started' }, { type: 'failed', error: 'No network' }])).status, 200)
    const { id } = await s.runs.rerun(s.me, old.id as RunId, { requestId: 'again', startedBy: s.me })
    last = (await s.claim()).find(one => one.id === id)!
  }
  await s.end(last, 'Yes, 700.')
  await s.end(await s.begin(MAIN, 'Go on with it', how === 'quoted' ? { quote: [{ run: last.id, document: null }] } : { carries: [last.id as RunId] }), 'So 700.')
  const before = await s.begin(MAIN, 'And now?')
  assert.match(before.prompt, /So 700\./)
  await s.end(before, 'Fine.')
  deleted.add(old.id)
  assert.doesNotMatch((await s.begin(MAIN, 'And now?')).prompt, /700/)
})
