import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { an, settleAll, texts } from './testing/chatting.ts'
import { account, linkBot, postUpdate, privateMessage, runner, setup } from './testing/support.ts'

const THEIRS = 'Dear team, please send the lease back by Friday.'
const FORWARDED = { forward_origin: { type: 'hidden_user', sender_user_name: 'Mara', date: 1 } }
const FILE = { document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'lease.txt', file_size: 12 } }
const QUESTION = 'Legan saved this as ISS-1 (Dear team, please send the lease back by Friday) and has not started work, because your message does not say what to do. What should Legan do with it?'
const all = [{ type: 'blockquote', offset: 0, length: THEIRS.length }]

async function writing(t: TestContext) {
  const s = await setup(t)
  const accountId = account()
  await linkBot(s, accountId, an)
  const computer = await runner(s, accountId)
  await computer.claim()
  await settleAll(s)
  s.telegramCalls.length = 0
  let date = 1797400000
  const later = (seconds = 60) => {
    date += seconds
  }
  const post = async (fields: Record<string, unknown>) => {
    await postUpdate(s, privateMessage(an, { date, ...fields }))
  }
  const settle = async () => {
    await settleAll(s)
    const said = texts(s)
    s.telegramCalls.length = 0
    return said
  }
  const write = async (fields: Record<string, unknown>) => {
    await post(fields)
    return settle()
  }
  const items = async () => (await s.records.list(accountId, 'issues')).map(issue => issue.id)
  const answered = async () => {
    const [run] = await computer.claim()
    assert.ok(run)
    await computer.finish(run, 'Done.')
    await settle()
    return run
  }
  const noted = async () => (await s.records.list<string>(accountId, 'activity')).filter(entry => entry.data?.['kind'] === 'comment').map(entry => entry.data?.['text'])
  return { s, accountId, computer, post, write, settle, later, items, answered, noted }
}

const BARE: Record<string, Record<string, unknown>> = {
  'forwarded text': { text: THEIRS, ...FORWARDED },
  'a forwarded file with its own caption': { caption: THEIRS, ...FILE, ...FORWARDED },
  'text that is all a quote': { text: THEIRS, entities: all },
  'a file whose caption is all a quote': { caption: THEIRS, caption_entities: all, ...FILE },
}

for (const [what, fields] of Object.entries(BARE)) {
  test(`${what}, with no words from the person, becomes an item, starts no run, and Legan asks what to do`, async t => {
    const c = await writing(t)
    const said = await c.write(fields)
    assert.deepEqual(await c.items(), ['ISS-1'])
    assert.deepEqual(await c.computer.claim(), [])
    assert.equal(said.length, 1)
    assert.ok(said[0]?.startsWith(QUESTION), said[0])
  })

  test(`the answer to that question, typed without Reply, starts one run with ${what}`, async t => {
    const c = await writing(t)
    await c.write(fields)
    c.later()
    await c.write({ text: 'Summarise it' })
    assert.deepEqual(await c.items(), ['ISS-1'])
    const run = await c.answered()
    assert.match(run.prompt, /send the lease back by Friday/)
    assert.match(run.prompt, /Summarise it$/)
    assert.equal(run.inputs.length, 'document' in fields ? 1 : 0)
    c.later()
    await c.write({ text: 'Write a memo on VAT' })
    assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'], 'once answered, the next request is new')
  })
}

test('a quote with words of the person starts work', async t => {
  const c = await writing(t)
  await c.write({ text: `${THEIRS}\nSummarise it`, entities: all })
  assert.match((await c.answered()).prompt, /Summarise it/)
  c.later()
  await c.write({ text: 'Is this right?', quote: { text: THEIRS, position: 0 }, external_reply: {} })
  assert.match((await c.answered()).prompt, /Is this right\?/)
})

test('a file with no caption that is not a forward starts work, as before, also while a question is open', async t => {
  const c = await writing(t)
  await c.write({ text: THEIRS, ...FORWARDED })
  c.later()
  await c.write(FILE)
  assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'])
  assert.equal((await c.answered()).inputs.length, 1)
})

test('a forward and then the comment sent with it make one item and one run with both', async t => {
  const c = await writing(t)
  await c.write({ caption: THEIRS, ...FILE, ...FORWARDED })
  c.later(1)
  await c.write({ text: 'Summarise it' })
  assert.deepEqual(await c.items(), ['ISS-1'])
  const run = await c.answered()
  assert.match(run.prompt, /Summarise it$/)
  assert.equal(run.inputs.length, 1)
  assert.deepEqual(await c.computer.claim(), [])
})

test('a forward and its comment that both wait to be read are one run, and Legan does not ask', async t => {
  const c = await writing(t)
  await c.post({ text: THEIRS, ...FORWARDED })
  await c.post({ text: 'Summarise it' })
  const said = await c.settle()
  assert.deepEqual(await c.items(), ['ISS-1'])
  assert.ok(said.every(text => !text.includes('What should Legan do')), said.join('\n'))
  assert.match((await c.answered()).prompt, /Summarise it$/)
})

for (const ended of [false, true]) {
  test(`a comment whose run has ${ended ? 'ended' : 'started'} takes the forward sent with it into the same item, and Legan does not ask`, async t => {
    const c = await writing(t)
    await c.write({ text: 'Summarise this' })
    if (ended) await c.answered()
    const said = await c.write({ text: THEIRS, ...FORWARDED })
    assert.ok(said.every(text => !text.includes('What should Legan do')), said.join('\n'))
    if (!ended) await c.answered()
    assert.deepEqual(await c.items(), ['ISS-1'])
    assert.match((await c.answered()).prompt, /send the lease back by Friday/)
  })
}

test('forwards sent in one go make one item and one question', async t => {
  const c = await writing(t)
  assert.equal((await c.write({ text: THEIRS, ...FORWARDED })).length, 1)
  assert.deepEqual(await c.write({ text: 'And the deposit too.', ...FORWARDED }), [])
  assert.deepEqual(await c.items(), ['ISS-1'])
  assert.deepEqual(await c.computer.claim(), [])
  c.later()
  await c.write({ text: 'Draft an answer' })
  assert.match((await c.answered()).prompt, /And the deposit too\.[\s\S]*Draft an answer$/)
})

test('a forward while work waits for an answer stays on the item, Legan asks, and the open question stays open', async t => {
  const c = await writing(t)
  await c.write({ text: 'Write a memo' })
  const [run] = await c.computer.claim()
  assert.ok(run)
  await c.computer.ask(run, 'Which year?')
  await c.settle()
  c.later()
  const said = await c.write({ text: THEIRS, ...FORWARDED })
  assert.match(said.join('\n'), /^Legan added this to ISS-1 .* What should Legan do with it\?/)
  assert.deepEqual(await c.noted(), [THEIRS])
  assert.equal((await c.s.runs.get(c.accountId, run.id))?.state, 'waiting_input')
  assert.deepEqual(await c.computer.claim(), [])
})

test('an album asks only when every part is a forward: a typed caption starts work', async t => {
  const c = await writing(t)
  const part = async (n: number, fields: Record<string, unknown>, album: string) => c.post({ message_id: n, media_group_id: album, document: { ...FILE.document, file_id: `F${n}`, file_unique_id: `U${n}` }, ...fields })
  await part(1, { caption: THEIRS, ...FORWARDED }, 'theirs')
  await part(2, FORWARDED, 'theirs')
  c.s.platform.clock.advance(2100)
  assert.match((await c.settle()).join('\n'), /What should Legan do with it\?/)
  assert.deepEqual(await c.computer.claim(), [])
  c.later()
  await part(3, FORWARDED, 'mixed')
  await part(4, { caption: 'Compare these' }, 'mixed')
  c.s.platform.clock.advance(2100)
  await c.settle()
  const run = await c.answered()
  assert.match(run.prompt, /Compare these/)
  assert.ok(run.inputs.length >= 2)
})

for (const first of ['comment', 'forward'] as const) {
  test(`a forward and its comment taken at the same moment, ${first} first, share one item and its work`, async t => {
    const c = await writing(t)
    for (let n = 1; n <= 6; n++) {
      const both = [{ text: 'Summarise it' }, { text: THEIRS, ...FORWARDED }]
      for (const fields of first === 'comment' ? both : both.toReversed()) await c.post({ message_id: n * 10, ...fields })
      assert.deepEqual(await Promise.all([c.s.handle.processNext(), c.s.handle.processNext()]), [true, true])
      const said = (await c.settle()).join('\n')
      assert.doesNotMatch(said, /What should Legan do/)
      assert.equal((await c.items()).length, n)
      const prompts = [(await c.answered()).prompt]
      for (const more of await c.computer.claim()) {
        prompts.push(more.prompt)
        await c.computer.finish(more, 'Done.')
      }
      await c.settle()
      assert.match(prompts.join('\n'), /Summarise it/)
      assert.match(prompts.join('\n'), /send the lease back by Friday/)
      c.later()
    }
  })
}
