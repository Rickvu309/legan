import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS } from '../../platform/agents/agentList.ts'
import { newId } from '../../platform/index.ts'
import { addTurns } from '../runs/testing/turns.ts'
import { desk, type Desk } from './testing/desk.ts'
import { around, hitsIn, readText, type Reading } from './text.ts'
import { toolsOf } from './tools.ts'

const LIMIT = 24_000
const shown = (text: string) => [...text.matchAll(/^\[(\d+)\]/gm)].map(found => Number(found[1]))
const upTo = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, i) => first + i)
const isWhole = (text: string) => assert.equal(text, text.toWellFormed())

async function manyTurns(s: Desk, session: string, turns: number, textOf: (n: number) => [string, string]) {
  await s.chat(session, [textOf(1)])
  await addTurns(s.platform.db, session, upTo(2, turns).map(textOf))
}

test('every turn comes exactly once, both ways, and a long one joins to the whole text', async () => {
  const s = await desk()
  const long = Array.from({ length: 9000 }, (_, i) => `w${i}👩‍👩‍👧`).join(' ')
  await manyTurns(s, 'ses-aaaaaaaa', 70, n => [`Question ${n}`, n % 9 ? `Answer ${n} ${'text '.repeat(150)}` : ''])
  await s.chat('ses-bbbbbbbb', [['First', 'One.'], ['Second', long], ['Third', 'Three.']])
  const spec = await s.begin('ses-cccccccc', 'Read it')
  const back: number[] = []
  for (let more: string | undefined = '71'; more;) {
    const text: string = await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa', before: Number(more) })
    assert.ok(text.length <= LIMIT)
    back.unshift(...shown(text))
    more = /earlier: use before (\d+)/.exec(text)?.[1]
  }
  const forth: number[] = []
  for (let more: string | undefined = '1'; more;) {
    const text: string = await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa', turn: Number(more) })
    assert.ok(text.length <= LIMIT)
    forth.push(...shown(text))
    more = /later: use turn (\d+)/.exec(text)?.[1]
  }
  assert.deepEqual([back, forth], [upTo(1, 70), upTo(1, 70)])
  let whole = ''
  for (let from: number | undefined = 0; from !== undefined;) {
    const text: string = await s.use(spec, 'read_chat', { chat: 'chat-bbbbbbbb', turn: 2, from })
    isWhole(text)
    const next = /\nTurn 2 goes on: use turn 2 with from (\d+)\. Turns 2 to 2 of 3\. For more, earlier: use before 2; later: use turn 3\.$/.exec(text)?.[1]
    const [, part] = /\n\[2\][^\n]*\n([^]*?)\n\nTurns? 2 (?:goes on|to 2)/.exec(text)!
    whole += part
    assert.ok(next || /\nTurns 2 to 2 of 3\.[^\n]*$/.test(text))
    from = next === undefined ? undefined : Number(next)
  }
  assert.equal(whole, `Message by the person: Second\n\nClaude Code: ${long}`)
  assert.match(await s.use(spec, 'read_chat', { chat: 'chat-bbbbbbbb', words: 'w8000' }), /\[2\][^\n]*\(characters [1-9]\d* to/)
  assert.match(await s.use(spec, 'read_chat', { chat: 'chat-bbbbbbbb', turn: 2, words: 'w8000' }), /\[2\][^\n]*\(characters 0 to/)
  assert.match(await s.use(spec, 'read_chat', { chat: 'chat-bbbbbbbb', turn: 2, from: 900_000 }), /\[2\][^\n]*nothing is left from there, it has only \d+\)/)
  assert.match(await s.use(spec, 'read_chat', { chat: 'chat-bbbbbbbb', from: 5 }), /Give from together with turn/)
  assert.match(await s.use(spec, 'read_chat', { chat: 'chat-bbbbbbbb', turn: 9 }), /This chat has 3 turns\.$/)
})

test('the limit counts dates, names and marks too', async () => {
  const s = await desk()
  for (const [session, text] of [['ses-short000', ['Yes?', 'Yes.']], ['ses-empty000', ['', '']]] as [string, [string, string]][]) await manyTurns(s, session, 500, n => (n === 1 ? ['Go', 'Yes.'] : text))
  const spec = await s.begin('ses-cccccccc', 'Read it')
  for (const chat of ['chat-short000', 'chat-empty000']) for (const from of [{}, { turn: 1 }]) {
    const text = await s.use(spec, 'read_chat', { chat, ...from })
    assert.ok(text.length <= LIMIT && text.length > LIMIT - 1000, `${chat}: ${text.length}`)
  }
})

test('words that a chat does not have are said to be missing, and the newest part follows', async () => {
  const s = await desk()
  await s.chat('ses-aaaaaaaa', [['One', 'First.'], ['Two', 'Second yellow.'], ['Three', 'Third.']], { title: 'Zebra plan' })
  const spec = await s.begin('ses-cccccccc', 'Read it')
  const read = (more: object) => s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa', ...more })
  assert.match(await read({ words: 'giraffe' }), /\n\nNone of these words is in the messages and answers of this chat\. This is its newest part\.\n\nchat-aaaaaaaa[^]*\[1\][^]*\[3\]/)
  assert.match(await read({ words: 'zebra' }), /None of these words is in the messages and answers of this chat, only in its title\./)
  for (const [words, first] of [['yellow', 2], ['yellow giraffe', 2]] as const) {
    const text = await read({ words })
    assert.doesNotMatch(text, /None of these/)
    assert.equal(shown(text)[0], first)
  }
  assert.deepEqual([shown(await read({ words: 'yellow', turn: 3 })), shown(await read({ words: 'yellow', before: 2 }))], [[3], [1]], 'a turn wins over words')
})

test('words that only a left-out turn has count as missing', async () => {
  const s = await desk()
  const deleted = new Set<string>()
  s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(id => deleted.has(id))))
  await s.chat('ses-aaaaaaaa', [['Zebra', 'Yes.'], ['Two', 'Second.']])
  deleted.add(((await s.records.get(s.me, 'agentSessions', 'ses-aaaaaaaa'))!.data!['runs'] as { id: string }[])[0]!.id)
  const spec = await s.begin('ses-cccccccc', 'Read it')
  assert.match(await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa', words: 'zebra' }), /None of these words[^]*\[1\] Left out/)
})

test('an answer stands only under its own question, also while the chat works', async () => {
  const s = await desk()
  await s.chat('ses-aaaaaaaa', [['And yearly?', 'Yes, yearly.'], ['Small one', 'Fine.']])
  const working = await s.begin('ses-aaaaaaaa', 'Now the big plan')
  const named = await s.begin('ses-cccccccc', 'Look at @chat-aaaaaaaa')
  const newest = '(?:Last message, by the person: |Last message there, by the person:\n)Now the big plan\n\\(Claude Code is working on it, no answer yet\\)\n'
  const before = '(?:Earlier message, by the person: |Earlier message there, by the person:\n)Small one\nAnswer to it:\\s'
  for (const text of [named.prompt, await s.use(named, 'find_chats', {})]) assert.match(text, new RegExp(`${newest}${before}Fine\\.`))
  assert.match(await s.use(named, 'read_chat', { chat: 'chat-aaaaaaaa' }), /\[3\][^\n]*\nMessage by the person: Now the big plan\n\n\(Claude Code is working on it, no answer yet\)/)
  assert.match(await s.use(named, 'find_chats', { words: 'big plan' }), /Match in a message by the person: Now the big plan\n\(Claude Code is working on it, no answer yet\)\nEarlier message, by the person: Small one\nAnswer to it: Fine\./)
  assert.match(await s.use(named, 'find_chats', { words: 'small one' }), new RegExp('Match in a message by the person: Small one\nAnswer to it: Fine\\.\nLast message, by the person: Now the big plan\n\\(Claude Code is working on it, no answer yet\\)$'))
  assert.match(await s.use(named, 'find_chats', { words: 'yearly' }), /Match in a message by the person: And yearly\?\nAnswer to it: Yes, yearly\.\nLast message, by the person: Now the big plan/)
  await s.runs.stop(s.me, working.id)
  assert.match(await s.use(named, 'find_chats', {}), new RegExp(`Now the big plan\n\\(is stopping, no answer\\)\n${before}Fine\\.`))
})

test('ten chats come, and more are said to be there, only when they are', async () => {
  const s = await desk()
  for (let n = 0; n < 10; n++) await s.chat(`ses-zebra00${n}`, [['Zebra', `Yes ${n}.`]])
  const both = async () => {
    const spec = await s.begin('ses-cccccccc', 'Read it')
    const texts = [await s.use(spec, 'find_chats', { words: 'zebra' }), await s.use(spec, 'find_chats', {})]
    await s.end(spec, 'Yes.')
    return texts
  }
  for (const text of await both()) assert.match(text, /^10 chats, (best match|newest) first\. For more of one/)
  await s.chat('ses-zebra010', [['Zebra', 'Yes 10.']])
  const [byWords, newest] = await both()
  assert.match(byWords!, /^10 chats, best match first, and there are more: use words that fit fewer chats to find them\. For/)
  assert.match(newest!, /^10 chats, newest first, and there are more: use words to find them\. For/)
  for (const text of [byWords!, newest!]) assert.equal(text.match(/^chat-zebra\d+ · /gm)?.length, 10)
})

test('a chat is found by its short name, and two chats with one name are never mixed up', async () => {
  const s = await desk()
  await s.chat('ses-aaaaaaaa', [['One', 'First.']])
  await s.chat('ses-x-twinname', [['Two', 'Second.']])
  await s.chat('ses-y-twinname', [['Three', 'Third.']])
  await s.chat('ses-notnamed', [['Four', 'Fourth.']])
  const spec = await s.begin('ses-cccccccc', 'Look at @chat-twinname and @chat-aaaaaaaa')
  assert.match(spec.prompt, /chat-twinname: more than one chat has this name, so none came along\./)
  assert.doesNotMatch(spec.prompt, /Second|Third/)
  const read = await s.use(spec, 'read_chat', { chat: 'chat-twinname' })
  assert.match(read, /More than one chat is named chat-twinname\. Use find_chats/)
  assert.doesNotMatch(read, /Second|Third/)
  assert.match(await s.use(spec, 'find_chats', { words: '@chat-aaaaaaaa' }), /^1 chat, [^]*\nchat-aaaaaaaa[^]*First\./)
  assert.match(await s.use(spec, 'find_chats', { words: 'chat-neverwas' }), /^The person has no chat named chat-neverwas/)
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, otherChats: 'named' })
  assert.doesNotMatch(await s.use(spec, 'find_chats', { words: 'chat-notnamed' }), /Fourth/)
})

test('five names of one message come along and the others are listed', async () => {
  const s = await desk()
  const names = upTo(1, 7).map(n => `chat-zebra00${n}`)
  for (const name of names) await s.chat(name.replace('chat-', 'ses-'), [['Zebra', `Answer of ${name}.`]])
  const { prompt } = await s.begin('ses-cccccccc', `Look at ${names.map(name => `@${name}`).join(' ')}`)
  assert.deepEqual([...prompt.matchAll(/Answer of (chat-\w+)/g)].map(found => found[1]), names.slice(0, 5))
  assert.match(prompt, /only 5 chats come along with one message: chat-zebra006, chat-zebra007\./)
})

test('a long chat that comes with its name says that it is cut, and names the tool only to work that has it', async t => {
  const { toolsFrom } = AGENTS.claude
  t.after(() => Object.assign(AGENTS.claude, { toolsFrom }))
  const s = await desk()
  await s.chat('ses-aaaaaaaa', [['Go', `${'text '.repeat(1199)}😀😀😀😀😀😀`]])
  await s.chat('ses-bbbbbbbb', [['Go', 'Short.']])
  const promptOf = async (session: string, chat: string, agent: AgentId) => {
    const spec = await s.begin(session, `Look at @${chat}`, { agent })
    await s.end(spec, 'Yes.')
    isWhole(spec.prompt)
    return spec.prompt
  }
  const cut = /This is cut\. For the rest, use read_chat with chat-aaaaaaaa\.$/m
  for (const agent of AGENT_IDS) {
    assert.match(await promptOf(`ses-long-${agent}`, 'chat-aaaaaaaa', agent), cut, agent)
    assert.doesNotMatch(await promptOf(`ses-whole-${agent}`, 'chat-bbbbbbbb', agent), /This is cut/, agent)
  }
  Object.assign(AGENTS.claude, { toolsFrom: { ...toolsFrom, agent: '99.0.0' } })
  const without = await promptOf('ses-dddddddd', 'chat-aaaaaaaa', 'claude')
  assert.match(without, / …$/)
  assert.doesNotMatch(without, /read_chat/)
})

test('a part never begins or ends with half a character', async () => {
  const { wordsIn } = (await desk()).runs.search
  const turn: Reading['turns'][number] = { runId: newId('run') as never, number: 1, at: '2026-12-30T10:00:00.000Z', agent: 'claude', state: 'done', message: 'Go', answer: '', later: [], writer: null, quotes: false, reason: null, resetsAt: null, leftOut: false, files: [] }
  for (let shift = 0; shift < 8; shift++) {
    const answer = `${'a'.repeat(shift)} ${'😀👩‍👩‍👧'.repeat(700)} zebra ${'👩‍👩‍👧😀'.repeat(2000)}`
    isWhole(around(answer, hitsIn(answer, 'zebra', wordsIn), 500 + shift))
    for (const at of [{ words: 'zebra' }, { from: 5000 + shift }]) {
      const { text } = readText({ turns: [{ ...turn, answer }], total: 1, isBack: false }, { ...at, room: LIMIT }, () => 'Claude Code', wordsIn)
      isWhole(text)
      assert.match(text, /\n(?:😀|👩‍👩‍👧)/u)
    }
  }
})

test('a chat with something closed in a later turn shows no title', async () => {
  const s = await desk()
  await s.change('issues', 'PAY-1', 'put', { title: 'Pay', description: 'x', project: null })
  await s.chat('ses-aaaaaaaa', [['One', 'First.']], { title: 'Zebra title' })
  await s.chat('ses-aaaaaaaa', [['Two', 'Second.']], { issueId: 'PAY-1' })
  const spec = await s.begin('ses-cccccccc', 'Read it')
  assert.match(await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa' }), /“Zebra title”/)
  await s.change('issues', 'PAY-1', 'patch', { importedPrivate: true })
  const read = await s.use(spec, 'read_chat', { chat: 'chat-aaaaaaaa' })
  assert.match(read, /title not shown[^]*First\.[^]*\[2\] Left out/)
  assert.doesNotMatch(read, /Zebra title/)
})

test('nothing is given when the work ended while the text was read', async () => {
  const s = await desk()
  await s.chat('ses-aaaaaaaa', [['Zebra', 'First.']])
  const spec = await s.begin('ses-cccccccc', 'Read it')
  const holding = { runId: spec.id as never, workspace: s.me, person: s.me, session: spec.sessionId, outside: false, web: true, starts: false }
  const tools = toolsOf({ ...s.runs.search, saw: async () => false }, s.platform.db, async () => null, () => holding, async () => 'none', async () => null, async () => {})
  for (const [name, input] of [['find_chats', { words: 'zebra' }], ['read_chat', { chat: 'chat-aaaaaaaa' }], ['read_chat', { chat: 'chat-neverwas' }]] as const) {
    const { use } = tools.find(one => one.listed.name === name)!
    await assert.rejects(async () => use(input as never), { status: 401 }, name)
  }
})
