import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError, type RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { addLater, broughtIn, giveResults } from '../runs/testing/turns.ts'
import { asker, askRun, leaves, office, oldChat, question, refusal, send, wakesOf } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { hands } from './testing/consent.ts'
import { beside, lookerOf, settle } from './testing/sideBySide.ts'
import { pageOf } from './testing/talks.ts'
import { calm, give, news, newsTurn, TASK, TO, turnsOf, working, workplace } from './testing/work.ts'

const BETWEEN = 'I am checking this with my sub-agent.'
const FINAL = 'The offer is 700.'
const PERSON = /The person wrote in that chat meanwhile, so the rest may be in its answer to them\. Read it with read_chat\./

const made = (file: { fileId: string }, path: string) => ({ fileId: file.fileId, path })

async function nested(count = 1) {
  const { s, main } = await workplace()
  await give(s, main)
  const its = await working(s)
  await s.report(its, [])
  const subs: RunSpec[] = []
  for (let i = 0; i < count; i++) subs.push(await s.works((await s.started(its.id)).run))
  await s.done(main)
  return { s, main, its, subs, sub: subs[0]! }
}

const waiting = async (count = 1) => {
  const n = await nested(count)
  await n.s.done(n.its, { text: BETWEEN })
  assert.deepEqual(await news(n.s, n.main), [])
  return n
}

const SAID = [['asks', /asks something about the work that you gave it/g], ['done', /has done the work that you gave it/g], ['not finished', /did not finish the work that you gave it\. /g], ['deleted', /because the person deleted that chat/g], ['in between', new RegExp(BETWEEN, 'g')], ['final', /The offer is 700\./g]] as const

const toldAll = async (s: Bench, main: RunSpec): Promise<string[][]> => (await news(s, main)).map(text => SAID.flatMap(([name, words]) => (text.match(words) ?? []).map(() => name)))

async function heard(s: Bench, main: RunSpec): Promise<string> {
  const all = await news(s, main)
  assert.equal(all.length, 1)
  await s.done(await newsTurn(s, main))
  assert.equal((await news(s, main)).length, 1)
  return all[0]!
}

test('work ends when the chat has the result of its own sub-agent: its last answer comes, once', async () => {
  const { s, main, its, sub } = await waiting()
  assert.equal((await s.subagents.waits(s.me, s.me, main.sessionId))?.asked?.[0]?.state, 'works')
  assert.equal((await pageOf(s).talk(main.sessionId)).state, 'works')
  const now = await asker(s, { sessionId: main.sessionId, message: 'And now?' })
  assert.doesNotMatch(now.prompt, new RegExp(BETWEEN))
  assert.match(await give(s, now), /has this work already, so nothing was sent twice\. It waits for what it started itself\./)
  await s.done(now)
  await s.done(sub, { text: 'Checked.' })
  assert.deepEqual(await news(s, main), [])
  await s.done(await newsTurn(s, its), { text: FINAL })
  const text = await heard(s, main)
  assert.match(text, /has done the work that you gave it\.[\s\S]*The offer is 700\./)
  assert.doesNotMatch(text, new RegExp(BETWEEN))
  assert.equal((await pageOf(s).talk(main.sessionId)).state, 'done')
})

test('a chat that is woken twice ends its work once, at the end', async () => {
  const { s, main, its, subs } = await nested(1)
  const second = await s.works((await s.started(its.id, { each: true })).run)
  const third = await s.works((await s.started(its.id, { each: true })).run)
  await s.done(its, { text: BETWEEN })
  await s.done(second)
  await s.done(await newsTurn(s, its), { text: 'One is back.' })
  assert.deepEqual(await news(s, main), [])
  await s.done(third)
  await s.done(subs[0]!)
  await calm(s)
  for (let i = 0; i < 2; i++) {
    const wake = (await wakesOf(s, its)).at(-1)!
    if (wake.state === 'queued' || wake.state === 'running') {
      const spec = await s.works(wake.id)
      await s.report(spec, [])
      await s.done(spec, { text: FINAL })
    }
    await calm(s)
  }
  const text = await heard(s, main)
  assert.match(text, /The offer is 700\./)
  assert.doesNotMatch(text, /One is back/)
})

test('with two servers the chat that gave the work is woken once, with the last answer', async t => {
  const { s, main, its, sub } = await waiting()
  const other = await beside(s)
  t.after(() => other.platform.close())
  await s.done(sub)
  await settle(s, other)
  const wake = (await wakesOf(s, its)).at(-1)!
  const spec = await s.works(wake.id)
  await s.report(spec, [])
  await s.done(spec, { text: FINAL })
  await settle(s, other)
  assert.equal((await wakesOf(s, main)).length, 1)
  assert.match(await heard(s, main), /The offer is 700\./)
})

test('other results wake the chat that gave the work meanwhile, and say nothing final about it', async () => {
  const { s, main } = await workplace()
  const other = await s.works((await s.started(main.id)).run)
  await give(s, main)
  const its = await working(s)
  await s.report(its, [])
  const own = await s.works((await s.started(its.id)).run)
  await s.done(main)
  await s.done(its, { text: BETWEEN })
  await s.report(other, [{ type: 'failed', error: 'It broke.' }])
  const first = (await news(s, main)).at(-1)!
  assert.match(first, /It broke/)
  assert.match(first, /Not done yet: [^\n]*chat-prices00/)
  assert.doesNotMatch(first, /has done the work|checking this with my sub-agent/)
  await s.done(await newsTurn(s, main))
  await s.done(own)
  await s.done(await newsTurn(s, its), { text: FINAL })
  const all = await news(s, main)
  assert.equal(all.length, 2)
  assert.match(all[1]!, /The offer is 700\./)
})

test('work given on ends with the last answer of the chat in between', async () => {
  const { s, main } = await workplace()
  await oldChat(s, 'ses-second00')
  await give(s, main)
  const its = await working(s)
  await s.report(its, [])
  await give(s, its, 'Look up the price', 'chat-second00')
  const last = await working(s, 'Look up the price', 'ses-second00')
  await s.report(last, [])
  const sub = await s.works((await s.started(last.id)).run)
  await s.done(main)
  await s.done(its, { text: BETWEEN })
  await s.done(last, { text: 'One moment.' })
  assert.deepEqual([await news(s, main), await news(s, its)], [[], []])
  await s.done(sub)
  await s.done(await newsTurn(s, last), { text: 'It is 700.' })
  assert.equal((await news(s, its)).length, 1)
  assert.deepEqual(await news(s, main), [])
  await s.done(await newsTurn(s, its), { text: FINAL })
  assert.match(await heard(s, main), /The offer is 700\./)
})

test('a question to another chat holds the work open too', async () => {
  const { s, main } = await workplace()
  await oldChat(s, 'ses-second00')
  await give(s, main)
  const its = await working(s)
  await s.report(its, [])
  const sent = question(s, its, 'chat-second00')
  const copy = await askRun(s)
  await leaves(sent)
  await s.done(main)
  await s.done(its, { text: BETWEEN })
  assert.deepEqual(await news(s, main), [])
  await s.done(copy, { text: 'It is 700.' })
  await s.done(await newsTurn(s, its), { text: FINAL })
  assert.match(await heard(s, main), /The offer is 700\./)
})

test('work whose next turn fails or is stopped ends with that', async () => {
  for (const [how, says] of [['failed', /did not finish the work that you gave it/], ['stopped', /was stopped by the person before the work/]] as const) {
    const { s, main, its, sub } = await waiting()
    await s.done(sub)
    const wake = await newsTurn(s, its)
    if (how === 'stopped') await s.runs.stop(s.me, wake.id as RunId)
    await s.report(wake, [how === 'failed' ? { type: 'failed', error: 'It broke.' } : { type: 'stopped' }])
    assert.match(await heard(s, main), says)
  }
})

test('a turn that fails while its sub-agent still works does not end the work', async () => {
  const { s, main, its, sub } = await nested()
  await s.report(its, [{ type: 'failed', error: 'It broke.' }])
  assert.deepEqual(await news(s, main), [])
  await s.done(sub)
  await s.done(await newsTurn(s, its), { text: FINAL })
  const text = await heard(s, main)
  assert.match(text, /The offer is 700\./)
  assert.doesNotMatch(text, /It broke/)
})

test('a chat at its limit ends its work when Legan gives up, and not before', async () => {
  const { s, main, its, sub } = await waiting()
  await s.done(sub)
  const wake = await newsTurn(s, its)
  const resetsAt = new Date(s.platform.clock.now().getTime() + 60_000).toISOString()
  await s.report(wake, [{ type: 'failed', error: 'No more.', reason: 'plan_limit', limit: { resetsAt } }])
  assert.deepEqual(await news(s, main), [])
  s.platform.clock.advance(11 * 60_000)
  await s.poll(s.desk)
  await calm(s)
  const again = await newsTurn(s, its)
  assert.notEqual(again.id, wake.id)
  await s.done(again, { text: FINAL })
  assert.match(await heard(s, main), /The offer is 700\./)
})

test('“Stop all” in the chat ends the work with its last answer', async () => {
  const { s, main, its, sub } = await waiting()
  assert.equal(await s.subagents.stopAll(s.me, s.me, its.sessionId), 1)
  assert.equal(await s.subagents.stopAll(s.me, s.me, its.sessionId), 0)
  await s.report(sub, [{ type: 'stopped' }])
  assert.match(await heard(s, main), new RegExp(BETWEEN))
})

test('a question for the person comes once, and then the final result', async () => {
  const { s, main, its, sub } = await waiting()
  await s.done(sub)
  const wake = await newsTurn(s, its)
  await s.report(wake, [{ type: 'question', text: 'Which client?' }])
  assert.match(await heard(s, main), /asks something about the work that you gave it[\s\S]*Which client\?/)
  await s.runs.answer(s.me, wake.id as RunId, { text: 'Client B', startedBy: s.me })
  await s.done(await working(s, 'Client B'), { text: FINAL })
  const all = await news(s, main)
  assert.equal(all.length, 2)
  assert.match(all[1]!, /The offer is 700\./)
})

test('each request for the person’s yes comes once as a question, and then the final result alone', async () => {
  const { s, main } = await workplace()
  const chats = ['second00', 'third000']
  for (const chat of chats) await oldChat(s, `ses-${chat}`)
  await give(s, main)
  const { write, press } = hands(s, TO)
  let its = await working(s)
  await s.report(its, [])
  await s.settings({}, { otherChats: 'ask' })
  await s.done(main)
  for (const [i, chat] of chats.entries()) {
    assert.match((await write(its, 'ask', 'How much?', `chat-${chat}`)).text, /agree first/)
    await s.done(its, { text: BETWEEN })
    const all = await news(s, main)
    assert.equal(all.length, i + 1)
    assert.match(all[i]!, /asks something about the work that you gave it/)
    assert.doesNotMatch(all[i]!, new RegExp(BETWEEN))
    await s.done(await newsTurn(s, main))
    assert.equal((await news(s, main)).length, i + 1)
    s.platform.clock.advance(1_000)
    await press('no')
    its = await newsTurn(s, its)
    assert.equal((await news(s, main)).length, i + 1)
  }
  await s.done(its, { text: FINAL })
  assert.deepEqual(await toldAll(s, main), [['asks'], ['asks'], ['done', 'final']])
})

test('work waits for the person while a request for a yes is open, also after a later turn there', async () => {
  const { s, main } = await workplace()
  await oldChat(s, 'ses-second00')
  await give(s, main)
  const its = await working(s)
  await s.report(its, [])
  const sub = await s.works((await s.started(its.id)).run)
  await s.settings({}, { otherChats: 'ask' })
  await s.done(main)
  const { write, press } = hands(s, TO)
  await write(its, 'ask', 'How much?', 'chat-second00')
  await s.done(its, { text: BETWEEN })
  await s.done(await newsTurn(s, main))
  const state = async () => (await pageOf(s).talk(main.sessionId)).state
  assert.equal(await state(), 'waits')
  await s.done(sub)
  await s.done(await newsTurn(s, its), { text: BETWEEN })
  await calm(s)
  assert.equal(await state(), 'waits')
  s.platform.clock.advance(1_000)
  await press('no')
  await s.done(await newsTurn(s, its), { text: FINAL })
  assert.equal((await toldAll(s, main)).at(-1)?.join(), 'done,final')
  assert.equal(await state(), 'done')
})

test('a turn of the person is not part of the work, and the work says when that turn took the result', async () => {
  const other = await waiting()
  await other.s.done(await asker(other.s, { sessionId: TO, message: 'Something else' }), { text: 'PRIVATEWORD' })
  assert.deepEqual(await news(other.s, other.main), [])
  await other.s.done(other.sub)
  await other.s.done(await newsTurn(other.s, other.its), { text: FINAL })
  const own = await heard(other.s, other.main)
  assert.match(own, /The offer is 700\./)
  assert.doesNotMatch(own, /PRIVATEWORD|The person wrote/)

  const { s, main, sub } = await waiting()
  await s.done(sub)
  const turn = await asker(s, { sessionId: TO, message: 'How far is it?' })
  assert.deepEqual(await news(s, main), [])
  await s.done(turn, { text: 'PRIVATEWORD' })
  const text = await heard(s, main)
  assert.match(text, new RegExp(BETWEEN))
  assert.match(text, PERSON)
  assert.doesNotMatch(text, /PRIVATEWORD/)
})

test('the files of every turn of the work come, the newest of a name, and none that was closed', async () => {
  for (const isClosed of [false, true]) {
    const { s, main, its, sub } = await nested()
    const [draft, old, last] = [await s.file('draft.md'), await s.file('offer.md'), await s.file('offer.md')]
    const { db } = s.platform
    await s.done(its, { text: BETWEEN })
    await giveResults(db, its.id as RunId, [made(draft, 'draft.md'), made(old, 'offer.md')])
    await s.done(sub)
    const wake = await newsTurn(s, its)
    await giveResults(db, wake.id as RunId, [made(last, 'offer.md')])
    if (isClosed) s.runs.closedRuns = async (_account, about) => new Set(about.filter(run => run === its.id))
    await s.done(wake, { text: FINAL })
    await giveResults(db, wake.id as RunId, [made(last, 'offer.md')])
    await calm(s)
    const [news1] = await wakesOf(s, main)
    assert.deepEqual(await broughtIn(db, news1!.id), [...(isClosed ? [] : [['chat-prices00/draft.md', draft.fileId, its.id]]), ['chat-prices00/offer.md', last.fileId, wake.id]])
  }
})

test('work whose next turn can’t be started at all ends with what there is, and says so', async () => {
  const { s, main, its, sub } = await waiting()
  const { start } = s.runs
  s.runs.start = async (account, input) => {
    if (input.sessionId === its.sessionId) throw new HttpError(409, 'agent_missing', 'No.')
    return start(account, input)
  }
  await s.done(sub)
  const text = await heard(s, main)
  assert.match(text, new RegExp(BETWEEN))
  assert.match(text, /Legan couldn’t start the next turn of that chat, so this may not be all of it/)
})

test('the chat that gave the work hears the end, also when another chat gave work there after it', async () => {
  const { s, main, its, sub } = await waiting()
  const second = await asker(s)
  await give(s, second, 'A later task')
  const later = await working(s, 'A later task')
  await s.done(second)
  await s.done(later, { text: 'The later one.' })
  const theirs = await news(s, second)
  assert.equal(theirs.length, 1)
  assert.match(theirs[0]!, /The later one/)
  assert.deepEqual(await news(s, main), [])
  await s.done(sub)
  await s.done(await newsTurn(s, its), { text: FINAL })
  assert.match(await heard(s, main), /The offer is 700\./)
  assert.equal((await news(s, second)).length, 1)
})

test('two pieces of work in one chat end each for itself', async () => {
  const { s, main } = await workplace()
  await give(s, main)
  const its = await working(s)
  await s.report(its, [])
  const sub = await s.works((await s.started(its.id)).run)
  await give(s, main, 'A later task')
  await s.done(main)
  await s.done(its, { text: BETWEEN })
  await s.done(await working(s, 'A later task'), { text: 'The later one.' })
  const first = await news(s, main)
  assert.equal(first.length, 0)
  await s.done(sub)
  await s.done(await newsTurn(s, its), { text: FINAL })
  const text = await heard(s, main)
  assert.match(text, /The offer is 700\./)
  assert.match(text, /The later one/)
  assert.doesNotMatch(text, new RegExp(BETWEEN))
})

for (const when of ['its sub-agent works', 'it works again', 'its last answer is there', 'the plain work is done'] as const) test(`a chat that is deleted when ${when}, and before its result was told, ends its work with that and without its words`, async () => {
  const { s, main } = await workplace()
  await give(s, main)
  const its = await working(s)
  await s.report(its, [])
  if (when !== 'the plain work is done') {
    const sub = await s.works((await s.started(its.id)).run)
    await s.done(its, { text: BETWEEN })
    await calm(s)
    if (when !== 'its sub-agent works') {
      await s.done(sub)
      const wake = await newsTurn(s, its)
      if (when === 'its last answer is there') await s.done(wake, { text: FINAL })
    }
  } else await s.done(its, { text: FINAL })
  await calm(s)
  await s.write('agentSessions', TO, null)
  await calm(s)
  await s.done(main)
  assert.match(await heard(s, main), /did not finish the work that you gave it, because the person deleted that chat\./)
  assert.deepEqual(await toldAll(s, main), [['deleted']])
})

test('two pieces of work in one chat, one of them told: when that chat is deleted only the other one ends with that', async () => {
  const { s, main } = await workplace()
  await give(s, main)
  const its = await working(s)
  await s.report(its, [])
  const sub = await s.works((await s.started(its.id)).run)
  await give(s, main, 'A later task')
  await s.done(its, { text: BETWEEN })
  const later = await working(s, 'A later task')
  await s.report(later, [])
  await s.done(main)
  await s.done(later, { text: 'The later one.' })
  await calm(s)
  const turn = await asker(s, { sessionId: main.sessionId, message: 'How far is it?' })
  assert.match(turn.prompt, /The later one/)
  assert.match(turn.prompt, /Not done yet: chat-prices00\. chat-prices00: It waits for what it started itself\./)
  await s.done(turn)
  await s.write('agentSessions', TO, null)
  await calm(s)
  await s.report(sub, [{ type: 'stopped' }])
  const all = await news(s, main)
  assert.equal(all.length, 1)
  assert.match(all[0]!, /because the person deleted that chat/)
  assert.equal(all[0]!.split('because the person deleted that chat').length, 2)
})

test('a chat that is deleted after its work was told says nothing more', async () => {
  const { s, main, its, sub } = await waiting()
  await s.done(sub)
  await s.done(await newsTurn(s, its), { text: FINAL })
  await heard(s, main)
  await s.write('agentSessions', TO, null)
  assert.equal((await news(s, main)).length, 1)
})

test('a result waits for its reader, also after 60 later turns in the chat that did the work', async () => {
  const { s, main } = await workplace()
  await give(s, main)
  await s.done(await working(s), { text: FINAL })
  await addLater(s.platform.db, (await turnsOf(s)).at(-1)!.id, 61)
  await s.done(main)
  assert.match(await heard(s, main), /The offer is 700\./)
})

test('a result of a sub-agent waits for its reader too', async () => {
  const { s, main } = await workplace()
  const sub = await s.started(main.id)
  await s.done(await s.works(sub.run), { text: FINAL })
  await addLater(s.platform.db, sub.run, 61)
  await s.done(main)
  assert.match((await news(s, main)).join('\n'), /The offer is 700\./)
})

test('two pieces of work whose results are read in one turn end together, once, with the files of both', async () => {
  const { s, main } = await workplace()
  await give(s, main)
  await give(s, main, 'A later task')
  await s.done(main)
  const subs: RunSpec[] = []
  const turns: RunSpec[] = []
  for (const message of [TASK, 'A later task']) {
    const its = await working(s, message)
    await s.report(its, [])
    subs.push(await s.works((await s.started(its.id)).run))
    await s.done(its, { text: BETWEEN })
    turns.push(its)
  }
  const [first, second] = [await s.file('first.md'), await s.file('second.md')]
  await giveResults(s.platform.db, turns[0]!.id as RunId, [made(first, 'first.md')])
  await giveResults(s.platform.db, turns[1]!.id as RunId, [made(second, 'second.md')])
  for (const sub of subs) await s.done(sub)
  const wake = await newsTurn(s, turns[0]!)
  assert.equal((await wakesOf(s, turns[0]!)).length, 1)
  await s.done(wake, { text: FINAL })
  await calm(s)
  assert.deepEqual(await broughtIn(s.platform.db, (await wakesOf(s, main))[0]!.id), [['chat-prices00/first.md', first.fileId, turns[0]!.id], ['chat-prices00/second.md', second.fileId, turns[1]!.id]])
  await lookerOf(s)(s.me, main.sessionId)
  assert.match(await heard(s, main), /This is the end of these tasks: “Write the offer”, “A later task”\./)
  assert.deepEqual(await toldAll(s, main), [['done', 'final']])
  const { rows } = await s.platform.db.query<{ run: string }>('select ended_run as run from subagents_asks')
  assert.deepEqual(rows.map(({ run }) => run), [wake.id, wake.id])
})

for (const isLost of [false, true]) test(`one piece of work ends while the other one in that chat still waits, and each is told once with its own files${isLost ? ', also when the turn that read the first one failed' : ''}`, async () => {
  const { s, main } = await workplace()
  await give(s, main)
  await give(s, main, 'A later task')
  await s.done(main)
  const its = await working(s)
  await s.report(its, [])
  const slow = await s.works((await s.started(its.id)).run)
  const quick = await s.works((await s.started(its.id, { each: true })).run)
  const [one, two] = [await s.file('one.md'), await s.file('two.md')]
  await s.done(its, { text: BETWEEN })
  await giveResults(s.platform.db, its.id as RunId, [made(one, 'one.md')])
  const later = await working(s, 'A later task')
  await s.report(later, [])
  const own = await s.works((await s.started(later.id, { each: true })).run)
  await s.done(later, { text: BETWEEN })
  await giveResults(s.platform.db, later.id as RunId, [made(two, 'two.md')])
  await s.done(quick)
  await s.done(own)
  await s.done(await newsTurn(s, its), { text: 'The later one.' })
  const now = await asker(s, { sessionId: main.sessionId, message: 'How far is it?' })
  assert.match(now.prompt, /The later one/)
  assert.match(now.prompt, /This is the end of this task: “A later task”\./)
  assert.match(now.prompt, /It waits for what it started itself/)
  assert.deepEqual(await broughtIn(s.platform.db, now.id), [['chat-prices00/two.md', two.fileId, later.id]])
  if (isLost) await s.report(now, [{ type: 'failed', error: 'It broke.' }])
  else {
    await s.done(now)
    assert.deepEqual(await toldAll(s, main), [])
  }
  await s.done(slow)
  await s.done(await newsTurn(s, its), { text: FINAL })
  const last = await newsTurn(s, main)
  const files = (await broughtIn(s.platform.db, last.id)).map(([path]) => path).toSorted()
  assert.deepEqual(files, isLost ? ['chat-prices00/one.md', 'chat-prices00/two.md'] : ['chat-prices00/one.md'])
  if (isLost) {
    assert.match(last.prompt, /This is the end of this task: “A later task”\.[^]{0,200}The later one/)
    assert.match(last.prompt, /This is the end of this task: “Write the offer”\.[^]{0,200}The offer is 700/)
  } else assert.doesNotMatch(last.prompt, /A later task|The later one/)
  await s.done(last)
  assert.equal((await news(s, main)).at(-1)!.match(/The offer is 700\./g)?.length, 1)
})

for (const isLost of [false, true]) test(`a turn that ended one piece of work ends the other one too when nothing more comes, and says for which task${isLost ? ', also when the turn that read it failed' : ''}`, async () => {
  const { s, main } = await workplace()
  await give(s, main)
  await give(s, main, 'A later task')
  await s.done(main)
  const its = await working(s)
  await s.report(its, [])
  const slow = await s.works((await s.started(its.id)).run)
  const quick = await s.works((await s.started(its.id, { each: true })).run)
  await s.done(its, { text: BETWEEN })
  const later = await working(s, 'A later task')
  await s.report(later, [])
  const own = await s.works((await s.started(later.id, { each: true })).run)
  await s.done(quick)
  await s.done(own)
  await s.done(later, { text: BETWEEN })
  await s.done(await newsTurn(s, its), { text: FINAL })
  const now = await asker(s, { sessionId: main.sessionId, message: 'How far is it?' })
  assert.match(now.prompt, /This is the end of this task: “A later task”\./)
  if (isLost) await s.report(now, [{ type: 'failed', error: 'It broke.' }])
  else await s.done(now)
  await s.subagents.stopAll(s.me, s.me, its.sessionId)
  await s.report(slow, [{ type: 'stopped' }])
  assert.match(await heard(s, main), isLost ? /This is the end of these tasks: “Write the offer”, “A later task”\./ : /This is the end of this task: “Write the offer”\./)
  assert.deepEqual(await toldAll(s, main), [['done', 'final']])
})

for (const later of [57, 58, 59, 60, 61]) test(`a result of a sub-agent that asked first waits for its reader too, after ${later} later turns`, async () => {
  const { s, main } = await workplace()
  const sub = await s.works((await s.started(main.id)).run)
  await s.done(main)
  await s.report(sub, [{ type: 'question', text: 'Which client?' }])
  const wake = await newsTurn(s, main)
  await s.runs.answer(s.me, sub.id as RunId, { text: 'Client B', startedBy: s.me })
  const answered = await working(s, 'Client B', sub.sessionId)
  await s.done(answered, { text: FINAL })
  await addLater(s.platform.db, answered.id, later)
  await s.done(wake)
  const all = await news(s, main)
  assert.equal(all.length, 2)
  assert.match(all[1]!, /The offer is 700\./)
})

for (const later of [58, 59, 60]) test(`work that asked first waits for its reader too, after ${later} later turns`, async () => {
  const { s, main } = await workplace()
  await give(s, main)
  const its = await working(s)
  await s.done(main)
  await s.report(its, [{ type: 'question', text: 'Which client?' }])
  const wake = await newsTurn(s, main)
  await s.runs.answer(s.me, its.id as RunId, { text: 'Client B', startedBy: s.me })
  const answered = await working(s, 'Client B')
  await s.done(answered, { text: FINAL })
  await addLater(s.platform.db, answered.id, later)
  await s.done(wake)
  assert.deepEqual(await toldAll(s, main), [['asks'], ['done', 'final']])
})

test('a result waits for its reader after 59 turns that the person really sent', { timeout: 60_000 }, async () => {
  const { s, main } = await workplace()
  const sub = await s.works((await s.started(main.id)).run)
  await s.done(main)
  await s.report(sub, [{ type: 'question', text: 'Which client?' }])
  const wake = await newsTurn(s, main)
  await s.runs.answer(s.me, sub.id as RunId, { text: 'Client B', startedBy: s.me })
  await s.done(await working(s, 'Client B', sub.sessionId), { text: FINAL })
  for (let i = 0; i < 59; i++) {
    s.platform.clock.advance(10)
    await s.done(await asker(s, { sessionId: sub.sessionId, message: `Another thing ${i}` }), { text: 'Yes.' })
  }
  await s.done(wake)
  const all = await news(s, main)
  assert.equal(all.length, 2)
  assert.match(all[1]!, /The offer is 700\./)
})

for (const when of ['before it ended', 'while the chat reads its result', 'after the last answer', 'after the result was told'] as const) test(`a sub-agent of the other chat that is deleted ${when} changes nothing for the work`, async () => {
  const { s, main } = await workplace()
  await give(s, main)
  const its = await working(s)
  await s.report(its, [])
  const sub = await s.works((await s.started(its.id)).run)
  const remove = async () => {
    await s.write('agentSessions', sub.sessionId, null)
    await calm(s)
  }
  await s.done(its, { text: BETWEEN })
  await calm(s)
  if (when === 'before it ended') await remove()
  else await s.done(sub)
  const wake = await newsTurn(s, its)
  if (when === 'while the chat reads its result') await remove()
  await s.done(wake, { text: FINAL })
  await calm(s)
  if (when === 'after the last answer') await remove()
  await s.done(main)
  await heard(s, main)
  if (when === 'after the result was told') await remove()
  assert.deepEqual(await toldAll(s, main), [['done', 'final']])
})

test('work that was told is not looked at again, whatever chats gave each other before', async () => {
  const s = await office()
  const group = [TO, 'ses-second00', 'ses-third000']
  for (const session of group) await oldChat(s, session)
  for (const session of group) {
    const giver = await asker(s, { sessionId: session, message: 'Ask around' })
    for (const other of group.filter(one => one !== session)) {
      await give(s, giver, `For ${session}`, s.runs.search.nameOf(other))
      await s.done(await working(s, `For ${session}`, other))
    }
    await s.done(giver)
    await s.done(await newsTurn(s, giver))
  }
  await calm(s)
  const { query } = s.platform.db
  let walked = 0
  s.platform.db.query = ((sql: string, values?: unknown[]) => {
    if (sql.includes('ended_run is null')) walked++
    return query.call(s.platform.db, sql, values)
  }) as typeof query
  await lookerOf(s)(s.me, TO)
  assert.equal(walked, 1)
})

test('a sub-agent can neither start sub-agents nor write to another chat, so its own work never goes on after its turn', async () => {
  const { s, sub } = await nested()
  await s.report(sub, [])
  await s.refused(sub.id)
  for (const kind of ['ask', 'work']) assert.ok(await refusal(send(s, sub, 'message_chat', { messages: [{ chat: 'chat-prices00', message: TASK, kind }] })))
})
