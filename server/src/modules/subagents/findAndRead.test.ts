import { fixtureMember, membersFor } from '../identity/testing/members.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type AccountId } from '../../platform/index.ts'
import { AGENT_IDS, AGENTS, can } from '../../platform/agents/agentList.ts'
import type { RunSpec } from '../machines/index.ts'
import { desk, type Desk } from './testing/desk.ts'
import { namesIn } from './tools.ts'
import { around, foundText, hitsIn, namedText, readText, type Reading } from './text.ts'

const PRICES = [['What should we charge?', 'We decided on 40 euro for the small plan.']] as const
const nameOf = (s: Desk, session: string) => s.runs.search.nameOf(session)
const runsOf = async (s: Desk, session: string) => {
  const data = (await s.records.get(s.me, 'agentSessions', session))?.data
  assert.ok(data)
  return data['runs'] as { id: string; chats?: string[] }[]
}
const chatsOf = async (s: Desk, session: string) => (await runsOf(s, session)).map(run => run.chats ?? [])

for (const mode of ['off', 'list'] as const) {
  test(`with the switch on ${mode}, a workspace that is not named gets no tools, no text and nothing is kept`, async () => {
    const s = await desk(mode)
    await s.chat('ses-aaaaaaaa', PRICES)
    const spec = await s.begin('ses-bbbbbbbb', `Use @${nameOf(s, 'ses-aaaaaaaa')}`)
    assert.equal(spec.tools, undefined)
    assert.doesNotMatch(spec.prompt, /40 euro/)
    assert.deepEqual(await s.runs.search.look({ workspace: s.me, person: s.me }, '', null, 10), [])
  })
}

test('an agent finds a chat by its words and reads it, and the page is told which chat was read', async () => {
  const s = await desk()
  await s.chat('ses-aaaaaaaa', [...PRICES, ['And for the big one?', 'The big plan costs 90 euro.']], { title: 'Giá bán' })
  await s.chat('ses-cccccccc', [['Lunch?', 'Soup.']])
  const spec = await s.begin('ses-bbbbbbbb', 'Go on with the prices')
  const { result } = (await (await s.call(spec, 'tools/list')).json()) as { result: { tools: { name: string; annotations: { readOnlyHint: boolean }; _meta: object }[] } }
  assert.deepEqual(result.tools.map(({ name, annotations, _meta: meta }) => [`mcp__legan__${name}`, annotations.readOnlyHint, meta]), spec.tools!.allow.map(name => [name, true, { 'anthropic/alwaysLoad': true }]))
  const found = await s.use(spec, 'find_chats', { words: 'SMALL plan' })
  assert.match(found, /^1 chat, best match first\./)
  assert.match(found, /chat-aaaaaaaa · “Giá bán” · Claude Code · \d{4}-\d\d-\d\d \d\d:\d\d UTC · done\nMatch in an answer: We decided on 40 euro for the small plan\.\nLast message, by the person: And for the big one\?\nLast answer: The big plan costs 90 euro\./)
  assert.deepEqual(await chatsOf(s, 'ses-bbbbbbbb'), [[]])
  assert.match(await s.use(spec, 'find_chats', { words: 'gia ban' }), /“Giá bán”.*\nLast message, by the person: And for the big one\?\nLast answer: The big plan/)
  const read = await s.use(spec, 'read_chat', { chat: '@chat-aaaaaaaa' })
  assert.match(read, /\[1\][^]*Message by the person: What should we charge\?\n\nClaude Code: We decided on 40 euro[^]*\[2\][^]*90 euro\.\n\nTurns 1 to 2 of 2\.$/)
  assert.deepEqual(await chatsOf(s, 'ses-bbbbbbbb'), [['ses-aaaaaaaa']])
  const newest = await s.use(spec, 'find_chats', {})
  assert.match(newest, /^2 chats, newest first\.[^]*chat-cccccccc[^]*chat-aaaaaaaa/)
  assert.doesNotMatch(newest, /chat-bbbbbbbb/)
  assert.match(await s.use(spec, 'find_chats', { words: 'zebra' }), /^No chat has these words/)
  assert.match(await s.use(spec, 'read_chat', { chat: 'chat-bbbbbbbb' }), /the chat you are in/)
})

type Kind = { name: string; begin(s: Desk, agent: (typeof AGENT_IDS)[number], message: string): Promise<RunSpec | null> }

const isMarked = (text: string) => /<<<TEXT_FROM_OUTSIDE id="\w+">>>[^<]*“Their zebra”[^<]*Their zebra answer\.[^<]*<<<END_TEXT_FROM_OUTSIDE/.test(text)

const KINDS: readonly Kind[] = [
  { name: 'with the web', begin: (s, agent, message) => s.begin(`ses-work-${agent}`, message, { agent }) },
  { name: 'with outside text, without the web', begin: (s, agent, message) => (can(agent, 'outsideText') ? s.begin(`ses-held-${agent}`, message, { agent, quoted: [[0, 4]] }) : Promise.resolve(null)) },
  {
    name: 'with outside text and the web',
    async begin(s, agent, message) {
      if (!can(agent, 'outsideText')) return null
      await s.change('issues', 'OUT-1', 'put', { title: 'From a mail', description: 'Do it', project: null, outside: true })
      await s.allowWeb('OUT-1')
      return s.begin(`ses-open-${agent}`, message, { agent, issueId: 'OUT-1' })
    },
  },
]
const GIVEN: Record<string, { own: boolean; theirs: boolean }> = {
  'with the web': { own: true, theirs: false },
  'with outside text, without the web': { own: true, theirs: true },
  'with outside text and the web': { own: false, theirs: false },
}

for (const agent of AGENT_IDS) {
  test(`${agent}: no work ever holds text from someone else together with the web and other chats`, async () => {
    const s = await desk()
    await s.chat('ses-own00000', [['Own zebra question', 'Own zebra answer.']], { title: 'Own zebra' })
    await s.chat('ses-theirs00', [['Their zebra question', 'Their zebra answer.']], { title: 'Their zebra', quoted: [[0, 5]] })
    for (const { name, begin } of KINDS) {
      const spec = await begin(s, agent, 'Mail. Use @chat-own00000 and @chat-theirs00')
      if (!spec) continue
      const { own, theirs } = GIVEN[name]!
      const check = (text: string, how: string) => {
        assert.deepEqual([text.includes('Own zebra answer.'), text.includes('Their zebra answer.')], [own, theirs], `${name}, ${how}`)
        assert.equal(isMarked(text), theirs, `${name}, ${how}`)
        assert.deepEqual([text.includes('“Own zebra”'), text.includes('“Their zebra”')], [own, theirs], `${name}, ${how}`)
        for (const chat of ['chat-own00000 · ', 'chat-theirs00 · ']) assert.ok(text.includes(chat), `${name}, ${how}`)
      }
      check(spec.prompt, 'named')
      assert.equal(!!spec.tools, can(agent, 'readsChats') && own, name)
      if (spec.tools) {
        check(await s.use(spec, 'find_chats', { words: 'zebra' }), 'found')
        assert.equal((await s.use(spec, 'read_chat', { chat: 'chat-own00000' })).includes('Own zebra answer.'), own, name)
        const read = await s.use(spec, 'read_chat', { chat: 'chat-theirs00' })
        assert.deepEqual([read.includes('Their zebra answer.'), isMarked(read), read.includes('“Their zebra”')], [theirs, theirs, theirs], name)
      }
      const named = [...(own ? ['ses-own00000'] : []), ...(theirs ? ['ses-theirs00'] : [])]
      assert.deepEqual((await chatsOf(s, spec.sessionId)).at(-1), named, name)
      await s.end(spec, 'Done.')
    }
  })
}

test('on a computer that is too old for the tools a named chat still comes along, and the work gets no key', async t => {
  const { toolsFrom } = AGENTS.claude
  t.after(() => Object.assign(AGENTS.claude, { toolsFrom }))
  const s = await desk()
  await s.chat('ses-aaaaaaaa', [...PRICES, ['And in full?', `The small plan is 40 euro. ${'text '.repeat(1300)}`]])
  Object.assign(AGENTS.claude, { toolsFrom: { ...toolsFrom, agent: '99.0.0' } })
  const spec = await s.begin('ses-bbbbbbbb', 'Use @chat-aaaaaaaa')
  assert.equal(spec.tools, undefined)
  assert.match(spec.prompt, /40 euro[^]* …$/)
  assert.doesNotMatch(spec.prompt, /read_chat/)
  assert.deepEqual(await chatsOf(s, 'ses-bbbbbbbb'), [['ses-aaaaaaaa']])
})

test('a chat that holds outside text and has seen other chats keeps the web closed, also after the person allows it', async () => {
  const s = await desk()
  await s.chat('ses-aaaaaaaa', PRICES)
  await s.change('issues', 'OUT-1', 'put', { title: 'From a mail', description: 'Do it', project: null, outside: true })
  const first = await s.begin('ses-bbbbbbbb', 'Go', { issueId: 'OUT-1' })
  assert.deepEqual([first.mode, first.web], ['outside', false])
  await s.use(first, 'find_chats', { words: 'small plan' })
  await s.end(first, 'Done.')
  await s.allowWeb('OUT-1')
  const next = await s.begin('ses-bbbbbbbb', 'And now?', { issueId: 'OUT-1' })
  assert.deepEqual([next.mode, next.web, !!next.tools], ['outside', false, true])
  assert.match(next.prompt, /You cannot use the web in this work/)
  await s.end(next, 'Done.')
  const fresh = await s.begin('ses-dddddddd', 'Start', { issueId: 'OUT-1' })
  assert.deepEqual([fresh.mode, fresh.web, !!fresh.tools], ['outside', true, false])
})

const CHOICES: readonly { name: string; data: Record<string, unknown> | null; any: boolean }[] = [
  { name: 'nothing saved', data: null, any: true },
  { name: 'saved without it', data: {}, any: true },
  { name: 'only named chats', data: { otherChats: 'named' }, any: false },
  { name: 'a value of a later Legan', data: { otherChats: 'later' }, any: false },
  { name: 'an empty value', data: { otherChats: null }, any: false },
]

test('the person chooses which of their chats an agent reaches, and only their own words name one', async () => {
  const s = await desk()
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, subagents: { on: true } })
  for (const id of ['earlier0', 'now00000', 'agent000', 'legan000', 'quoted00', 'mailed00', 'nobody00']) await s.chat(`ses-${id}`, [[`Zebra ${id}`, `Answer ${id}.`]], { title: `Zebra ${id}` })
  const main = 'ses-main0000'
  await s.end(await s.begin(main, 'Look at @chat-earlier0 first\n> see @chat-quoted00'), 'Yes.')
  const other = await s.begin('ses-other000', 'Something else, with @chat-nobody00')
  for (const [message, writtenBy] of [['Use @chat-agent000', { by: 'agent', run: other.id as never }], ['Use @chat-legan000', { by: 'legan' }]] as const) {
    const spec = await s.begin(main, message, { writtenBy })
    assert.doesNotMatch(spec.prompt, /Answer (agent|legan)000/)
    await s.end(spec, 'Yes.')
  }
  const mailed = await s.begin(main, 'Use @chat-mailed00', { startedFrom: 'someone@example.com' })
  assert.doesNotMatch(mailed.prompt, /Answer mailed00/)
  await s.end(mailed, 'Yes.')
  const spec = await s.begin(main, 'Go on, also with @chat-now00000')
  assert.match(spec.prompt, /Answer now00000/)
  const part = await s.subagents.start(s.me, { run: spec.id as never, key: 'part', title: 'Zebra part', task: 'Do the zebra part' })
  assert.ok(part.ok, JSON.stringify(part))
  const own = nameOf(s, part.subagent.session)
  const chats = ['chat-earlier0', 'chat-now00000', own, 'chat-agent000', 'chat-legan000', 'chat-quoted00', 'chat-mailed00', 'chat-nobody00']
  const reached = async (by: RunSpec, text: (chat: string) => Promise<string>) => {
    assert.ok(by.tools)
    const all = await Promise.all(chats.map(async chat => [chat, await text(chat)] as const))
    return all.flatMap(([chat, given]) => (new RegExp(`^${chat} · `, 'm').test(given) ? [chat] : []))
  }
  for (const { name, data, any } of CHOICES) {
    await s.change('settings', 'computer', data ? 'put' : 'delete', data ? { agent: 'claude', models: {}, ...data } : undefined)
    const expected = any ? chats : chats.slice(0, 3)
    const byWords = await s.use(spec, 'find_chats', { words: 'zebra' })
    const newest = await s.use(spec, 'find_chats', {})
    for (const [how, text] of [['by words', byWords], ['newest', newest]] as const) {
      assert.deepEqual(await reached(spec, async () => text), expected, `${name}, ${how}`)
      assert.equal(text.includes('only the chats that they name with @'), !any, `${name}, ${how}`)
    }
    assert.deepEqual(await reached(spec, chat => s.use(spec, 'read_chat', { chat })), expected, `${name}, read`)
    const none = await s.use(spec, 'read_chat', { chat: 'chat-neverwas' })
    const refused = await s.use(spec, 'read_chat', { chat: 'chat-nobody00' })
    if (any) assert.match(none, /no chat named chat-neverwas/)
    else assert.deepEqual([none, refused], Array(2).fill('The person lets you find and read only the chats that they name with @ in this chat, and your own sub-agents; they can change this in Settings, under AI & agents, “Your other chats”.'))
  }
})

test('with only named chats, words find the best of them, and a chat that names none finds none', async () => {
  const s = await desk()
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, otherChats: 'named' })
  await s.chat('ses-aaaaaaaa', PRICES)
  await s.chat('ses-cccccccc', [['Lunch at the small place?', 'Soup.']])
  for (let n = 0; n < 12; n++) await s.chat(`ses-filler${n}`, [['What about the small plan?', 'We decided on the small plan.']])
  const spec = await s.begin('ses-bbbbbbbb', 'Use @chat-aaaaaaaa and @chat-cccccccc')
  assert.match(await s.use(spec, 'find_chats', { words: 'small plan' }), /^2 chats, best match first\.[^]*\nchat-aaaaaaaa[^]*\nchat-cccccccc/)
  assert.match(await s.use(spec, 'find_chats', { words: 'lunch' }), /^1 chat,[^]*\nchat-cccccccc/)
  assert.match(await s.use(spec, 'find_chats', { words: 'zebra' }), /^No chat has these words[^]*name with @/)
  await s.end(spec, 'Done.')
  const bare = await s.begin('ses-dddddddd', 'Go on')
  assert.match(await s.use(bare, 'find_chats', { words: 'small plan' }), /^No chat has these words[^]*name with @/)
  assert.match(await s.use(bare, 'find_chats', {}), /^There is no other chat that you may read\.[^]*name with @/)
})

test('a chat of another person, a deleted chat and a chat that never was get the same answer', async () => {
  const s = await desk()
  const colleague = newId('acct') as AccountId
  await membersFor(s.platform.db, s.me).allowSeveral()
  await fixtureMember(s.platform.db, s.me, colleague)
  const theirs = await s.pair(colleague)
  const spec = await s.runs.start(s.me, { sessionId: 'ses-colleagu', message: 'Zebra salary', startedBy: colleague, agent: 'claude', title: 'Zebra' })
  const [claimed] = (await s.claim(theirs)).filter(run => run.id === spec.id)
  assert.ok(claimed)
  await s.end(claimed, 'Zebra earns 900.', theirs)
  await s.chat('ses-deleted0', [['Zebra plan', 'Zebra is off.']], { title: 'Zebra' })
  await s.change('agentSessions', 'ses-deleted0', 'delete')
  const mine = await s.begin('ses-bbbbbbbb', 'Use @chat-colleagu, @chat-deleted0 and @chat-neverwas')
  const answers = await Promise.all(['chat-colleagu', 'chat-deleted0', 'chat-neverwas'].map(async chat => (await s.use(mine, 'read_chat', { chat })).replace(chat, 'X')))
  assert.deepEqual(new Set(answers), new Set(['The person has no chat named X. Use find_chats to find it by its words.']))
  assert.deepEqual([...mine.prompt.matchAll(/chat-(?:colleagu|deleted0|neverwas): (.*)/g)].map(found => found[1]), Array(3).fill('the person has no chat with this name.'))
  assert.doesNotMatch(mine.prompt, /Zebra/)
  assert.match(await s.use(mine, 'find_chats', { words: 'zebra' }), /^No chat has these words/)
})

test('what is closed to Legan now is not shown, also its title, and also in a chat that read it', async () => {
  const s = await desk()
  await s.change('issues', 'PAY-1', 'put', { title: 'Zebra pay', description: 'Zebra', project: null })
  await s.chat('ses-aaaaaaaa', [['What does it say?', 'It says 700 zebra.']], { issueId: 'PAY-1', title: 'Zebra pay' })
  const reader = await s.begin('ses-bbbbbbbb', 'Read it')
  assert.match(await s.use(reader, 'read_chat', { chat: 'chat-aaaaaaaa' }), /“Zebra pay”[^]*700 zebra/)
  assert.equal((await s.runs.givenTo(s.me, reader.id as never)).includes('PAY-1'), true)
  await s.end(reader, 'It was 700.')
  await s.change('issues', 'PAY-1', 'patch', { importedPrivate: true })
  const later = await s.begin('ses-cccccccc', 'Read it again with @chat-aaaaaaaa')
  assert.doesNotMatch(later.prompt, /700|Zebra pay/)
  for (const words of ['zebra', 'zebra pay', 'was 700']) assert.match(await s.use(later, 'find_chats', { words }), /^No chat has these words/, words)
  assert.doesNotMatch(await s.use(later, 'find_chats', {}), /700|Zebra/)
  for (const chat of ['chat-aaaaaaaa', 'chat-bbbbbbbb']) {
    const read = await s.use(later, 'read_chat', { chat })
    assert.doesNotMatch(read, /700|Zebra/)
    assert.match(read, /title not shown[^]*\[1\] Left out/)
  }
})

test('a message that was deleted in a chat app is not shown', async () => {
  const s = await desk()
  const deleted = new Set<string>()
  s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(id => deleted.has(id))))
  await s.chat('ses-aaaaaaaa', [['Zebra secret', 'Noted.'], ['And lunch?', 'Soup.']])
  const spec = await s.begin('ses-bbbbbbbb', 'Read it')
  assert.match(await s.use(spec, 'find_chats', { words: 'zebra' }), /Zebra secret/)
  const [first] = await runsOf(s, 'ses-aaaaaaaa')
  deleted.add(first!.id)
  assert.match(await s.use(spec, 'find_chats', { words: 'zebra' }), /^No chat has these words/)
  const read = await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa' })
  assert.match(read, /\[1\] Left out[^]*Message by the person: And lunch\?/)
  assert.doesNotMatch(read, /Zebra/)
})

test('a message that was deleted before its work began is not shown, also as the newest one, in the title and when it is named', async () => {
  const s = await desk()
  const deleted = new Set<string>()
  s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(id => deleted.has(id))))
  await s.chat('ses-aaaaaaaa', [['Lunch?', 'Soup.']])
  for (const session of ['ses-aaaaaaaa', 'ses-cccccccc']) {
    const waiting = await s.start(session, 'Zebra secret', session === 'ses-cccccccc' ? { title: 'Zebra secret' } : {})
    await s.runs.stop(s.me, waiting.id)
  }
  const reader = await s.begin('ses-bbbbbbbb', 'Read it')
  const shown = async (spec: RunSpec) => [await s.use(spec, 'find_chats', { words: 'zebra' }), await s.use(spec, 'find_chats', {}), await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa' }), await s.use(spec, 'read_chat', { chat: 'chat-cccccccc' })]
  for (const text of await shown(reader)) assert.match(text, /Zebra secret/)
  await s.end(reader, 'Done.')
  for (const session of ['ses-aaaaaaaa', 'ses-cccccccc']) deleted.add((await runsOf(s, session)).at(-1)!.id)
  const later = await s.begin('ses-dddddddd', 'Use @chat-aaaaaaaa and @chat-cccccccc')
  const [byWord, ...others] = await shown(later)
  assert.match(byWord!, /^No chat has these words/)
  for (const text of [...others, later.prompt]) assert.doesNotMatch(text, /Zebra/)
  assert.match(others[1]!, /Lunch\?[^]*\[2\] Left out/)
})

test('a result says who wrote a message, and that text of someone else is in it', async () => {
  const s = await desk()
  await s.chat('ses-aaaaaaaa', [['Zebra plan', 'Good.']])
  await s.chat('ses-aaaaaaaa', [['Look: zebra by mail', 'Seen.']], { quoted: [[6, 19]] })
  const spec = await s.begin('ses-bbbbbbbb', 'Mail: read it', { quoted: [[0, 4]] })
  const read = await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa' })
  assert.match(read, /Message by the person: Zebra plan[^]*Message by the person, with text from someone else in it: Look: zebra by mail/)
})

test('a chat that another chat started or wrote to says so when it is found, read and named', async () => {
  const s = await desk()
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, subagents: { on: true } })
  const main = await s.begin('ses-main0000', 'Do the zebra work')
  await s.end(await s.begin('ses-part0000', 'Zebra part', { writtenBy: { by: 'agent', run: main.id as never } }), 'Done with it.')
  await s.end(await s.begin('ses-part0000', 'Zebra news', { writtenBy: { by: 'legan' } }), 'Fine.')
  await s.end(await s.begin('ses-part0000', 'Zebra thanks'), 'Welcome.')
  const spec = await s.begin('ses-bbbbbbbb', 'Look at @chat-part0000')
  assert.match(spec.prompt, /Last message there, by the person:\nZebra thanks/)
  const read = await s.use(spec, 'read_chat', { chat: 'chat-part0000' })
  assert.match(read, /Message by an AI agent in chat-main0000, not the person: Zebra part[^]*Message by Legan itself, not the person: Zebra news[^]*Message by the person: Zebra thanks/)
  assert.match(await s.use(spec, 'find_chats', { words: 'zebra part' }), /chat-part0000[^]*Match in a message by an AI agent in chat-main0000, not the person: Zebra part/)
  assert.match(await s.use(spec, 'find_chats', { words: 'news' }), /^No chat has these words/)
})

test('a message of an agent or of Legan is never shown as the person’s', async () => {
  const { wordsIn } = (await desk()).runs.search
  const turn: Reading['turns'][number] = { runId: newId('run') as never, number: 1, at: '2026-12-30T10:00:00.000Z', agent: 'claude', state: 'done', message: 'Zebra', answer: 'Yes.', later: [], writer: null, quotes: false, reason: null, resetsAt: null, leftOut: false, files: [] }
  for (const [writer, name] of [[null, 'the person'], [{ by: 'agent', chat: 'chat-main0000' }, 'an AI agent in chat-main0000, not the person'], [{ by: 'legan' }, 'Legan itself, not the person'], [{ by: 'connection', agent: { id: 'grant-1', name: 'Helper' } }, 'an AI agent that the person connected to Legan, not the person']] as const) {
    const said = { ...turn, writer }
    assert.ok(readText({ turns: [said], total: 1, isBack: true }, { room: 24_000 }, () => 'Claude Code', wordsIn).text.includes(`Message by ${name}: Zebra`))
    assert.ok(foundText({ hit: said, last: said, earlier: null }, 'zebra', wordsIn, () => 'Claude Code').startsWith(`Match in a message by ${name}: Zebra`))
    assert.ok(foundText({ hit: null, last: said, earlier: null }, 'zebra', wordsIn, () => 'Claude Code').startsWith(`Last message, by ${name}: Zebra`))
    assert.ok(namedText({ last: said, earlier: null }, () => 'Claude Code').text.startsWith(`Last message there, by ${name}:\nZebra`))
  }
})

test('the web that a chat used counts for the work that reads it', async () => {
  const s = await desk()
  await s.report(await s.begin('ses-aaaaaaaa', 'Look it up'), [{ type: 'started' }, { type: 'done', text: 'It is 40 euro.', usedWeb: true }])
  const spec = await s.begin('ses-bbbbbbbb', 'Read it')
  await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa' })
  await s.end(spec, 'Done.')
  assert.equal((await s.runs.usedWeb(s.me, [spec.id as never])).get(spec.id as never), true)
})

test('the key stops when the work ends, is stopped or loses its computer, and is no key for a page', async () => {
  const s = await desk()
  await s.chat('ses-aaaaaaaa', PRICES)
  const status = async (spec: RunSpec, headers = {}) => (await s.call(spec, 'tools/call', { name: 'read_chat', arguments: { chat: 'chat-aaaaaaaa' } }, headers)).status
  const done = await s.begin('ses-done0000', 'One')
  assert.deepEqual([await status(done), await status(done, { origin: 'https://legan.app' }), await status(done, { cookie: 'a=b' }), await status({ ...done, tools: { ...done.tools!, token: 'subs_x' } })], [200, 401, 401, 401])
  await s.end(done, 'Done.')
  assert.deepEqual([await status(done), (await s.call(done, 'tools/list')).status], [401, 401])
  const stopped = await s.begin('ses-stopped0', 'Two')
  await s.runs.stop(s.me, stopped.id as never)
  assert.equal(await status(stopped), 401)
  await s.report(stopped, [{ type: 'stopped' }])
  const lost = await s.begin('ses-lost0000', 'Three')
  await s.report(lost, [{ type: 'started' }])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal(await status(lost), 401)
  const off = await s.begin('ses-off00000', 'Four')
  assert.equal(await status(off), 200)
  s.platform.config.subagents.on = () => false
  assert.equal(await status(off), 401)
})

test('work that came by mail gets no tools and no text of another chat', async () => {
  const s = await desk()
  await s.chat('ses-aaaaaaaa', PRICES)
  const spec = await s.begin('ses-bbbbbbbb', 'Use @chat-aaaaaaaa', { startedFrom: 'someone@example.com' })
  assert.equal(spec.tools, undefined)
  assert.doesNotMatch(spec.prompt, /40 euro/)
})

const filler = (n: number) => `Number ${n}. ${'lorem ipsum '.repeat(400)}`

test('a long chat comes in parts, and words start at the part that has them', async () => {
  const s = await desk()
  await s.chat('ses-aaaaaaaa', Array.from({ length: 12 }, (_, i) => [`Question ${i + 1}`, i === 3 ? `${'dolor '.repeat(4000)} the answer is zebra ${'amet '.repeat(100)}` : filler(i + 1)] as const))
  const spec = await s.begin('ses-bbbbbbbb', 'Read it')
  const newest = await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa' })
  const [, first] = /Turns (\d+) to 12 of 12\. For more, earlier: use before \d+\.$/.exec(newest) ?? []
  assert.ok(first && Number(first) > 4)
  assert.match(await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa', before: Number(first) }), new RegExp(`Turns \\d+ to ${Number(first) - 1} of 12`))
  const words = await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa', words: 'the zebra' })
  assert.match(words, /\[4\][^\n]*\(characters [1-9]\d* to \d+ of \d+\)[^]*the answer is zebra/)
  const whole = await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa', turn: 4 })
  const from = Number(/use turn 4 with from (\d+)/.exec(whole)?.[1])
  const rest = await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa', turn: 4, from })
  const last = Number(/use turn 4 with from (\d+)/.exec(rest)?.[1])
  assert.ok(from > 0 && last > from)
  assert.ok((await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa', turn: 4, from: last })).includes('answer is zebra'))
})

test('a name is a whole word after @, not a part of an address', () => {
  assert.deepEqual(namesIn('Use @chat-7f3k2a9b, then @CHAT-aaaa1111.\nme@chat-cccc3333 @chat-features-list chat-dddd4444'), ['chat-7f3k2a9b', 'chat-aaaa1111'])
})

test('the words around a match are the part with the most of them', async () => {
  const { wordsIn } = (await desk()).runs.search
  const text = `price once. ${'x '.repeat(300)}we decided the Báo cáo price here ${'y '.repeat(300)}`
  const shown = around(text, hitsIn(text, 'bao cao prices decide', wordsIn), 200)
  assert.match(shown, /^… .*we decided the Báo cáo price here/)
  assert.ok(shown.length < 210)
  assert.equal(around('short', hitsIn('short', 'zebra', wordsIn), 100), 'short')
})
