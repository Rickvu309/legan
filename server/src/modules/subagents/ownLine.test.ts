import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { asker } from './testing/asks.ts'
import { signIn, sourceOf } from './testing/bench.ts'
import { CHAT, own, type Said } from './testing/ownLine.ts'
import { beside, firstThen, meetAtWrite, writesTurn } from './testing/sideBySide.ts'
import { turnsIn, whileMessageHeld, WRITES_LINE } from '../runs/testing/turns.ts'

async function two(t: TestContext) {
  const s = await own()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const settle = async () => { for (let i = 0; i < 3; i++) await Promise.all([s.drain(), other.platform.outbox.drain()]) }
  return { s, other, settle }
}

test('messages sent while the chat works wait, show without their text, and start one by one', async () => {
  const s = await own()
  const works = await s.working()
  const one = await s.waits('One', { requestId: 'one' })
  await s.waits('Two')
  assert.equal(one.requestId, 'one')
  assert.deepEqual((await s.line()).map(item => Object.keys(item).toSorted()), Array.from({ length: 2 }, () => ['at', 'id', 'requestId', 'revision', 'state']))
  assert.equal((await s.read(one.id)).text, 'One')
  await s.done(works)
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One'], ['waiting']])
  assert.ok(!(await s.kept()).includes('One'))
  await s.ends()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One', 'Two'], []])
})

test('a page that does not say it can wait is told that the chat is busy', async () => {
  const s = await own()
  await s.working()
  const { status, error } = await s.send('One', { waits: undefined })
  assert.deepEqual([status, error?.code, await s.states()], [409, 'session_busy', []])
})

test('the same message twice waits once, and after its start the answer is its turn', async () => {
  const s = await own()
  await s.working()
  const [first, again] = await Promise.all([s.send('One', { requestId: 'same' }), s.send('One', { requestId: 'same' })])
  assert.equal(first.waiting?.id, again.waiting?.id)
  await s.ends()
  const last = await s.send('One', { requestId: 'same' })
  assert.equal(last.run?.id, (await s.newest()).id)
  assert.deepEqual(await s.messages(), ['Go', 'One'])
})

test('a stop keeps what the person wrote until Send, and a new message goes past it', async () => {
  const s = await own()
  const works = await s.working()
  const ids = [(await s.waits('One')).id, (await s.waits('Two')).id, (await s.waits('Three')).id]
  await s.runs.stop(s.me, works.id as RunId)
  await s.report(works, [{ type: 'stopped' }])
  await s.drain()
  assert.deepEqual(await s.states(), ['paused', 'paused', 'paused'])
  assert.ok((await s.send('Now this')).run)
  await s.ends()
  assert.deepEqual(await s.messages(), ['Go', 'Now this'])
  assert.equal((await s.press('send', ids[1]!)).state, 'waiting')
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'Now this', 'Two'], ['paused', 'paused']])
  await s.press('send', ids[2]!)
  await s.press('send', ids[0]!)
  await s.ends()
  await s.ends()
  assert.deepEqual((await s.messages()).slice(2), ['Two', 'One', 'Three'])
})

test('Remove gives back all that was sent, also a second time, and the message never starts', async () => {
  const s = await own()
  const { fileId } = await s.file('plan.txt')
  await s.write('documents', 'doc-1', { title: 'Plan', content: 'Words' })
  const works = await s.working()
  const sent = { sources: ['doc-1'], addedByHand: ['doc-1'], files: [{ fileId }], pick: { agent: 'claude', chosen: true } }
  const { id } = await s.waits('One', { requestId: 'one', ...sent })
  for (const _ of [1, 2]) {
    const back = await s.press('remove', id)
    assert.deepEqual([back.status, back.state, back.text], [200, 'removed', 'One'])
    assert.deepEqual([back.sent.sources, back.sent.addedByHand, back.sent.files?.map(({ name, size }) => [name, size]), back.sent.pick?.agent], [['doc-1'], ['doc-1'], [['plan.txt', 16]], 'claude'])
  }
  assert.equal((await s.send('One', { requestId: 'one' })).waiting?.state, 'removed')
  assert.equal((await s.press('send', id)).state, 'removed')
  await s.done(works)
  await s.drain()
  assert.equal((await s.send('One', { requestId: 'one' })).waiting?.state, 'removed')
  assert.deepEqual([await s.messages(), await s.states()], [['Go'], []])
  s.platform.clock.advance(25 * 60 * 60_000)
  await s.tidy()
  assert.ok(!(await s.kept()).includes('One'))
})

test('the clean-up of old texts waits for nobody: a message in use keeps its text until the next one', { timeout: 30_000 }, async () => {
  const s = await own()
  await s.working()
  const ids = [(await s.waits('One')).id, (await s.waits('Two')).id]
  for (const id of ids) await s.press('remove', id)
  s.platform.clock.advance(25 * 60 * 60_000)
  await whileMessageHeld(s.platform.db, ids[0]!, () => s.tidy())
  assert.match(await s.kept(), /One/)
  assert.doesNotMatch(await s.kept(), /Two/)
  await s.tidy()
  assert.doesNotMatch(await s.kept(), /One/)
})

test('an edited message keeps its place, and the old one never starts', async () => {
  const s = await own()
  await s.working()
  await s.waits('One', { requestId: 'one' })
  await s.waits('Two')
  await s.waits('One, better', { requestId: 'better', insteadOf: ['one'] })
  assert.deepEqual((await s.line()).map(({ requestId }) => requestId)[0], 'better')
  await s.ends()
  assert.deepEqual(await s.messages(), ['Go', 'One, better'])
  const late = await s.send('Two, better', { insteadOf: ['one', 'better'] })
  assert.equal(late.error?.code, 'start_arrived')
  assert.equal((await s.send('One', { requestId: 'one' })).waiting?.state, 'removed')
})

test('an old message that arrives after the one that replaced it does not wait', async () => {
  const s = await own()
  await s.working()
  await s.waits('Better', { insteadOf: ['late'] })
  assert.equal((await s.send('Late', { requestId: 'late' })).error?.code, 'taken_back')
  await s.ends()
  assert.equal((await s.send('Late', { requestId: 'late' })).run, undefined)
})

test('an edited message sent while the agent asks starts at once, and the one it replaces never does', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('One', { requestId: 'one' })
  await s.waits('Two')
  await s.report(works, [{ type: 'question', text: 'Which one?' }])
  await s.drain()
  assert.ok((await s.send('One, better', { insteadOf: ['one'] })).run)
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One, better'], ['waiting']])
  await s.ends()
  await s.ends()
  assert.deepEqual(await s.messages(), ['Go', 'One, better', 'Two'])
  assert.equal((await s.send('One', { requestId: 'one' })).waiting?.state, 'removed')
})

async function asks() {
  const s = await own()
  const works = await s.working()
  await s.waits('One', { requestId: 'one' })
  await s.waits('Two')
  await s.report(works, [{ type: 'question', text: 'Which one?' }])
  await s.drain()
  const answer = (text: string, more: object = {}) => s.request<Said>(`/api/runs/${works.id}/answer`, { text, ...more })
  return { s, answer }
}

test('an edited message sent as the answer takes the place of the old one once, and the other messages keep their turn', async () => {
  const { s, answer } = await asks()
  const better = { requestId: 'better', insteadOf: ['one'] }
  const both = await Promise.all([answer('One, better', better), answer('One, better', better)])
  const again = await answer('One, better', better)
  assert.equal(new Set([...both, again].map(({ run }) => run?.id)).size, 1)
  assert.ok(again.run)
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One, better'], ['waiting']])
  assert.equal((await s.send('One', { requestId: 'one' })).waiting?.state, 'removed')
  assert.equal((await s.send('One, other', { insteadOf: ['one'] })).error?.code, 'edited_elsewhere')
  await s.ends()
  await s.ends()
  assert.deepEqual(await s.messages(), ['Go', 'One, better', 'Two'])
})

test('a message that another window changed first is not the answer, and nothing changes', async () => {
  const { s, answer } = await asks()
  await s.send('One, other', { requestId: 'other', insteadOf: ['one'] })
  await s.report(await s.newest(), [{ type: 'question', text: 'And when?' }])
  await s.drain()
  const { id } = await s.newest()
  const said = await s.request<Said>(`/api/runs/${id}/answer`, { text: 'One, better', requestId: 'better', insteadOf: ['one'] })
  assert.deepEqual([said.status, said.error?.code], [409, 'edited_elsewhere'])
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One, other'], ['waiting']])
  assert.equal((await answer('One, better', { requestId: 'better', insteadOf: ['one'] })).error?.code, 'run_superseded')
})

test('an edited answer to a question that was answered elsewhere changes nothing, and then waits its turn in place of the old one', async () => {
  const { s, answer } = await asks()
  assert.ok((await answer('The blue one', { requestId: 'first' })).run)
  const better = { requestId: 'better', insteadOf: ['one'] }
  const late = await answer('One, better', better)
  assert.deepEqual([late.status, late.error?.code, (await s.line()).map(({ requestId }) => requestId)[0]], [409, 'run_superseded', 'one'])
  assert.equal((await s.send('One, better', better)).waiting?.state, 'waiting')
  for (let i = 0; i < 3; i++) await s.ends()
  assert.deepEqual(await s.messages(), ['Go', 'The blue one', 'One, better', 'Two'])
})

test('what the person writes while the agent asks is the answer, and an older message never is', async () => {
  const s = await own()
  const works = await s.working()
  const { id } = await s.waits('Older')
  await s.report(works, [{ type: 'question', text: 'Which one?' }])
  await s.drain()
  assert.deepEqual([await s.messages(), (await s.press('send', id)).state], [['Go'], 'question'])
  await s.drain()
  assert.deepEqual(await s.messages(), ['Go'])
  assert.ok((await s.send('The blue one')).run)
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'The blue one'], ['waiting']])
  await s.ends()
  assert.deepEqual(await s.messages(), ['Go', 'The blue one', 'Older'])
})

test('after a failed turn the messages wait until the person sends one', async () => {
  const s = await own()
  const works = await s.working()
  const { id } = await s.waits('One')
  await s.report(works, [{ type: 'failed', error: 'It broke.' }])
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go'], ['waiting']])
  await s.press('send', id)
  await s.drain()
  assert.deepEqual(await s.messages(), ['Go', 'One'])
})

test('twenty messages may wait, and one more is told so', async () => {
  const s = await own()
  await s.working()
  for (let i = 0; i < 20; i++) await s.waits(`One ${i}`, { requestId: `wait-${i}` })
  const { status, error } = await s.send('Too many')
  assert.deepEqual([status, error?.code], [409, 'line_full'])
  await s.waits('Edited', { insteadOf: ['wait-3'] })
  assert.equal((await s.line()).length, 20)
})

test('a message whose file is gone is refused, says why once, and holds the later ones until Send', async () => {
  const s = await own()
  const { fileId } = await s.file('plan.txt')
  await s.working()
  const { id } = await s.waits('One', { files: [{ fileId }] })
  const later = await s.waits('Two')
  await s.files.remove(s.me, fileId)
  await s.ends()
  await s.drain()
  const [first, second] = await s.line()
  assert.deepEqual([first?.id, first?.state, first?.reason, second?.state], [id, 'refused', 'file_not_found', 'paused'])
  assert.match(first?.says ?? '', /files is gone/)
  assert.equal((await s.inbox()).filter(notice => notice.includes('files is gone')).length, 1)
  assert.deepEqual(await s.messages(), ['Go'])
  const still = await s.press('send', id)
  assert.deepEqual([still.status, still.state, still.reason], [200, 'refused', 'file_not_found'])
  await s.press('send', later.id)
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'Two'], ['refused']])
})

test('a message whose AI is signed out waits for that AI, and starts on no other', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('One', { pick: { agent: 'codex', source: sourceOf('codex'), chosen: true } })
  const codex = (await s.machines.signIns(s.platform.db, s.me)).find(({ agent }) => agent === 'codex')
  assert.ok((await s.app.request(`/api/machines/${s.desk.machineId}/accounts/${codex?.id}`, { method: 'DELETE', headers: s.person.headers })).ok)
  await s.poll(s.desk, { accounts: [signIn('claude')], running: [works.id] })
  await s.done(works)
  await s.drain()
  assert.deepEqual((await s.poll(s.desk)).map(({ id }) => id), [])
  const [, one] = await turnsIn(s.platform.db, s.me, CHAT)
  assert.deepEqual([one?.message, one?.state, one?.source], ['One', 'queued', sourceOf('codex')])
})

test('a message is refused when the computer with its AI is gone, and starts on no other', async () => {
  const s = await own()
  const works = await s.working()
  const laptop = await s.pair('Laptop')
  await s.poll(laptop, { accounts: [signIn('codex', { mark: '7'.repeat(64), fingerprint: '7'.repeat(64) })] })
  await s.waits('One', { pick: { agent: 'codex', source: `codex/mark/${'7'.repeat(64)}`, chosen: true } })
  assert.equal((await s.app.request(`/api/machines/${laptop.machineId}`, { method: 'DELETE', headers: s.person.headers })).status, 204)
  await s.done(works)
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go'], ['refused']])
})

test('a message is refused when its AI was free and costs money now, and Send says yes to that', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('One')
  await s.poll(s.desk, { accounts: [signIn('claude', { address: { host: 'ai.example.net', custom: false } })], running: [works.id] })
  await s.done(works)
  await s.drain()
  assert.deepEqual([(await s.line())[0]?.reason, await s.messages()], ['costs_now', ['Go']])
  const { id, state, reason, revision } = (await s.line())[0]!
  assert.equal((await s.request<{ state: string }>('/api/runs/waiting/' + id + '/send', { state, reason, revision })).state, 'waiting')
  await s.drain()
  assert.deepEqual(await s.messages(), ['Go', 'One'])
})

test('a chat that is deleted leaves nothing of what waited, and nothing starts', async () => {
  const s = await own()
  await s.working()
  const { id } = await s.waits('One')
  await s.write('agentSessions', CHAT, null)
  await s.drain()
  assert.ok(!(await s.kept()).includes('One'))
  const { state, text } = await s.read(id)
  assert.deepEqual([state, text], ['removed', ''])
  assert.equal((await s.press('send', id)).state, 'removed')
})

test('a message sent as the turn ends starts once, and never before an older one', async t => {
  const { s, other, settle } = await two(t)
  const works = await s.working()
  await s.waits('One')
  await s.done(works)
  const said = await s.send('Two', {}, other)
  assert.ok(said.waiting, JSON.stringify(said))
  await settle()
  assert.deepEqual(await s.messages(), ['Go', 'One'])
  await s.done(await s.newest())
  await settle()
  assert.deepEqual(await s.messages(), ['Go', 'One', 'Two'])
})

test('a message that is put in line while the turn ends still starts', async t => {
  const { s, other, settle } = await two(t)
  const works = await s.working()
  const [said] = await meetAtWrite(s, WRITES_LINE, () => s.send('One'), async () => other.app.request(`/api/runner/runs/${works.id}/events`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` },
    body: JSON.stringify({ leaseToken: works.leaseToken, events: [{ seq: 1, type: 'started', sessionId: 'agent-1' }, { seq: 2, type: 'done', text: 'Done.' }] }),
  }))
  assert.ok(said.waiting)
  await settle()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One'], []])
})

for (const what of ['remove', 'send'] as const) test(`${what} at the moment of the start changes nothing that has started`, async t => {
  const { s, other, settle } = await two(t)
  const works = await s.working()
  const { id } = await s.waits('One')
  await s.done(works)
  const [, answer] = await firstThen(s, await writesTurn(s, CHAT), () => s.drain(), () => s.press(what, id, other))
  assert.equal(answer.state, 'started')
  await settle()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One'], []])
})

test('a removal just before the start wins, and Send twice starts once', async t => {
  const { s, other, settle } = await two(t)
  const works = await s.working()
  const one = await s.waits('One')
  const second = await s.waits('Two')
  await s.done(works)
  await meetAtWrite(s, WRITES_LINE, () => s.press('remove', one.id), () => other.platform.outbox.drain())
  await settle()
  assert.deepEqual(await s.messages(), ['Go', 'Two'])
  const three = await s.waits('Three')
  await s.runs.stop(s.me, (await s.newest()).id as RunId)
  await s.report(await s.newest(), [{ type: 'stopped' }])
  await Promise.all([s.press('send', three.id), s.press('send', three.id, other)])
  await settle()
  assert.deepEqual([await s.messages(), (await s.press('send', second.id)).state], [['Go', 'Two', 'Three'], 'started'])
})

test('a message waits while the chat moves to another computer, and starts there once', async () => {
  const s = await own()
  const laptop = await s.pair('Laptop')
  await s.poll(laptop)
  await s.roomy(laptop)
  await s.poll(laptop)
  const works = await s.working()
  await s.waits('One')
  s.platform.clock.advance(1000)
  assert.equal((await s.request(`/api/runs/${works.id}/move`, { pick: { source: sourceOf('claude'), machine: laptop.machineId } })).status, 200)
  await s.waits('Two')
  await s.report(works, [{ type: 'stopped' }])
  await s.drain()
  assert.deepEqual(await s.states(), ['waiting', 'waiting'])
  const [there] = (await s.poll(laptop)).filter(({ sessionId }) => sessionId === CHAT)
  assert.ok(there)
  await s.call(`/api/runner/runs/${there.id}/events`, laptop.token, { leaseToken: there.leaseToken, events: [{ seq: 1, type: 'started', sessionId: 'there-1' }, { seq: 2, type: 'done', text: 'Done.' }] })
  await s.drain()
  assert.equal((await s.messages()).filter(message => message === 'One').length, 1)
  assert.deepEqual(await s.states(), ['waiting'])
})

test('the person’s own messages start before those of agents, and agents’ start in the order they were let in', async () => {
  const s = await own()
  const main = await asker(s)
  await s.working()
  const put = (message: string) => s.platform.db.tx(tx => s.runs.line.put(tx, s.me, { session: CHAT, person: s.me, from: main.sessionId, writtenBy: { by: 'agent', run: main.id as RunId }, key: `line-${message}`, countsFor: main.id, message, carries: [] }))
  await put('Asked second, needs no yes')
  await put('Asked first, got its yes later')
  await s.waits('Mine')
  for (let i = 0; i < 3; i++) await s.ends()
  assert.deepEqual(await s.messages(), ['Go', 'Mine', 'Asked second, needs no yes', 'Asked first, got its yes later'])
})

test('an edit at the moment of the start is told that the message has already gone', async t => {
  const { s, other, settle } = await two(t)
  const works = await s.working()
  await s.waits('One', { requestId: 'one' })
  await s.done(works)
  const [, edit] = await firstThen(s, await writesTurn(s, CHAT), () => s.drain(), () => s.send('One, better', { insteadOf: ['one'] }, other))
  assert.equal(edit.error?.code, 'start_arrived')
  await settle()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One'], []])
})

test('a message that met a busy chat is still the answer when the agent asks just then', async () => {
  const s = await own()
  const works = await s.working()
  const { db } = s.platform
  const { tx } = db
  let asked = false
  db.tx = async <R>(...ask: Parameters<typeof tx<R>>) => tx<R>(...ask).catch(async (error: unknown) => {
    if (!asked && (error as { code?: string }).code === 'session_busy') {
      asked = true
      await s.report(works, [{ type: 'question', text: 'Which one?' }])
    }
    throw error
  })
  const said = await s.send('The blue one')
  db.tx = tx
  assert.ok(asked && said.run, JSON.stringify(said))
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'The blue one'], []])
})
