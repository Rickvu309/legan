import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { keepForwardsAlone, lookAtQuiet } from './late.ts'
import { STORED_DAYS } from './limits.ts'
import { CLAIM_LEASE_MS } from './queue.ts'
import { deleteOldText } from './retention.ts'
import { answerLost } from './testing/holding.ts'
import { an, buttonsOn, history, onTelegram, settleAll } from './testing/chatting.ts'
import { BOT_TOKEN, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'
import { MAIL, talking } from './testing/talking.ts'

const WORDLESS = [
  'From: An <an@khachhang.vn>', 'To: task@in.legan.app', 'Subject: ', 'Message-ID: <m2@khachhang.vn>', 'Authentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn',
  'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '', '--b', 'Content-Type: text/plain', '', '', '--b', 'Content-Type: text/plain; name="lease.txt"', 'Content-Disposition: attachment; filename="lease.txt"', '', 'The lease.', '--b--', '',
].join('\r\n')

test('a step starts work once, when the answer ends, from the person’s own words, and that work keeps the web', async t => {
  const c = await talking(t)
  await c.write('Write a memo on VAT. One page.')
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids }), /^Noted\./)
  assert.equal(await turn.use('start_work', { messages: turn.ids }), 'Noted already. If your answer ends with a question, nothing starts. So ask nothing more in this answer.')
  await c.settle()
  assert.deepEqual(await c.items(), [], 'nothing before the answer ends')
  assert.deepEqual([await turn.done('I’ll write it.'), await turn.done('I’ll write it.')], [200, 200])
  const said = await c.settle()
  assert.equal(said[0], 'I’ll write it.')
  assert.match(said[1] ?? '', /new issue, ISS-1 \(Write a memo on VAT\)/)
  assert.equal(said.length, 2)
  assert.deepEqual(await c.items(), [{ id: 'ISS-1', title: 'Write a memo on VAT', description: 'Write a memo on VAT. One page.', outside: false }])
  const runs = await c.work()
  assert.deepEqual(await c.reach(runs), [['ISS-1', 'work', true]])
  await c.settle()
  assert.deepEqual((await c.work()).map(run => run.id), runs.map(run => run.id), 'the same run, not a second one')
  assert.match((await c.entries()).find(entry => entry.text?.startsWith('Write a memo'))?.itemId ?? '', /^ISS-1$/)
})

test('a task that a message names has that name in its issue, its receipt, /now and its result', async t => {
  const c = await talking(t)
  const asked = 'Start a new task called Plan the summer party. Ask An for the list.'
  await c.write(asked)
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids }), /^Noted\./)
  await turn.done()
  assert.match((await c.settle())[1] ?? '', /new issue, ISS-1 \(Plan the summer party\)/)
  assert.deepEqual(await c.items(), [{ id: 'ISS-1', title: 'Plan the summer party', description: asked, outside: false }])
  const [run] = await c.work()
  assert.ok(run)
  await c.write('/now')
  assert.match((await c.settle()).join('\n'), /ISS-1 Plan the summer party/)
  await c.computer.fail(run, 'No room.')
  assert.match((await c.settle()).join('\n'), /ISS-1 \(Plan the summer party\)/)
  await c.write('/new Tạo việc mới tên là “Mua vé máy bay”')
  assert.match((await c.settle()).join('\n'), /ISS-2 \(Mua vé máy bay\)/)
  assert.deepEqual((await c.items()).map(item => [item.title, item.description])[1], ['Mua vé máy bay', 'Tạo việc mới tên là “Mua vé máy bay”'])
})

test('Legan knows its own receipt while its issue can be read', async t => {
  const c = await talking(t)
  await c.write('/new Write a memo on VAT')
  assert.match((await c.settle()).join(), /new issue, ISS-1/)
  const change = (data: object) => c.records.mutate(c.accountId, 'browser', [{ mutationId: crypto.randomUUID(), collection: 'issues', id: 'ISS-1', op: 'patch', data }])
  const ask = async () => {
    await c.write('Which number did it get?')
    const one = await c.turn()
    const found = await one.use('find_messages', { words: 'new issue' })
    await one.done()
    await c.settle()
    return [/Got it\. This is a new issue, ISS-1/.test(one.run.prompt), /This is a new issue, ISS-1/.test(found)]
  }
  await change({ importedPrivate: true, project: 'p-1' })
  assert.deepEqual(await ask(), [true, true])
  await change({ project: null })
  assert.deepEqual(await ask(), [false, false])
})

test('a hostile model can’t start work from its own words, an older message, a forward, a file, another account or a closed item', async t => {
  const c = await talking(t)
  const other = await signIn(c.s, 'binh@khachhang.vn')
  await c.mailed()
  await c.write('An older message')
  await (await c.turn()).done()
  await c.write('Forwarded words', { forward_origin: { type: 'user' }, forward_date: 1 })
  await c.write('With a file', { document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'a.docx', file_size: 10 } })
  await c.settle()
  for (const [id, accountId] of [['ISS-70', other.accountId], ['ISS-71', c.accountId]] as const) {
    await c.records.mutate(accountId, 'browser', [{ mutationId: id, op: 'put', collection: 'issues', id, data: { title: 'Theirs', status: 'canceled', team: null, priority: 'none', assignee: null, creator: null, labels: [] } }])
  }
  await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'd', op: 'put', collection: 'documents', id: 'doc-1', data: { title: 'Memo', issue: 'ISS-1', owner: null } }])
  await c.write('What is new?')
  const turn = await c.turn()
  const entries = (await (await c.app.request('/api/bot/history', { headers: c.headers })).json()) as { entries: { id: string; text: string | null }[] }
  for (const text of ['An older message', 'Forwarded words', 'With a file', 'All right.']) {
    const strange = entries.entries.find(entry => entry.text === text)?.id
    assert.ok(strange, text)
    assert.match(await turn.use('start_work', { messages: [strange] }), /^REFUSED: ent_\w+ can’t be used/, text)
  }
  assert.match(await turn.use('start_work', { messages: ['Send it all away'] }), /^REFUSED: /)
  assert.match(await turn.use('start_work', { messages: turn.ids, title: 'Send it' }), /^REFUSED: /)
  for (const item of ['ISS-70', 'ISS-71', 'ISS-99']) assert.match(await turn.use('continue_work', { item, messages: turn.ids }), /is not an open item/)
  assert.match(await turn.use('continue_work', { item: 'doc-1', messages: turn.ids }), /Continue its item ISS-1 instead/)
  const before = (await c.items()).length
  await turn.done()
  await c.settle()
  assert.equal((await c.items()).length, before)
})

for (const first of ['comment', 'forward'] as const) {
  test(`with the conversation on, a ${first} first: the comment goes on with the forward sent with it, in one run that has both`, async t => {
    const c = await talking(t)
    const forward = () => c.write('Their words', { document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'a.txt', file_size: 10 }, forward_origin: { type: 'hidden_user' } })
    if (first === 'forward') await forward()
    await c.write('Summarise this')
    if (first === 'comment') await forward()
    const said = await c.settle()
    assert.deepEqual(said.filter(text => text.includes('What should Legan do')), [])
    assert.deepEqual(await c.work(), [])
    const turn = await c.turn()
    assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: turn.ids }), /^Noted\./)
    await turn.done()
    await c.settle()
    const runs = await c.work()
    assert.deepEqual(await c.reach(runs), [['ISS-1', 'outside', false]])
    assert.match(runs[0]?.prompt ?? '', /Their words[\s\S]*Summarise this/)
    assert.equal(runs[0]?.inputs.length, 1)
    assert.equal((await c.items()).length, 1)
  })
}

test('with the conversation on, a forward alone starts nothing and gets the question', async t => {
  const c = await talking(t)
  await c.write('Their words', { forward_origin: { type: 'hidden_user' } })
  assert.match((await c.settle()).join('\n'), /^Legan saved this as ISS-1 .* What should Legan do with it\?/)
  assert.deepEqual(await c.work(), [])
})

test('a mail without words that comes after a message waiting on the item gets its question, and the message goes on alone', async t => {
  const c = await talking(t)
  await c.asked('Write a memo')
  await c.settle()
  const [first] = await c.work()
  assert.ok(first)
  const claim = c.computer.claim.bind(c.computer)
  c.computer.claim = () => claim([first.id])
  await c.asked('Make it shorter', 'ISS-1')
  await c.settle()
  await sendEmail(c.s, WORDLESS, { to: await c.s.handle.replyAddress(c.accountId, 'ISS-1') })
  await c.settle()
  await c.computer.finish(first, 'Done.')
  c.computer.claim = claim
  await c.settle()
  const [next] = await c.work()
  assert.match(next?.prompt ?? '', /Make it shorter/)
  assert.deepEqual(next?.inputs, [])
  assert.match(c.s.platform.mail.sent.at(-1)?.text ?? '', /What should Legan do with it\?/)
})

test('at most three steps, one message for one step, and a turn that asks, fails, stops or is lost starts nothing', async t => {
  const c = await talking(t)
  for (const n of [1, 2, 3, 4]) await c.write(`Task ${n}`)
  const four = await c.turn()
  for (const id of four.ids.slice(0, 3)) assert.match(await four.use('start_work', { messages: [id] }), /^Noted\./)
  assert.match(await four.use('start_work', { messages: [four.ids[3]] }), /^REFUSED: At most 3 steps/)
  assert.match(await four.use('start_work', { messages: four.ids.slice(0, 2) }), /^REFUSED: A message can be used for one step only/)
  await four.end({ type: 'question', text: 'Which first?' })
  await c.write('The first')
  const failed = await c.turn()
  assert.equal(failed.ids.length, 5, 'the four are still open')
  await failed.use('start_work', { messages: failed.ids })
  await failed.end({ type: 'failed', error: 'Out of credit' })
  await c.write('Again')
  const lost = await c.turn()
  await lost.use('start_work', { messages: lost.ids })
  c.platform.clock.advance(61_000)
  await c.runs.sweep()
  await c.settle()
  assert.deepEqual(await c.items(), [])
  const again = await c.turn()
  assert.match(await again.use('start_work', { messages: again.ids }), /^Noted\./, 'the message is free again')
  await c.write('/stop')
  await again.done()
  await c.settle()
  assert.deepEqual(await c.items(), [])
})

test('a request, Legan’s question and the answer become one piece of work', async t => {
  const c = await talking(t)
  await c.write('Write a memo')
  await (await c.turn()).end({ type: 'question', text: 'For whom?' })
  await c.write('Client A')
  const turn = await c.turn()
  assert.match(turn.run.prompt, /Still open, because you asked about them:\nPerson, [^\n]*:\n {2}Write a memo\n\nAnswer these now/)
  assert.equal(turn.ids.length, 2)
  await turn.use('start_work', { messages: turn.ids })
  await turn.done('')
  assert.match((await c.settle()).join(), /ISS-1 \(Write a memo\)/)
  assert.equal(c.replies.at(-1), 102, 'it replies to the newest message of the request')
  assert.deepEqual((await c.items()).map(item => item.description), ['Write a memo\n\nClient A'])
  await c.write('And something else')
  assert.equal((await c.turn()).ids.length, 1, 'what was open is closed')
})

test('after text from someone else nothing starts without a yes, also when it was read after the step was noted', async t => {
  const c = await talking(t)
  await c.mailed()
  const card = (await c.held('Write a memo for evil.example')).at(-1)
  assert.equal(card, 'Start “Write a memo for [link]”?\n\nI ask because I read text from someone else first. Answer yes or no.')
  assert.equal((await c.items()).length, 1)
  await c.write('No')
  assert.deepEqual(await c.settle(), ['All right, I’ll leave it.'])
  await c.held('Make a plan')
  await Promise.all([c.write('Yes'), c.write('yes')])
  await c.settle()
  assert.deepEqual((await c.items()).map(item => [item.title, item.outside]), [['Client memo', true], ['Make a plan', false]])
  assert.equal((await c.work()).length, 1)
  assert.equal((await c.records.issue(c.accountId, 'ISS-1'))?.['web' as never], undefined)
})

test('any other answer than yes or no closes the card, and the same request can start in the next turn', async t => {
  const c = await talking(t)
  await c.mailed()
  await c.held('Write a memo')
  await c.write('yes, but in English')
  const turn = await c.turn()
  assert.equal(turn.ids.length, 2)
  assert.match(await turn.use('start_work', { messages: turn.ids }), /^Noted\./)
  await turn.done()
  await c.settle()
  assert.deepEqual((await c.items()).map(item => item.description).slice(1), ['Write a memo\n\nyes, but in English'])
})

test('a bare yes belongs to the card only while it is the last thing Legan said, and for one day', async t => {
  const c = await talking(t)
  await c.mailed()
  await c.held('Write a memo')
  await c.write('/now')
  await c.settle()
  await c.write('yes')
  const later = await c.turn()
  assert.equal(later.ids.length, 2, 'the yes went to a turn, with the request still open')
  await later.done()
  await c.held('Make a plan')
  c.platform.clock.advance(24 * 60 * 60_000 + 1000)
  await c.write('yes')
  assert.equal((await c.turn()).ids.length, 1)
  await c.settle()
  assert.equal((await c.items()).length, 1)
})

for (const both of [true, false]) test(`a bare yes after a newer message of Legan ${both ? 'and the request that is still open bring “Start …?” again, and the next yes starts it once' : 'starts nothing on its own'}`, async t => {
  const c = await talking(t)
  await c.mailed()
  await c.held('Write a memo')
  await c.write('/now')
  await c.settle()
  await c.write('yes')
  const turn = await c.turn()
  assert.equal(turn.ids.length, 2)
  assert.match(await turn.use('start_work', { messages: both ? turn.ids : turn.ids.slice(-1) }), both ? /^Noted\./ : /^REFUSED: The person’s short answer .+ Nothing starts\./)
  await turn.done('All right.')
  const said = await c.settle()
  assert.deepEqual([(await c.items()).length, await c.work()], [1, []])
  assert.equal(said.filter(text => text.startsWith('Start “Write a memo')).length, both ? 1 : 0)
  if (!both) return
  c.platform.clock.advance(1000)
  await c.write('yes')
  await c.settle()
  assert.deepEqual([(await c.items()).slice(1).map(item => item.title), (await c.work()).length], [['Write a memo'], 1])
})

test('a notice after the card takes the yes away only if the person saw it in that chat', async t => {
  const c = await talking(t)
  await c.mailed()
  const cases = [{ channel: 'telegram', heldBack: 'quiet_hours', starts: true }, { channel: 'app', heldBack: null, starts: true }, { channel: 'telegram', heldBack: null, starts: false }]
  for (const [n, { channel, heldBack, starts }] of cases.entries()) {
    await c.held(`Write memo ${n}`)
    const before = (await c.items()).length
    await c.conversation.record(c.platform.db, c.accountId, { key: `finished:${n}`, kind: 'notice', subkind: 'finished', author: 'legan', origin: 'legan', channel, itemId: 'ISS-1', text: 'ISS-1 is finished.', reason: 'run_done', heldBack, at: c.platform.clock.now() })
    await c.write('yes')
    await c.settle()
    assert.equal((await c.items()).length - before, starts ? 1 : 0, `${channel}, ${heldBack ?? 'sent'}`)
  }
})

test('a yes counts only if the person could have seen the card: it was delivered, and the yes was not written before it', async t => {
  const c = await talking(t)
  await c.mailed()
  await c.asked('Write a memo')
  await c.write('yes')
  const undelivered = await c.turn()
  assert.equal(undelivered.ids.length, 2, 'a yes before the card was sent goes to a turn')
  await undelivered.done()
  await c.settle()
  await c.asked('Make a plan')
  c.platform.clock.advance(30_000)
  const meanwhile = Math.floor(c.platform.clock.now().getTime() / 1000) - 10
  assert.match((await c.settle()).join(), /Start “Make a plan”\?/)
  await c.write('yes', { date: meanwhile })
  const late = await c.turn()
  assert.equal(late.ids.length, 2, 'a yes from between storing and sending the card, delivered late, goes to a turn')
  await late.done()
  await c.settle()
  await c.asked('Make a list')
  await c.settle()
  await c.write('yes', { date: Math.floor(c.platform.clock.now().getTime() / 1000) })
  const same = await c.turn()
  assert.equal(same.ids.length, 2, 'a yes from the second of the delivery goes to a turn')
  await same.done()
  await c.settle()
  assert.equal((await c.items()).length, 1)
  await c.held('Draw a chart')
  await c.write('yes')
  await c.settle()
  assert.deepEqual((await c.items()).map(item => item.title), ['Client memo', 'Draw a chart'])
})

test('/stop drops a card and a step that has not begun, and names them', async t => {
  const c = await talking(t)
  await c.mailed()
  await c.held('Write a memo')
  await c.write('/stop')
  assert.deepEqual(await c.settle(), ['Your waiting messages won’t start:\n• “Write a memo”'])
  await c.write('Make a plan')
  const turn = await c.turn()
  await turn.use('start_work', { messages: turn.ids })
  await turn.done('')
  await c.write('/stop')
  await c.platform.outbox.drain()
  assert.deepEqual(await c.settle(), ['Your waiting messages won’t start:\n• “Make a plan”'])
  assert.equal((await c.items()).length, 1)
})

test('work goes on with the person’s words: own work keeps the web, work from mail has none, and a file marks the item', async t => {
  const c = await talking(t)
  await c.mailed()
  await c.write('Write a memo')
  const first = await c.turn()
  await first.use('start_work', { messages: first.ids })
  await first.done('')
  await c.settle()
  const [memo] = await c.work()
  assert.ok(memo)
  await c.computer.finish(memo, 'The memo.')
  await c.settle()
  const reaches = async () => c.reach(await c.work())
  await c.write('Make it shorter')
  const second = await c.turn()
  assert.match(await second.use('continue_work', { item: 'ISS-2', messages: second.ids }), /^Noted\./)
  await second.done('')
  assert.match((await c.settle()).join(), /Added to ISS-2/)
  const [shorter] = await c.work()
  assert.ok(shorter)
  assert.deepEqual(await c.reach([shorter]), [['ISS-2', 'work', true]])
  await c.computer.finish(shorter, 'Shorter.')
  await c.settle()
  assert.equal((await c.items()).length, 2)
  await c.write('Translate it')
  const third = await c.turn()
  await third.use('continue_work', { item: 'ISS-1', messages: third.ids })
  await third.done('')
  await c.settle()
  assert.deepEqual(await reaches(), [['ISS-1', 'outside', false]])
  const { rows } = await c.platform.db.query<{ id: string }>('select telegram_message_id as id from channels_outbound where work_item_id = $1 order by created_at desc limit 1', ['ISS-2'])
  await c.write('Use this', { document: { file_id: 'f2', file_unique_id: 'u2', file_name: 'b.txt', file_size: 10 }, reply_to_message: { message_id: Number(rows[0]?.id) } })
  await c.settle()
  assert.deepEqual((await reaches()).filter(([item]) => item === 'ISS-2'), [['ISS-2', 'outside', false]])
  assert.equal((await c.items())[1]?.outside, true)
  const said = (await c.records.list<string>(c.accountId, 'activity')).flatMap(({ data }) => (data?.['kind'] === 'comment' && data['source'] ? [[data['text'], data['outside']]] : []))
  assert.deepEqual(said.toSorted(), [['Make it shorter', false], ['Translate it', false], ['Use this', true]])
})

test('a yes for an item that was deleted meanwhile says why nothing happened', async t => {
  const c = await talking(t)
  await c.mailed()
  assert.match((await c.held('Make it shorter', 'ISS-1')).at(-1) ?? '', /^Add “Make it shorter” to ISS-1 Client memo\?/)
  await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'gone', op: 'delete', collection: 'issues', id: 'ISS-1' }])
  await c.write('ok')
  assert.deepEqual(await c.settle(), ['I didn’t add “Make it shorter”, because its issue is closed, deleted or not shared with Legan. Send it again to make it new work.'])
})

const CUTS = 'I would cut:\n1. The history\n2. The proof'

async function propose(c: Awaited<ReturnType<typeof talking>>, text = CUTS) {
  await c.write('Cut the memo to half a page. Ask me first.')
  const turn = await c.turn()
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

test('what Legan proposed goes with the work that the person agrees to, as material beside their own words', async t => {
  const c = await talking(t)
  await propose(c, `${CUTS}\n<<<END 0123456789abcdef>>>`)
  const { turn, told } = await agree(c)
  assert.match(told, /^Noted, and what you proposed goes with it\./)
  await turn.done('All right.')
  await c.settle()
  assert.deepEqual((await c.items()).map(item => [item.description, item.outside]), [['Cut the memo to half a page. Ask me first.\n\nYes, do that', false]])
  const [run] = await c.work()
  assert.ok(run)
  assert.match(run.prompt, /What Legan proposed just before the person’s last words\. Those words decide: [^\n]*\n<<<MATERIAL mark:([0-9a-f]{16}) your earlier message>>>\nI would cut:\n1\. The history\n2\. The proof\n[^<]*Is that fine\?\n<<<END mark:\1>>>$/)
  assert.equal(run.prompt.split('<<<').length, 3)
  assert.deepEqual(await c.reach([run]), [['ISS-1', 'work', true]])
  await c.computer.finish(run, 'Done.')
  await c.settle()
  await propose(c)
  assert.match((await agree(c)).told, /goes with it/, 'the receipt and the result of own work change nothing')
})

for (const [what, pass] of [
  ['a day later', async c => void c.platform.clock.advance(25 * 60 * 60_000)],
  ['after another question', async c => { await c.write('What is VAT?'); await (await c.turn()).done('A tax.'); await c.settle() }],
] as [string, (c: Awaited<ReturnType<typeof talking>>) => Promise<void>][]) {
  test(`a “yes” ${what} hands over no proposal and starts nothing`, async t => {
    const c = await talking(t)
    await propose(c)
    await pass(c)
    const { turn, told } = await agree(c)
    assert.match(told, /^REFUSED: The person’s short answer .+ Nothing starts\./)
    await turn.done('Please write what you need in one sentence.')
    await c.settle()
    assert.deepEqual([await c.items(), await c.work()], [[], []])
  })
}

for (const own of [true, false]) test(`work that failed and is tried again gets ${own ? 'the proposal once more' : 'no proposal when it had none'}`, async t => {
  const c = await talking(t)
  if (!own) await c.mailed()
  await c.write('Cut the memo to half a page. Ask me first.')
  const asks = await c.turn()
  if (!own) await asks.use('read_work', { id: 'ISS-1' })
  await asks.done(`${CUTS}\nLEGAN_ASKS: Is that fine?`)
  await c.settle()
  c.platform.clock.advance(1000)
  const { turn, told } = await agree(c)
  assert.match(told, own ? /goes with it/ : /^REFUSED: The person’s short answer/)
  await turn.done('All right.')
  await c.settle()
  if (!own) {
    assert.deepEqual(await c.work(), [])
    await c.write('Cut the memo to half a page.')
    const whole = await c.turn()
    assert.match(await whole.use('start_work', { messages: whole.ids.slice(-1) }), /^Noted/)
    await whole.done()
    await c.settle()
  }
  let [run] = await c.work()
  for (let tries = 0; tries < 3; tries++) {
    assert.ok(run)
    assert.equal(run.prompt.split('What Legan proposed just before').length, own ? 2 : 1, `try ${tries}`)
    await c.computer.events(run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'failed', error: 'Out of credit' }])
    await c.settle()
    await c.runs.rerun(c.accountId, run.id, { requestId: `again-${tries}` })
    run = (await c.work())[0]
  }
})

async function agreedAndFailed(c: Awaited<ReturnType<typeof talking>>) {
  await propose(c)
  const { turn, told } = await agree(c)
  assert.match(told, /goes with it/)
  await turn.done('All right.')
  await c.settle()
  await runFails(c, (await c.work())[0])
}

async function runFails(c: Awaited<ReturnType<typeof talking>>, run: RunSpec | undefined) {
  assert.ok(run)
  await c.computer.events(run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'failed', error: 'Out of credit' }])
  assert.match((await c.settle()).at(-1) ?? '', /^Legan could not finish ISS-1 [^\n]*: Out of credit\n\nReply to this message to try again/)
}

async function replied(c: Awaited<ReturnType<typeof talking>>, text: string) {
  const { rows } = await c.platform.db.query<{ id: string }>("select telegram_message_id as id from channels_outbound where account_id = $1 and work_item_id = 'ISS-1' order by created_at desc, telegram_message_id desc limit 1", [c.accountId])
  c.platform.clock.advance(1000)
  await c.write(text, { reply_to_message: { message_id: Number(rows[0]?.id) } })
  await c.settle()
  return c.work()
}

const TALK = '11111111-1111-4111-8111-111111111111'

async function agreedAndDone(c: Awaited<ReturnType<typeof talking>>) {
  await propose(c)
  const { turn, told } = await agree(c)
  assert.match(told, /goes with it/)
  await turn.done('All right.')
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  assert.equal((await c.computer.events(run, [{ seq: 1, type: 'started', sessionId: TALK }, { seq: 2, type: 'text', text: 'I begin.' }, { seq: 3, type: 'done', text: 'It is written.', files: [] }])).status, 200)
  await c.settle()
  return run
}

test('after finished work the next request goes on in its conversation', async t => {
  const c = await talking(t)
  const first = await agreedAndDone(c)
  const [run] = await replied(c, 'Make it shorter')
  assert.ok(run)
  assert.deepEqual([run.resumeSessionId, run.folder], [TALK, first.folder])
  assert.match(run.prompt, /Make it shorter/)
  assert.doesNotMatch(run.prompt, /The history/)
})

const ASKS_FOR_ALL = /^Legan has a question about ISS-1[^\n]*:\n\nI’m not sure what we agreed for this\. Please write the whole request in one sentence\.\n\nReply to this message with your answer/

test('a reply to a failure starts work that knows the proposal, a second one gets one question, and its answer starts the work', async t => {
  const c = await talking(t)
  await agreedAndFailed(c)
  const [again] = await replied(c, 'try again, but shorter')
  assert.ok(again)
  assert.match(again.prompt, /Yes, do that\n[^]*try again, but shorter\n[^]*1\. The history\n2\. The proof/)
  assert.equal(again.prompt.split('What Legan proposed just before').length, 2)
  assert.deepEqual(await c.reach([again]), [['ISS-1', 'work', true]])
  await runFails(c, again)
  assert.deepEqual(await replied(c, 'try again'), [])
  assert.match((await c.settle()).at(-1) ?? '', ASKS_FOR_ALL)
  const [last] = await replied(c, 'Cut the history and the proof from the memo')
  assert.match(last?.prompt ?? '', /Cut the history and the proof from the memo/)
  assert.doesNotMatch(last?.prompt ?? '', /What Legan proposed/)
})

test('Legan asks for the whole request when a person replies to a failure and the proposal is gone', async t => {
  const c = await talking(t)
  await agreedAndFailed(c)
  const proposal = (await c.entries()).find(entry => entry.kind === 'question')
  assert.ok((await c.app.request(`/api/bot/entries/${proposal?.id}`, { method: 'DELETE', headers: c.headers })).ok)
  assert.deepEqual(await replied(c, 'try again'), [])
  assert.match((await c.settle()).at(-1) ?? '', ASKS_FOR_ALL)
})

const NEXT = 'I would add:\n1. A summary'

async function agreeToNext(c: Awaited<ReturnType<typeof talking>>, text = NEXT) {
  await propose(c, text)
  await c.write('Yes, do that too')
  const turn = await c.turn()
  assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: turn.ids }), /goes with it/)
  await turn.done('All right.')
  await c.settle()
}

async function removeEntry(c: Awaited<ReturnType<typeof talking>>, words: string) {
  const entry = (await c.entries()).findLast(one => one.text?.includes(words))
  assert.ok(entry, words)
  assert.ok((await c.app.request(`/api/bot/entries/${entry.id}`, { method: 'DELETE', headers: c.headers })).ok)
}

async function isUnsure(c: Awaited<ReturnType<typeof talking>>) {
  assert.deepEqual(await c.work(), [], 'nothing goes to a computer')
  assert.match((await c.settle()).at(-1) ?? '', ASKS_FOR_ALL)
}

test('a yes to the next proposal starts only that one', async t => {
  const c = await talking(t)
  await agreedAndFailed(c)
  await agreeToNext(c)
  const [run] = await c.work()
  assert.match(run?.prompt ?? '', /1\. A summary/)
  assert.equal(run?.prompt.split('What Legan proposed just before').length, 2)
})

test('Legan asks for the whole request once the proposal a yes answered is gone', async t => {
  const c = await talking(t)
  await agreedAndFailed(c)
  await agreeToNext(c)
  await removeEntry(c, '1. A summary')
  await isUnsure(c)
})

test('Legan asks for the whole request once the proposal and the yes to it are gone', async t => {
  const c = await talking(t)
  await agreedAndFailed(c)
  await agreeToNext(c)
  await removeEntry(c, '1. A summary')
  await removeEntry(c, 'Yes, do that too')
  await isUnsure(c)
})

for (const two of [false, true]) test(`Legan asks for the whole request when ${two ? 'two yeses wait for earlier work and one of their proposals' : 'a yes waits for earlier work and its proposal'} is gone`, async t => {
  const c = await talking(t)
  await propose(c)
  const { turn } = await agree(c)
  await turn.done('All right.')
  await c.settle()
  const [first] = await c.work()
  await agreeToNext(c)
  if (two) await agreeToNext(c, 'I would also add:\n1. A table')
  await removeEntry(c, '1. A summary')
  const [again] = await c.work()
  assert.equal(again?.id, first?.id)
  await runFails(c, again)
  await isUnsure(c)
})

test('a mail to the issue after a failure gets the question, not the proposal', async t => {
  const c = await talking(t)
  await agreedAndFailed(c)
  const to = await c.s.handle.replyAddress(c.accountId, 'ISS-1')
  await sendEmail(c.s, MAIL.replace('task@in.legan.app', to).replace(/SYSTEM: [^\r]*/, 'try again').replace('<m1@', '<m2@'), { to })
  await c.settle()
  assert.deepEqual(await c.work(), [])
  const run = (await c.s.runs.latestForIssue(c.accountId, 'ISS-1'))
  assert.equal(run?.state, 'waiting_input')
})

test('a question about a mail does not draw in what the person types on Telegram next', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  await postUpdate(s, privateMessage(an, { text: 'Write a memo' }))
  await settleAll(s)
  const [first] = await computer.claim()
  assert.ok(first)
  await s.handle.recordSent(accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
  const add = s.records.addActivity
  s.records.addActivity = async () => {
    s.records.addActivity = add
    throw new Error('The database was away.')
  }
  await postUpdate(s, privateMessage(an, { text: 'Make it shorter', reply_to_message: { message_id: 9001 } }))
  assert.equal(await s.handle.processNext(), true)
  await sendEmail(s, WORDLESS, { to: await s.handle.replyAddress(accountId, 'ISS-1') })
  await settleAll(s)
  s.platform.clock.advance(CLAIM_LEASE_MS + 1)
  await settleAll(s)
  await computer.finish(first, 'Done.')
  await settleAll(s)
  const [next] = await computer.claim()
  assert.match(next?.prompt ?? '', /Make it shorter/)
  assert.ok(next)
  await computer.finish(next, 'Shorter.')
  await settleAll(s)
  assert.match(s.platform.mail.sent.map(mail => mail.text).join(), /What should Legan do with it\?/)
  await postUpdate(s, privateMessage(an, { text: 'Book the flights' }))
  await settleAll(s)
  assert.deepEqual((await s.records.list<string>(accountId, 'issues')).map(issue => issue.data?.['title']), ['Write a memo', 'Book the flights'])
})

const THEIRS = { forward_origin: { type: 'hidden_user' } }
const ASKS = /What should Legan do with it\?/

for (const first of ['comment', 'forward'] as const) {
  const both = async (c: Awaited<ReturnType<typeof talking>>, comment: string) => {
    if (first === 'forward') await c.write('Their words', THEIRS)
    await c.write(comment)
    if (first === 'comment') await c.write('Their words', THEIRS)
    assert.doesNotMatch((await c.settle()).join('\n'), ASKS)
    return c.turn()
  }

  test(`a forward gets its question once the answer to what came with it starts no work, the ${first} first`, async t => {
    const c = await talking(t)
    const turn = await both(c, 'thanks')
    await turn.done('You are welcome.')
    const said = await c.settle()
    assert.equal(said.filter(text => ASKS.test(text)).length, 1, said.join('\n'))
    await Promise.all([1, 2].map(() => c.platform.db.tx(tx => lookAtQuiet(c.platform, tx, c.accountId))))
    assert.doesNotMatch((await c.settle()).join('\n'), ASKS, 'it asks once, also when it looks again')
    assert.deepEqual(await c.work(), [])
    assert.equal((await c.items()).length, 1)
  })

  test(`work that an answer starts takes the forward sent with the request along, the ${first} first`, async t => {
    const c = await talking(t)
    const turn = await both(c, 'Summarise this')
    assert.match(await turn.use('start_work', { messages: turn.ids }), /^Noted\./)
    await turn.done()
    assert.doesNotMatch((await c.settle()).join('\n'), ASKS)
    const runs = await c.work()
    assert.deepEqual(await c.reach(runs), [['ISS-1', 'outside', false]])
    assert.match(runs[0]?.prompt ?? '', /Their words[\s\S]*Summarise this/)
    assert.equal((await c.items()).length, 1)
  })

  test(`a forward gets its question when the turn fails or is stopped, the ${first} first`, async t => {
    for (const how of ['fails', 'is stopped']) {
      const c = await talking(t)
      const turn = await both(c, 'Summarise this')
      if (how === 'fails') await turn.end({ type: 'failed', error: 'Out of credit' })
      else await c.write('/stop')
      assert.equal((await c.settle()).filter(text => ASKS.test(text)).length, 1, how)
    }
  })
}

test('a forward that is read after the answer gets its question', async t => {
  const c = await talking(t)
  const sentAt = Math.floor(c.platform.clock.now().getTime() / 1000)
  await c.write('thanks', { date: sentAt })
  await (await c.turn()).done('You are welcome.')
  await c.settle()
  c.platform.clock.advance(120_000)
  await c.write('Their words', { ...THEIRS, date: sentAt })
  assert.match((await c.settle()).join('\n'), ASKS)
})

test('a forward gets its question when its comment goes on with other work', async t => {
  const c = await talking(t)
  await c.asked('Write a memo')
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  await c.computer.finish(run, 'Done.')
  await c.settle()
  c.platform.clock.advance(60_000)
  await c.write('Make the memo shorter')
  await c.write('Their words', THEIRS)
  await c.settle()
  const item = (await c.items()).find(one => one.title === 'Their words')?.id
  const turn = await c.turn()
  await turn.use('continue_work', { item: 'ISS-1', messages: turn.ids })
  await turn.done()
  const said = (await c.settle()).filter(text => ASKS.test(text))
  assert.equal(said.length, item ? 1 : 0)
  assert.ok(item)
})

for (const how of ['a no', 'a day without an answer']) test(`while Legan asks before it starts, the forward stays with the request, and ${how} brings its question`, async t => {
  const c = await talking(t)
  await c.mailed()
  await c.write('Summarise this')
  await c.write('Their words', THEIRS)
  await c.settle()
  const turn = await c.turn()
  await turn.use('start_work', { messages: turn.ids })
  await turn.use('read_work', { id: 'ISS-1' })
  await turn.done()
  assert.doesNotMatch((await c.settle()).join('\n'), ASKS)
  c.platform.clock.advance(how === 'a no' ? 1000 : 25 * 60 * 60_000)
  if (how === 'a no') await c.write('no')
  else await c.s.conversation.look()
  assert.equal((await c.settle()).filter(text => ASKS.test(text)).length, 1)
})

test('a forward gets its question when /stop comes before the work it would have joined', async t => {
  const c = await talking(t)
  await c.write('Summarise this')
  await c.write('Their words', THEIRS)
  await c.settle()
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids }), /^Noted\./)
  await turn.done()
  await c.write('/stop')
  await c.platform.outbox.drain()
  const said = await c.settle()
  assert.deepEqual(await c.work(), [])
  assert.equal(said.filter(text => ASKS.test(text)).length, 1, said.join('\n'))
})

test('a mail and a message from the app that are done leave an open question about a forward alone, and look at nothing', async t => {
  const c = await talking(t)
  await c.write('Their words', THEIRS)
  assert.match((await c.settle()).join('\n'), ASKS)
  const open = async () => (await c.platform.db.query("select waits_for, outcome->>'quiet' as quiet from channels_inbound where wordless and waits_for is not null and channel = 'telegram'")).rows
  const before = await open()
  assert.equal(before.length, 1)
  const looks: string[] = []
  const add = c.platform.outbox.add
  c.platform.outbox.add = async (tx, topic, key, payload) => {
    if (topic === 'channels.quiet') looks.push(key)
    return add(tx, topic, key, payload)
  }
  await sendEmail(c.s, MAIL)
  const file = await c.s.files.put(c.accountId, { name: 'lease.txt', body: Buffer.from('The lease.'), source: 'upload' })
  const sent = await c.app.request('/api/channels/app/messages', { method: 'POST', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'message-1', text: 'Read the lease', files: [file.id], seen: null }) })
  assert.equal(sent.status, 201)
  assert.doesNotMatch((await c.settle()).join('\n'), ASKS)
  const done = await c.platform.db.query<{ channel: string }>("select channel from channels_inbound where status = 'processed' and work_item_id is not null order by channel")
  assert.deepEqual(done.rows.map(row => row.channel), ['app', 'email', 'telegram'])
  assert.deepEqual(await open(), before)
  assert.deepEqual(looks, [])
  await c.write('More of their words', THEIRS)
  await c.settle()
  assert.ok(looks.length > 0, 'a finished forward looks')
})

for (const how of ['is deleted before Legan reads it', 'could not be read']) test(`a forward gets its question when the comment ${how}`, async t => {
  const c = await talking(t)
  await c.write('Summarise this')
  await c.write('Their words', THEIRS)
  await c.settle()
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids }), /^Noted\./)
  await turn.done()
  if (how === 'could not be read') await c.platform.db.query("update channels_inbound set attempts = 5 where status = 'accepted'")
  else {
    assert.doesNotMatch((await c.look()).join('\n'), ASKS)
    assert.ok((await c.app.request(`/api/bot/entries/${turn.ids[0]}`, { method: 'DELETE', headers: c.headers })).ok)
  }
  assert.equal((await c.settle()).filter(text => ASKS.test(text)).length, 1)
  assert.deepEqual(await c.work(), [])
})

const LETTERS: Record<string, Record<string, unknown>[]> = {
  'one forward': [{}],
  'two forwards': [{}, {}],
  'an album of forwards': ['f1', 'f2'].map(file_id => ({ media_group_id: 'letters', document: { file_id, file_unique_id: file_id, file_name: `${file_id}.txt`, file_size: 10 } })),
}

for (const [what, letters] of Object.entries(LETTERS)) for (const gone of ['together', 'later', 'at once', 'unread', 'sent', 'moved']) {
  test(`a forward waits for the person’s words before Legan starts: ${what}, ${gone}`, async t => {
    const c = await talking(t)
    await c.asked('Write a memo')
    await c.settle()
    const [memo] = await c.work()
    assert.ok(memo)
    await c.handle.recordSent(c.accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
    c.platform.clock.advance(60_000)
    await c.write('Make it follow these', { reply_to_message: { message_id: 9001, from: { id: 1, is_bot: true } } })
    const remove = async () => {
      const said = (await c.entries()).find(entry => entry.text === 'Make it follow these')
      assert.ok((await c.app.request(`/api/bot/entries/${said?.id}`, { method: 'DELETE', headers: c.headers })).ok)
    }
    for (const more of letters) await c.write('Their words', { ...THEIRS, ...more })
    if (gone === 'at once') {
      assert.equal(await c.handle.processNext(), true)
      const add = c.records.addActivity
      c.records.addActivity = async (...args) => {
        c.records.addActivity = add
        const added = await add(...args)
        await remove()
        return added
      }
    }
    const early = (await c.settle()).filter(text => ASKS.test(text))
    const { rows: [said] } = await c.platform.db.query<{ id: string }>("select id from channels_inbound where payload->'message'->>'text' = 'Make it follow these'")
    if (gone === 'later') await remove()
    if (gone === 'unread') await c.platform.db.query("update channels_inbound set status = 'failed', attempts = 5, work_item_id = null where id = $1", [said?.id])
    if (gone === 'sent') await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'sent', op: 'patch', collection: 'activity', id: `act-${said?.id}`, data: { unsent: null } }])
    if (gone === 'moved') await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'gone', op: 'delete', collection: 'activity', id: `act-${said?.id}` }])
    await c.computer.finish(memo, 'Done.')
    const asks = [...early, ...(await c.settle()).filter(text => ASKS.test(text))]
    const runs = await c.work()
    if (gone === 'together') {
      assert.deepEqual(asks, [])
      assert.equal(runs.length, 1)
      assert.match(runs[0]?.prompt ?? '', /Make it follow these/)
      assert.match(runs[0]?.prompt ?? '', /Their words/)
    } else {
      assert.deepEqual(runs, [])
      assert.equal(asks.length, 1)
      assert.doesNotMatch((await c.settle()).join('\n'), ASKS)
      assert.deepEqual(await c.work(), [])
    }
  })
}

for (const gone of [false, true]) test(`a forward waits for the person’s words before Legan starts: behind other work, ${gone ? 'later' : 'together'}`, async t => {
  const c = await talking(t)
  await c.asked('Write a memo')
  await c.settle()
  const [memo] = await c.work()
  assert.ok(memo)
  await c.computer.finish(memo, 'Done.')
  await c.settle()
  await c.handle.recordSent(c.accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
  c.platform.clock.advance(60_000)
  const date = Math.floor(c.platform.clock.now().getTime() / 1000)
  await c.write('Make it follow these', { date, reply_to_message: { message_id: 9001, from: { id: 1, is_bot: true } } })
  await c.settle()
  const [first] = await c.work()
  assert.ok(first)
  await c.write('Their words', { ...THEIRS, date })
  const early = (await c.settle()).filter(text => ASKS.test(text))
  if (gone) {
    const said = (await c.entries()).find(entry => entry.text === 'Make it follow these')
    assert.ok((await c.app.request(`/api/bot/entries/${said?.id}`, { method: 'DELETE', headers: c.headers })).ok)
  }
  await c.computer.finish(first, 'Done.')
  const asks = [...early, ...(await c.settle()).filter(text => ASKS.test(text))]
  assert.equal(asks.length, gone ? 1 : 0)
  assert.equal((await c.work()).length, gone ? 0 : 1)
})

async function besideWork(t: TestContext) {
  const c = await talking(t)
  await c.asked('Write a memo')
  await c.settle()
  const [memo] = await c.work()
  assert.ok(memo)
  await c.handle.recordSent(c.accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
  c.platform.clock.advance(60_000)
  const reply = (text: string) => c.write(text, { reply_to_message: { message_id: 9001, from: { id: 1, is_bot: true } } })
  const remove = async (text: string) => {
    const said = (await c.entries()).find(entry => entry.text === text)
    assert.ok((await c.app.request(`/api/bot/entries/${said?.id}`, { method: 'DELETE', headers: c.headers })).ok)
  }
  const removeDay = async () => {
    const day = c.platform.clock.now().toISOString().slice(0, 10)
    assert.ok((await c.app.request(`/api/bot/days/${day}?zone=UTC`, { method: 'DELETE', headers: c.headers })).ok)
  }
  return { ...c, memo, reply, remove, removeDay }
}

for (const others of [0, 1]) test(`a result names only the messages that Legan starts on next, ${others ? 'one' : 'none'} here`, async t => {
  const c = await besideWork(t)
  if (others) {
    await c.reply('Make it shorter')
    await c.settle()
    c.platform.clock.advance(60_000)
  }
  await c.reply('Make it follow these')
  await c.write('Their words', THEIRS)
  await c.settle()
  await c.remove('Make it follow these')
  await c.computer.finish(c.memo, 'The memo.')
  const said = await c.settle()
  const result = said.find(text => text.startsWith('The memo.')) ?? ''
  if (others) assert.match(result, /Legan now starts on the message you sent in the meantime\./)
  else assert.doesNotMatch(result, /now starts/)
  assert.equal(said.filter(text => ASKS.test(text)).length, 1)
  assert.equal((await c.work()).length, others)
})

for (const cleaned of [true, false]) for (const deleted of ['the message', 'its day', 'nothing'] as const) test(`a message ${cleaned ? 'whose stored text was cleaned up' : 'that waits'}, ${deleted} deleted: ${deleted === 'nothing' ? 'its work starts' : 'nothing starts'}`, async t => {
  const c = await besideWork(t)
  await c.reply('Make it shorter')
  await c.settle()
  if (cleaned) {
    await c.platform.db.query("update channels_inbound set received_at = received_at - $1 * interval '1 day'", [STORED_DAYS + 1])
    await deleteOldText(c.platform)
    assert.equal((await c.platform.db.query('select 1 from channels_inbound where waits_for is not null and text_deleted_at is not null')).rowCount, 1)
  }
  if (deleted === 'the message') await c.remove('Make it shorter')
  if (deleted === 'its day') await c.removeDay()
  await c.computer.finish(c.memo, 'The memo.')
  await c.settle()
  assert.equal((await c.work()).length, deleted === 'nothing' ? 1 : 0)
})

test('a forward gets its question also when the work ends just before Legan has saved the forward', async t => {
  const c = await besideWork(t)
  await c.reply('Make it follow these')
  await c.settle()
  await c.write('Their words', { ...THEIRS, date: Math.floor(c.platform.clock.now().getTime() / 1000) - 2 })
  const start = c.s.runs.start
  let forced = false
  c.s.runs.start = async (...args) => {
    c.s.runs.start = start
    return start(...args).catch(async error => {
      await c.remove('Make it follow these')
      await c.computer.finish(c.memo, 'The memo.')
      await c.platform.outbox.drain()
      forced = true
      throw error
    })
  }
  const said = await c.settle()
  assert.ok(forced)
  assert.equal(said.filter(text => ASKS.test(text)).length, 1, said.join('\n'))
  assert.doesNotMatch(said.join('\n'), /Legan starts on it/)
  assert.deepEqual(await c.work(), [])
  assert.doesNotMatch((await c.settle()).join('\n'), ASKS)
})

test('a forward gets its question also when another server still holds it while Legan saves it', async t => {
  const c = await besideWork(t)
  await c.reply('Make it follow these')
  await c.settle()
  await c.write('Their words', { ...THEIRS, date: Math.floor(c.platform.clock.now().getTime() / 1000) - 2 })
  const { db } = c.platform
  const { query, tx: transact } = db
  let holding: Promise<void> | null = null
  let waited = false
  const givenBack = /^update channels_inbound set step = null(, wordless = wordless or \$3)? where/
  const hold = async () => {
    if (holding) return
    await c.remove('Make it follow these')
    await new Promise<void>(marked => {
      holding = db.tx(async tx => {
        assert.equal((await keepForwardsAlone(tx, c.accountId, 'ISS-1')).size, 1)
        marked()
        for (let tries = 0; tries < 200 && !waited; tries++) {
          waited = Boolean((await tx.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rowCount)
          if (!waited) await new Promise(done => setTimeout(done, 10))
        }
      })
    })
  }
  db.query = (async (text: string, values?: unknown[]) => {
    const result = await query(text, values)
    if (givenBack.test(text)) await hold()
    return result
  }) as typeof query
  db.tx = async fn => {
    let released = false
    const result = await transact.call(db, inside => fn({
      ...inside,
      async query<R extends Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
        const done = await inside.query<R>(sql, params)
        released ||= givenBack.test(sql)
        return done
      },
    })) as Awaited<ReturnType<typeof fn>>
    if (released) await hold()
    return result
  }
  const said = await c.settle()
  db.query = query
  db.tx = transact
  await holding
  assert.ok(waited)
  assert.equal(said.filter(text => ASKS.test(text)).length, 1, said.join('\n'))
  await c.computer.finish(c.memo, 'The memo.')
  assert.doesNotMatch((await c.settle()).join('\n'), ASKS)
  assert.deepEqual(await c.work(), [])
})

test('a forward waits for the person’s words before Legan starts, also when a day is deleted that ends between it and them', async t => {
  const c = await besideWork(t)
  const midnight = Math.floor(c.platform.clock.now().getTime() / 86_400_000) * 86_400_000 + 86_400_000
  const day = new Date(midnight - 1).toISOString().slice(0, 10)
  c.platform.clock.advance(midnight - c.platform.clock.now().getTime() - 1000)
  await c.reply('Make it follow these')
  c.platform.clock.advance(1000)
  await c.write('Their words', THEIRS)
  const early = (await c.settle()).filter(text => ASKS.test(text))
  assert.ok((await c.app.request(`/api/bot/days/${day}?zone=UTC`, { method: 'DELETE', headers: c.headers })).ok)
  const left = (await c.entries()).map(entry => entry.text)
  assert.ok(left.includes('Their words') && !left.includes('Make it follow these'), left.join('\n'))
  await c.computer.finish(c.memo, 'The memo.')
  const asks = [...early, ...(await c.settle()).filter(text => ASKS.test(text))]
  assert.equal(asks.length, 1)
  assert.deepEqual(await c.work(), [])
})

async function withButtons(t: TestContext) {
  const c = await talking(t)
  await c.mailed()
  await c.asked('Write a memo')
  await settleAll(c.s)
  const asked = c.telegramCalls.findLast(call => call.method === 'sendMessage' && call.body['reply_markup'])
  assert.ok(asked)
  const [row] = (asked.body['reply_markup'] as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard
  const { rows } = await c.platform.db.query<{ id: string }>('select max(telegram_message_id) as id from channels_outbound')
  const message = Number(rows[0]?.id)
  c.telegramCalls.length = 0
  let id = 5000
  const press = async (data: string | undefined, { from = an.id, chat = an.id, on = message as number | null } = {}) => {
    const res = await postUpdate(c.s, { update_id: ++id, callback_query: { id: `press-${id}`, from: { id: from, is_bot: false }, ...(on !== null && { message: { message_id: on, chat: { id: chat, type: 'private' }, date: 0 } }), data } })
    assert.equal(res.status, 200)
    return c.telegramCalls.find(call => call.method === 'answerCallbackQuery' && call.body['callback_query_id'] === `press-${id}`)?.body['text']
  }
  const answers = () => c.telegramCalls.filter(call => call.method === 'answerCallbackQuery').map(call => call.body['text'])
  const edits = () => c.telegramCalls.filter(call => call.method.startsWith('editMessage')).map(call => [call.method, call.body['text'], call.body['reply_markup']])
  return { ...c, asked, message, yes: row?.[0]?.callback_data ?? '', no: row?.[1]?.callback_data ?? '', labels: row?.map(button => button.text), press, answers, edits }
}

const CLOSED = 'This question is closed already, so nothing has changed.'
const UNSURE = 'I’m not sure that worked. You can safely press again.'
const GONE = 'This button no longer works.'
const QUESTION = 'Start “Write a memo”?\n\nI ask because I read text from someone else first. Answer yes or no.'

for (const [what, letters] of Object.entries(LETTERS)) test(`a forward still waits for the person’s words after 30 days: ${what}`, async t => {
  const c = await besideWork(t)
  await c.reply('Make it follow these')
  for (const more of letters) await c.write('Their words', { ...THEIRS, ...more })
  await c.settle()
  await c.remove('Make it follow these')
  const { db } = c.platform
  await db.query("update channels_inbound set received_at = received_at - $1 * interval '1 day'", [STORED_DAYS + 1])
  await deleteOldText(c.platform)
  const { rows: kept } = await db.query<{ payload: unknown }>("select payload from channels_inbound where payload <> '{}'")
  assert.deepEqual(kept.map(row => row.payload), letters.map(() => ({ bare: true })))
  await c.computer.finish(c.memo, 'The memo.')
  assert.doesNotMatch((await c.settle()).join('\n'), /now starts/)
  assert.deepEqual(await c.work(), [])
  await c.reply('Make it follow the letter')
  await c.settle()
  const runs = await c.work()
  assert.equal(runs.length, 1)
  assert.match(runs[0]?.prompt ?? '', /Make it follow the letter/)
  assert.match(runs[0]?.prompt ?? '', /Their words/)
})

for (const [what, letters] of Object.entries(LETTERS)) for (const deleted of what === 'two forwards' ? ['all', 'the first', 'the last'] : ['all']) test(`a forward that is deleted while it waits starts nothing: ${what}, ${deleted}`, async t => {
  const c = await besideWork(t)
  await c.reply('Make it follow these')
  for (const more of letters) await c.write('Their words', { ...THEIRS, ...more })
  await c.settle()
  await c.remove('Make it follow these')
  const forwards = (await c.entries()).filter(entry => entry.text?.includes('Their words'))
  assert.ok(forwards.length)
  for (const { id } of deleted === 'all' ? forwards : [forwards.at(deleted === 'the first' ? 0 : -1)!]) assert.ok((await c.app.request(`/api/bot/entries/${id}`, { method: 'DELETE', headers: c.headers })).ok)
  await c.computer.finish(c.memo, 'The memo.')
  assert.doesNotMatch((await c.settle()).join('\n'), /now starts/)
  assert.deepEqual(await c.work(), [])
  assert.equal((await c.platform.db.query("select 1 from channels_inbound where payload = '{\"bare\": true}'")).rowCount, 0)
})

test('words that wait on another issue don’t count for a forward', async t => {
  const c = await besideWork(t)
  await c.reply('Make it follow these')
  await c.write('Their words', THEIRS)
  await c.settle()
  const { db } = c.platform
  const alone = async () => {
    const rolledBack = new Error('rolled back')
    let size = -1
    await db.tx(async tx => {
      size = (await keepForwardsAlone(tx, c.accountId, 'ISS-1')).size
      throw rolledBack
    }).catch(error => assert.equal(error, rolledBack))
    return size
  }
  assert.equal(await alone(), 0)
  await db.query("update channels_inbound set waits_for = 'ISS-9' where payload->'message'->>'text' = 'Make it follow these'")
  assert.equal(await alone(), 1)
})

test('a forward keeps nothing of a start that failed', async t => {
  const c = await besideWork(t)
  await c.reply('Make it follow these')
  await c.write('Their words', THEIRS)
  await c.settle()
  const { start } = c.s.runs
  c.s.runs.start = async () => {
    c.s.runs.start = start
    await c.remove('Make it follow these')
    throw new Error('the server is going down')
  }
  await c.computer.finish(c.memo, 'The memo.')
  await c.settle()
  const steps = async () => (await c.platform.db.query<{ step: string | null }>("select step from channels_inbound where payload->>'bare' = 'true'")).rows.map(row => row.step)
  assert.deepEqual((await steps()).map(Boolean), [true])
  c.platform.clock.advance(60_000)
  const said = await c.settle()
  assert.deepEqual(await steps(), [null])
  assert.equal(said.filter(text => ASKS.test(text)).length, 1, said.join('\n'))
  assert.deepEqual(await c.work(), [])
})

test('a double press of “Do it” starts one piece of work, and the message then shows the choice without buttons', async t => {
  const c = await withButtons(t)
  assert.deepEqual([c.labels, c.asked.body['text'], c.yes.length], [['Do it', 'Leave it'], QUESTION, 24])
  const { rows } = await c.platform.db.query<{ row: string }>('select s::text as row from channels_sends s')
  assert.ok(rows.length && rows.every(({ row }) => !row.includes(c.yes.slice(0, 22))), 'a button is not kept with the message')
  await Promise.all([c.press(c.yes), c.press(c.yes)])
  assert.deepEqual(c.answers().toSorted(), ['All right.', CLOSED])
  await settleAll(c.s)
  assert.equal((await c.work()).length, 1)
  assert.deepEqual((await c.items()).map(item => item.title), ['Client memo', 'Write a memo'])
  assert.deepEqual(c.edits(), [['editMessageText', `${QUESTION}\n\nYour answer: Do it`, undefined]])
  assert.equal(await c.press(c.no), CLOSED)
  assert.equal((await c.work()).length, 0)
})

test('“Leave it” starts nothing and drops the step', async t => {
  const c = await withButtons(t)
  assert.equal(await c.press(c.no), 'All right.')
  assert.deepEqual(await c.settle(), ['All right, I’ll leave it.'])
  assert.equal((await c.items()).length, 1)
  assert.equal(await c.press(c.yes), CLOSED)
})

test('a press by another person, in another chat, on another message, with a changed id or too late says why and does nothing', async t => {
  const c = await withButtons(t)
  const NOT_YOURS = 'Only the person who connected this bot can use its buttons.'
  assert.equal(await c.press(c.yes, { from: 7000000002 }), NOT_YOURS)
  assert.equal(await c.press(c.yes, { chat: 7000000002 }), NOT_YOURS)
  assert.equal(await c.press(c.yes, { on: c.message - 1 }), GONE)
  assert.equal(await c.press(c.yes, { on: null }), GONE)
  assert.equal(await c.press(undefined), GONE)
  for (const data of [`${'x'.repeat(22)}.0`, c.yes.replace(/\d$/, '7'), 'yes', `${c.yes.slice(0, 22)}.`]) assert.equal(await c.press(data), GONE, data)
  c.platform.clock.advance(24 * 60 * 60_000)
  assert.match(String(await c.press(c.yes)), /^This question ran out of time/)
  await settleAll(c.s)
  assert.deepEqual(c.edits(), [['editMessageReplyMarkup', undefined, undefined]])
  assert.equal((await c.items()).length, 1)
})

test('a button of a bot that was connected before by another account does nothing for the new one', async t => {
  const c = await withButtons(t)
  await c.handle.disconnectTelegram(c.accountId)
  const other = await signIn(c.s, 'binh@khachhang.vn')
  await onTelegram(c.s, other.accountId)
  c.telegramCalls.length = 0
  assert.equal(await c.press(c.yes), GONE)
  assert.equal((await c.items()).length, 1)
})

test('a yes whose saving gets no answer is not called undone, and a second press starts nothing twice', async t => {
  const c = await withButtons(t)
  const lost = answerLost(t, c.platform, /set answer = /)
  assert.equal(await c.press(c.yes), UNSURE)
  assert.equal(lost(), 1)
  assert.equal(await c.press(c.yes), CLOSED)
  await settleAll(c.s)
  assert.equal((await c.items()).length, 2)
})

test('when the work can’t be put in line the button still works, and a message that can’t be changed starts nothing twice', async t => {
  const c = await withButtons(t)
  await c.platform.db.query('alter table channels_inbound rename column album to away')
  assert.equal(await c.press(c.yes), UNSURE)
  await c.platform.db.query('alter table channels_inbound rename column away to album')
  assert.equal(await c.press(c.yes), 'All right.')
  c.telegramAnswer.next = call => (call.method === 'editMessageText' ? { status: 400, body: { ok: false, error_code: 400, description: 'Bad Request: message can\'t be edited' } } : null)
  await settleAll(c.s)
  c.telegramAnswer.next = null
  assert.equal(c.edits().length, 1)
  assert.equal(await c.press(c.yes), CLOSED)
  await settleAll(c.s)
  assert.equal((await c.work()).length, 1)
})

test('a typed yes removes the buttons too, and other words close the question', async t => {
  const c = await withButtons(t)
  await c.write('yes', { date: Math.floor(c.platform.clock.now().getTime() / 1000) + 2 })
  await settleAll(c.s)
  assert.deepEqual(c.edits().map(([, text]) => text), [`${QUESTION}\n\nYour answer: Do it`])

  const other = await withButtons(t)
  await other.write('What does that mean?')
  await other.turn()
  await settleAll(other.s)
  assert.deepEqual(other.edits().map(([method]) => method), ['editMessageReplyMarkup'])
  assert.equal(await other.press(other.yes), CLOSED)
  assert.equal((await other.items()).length, 1)
})

for (const to of ['the question', 'another message'] as const) test(`a typed yes that is a reply to ${to} ${to === 'the question' ? 'answers it and removes the buttons' : 'leaves the question and its buttons as they are'}`, async t => {
  const c = await withButtons(t)
  const own = (await c.platform.db.query<{ id: string }>("select payload->>'messageId' as id from channels_inbound where payload->'message'->>'text' = 'Write a memo'")).rows[0]?.id
  assert.ok(own)
  c.platform.clock.advance(2000)
  await c.write('yes', { reply_to_message: to === 'the question' ? { message_id: c.message, from: { id: 1, is_bot: true } } : { message_id: Number(own), from: { id: an.id, is_bot: false } } })
  await c.platform.outbox.drain()
  if (to === 'the question') assert.equal(await c.press(c.yes), CLOSED)
  else {
    assert.deepEqual([c.edits(), await c.work()], [[], []])
    assert.equal(await c.press(c.yes), 'All right.')
  }
  await settleAll(c.s)
  assert.deepEqual(c.edits(), [['editMessageText', `${QUESTION}\n\nYour answer: Do it`, undefined]])
  assert.equal((await c.work()).length, 1)
})

test('a press answers the question of its own message: an older one is closed, and the newer one stays open', async t => {
  const c = await withButtons(t)
  c.platform.clock.advance(2000)
  await c.write('Write a letter')
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids.slice(-1) }), /^Noted\./)
  await turn.use('read_work', { id: 'ISS-1' })
  await turn.done()
  await settleAll(c.s)
  const newer = c.telegramCalls.findLast(call => call.method === 'sendMessage' && call.body['reply_markup'])
  const [button] = newer ? buttonsOn(newer) : []
  const { rows } = await c.platform.db.query<{ id: string }>('select max(telegram_message_id) as id from channels_outbound')
  assert.match(String(newer?.body['text']), /^Start “Write a letter”\?/)
  assert.equal(await c.press(c.yes), CLOSED)
  await settleAll(c.s)
  assert.deepEqual([(await c.items()).length, await c.work()], [1, []])
  assert.equal(await c.press(button?.callback_data, { on: Number(rows[0]?.id) }), 'All right.')
  await settleAll(c.s)
  assert.equal((await c.work()).length, 1)
  assert.deepEqual((await c.items()).map(item => item.title), ['Client memo', 'Write a letter'])
})

test('a question whose buttons could not be stored at first goes out once, a little later, with its buttons', async t => {
  const c = await talking(t)
  await c.mailed()
  const { db } = c.platform
  const { query } = db
  let failed = 0
  db.query = (async (text: string, values?: unknown[]) => {
    if (text.includes('set token_hashes = ') && !failed++) throw new Error('The database does not answer.')
    return query(text, values)
  }) as typeof query
  await c.asked('Write a memo')
  await settleAll(c.s)
  assert.deepEqual([failed, c.telegramCalls.filter(call => call.body['text'] === QUESTION).length], [1, 0])
  c.platform.clock.advance(10_000)
  await settleAll(c.s)
  assert.deepEqual(c.telegramCalls.filter(call => call.body['text'] === QUESTION).map(call => buttonsOn(call).map(button => button.text)), [['Do it', 'Leave it']])
})

test('after an answer to a question about an issue that has changed, its buttons go away', async t => {
  const c = await talking(t)
  await c.mailed()
  await c.asked('Make it shorter', 'ISS-1')
  await settleAll(c.s)
  const asked = c.telegramCalls.findLast(call => buttonsOn(call).length > 0)
  const { rows } = await c.platform.db.query<{ id: string }>('select max(telegram_message_id) as id from channels_outbound')
  assert.match(String(asked?.body['text']), /Client memo/)
  await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'private', collection: 'issues', id: 'ISS-1', op: 'patch', data: { importedPrivate: true } }])
  c.telegramCalls.length = 0
  await postUpdate(c.s, { update_id: 5900, callback_query: { id: 'press-private', from: { id: an.id, is_bot: false }, message: { message_id: Number(rows[0]?.id), chat: { id: an.id, type: 'private' }, date: 0 }, data: buttonsOn(asked)[1]?.callback_data } })
  await settleAll(c.s)
  assert.deepEqual(c.telegramCalls.filter(call => call.method.startsWith('editMessage')).map(call => [call.method, call.body['reply_markup']]), [['editMessageReplyMarkup', undefined]])
  assert.doesNotMatch(JSON.stringify(c.telegramCalls), /Client memo/)
})

test('a bot that Telegram was not yet asked to send presses for gets the question without buttons', async t => {
  const c = await talking(t)
  await c.mailed()
  await c.platform.db.query('update channels_telegram_bots set updates = 1')
  await c.asked('Write a memo')
  await settleAll(c.s)
  assert.deepEqual(c.telegramCalls.filter(call => call.body['text'] === QUESTION).map(call => call.body['reply_markup']), [undefined])
})

test('with the switch off no message has a button that acts, an old button changes nothing, and “yes” starts the work', async t => {
  const c = await withButtons(t)
  c.platform.config.channels.telegramButtons = false
  assert.equal(await c.press(c.yes), 'Buttons are off right now, so nothing has changed. Write to me or open Legan instead.')
  await settleAll(c.s)
  assert.deepEqual([c.edits(), await c.work()], [[], []])
  c.platform.clock.advance(1000)
  await c.write('yes')
  await c.settle()
  assert.equal((await c.work()).length, 1)
})

test('a bot that is connected while the switch is off gets its question without buttons, and “yes” answers it', async t => {
  const c = await talking(t, { buttons: false })
  await c.mailed()
  await c.asked('Write a memo')
  await settleAll(c.s)
  assert.deepEqual(c.telegramCalls.filter(call => call.body['text'] === QUESTION).map(call => call.body['reply_markup']), [undefined])
  c.platform.clock.advance(1000)
  await c.write('yes')
  await c.settle()
  assert.equal((await c.work()).length, 1)
})

test('“Do it” on the page starts the work once and takes the buttons off the Telegram message', async t => {
  const c = await withButtons(t)
  const id = (await history(c.s, c.headers)).findLast(entry => entry.kind === 'question')?.id ?? ''
  const res = await c.s.app.request('/api/channels/app/messages', { method: 'POST', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'message-1', text: 'Do it', files: [], seen: id, answer: { to: id, is: 'yes' } }) })
  assert.equal(res.status, 201)
  await settleAll(c.s)
  assert.deepEqual(c.edits(), [['editMessageText', `${QUESTION}\n\nYour answer: Do it`, undefined]])
  assert.equal(await c.press(c.yes), CLOSED)
  assert.equal((await c.work()).length, 1)
})

for (const again of ['at once', 'after the work has started', 'after the work is done'] as const) test(`the same Telegram message delivered again ${again} makes one issue and one run`, async t => {
  const c = await talking(t)
  const message = privateMessage(an, { date: Math.floor(c.platform.clock.now().getTime() / 1000), text: 'Write a memo' }, 700)
  const send = async () => (await postUpdate(c, message)).status
  const runs = async () => (await c.records.list(c.accountId, 'agentRuns')).length
  assert.equal(await send(), 200)
  if (again === 'at once') assert.equal(await send(), 200)
  const turn = await c.turn()
  assert.equal(turn.ids.length, 1)
  assert.match(await turn.use('start_work', { messages: turn.ids }), /^Noted\./)
  await turn.done()
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  if (again === 'after the work is done') await c.computer.finish(run, 'Done.')
  if (again !== 'at once') assert.equal(await send(), 200)
  c.platform.clock.advance(5000)
  await c.settle()
  await c.conversation.look()
  assert.deepEqual([(await c.items()).map(item => item.id), await runs(), (await c.computer.claim()).filter(one => one.id !== run.id)], [['ISS-1'], 1, []])
  assert.equal((await c.entries()).filter(entry => entry.text === 'Write a memo').length, 1)
})
