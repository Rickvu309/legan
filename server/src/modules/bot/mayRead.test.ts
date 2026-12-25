import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { BotNotices } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import { allowReading, lockReading } from './controls.ts'
import { AT, chat, CLAUDE } from './testing/chat.ts'

const stored = (c: Awaited<ReturnType<typeof chat>>, id: string, title: string) =>
  c.records.createIssue(c.accountId, 'server:channels', { mutationId: `channels:${id}`, id, issue: { team: null, title, description: '', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null, parent: null, subscribed: true, createdAt: AT.toISOString(), source: { kind: 'telegram', from: '@an_vn', name: null, message: id, at: AT.toISOString() }, outside: false } })

async function talking(t: TestContext) {
  const c = await chat(t, { ownRuns: true })
  const computer = await c.computer('Office Mac', [CLAUDE], '1.0.0')
  const issue = (id: string, title: string) => stored(c, id, title)
  const legan = (key: string, more: object) => c.handle.record(c.db, c.accountId, { key, channel: 'telegram', kind: 'message', author: 'legan', origin: 'outside', text: 'x', content: { files: [] }, at: c.platform.clock.now(), ...more })
  const patch = async (body: object, headers = c.headers) => {
    const res = await c.app.request('/api/bot/notices', { method: 'PATCH', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal(res.status, 200)
    return (await res.json()) as BotNotices
  }
  async function turn(text: string, when: Parameters<typeof c.write>[1] = {}) {
    await c.write(text, when)
    c.at(1000)
    await c.handle.look()
    const [run] = await computer.poll()
    assert.ok(run, 'nothing was claimed')
    const find = async () => {
      const res = await c.app.request(run.tools?.path ?? '', { method: 'POST', headers: { authorization: `Bearer ${run.tools?.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'find_work', arguments: { words: '' } } }) })
      return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]?.text ?? ''
    }
    const reply = async (words: string) => {
      assert.equal(await computer.report(run, [{ type: 'started' }, { type: 'done', text: words, files: [] }]), 200)
      await c.platform.outbox.drain()
      c.at(1000)
    }
    return { prompt: run.prompt, find, reply }
  }
  const later = async () => {
    c.at(61_000)
    await computer.beat()
  }
  return { ...c, later, issue, legan, patch, turn }
}

const need = (id: string, title: string) => ({ id: `due:${id}`, reason: 'due' as const, title, key: id, step: 'Finish it', issue: id })

test('with reading off a prompt has only the work that began in this conversation, and with it on again all of it', async t => {
  const c = await talking(t)
  for (const [id, title] of [['ISS-1', 'Rent contract'], ['ISS-2', 'Tax letter'], ['ISS-3', 'Staff plan'], ['ISS-4', 'Client memo']] as const) await c.issue(id, title)
  await c.handle.record(c.db, c.accountId, { key: 'asked', channel: 'telegram', kind: 'message', author: 'person', origin: 'own', text: 'Write the client memo', content: { files: [] }, at: c.platform.clock.now() })
  await c.db.tx(tx => c.handle.place(tx, c.accountId, ['asked'], 'ISS-4'))
  await c.legan('notice', { itemId: 'ISS-2' })
  await c.legan('forward', { author: 'person', itemId: 'ISS-3' })
  await c.legan('done', { itemId: 'ISS-4' })
  await c.legan('daily', { content: { files: [], items: ['ISS-3', 'ISS-4'] } })
  c.work.needs = [need('ISS-1', 'Rent contract'), need('ISS-4', 'Client memo'), { ...need('ISS-5', 'Factory build'), issue: null } as never]
  const hidden = ['Rent contract', 'Tax letter', 'Staff plan', 'Factory build', 'ISS-1', 'ISS-2', 'ISS-3', 'ISS-5']
  const seen = (prompt: string) => hidden.filter(word => prompt.includes(word))

  const shown = await c.patch({ mayRead: false })
  assert.deepEqual(shown.reads, { on: false, lastAt: null })
  const off = await c.turn('And now?')
  assert.deepEqual(seen(off.prompt), [])
  assert.match(off.prompt, /only the work that began in this conversation or that the person answered here:\n<<<MATERIAL mark:[0-9a-f]{16} the person’s work>>>\nNeeds you\n- ISS-4 Client memo: Finish it\n<<<END/)
  assert.match(off.prompt, /ISS-4 \| todo \| Client memo/)
  assert.match(off.prompt, /Write the client memo/)
  await off.reply('Fine.')

  c.work.needs = [need('ISS-1', 'Rent contract')]
  await c.later()
  const nothing = await c.turn('Anything else?')
  assert.match(nothing.prompt, /You can’t see their other work\./)
  await nothing.reply('No.')

  await c.patch({ mayRead: true })
  await c.later()
  assert.deepEqual(seen((await c.turn('And now?')).prompt), ['Rent contract', 'Tax letter', 'Staff plan', 'ISS-1', 'ISS-2', 'ISS-3'])
})

test('an answer that runs while reading is turned off reads nothing more, and what was answered until then stays out', async t => {
  const c = await talking(t)
  await c.issue('ISS-1', 'Rent contract')
  await (await c.turn('What does the contract say?')).reply('The rent is 900 a month.')
  const running = await c.turn('And the deposit?')
  assert.match(await running.find(), /Rent contract/)
  await c.patch({ mayRead: false })
  assert.equal(await running.find(), 'There is no such tool.')
  c.at(1000)
  await running.reply('The deposit is 1800.')

  const next = await c.turn('Thanks. What is 2 and 2?')
  assert.doesNotMatch(next.prompt, /900 a month|1800\./)
  assert.match(next.prompt, /What does the contract say\?/)
  assert.match(next.prompt, /ask the person to write what they want done/)
  await next.reply('It is four.')
  c.at(1000)
  await c.patch({ mayRead: false })
  assert.match((await c.turn('And 3 and 3?')).prompt, /It is four\./, 'turning it off twice changes nothing')
})

test('the switch changes only the person’s own account, and leaves the notices as they are', async t => {
  const c = await talking(t)
  const binh = await testSignIn(c.app, c.platform, 'binh@khachhang.vn')
  assert.equal((await c.patch({ mayRead: true }, binh.headers)).reads?.on, true)
  const { reads, ...before } = await c.patch({})
  assert.equal(reads?.on, true)
  const { reads: off, ...after } = await c.patch({ mayRead: false })
  assert.equal(off?.on, false)
  assert.deepEqual(after, before)
  assert.equal((await c.patch({}, binh.headers)).reads?.on, true)
})

test('with reading off, what Legan said about an issue is left out once that issue is private', async t => {
  const c = await talking(t)
  await c.issue('ISS-2', 'Tax letter')
  await c.legan('asked', { author: 'person', origin: 'own', itemId: 'ISS-2', text: 'Write the letter' })
  await c.patch({ mayRead: false })
  c.at(1000)
  await c.legan('said', { itemId: 'ISS-2', origin: 'legan', text: 'That one is settled.' })
  await c.legan('list', { origin: 'legan', text: 'These two are late.', content: { files: [], items: ['ISS-2'] } })
  const open = await c.turn('What is new?')
  assert.match(open.prompt, /That one is settled[\s\S]*These two are late/)
  await open.reply('Nothing else.')
  await c.records.mutate(c.accountId, 'server:workspace', [{ mutationId: 'workspace:shut', op: 'patch', collection: 'issues', id: 'ISS-2', data: { importedPrivate: true } }])
  assert.doesNotMatch((await c.turn('And now?')).prompt, /That one is settled|These two are late/)
})

test('a look-up that is under way when reading is turned off gives nothing', async t => {
  const c = await talking(t)
  await c.issue('ISS-1', 'Rent contract')
  const running = await c.turn('What is new?')
  let found: Promise<string> = Promise.resolve('')
  await c.db.tx(async tx => {
    await allowReading(tx, c.accountId, false, c.platform.clock)
    found = running.find()
    assert.ok(await isOpen(found), 'it waits')
  })
  assert.equal(await found, 'The person has just turned reading off.')
})

test('an answer that begins while the switch waits counts as begun before it', async t => {
  const c = await chat(t)
  await c.computer('Office Mac', [CLAUDE])
  await c.write('What is due?')
  c.at(1000)
  await c.handle.look()
  const [turn] = c.queued
  assert.ok(turn)
  let switched: Promise<unknown> = Promise.resolve()
  await c.db.tx(async tx => {
    await lockReading(tx, c.accountId)
    switched = Promise.resolve(c.app.request('/api/bot/notices', { method: 'PATCH', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ mayRead: false }) }))
    assert.ok(await isOpen(switched), 'it waits')
    c.at(1000)
    assert.ok(await c.handle.begin(tx, c.accountId, turn))
  })
  await switched
  c.at(1000)
  await c.end(turn, { state: 'done', text: 'The answer was forty-two.' })
  await c.said()
  await c.write('And now?')
  c.at(1000)
  assert.doesNotMatch((await c.next())?.prompt ?? 'forty-two', /forty-two/)
})

const isOpen = async (job: Promise<unknown>) => (await Promise.race([job.then(() => 'done'), new Promise(resolve => setTimeout(() => resolve('open'), 200))])) === 'open'

for (const first of ['the switch', 'the answer'] as const) test(`an answer that starts while reading is turned off waits for it or goes before it: ${first} first`, async t => {
  const c = await chat(t)
  await c.computer('Office Mac', [CLAUDE])
  const patch = async () => c.app.request('/api/bot/notices', { method: 'PATCH', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ mayRead: false }) })
  await stored(c, 'ISS-1', 'Rent contract')
  c.work.needs = [need('ISS-1', 'Rent contract')]
  await c.write('What is due?')
  c.at(1000)
  await c.handle.look()
  const [turn] = c.queued
  assert.ok(turn)
  let second: Promise<unknown> = Promise.resolve()
  let prompt: string | null = null
  const answers = async () => { prompt = await c.take(turn) }
  await c.db.tx(async tx => {
    if (first === 'the switch') await allowReading(tx, c.accountId, false, c.platform.clock)
    else prompt = await c.handle.begin(tx, c.accountId, turn)
    second = first === 'the switch' ? answers() : patch()
    assert.ok(await isOpen(second), 'it waits')
    c.at(1)
  })
  await second
  c.at(1000)
  assert.equal(String(prompt).includes('Rent contract'), first === 'the answer')
  await c.end(turn, { state: 'done', text: 'The answer was forty-two.' })
  await c.said()
  c.at(1000)
  await c.write('And now?')
  c.at(1000)
  assert.equal((await c.next())?.prompt.includes('forty-two'), first === 'the switch')
})

test('with reading off, a first “Yes” to what is left out asks for the whole request', async t => {
  const c = await talking(t)
  await c.patch({ mayRead: false })
  const { prompt } = await c.turn('Yes')
  assert.doesNotMatch(prompt, /Earlier in this conversation/)
  assert.match(prompt, /ask the person to write what they want done/)
})

test('with reading off, what the person asked to remember stays, and a reply to an older answer or to another issue shows neither', async t => {
  const c = await talking(t)
  await c.issue('ISS-1', 'Rent contract')
  await c.write('Remember: we write prices without VAT')
  await c.said()
  await (await c.turn('What does the contract say?')).reply('The rent is 900 a month.')
  const answer = (await c.history()).find(entry => entry.text === 'The rent is 900 a month.')?.id ?? ''
  const notice = await c.legan('notice', { itemId: 'ISS-1' })
  await c.patch({ mayRead: false })
  c.at(1000)
  const receipt = await c.legan('receipt', { origin: 'legan', itemId: 'ISS-1', text: 'Got it. This is a new task, ISS-1 (Rent contract).' })
  for (const repliesTo of [answer, notice, receipt]) {
    const { prompt, reply } = await c.turn('Make it shorter', { repliesTo })
    assert.match(prompt, /we write prices without VAT/)
    assert.match(prompt, /is a reply to an earlier message that can’t be shown here/)
    assert.doesNotMatch(prompt, /900 a month|ISS-1|Rent contract/)
    assert.deepEqual((await c.db.query<{ behind: string[] }>("select behind from bot_turns where account_id = $1 and state = 'running'", [c.accountId])).rows, [{ behind: [] }])
    await reply('All right.')
    await c.later()
  }
})

test('turned on again, Legan’s older answers come back into use, and nothing was deleted', async t => {
  const c = await talking(t)
  await (await c.turn('What does the contract say?')).reply('The rent is 900 a month.')
  const before = await c.history()
  await c.patch({ mayRead: false })
  c.at(1000)
  const off = await c.turn('And now?')
  assert.doesNotMatch(off.prompt, /900 a month/)
  await off.reply('I can’t see that.')
  assert.deepEqual((await c.history()).slice(0, before.length), before)
  await c.patch({ mayRead: true })
  await c.later()
  assert.match((await c.turn('And now?')).prompt, /The rent is 900 a month[\s\S]*I can’t see that/)
})

test('an answer that began before reading was turned off stays out, also when the switch came from a server whose clock is behind', async t => {
  const c = await talking(t)
  await (await c.turn('What does the contract say?')).reply('The rent is 900 a month.')
  const running = await c.turn('And the deposit?')
  await c.legan('daily', { origin: 'legan', text: 'The garage costs 70.' })
  await c.db.tx(tx => allowReading(tx, c.accountId, false, { now: () => new Date(c.platform.clock.now().getTime() - 90_000) }))
  c.at(1000)
  await running.reply('The deposit is 1800.')
  await c.legan('later', { origin: 'legan', text: 'The shed is empty.' })
  c.at(1000)
  const { prompt } = await c.turn('Thanks.')
  assert.doesNotMatch(prompt, /900 a month|1800\.|garage/)
  assert.match(prompt, /The shed is empty\./)
})

test('turned off a second time, only the answers that began with reading off are still used', async t => {
  const c = await talking(t)
  await c.patch({ mayRead: false })
  await (await c.turn('What is 2 and 2?')).reply('It is four.')
  const over = await c.turn('What is 3 and 3?')
  await c.patch({ mayRead: true })
  await c.patch({ mayRead: false })
  await over.reply('It is six.')
  await c.patch({ mayRead: true })
  await (await c.turn('What does the contract say?')).reply('The rent is 900 a month.')
  await c.patch({ mayRead: false })
  const { prompt } = await c.turn('Thanks.')
  assert.match(prompt, /It is four\.[\s\S]*It is six\./)
  assert.doesNotMatch(prompt, /900 a month/)
})

test('an answer that began with reading off and looked something up while it was on stays out', async t => {
  const c = await talking(t)
  await c.issue('ISS-1', 'Rent contract')
  await c.patch({ mayRead: false })
  const running = await c.turn('What is new?')
  await c.patch({ mayRead: true })
  assert.match(await running.find(), /Rent contract/)
  await c.patch({ mayRead: false })
  await running.reply('The rent is 900 a month.')
  assert.doesNotMatch((await c.turn('Thanks.')).prompt, /900 a month/)
})

for (const [what, change] of [
  ['from before this was kept', 'update bot_turns set has_read = null where account_id = $1'],
  ['whose record is gone', 'delete from bot_turns where account_id = $1'],
] as const) test(`with reading off, an answer ${what} counts as one that has read`, async t => {
  const c = await talking(t)
  await c.patch({ mayRead: false })
  await (await c.turn('What does the contract say?')).reply('The rent is 900 a month.')
  const kept = await c.turn('Thanks.')
  assert.match(kept.prompt, /900 a month/)
  await kept.reply('You’re welcome.')
  await c.db.query(change, [c.accountId])
  assert.doesNotMatch((await c.turn('And now?')).prompt, /900 a month/)
})

async function waiting(t: TestContext) {
  const c = await chat(t)
  await c.computer('Office Mac', [CLAUDE])
  await c.write('What is due?')
  c.at(1000)
  await c.handle.look()
  const [turn] = c.queued
  assert.ok(turn)
  const off = () => c.db.tx(tx => allowReading(tx, c.accountId, false, c.platform.clock))
  const answered = async () => {
    c.at(1000)
    await c.end(turn, { state: 'done', text: 'The answer was forty-two.' })
    await c.said()
  }
  const nextPrompt = async () => {
    await c.write('And now?')
    c.at(1000)
    return (await c.next())?.prompt ?? 'forty-two'
  }
  return { c, turn, off, answered, nextPrompt }
}

test('an answer that was given the work once and begins again with reading off still counts as one that has read', async t => {
  const { c, turn, off, answered, nextPrompt } = await waiting(t)
  await c.db.query('update bot_turns set has_read = true where id = $1', [turn])
  await off()
  assert.ok(await c.take(turn))
  await answered()
  assert.doesNotMatch(await nextPrompt(), /forty-two/)
})

test('an answer that a server from before this began counts as one that has read', async t => {
  const { c, turn, off, answered, nextPrompt } = await waiting(t)
  await c.db.query("update bot_turns set state = 'running', started_at = $2, own_only = true, behind = '{}' where id = $1", [turn, c.platform.clock.now()])
  await answered()
  await off()
  c.at(1000)
  assert.doesNotMatch(await nextPrompt(), /forty-two/)
})

test('one person turns reading off and the other person’s next answer still gets their own work', async t => {
  const c = await chat(t)
  const binh = await testSignIn(c.app, c.platform, 'binh@khachhang.vn')
  const post = (path: string, body: object, headers = {}) => c.app.request(path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const { code } = await c.computers.createPairingCode(binh.accountId, binh.accountId)
  const { token } = (await (await post('/api/runner/pair', { code, name: 'Home PC', os: 'Ubuntu 24.04' })).json()) as { token: string }
  assert.equal((await post('/api/runner/poll', { agents: [CLAUDE], running: [] }, { authorization: `Bearer ${token}` })).status, 200)
  await stored({ ...c, accountId: binh.accountId }, 'ISS-1', 'Rent contract')
  c.work.needs = [need('ISS-1', 'Rent contract')]
  await c.handle.record(c.db, binh.accountId, { key: 'answer', channel: 'telegram', kind: 'message', author: 'legan', origin: 'legan', text: 'The rent is 900 a month.', content: { files: [], behind: [] }, at: c.platform.clock.now() })
  c.at(1000)
  assert.equal((await c.app.request('/api/bot/notices', { method: 'PATCH', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ mayRead: false }) })).status, 200)
  await c.write('What is due?', { account: binh.accountId })
  c.at(1000)
  await c.handle.look()
  const [turn] = c.queued
  assert.ok(turn)
  assert.match(await c.db.tx(tx => c.handle.begin(tx, binh.accountId, turn)) ?? '', /With find_work[\s\S]*ISS-1 Rent contract[\s\S]*The rent is 900 a month/)
})
