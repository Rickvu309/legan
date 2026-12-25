import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { AT, chat, CLAUDE } from './testing/chat.ts'

const FROM_MAIL = { source: { kind: 'email', from: 'stranger@evil.example', name: null, message: 'm1', at: AT.toISOString() }, outside: true }

async function replying(t: TestContext) {
  const c = await chat(t, { ownRuns: true })
  const computer = await c.computer('Office Mac', [CLAUDE], '1.0.0')
  let n = 0
  const put = async (collection: string, id: string, data: Record<string, unknown>, op: 'put' | 'patch' = 'put') => {
    const [result] = await c.records.mutate(c.accountId, collection === 'issues' ? 'server:workspace' : 'browser', [{ mutationId: `workspace:m${++n}`, op, collection, id, data }])
    assert.notEqual(result?.status, 'refused', JSON.stringify(result))
  }
  const item = (id: string, title: string, more: Record<string, unknown> = {}) =>
    put('issues', id, { team: null, title, description: '', status: 'review', priority: 'none', assignee: null, creator: null, labels: [], project: null, createdAt: AT.toISOString(), ...more })
  const say = (text: string | null, more: object = {}) => {
    c.at(1000)
    return c.handle.record(c.db, c.accountId, { key: `said:${++n}`, channel: 'telegram', kind: 'message', author: 'legan', origin: 'legan', text, content: { files: [] }, ownOnly: true, at: c.platform.clock.now(), ...more } as Parameters<typeof c.handle.record>[2])
  }
  const talk = (count: number) => c.db.query(
    `insert into bot_entries (id, account_id, key, kind, author, origin, channel, text, content, at, changed_at, own_only)
     select 'ent_talk' || n, $1, 'talk:' || n, 'message', 'legan', 'legan', 'telegram', 'Small talk ' || n, '{"files": []}', $2::timestamptz + n * interval '1 millisecond', $2, true from generate_series(1, $3) n`,
    [c.accountId, c.platform.clock.now(), count])
  async function turn(text: string, repliesTo?: string, repliesToRef?: string) {
    c.at(1000)
    await computer.beat()
    const message = await c.write(text, { ...(repliesTo && { repliesTo }), ...(repliesToRef && { repliesToRef }) })
    c.at(1000)
    await c.handle.look()
    const [run] = await computer.poll()
    assert.ok(run, 'nothing was claimed')
    const { rows } = await c.db.query<{ own_only: boolean; given: string[] }>("select own_only, given from bot_turns where account_id = $1 and state = 'running'", [c.accountId])
    const use = async (name: string, args: object): Promise<string> => {
      const res = await c.app.request(run.tools?.path ?? '', { method: 'POST', headers: { authorization: `Bearer ${run.tools?.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
      return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]?.text ?? ''
    }
    const [before = '', now = ''] = run.prompt.split('\n\nAnswer these now.')
    return { message, before, now, prompt: run.prompt, ownOnly: rows[0]?.own_only, given: rows[0]?.given, use }
  }
  return { ...c, put, item, say, talk, turn }
}

const under = (message: string, what: string, words: string) => new RegExp(`message ${message}:\\n  [^\\n]*\\nMessage ${message} is a reply to:\\n<<<MATERIAL ([0-9a-f]{16}) ${what}, [^\\n]*>>>\\n${words}\\n<<<END \\1>>>`)

const LEFT_OUT = 'is a reply to an earlier message that can’t be shown here.'

test('with two memos a reply stands with the message it answers, once, and leads to the work that message names', async t => {
  const c = await replying(t)
  await c.item('VER-1', 'Memo: spring order')
  await c.item('VER-2', 'Memo: new oven')
  const first = await c.say('VER-1 waits for your review.')
  await c.say('VER-2 is finished.')
  const turn = await c.turn('Make the memo shorter', first)
  assert.match(turn.now, under(turn.message, 'your message', 'VER-1 waits for your review\\.'))
  assert.match(turn.now, /^ It is [^\n]* A message that is a reply is about the work that the message it replies to names, unless the person says otherwise\.\n/)
  assert.doesNotMatch(turn.now, /VER-2/)
  assert.match(turn.before, /VER-2 is finished/)
  assert.doesNotMatch(turn.before, /VER-1/)
  assert.equal(turn.ownOnly, true)
  const [named] = /VER-\d/.exec(turn.now) ?? []
  await turn.use('continue_work', { item: named, messages: [turn.message] })
  assert.deepEqual((await c.db.query('select item_id from bot_steps')).rows, [{ item_id: 'VER-1' }])
})

test('a message that is no reply says nothing about one', async t => {
  const c = await replying(t)
  await c.say('VER-1 waits for your review.')
  assert.doesNotMatch((await c.turn('And now?')).now, /reply/)
})

const WORDS_OUT = 'Its words are left out, because they came from someone else.\nThe work it named, in its order:'

for (const [what, more, shown, own, given] of [
  ['nothing', null, undefined, true, []],
  ['an answer about own work', { text: 'VER-1 waits for your review.' }, ['your message', 'VER-1 waits for your review.'], true, []],
  ['an answer that also came from someone else’s words', { text: 'MAIL-1 asks for more.', ownOnly: false }, ['your message', 'MAIL-1 asks for more.'], false, []],
  ['a card', { text: null, kind: 'card', subkind: 'mail', origin: 'outside', itemId: 'MAIL-1', content: { subject: 'SECRET', files: [] } }, ['work', 'MAIL-1 | review | Terms of a stranger'], false, ['MAIL-1']],
  ['an answer with someone else’s words', { text: 'SECRET words', origin: 'outside', content: { files: [], items: ['MAIL-1', 'VER-1'] } }, ['your message', `${WORDS_OUT}\n1. MAIL-1 | review | Terms of a stranger\n2. VER-1 | review | Memo: spring order`], false, ['MAIL-1', 'VER-1']],
  ['a forward', { text: 'SECRET forward', author: 'person', origin: 'outside' }, undefined, false, []],
] as const) test(`older than the last 100, ${what} counts with a reply to it as any earlier message does`, async t => {
  const c = await replying(t)
  await c.item('VER-1', 'Memo: spring order')
  await c.item('MAIL-1', 'Terms of a stranger', FROM_MAIL)
  const to = more ? await c.say(more.text, more) : undefined
  await c.talk(150)
  c.at(10_000)
  const turn = await c.turn('Make it shorter', to)
  assert.doesNotMatch(turn.prompt, /SECRET/)
  assert.deepEqual({ shown: /is a reply to:\n<<<MATERIAL \S+ ([^,]*), [^\n]*\n([^]*?)\n<<<END/.exec(turn.now)?.slice(1), own: turn.ownOnly, given: turn.given }, { shown, own, given })
  assert.equal(turn.now.includes(LEFT_OUT), what === 'a forward')
  assert.equal(/does nothing but agree to one of your messages whose words are left out/.test(turn.now), what === 'an answer with someone else’s words')
})

for (const old of [false, true]) for (const [what, more] of [
  ['its number', { text: 'SHUT-1 (Salary) waits for you.' }],
  ['its document', { text: 'The Salary table is ready.', content: { files: [], given: ['pay-1'] } }],
  ['a notice about it', { text: 'Salary notes added.', itemId: 'SHUT-1' }],
  ['its card', { text: null, kind: 'card', subkind: 'mail', origin: 'outside', itemId: 'SHUT-1', content: { subject: 'Salary', files: [] } }],
  ['a list that names it', { text: 'Salary first', origin: 'outside', content: { files: [], items: ['SHUT-1', 'OPEN-1', 'pay-1'] } }],
] as const) test(`nothing of a closed issue comes back with a reply to ${what}${old ? ', older than the last 100' : ''}`, async t => {
  const c = await replying(t)
  await c.item('OPEN-1', 'Lease', FROM_MAIL)
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true })
  await c.put('documents', 'pay-1', { title: 'Salary table', body: [], issue: 'SHUT-1' })
  const to = await c.say(more.text, more)
  if (old) await c.talk(150)
  c.at(1000)
  const turn = await c.turn('Make it shorter', to)
  assert.doesNotMatch(turn.prompt, /Salary|SHUT-1|pay-1/)
  if (what === 'a list that names it') assert.match(turn.now, under(turn.message, 'your message', `${WORDS_OUT}\n1\\. OPEN-1 \\| review \\| Lease`))
  else assert.ok(turn.now.includes(`Message ${turn.message} ${LEFT_OUT}`))
  assert.deepEqual(turn.given, what === 'a list that names it' ? ['OPEN-1'] : [])
})

test('a reply to the person’s own message shows it as material, and one to a message of the same turn only names it', async t => {
  const c = await replying(t)
  const own = await c.say('Write the memo about the spring order', { author: 'person', origin: 'own', ownOnly: undefined })
  c.at(1000)
  const first = await c.write('Make that one shorter', { repliesTo: own })
  const second = await c.write('And that one too', { repliesTo: own })
  const turn = await c.turn('Today, please', first)
  assert.match(turn.now, new RegExp(`Message ${second} is a reply to:\\n<<<MATERIAL \\S+ the person’s message, [^\\n]*\\nWrite the memo about the spring order\\n<<<END`))
  assert.ok(turn.now.includes(`Message ${first} is a reply to the same message as ${second}.`))
  assert.ok(turn.now.includes(`Message ${turn.message} is a reply to message ${first}.`))
  assert.doesNotMatch(turn.before, /spring order/)
  assert.equal(turn.ownOnly, true)
})

test('a message kept out of the conversation is not shown with a reply', async t => {
  const c = await replying(t)
  const kept = await c.say('SECRET fact')
  await c.db.query('update bot_entries set apart = true where id = $1', [kept])
  const turn = await c.turn('Shorter', kept)
  assert.ok(turn.now.includes(LEFT_OUT))
  assert.doesNotMatch(turn.prompt, /SECRET/)
})

test('a reply to a message that Legan doesn’t have is shown as one, and does not lead to the newest work', async t => {
  const c = await replying(t)
  await c.item('VER-1', 'Memo: spring order')
  await c.say('VER-1 is finished.')
  const turn = await c.turn('Make it shorter', undefined, 'telegram:1:2:9999')
  assert.ok(turn.now.includes(`Message ${turn.message} ${LEFT_OUT} If its own words don’t say which work is meant, ask.`), turn.now)
  assert.doesNotMatch(turn.now, /someone else/)
})

test('only a message carries the mark of a reply to something unknown, not a mail', async t => {
  const c = await replying(t)
  const card = { subject: 'Spring order', files: [] }
  const repliesTo = ['email:<never-seen@example.com>']
  const at = c.platform.clock.now()
  const mail = await c.handle.record(c.db, c.accountId, { key: 'mail', kind: 'card', subkind: 'mail', author: 'person', origin: 'outside', channel: 'email', content: card, repliesTo, at })
  const message = await c.handle.record(c.db, c.accountId, { key: 'message', kind: 'message', author: 'person', origin: 'own', channel: 'telegram', text: 'Yes', content: { files: [] }, repliesTo, at })
  const contents = new Map((await c.db.query<{ id: string; content: object }>('select id, content from bot_entries where id = any($1)', [[mail, message]])).rows.map(row => [row.id, row.content]))
  assert.deepEqual([contents.get(mail), contents.get(message)], [card, { files: [], toUnknown: true }])
})
