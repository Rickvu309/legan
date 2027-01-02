import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { heldWeb } from '../runs/testing/turns.ts'
import { desk, type Desk } from './testing/desk.ts'

type Next = { session: string; more?: object }

const SEES: readonly { name: string; message?: string; see?(s: Desk, spec: RunSpec): Promise<string>; shows: RegExp | null }[] = [
  { name: 'nothing', shows: null },
  { name: 'a search that finds nothing', see: (s, spec) => s.use(spec, 'find_chats', { words: 'xylophone' }), shows: null },
  { name: 'only a title', see: (s, spec) => s.use(spec, 'find_chats', { words: 'ana earns' }), shows: /“Ana earns 900”.*\nYou get only this line/ },
  { name: 'a hit', see: (s, spec) => s.use(spec, 'find_chats', { words: 'budget' }), shows: /Match in an answer: The budget/ },
  { name: 'only the line of a chat', see: (s, spec) => s.use(spec, 'read_chat', { chat: 'chat-mailed00' }), shows: /chat-mailed00 · .*\nYou get only this line/ },
  { name: 'a chat it reads', see: (s, spec) => s.use(spec, 'read_chat', { chat: 'chat-budget00' }), shows: /The budget is 700/ },
  { name: 'a name that no chat has', message: 'Look at @chat-neverwas', see: async (_s, spec) => spec.prompt, shows: null },
  { name: 'a chat named in the message', message: 'Look at @chat-budget00', see: async (_s, spec) => spec.prompt, shows: /The budget is 700/ },
]

const PASSES: readonly { name: string; pass(s: Desk, spec: RunSpec, n: number): Promise<Next> }[] = [
  { name: 'the next message', pass: async (s, spec) => { await s.end(spec, 'Yes.'); return { session: spec.sessionId } } },
  {
    name: 'a task for a sub-agent',
    async pass(s, spec, n) {
      const answer = await s.subagents.start(s.me, { run: spec.id as never, key: `k${n}`, title: 'Part', task: 'Check it.' })
      assert.ok(answer.ok, JSON.stringify(answer))
      const sub = (await s.claim(s.token, [spec.id])).find(one => one.id === answer.subagent.run)
      assert.ok(sub)
      await s.end(sub, 'Checked.')
      await s.end(spec, 'Yes.')
      return { session: answer.subagent.session }
    },
  },
  { name: 'a result given to another chat', pass: async (s, spec, n) => { await s.end(spec, 'Yes.'); return { session: `ses-result${n}`, more: { carries: [spec.id] } } } },
  { name: 'a result given to another chat one message before', pass: async (s, spec, n) => { await s.end(spec, 'Yes.'); await s.end(await s.begin(`ses-before${n}`, 'Here is the result', { carries: [spec.id as RunId] }), 'Seen.'); return { session: `ses-before${n}` } } },
  { name: 'a result of the message after it', pass: async (s, spec, n) => { await s.end(spec, 'Yes.'); const later = await s.begin(spec.sessionId, 'And now?'); await s.end(later, 'Yes.'); return { session: `ses-later00${n}`, more: { carries: [later.id] } } } },
  { name: 'a quote in another chat', pass: async (s, spec, n) => { await s.end(spec, 'Yes.'); return { session: `ses-quoted${n}`, more: { quote: [{ run: spec.id, document: null }] } } } },
]

for (const { name, message = 'Go on', see, shows } of SEES) test(`after ${name}, mail ${shows ? 'closes' : 'leaves open'} the web, however it is passed on`, async () => {
  const s = await desk()
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, subagents: { on: true } })
  await s.change('issues', 'OUT-1', 'put', { title: 'Mail', description: 'x', project: null, outside: true })
  await s.allowWeb('OUT-1')
  await s.chat('ses-budget00', [['How much?', 'The budget is 700.']], { title: 'Money' })
  await s.chat('ses-mailed00', [['Pay talk', 'Fine.']], { title: 'Ana earns 900' })
  await s.chat('ses-mailed00', [['Mail: go', 'Fine.']], { quoted: [[0, 5]] })
  for (const [n, { name: how, pass }] of PASSES.entries()) {
    const spec = await s.begin(`ses-seer000${n}`, message)
    const seen = await see?.(s, spec) ?? ''
    if (shows) assert.match(seen, shows)
    if (message.includes('neverwas')) assert.match(seen, /the person has no chat with this name/)
    const { session, more } = await pass(s, spec, n)
    const next = await s.begin(session, 'Mail go', { issueId: 'OUT-1', quoted: [[0, 4]], ...more })
    assert.deepEqual([next.mode, next.web, /cannot use the web in this work/.test(next.prompt)], ['outside', !shows, !!shows], how)
    const kept = await heldWeb(s.platform.db, next.id as RunId)
    assert.deepEqual([kept?.web, kept?.note?.includes('text from your other chats') ?? false], [!shows, !!shows], how)
    await s.end(next, 'Done.')
  }
})

test('a message deleted in a chat app takes with it what other chats made of it', async () => {
  const s = await desk()
  const deleted = new Set<string>()
  s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(id => deleted.has(id))))
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, subagents: { on: true } })
  await s.chat('ses-secret00', [['Zebra pay', 'Ana earns 900.']])
  const reader = await s.begin('ses-reader00', 'Read it')
  assert.match(await s.use(reader, 'read_chat', { chat: 'chat-secret00' }), /900/)
  await s.end(reader, 'It is 900 for the zebra.')
  await s.end(await s.begin('ses-result00', 'Here is the result', { carries: [reader.id as RunId] }), 'So 900 it is.')
  await s.chat('ses-plain000', [['Zebra lunch', 'Soup.']])
  const see = async (session: string) => {
    const spec = await s.begin(session, 'And now?')
    const texts = [spec.prompt, await s.use(spec, 'find_chats', { words: 'zebra' }), await s.use(spec, 'read_chat', { chat: session === 'ses-other000' ? 'chat-reader00' : 'chat-other000' })]
    await s.end(spec, 'Fine.')
    return texts
  }
  assert.match((await see('ses-other000')).join('\n'), /900 for the zebra/)
  deleted.add(((await s.records.get(s.me, 'agentSessions', 'ses-secret00'))!.data!['runs'] as { id: string }[])[0]!.id)
  for (const session of ['ses-other000', 'ses-reader00', 'ses-result00']) {
    const texts = await see(session)
    assert.doesNotMatch(texts.join('\n'), /900/, session)
    assert.match(texts[1]!, /Zebra lunch/, session)
  }
})

test('a message that waits loses what its chat read when that is deleted', async () => {
  for (const isDeleted of [false, true]) {
    const s = await desk()
    const deleted = new Set<string>()
    s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(id => deleted.has(id))))
    await s.chat('ses-secret00', [['Zebra pay', 'Ana earns 900.']])
    const reader = await s.begin('ses-reader00', 'Read it')
    await s.use(reader, 'read_chat', { chat: 'chat-secret00' })
    await s.end(reader, 'It is 900.')
    s.platform.clock.advance(1000)
    const { id } = await s.start('ses-reader00', 'And now?')
    if (isDeleted) deleted.add(((await s.records.get(s.me, 'agentSessions', 'ses-secret00'))!.data!['runs'] as { id: string }[])[0]!.id)
    const spec = [...await s.claim(), ...(isDeleted ? await s.claim() : [])].find(one => one.id === id)
    assert.ok(spec, 'the computer has the message')
    assert.equal(spec.prompt.includes('It is 900.'), !isDeleted)
  }
})

test('a title is the person’s own until text from someone else was in the chat', async () => {
  const s = await desk()
  const mail = { quoted: [[0, 4]] as [number, number][] }
  await s.chat('ses-before00', [['Zebra', 'Yes.']], { title: 'Zebra before' })
  await s.chat('ses-renamed0', [['Zebra', 'Yes.']], { title: 'Zebra' })
  await s.chat('ses-early000', [['Zebra', 'Yes.']], { title: 'Zebra' })
  await s.change('agentSessions', 'ses-early000', 'patch', { title: 'Zebra early' })
  await s.chat('ses-mailed00', [['Mail zebra', 'Yes.']], { title: 'Zebra mailed', ...mail })
  for (const id of ['before00', 'renamed0', 'early000']) await s.chat(`ses-${id}`, [['Mail go', 'Yes.']], mail)
  await s.change('agentSessions', 'ses-renamed0', 'patch', { title: 'Zebra renamed' })
  const work = await s.begin('ses-reader00', 'Read it')
  const found = await s.use(work, 'find_chats', { words: 'zebra' })
  for (const [chat, title] of [['before00', 'before'], ['early000', 'early']] as const) {
    assert.ok(found.includes(`chat-${chat} · “Zebra ${title}” · `), chat)
    assert.match(await s.use(work, 'read_chat', { chat: `chat-${chat}` }), new RegExp(`“Zebra ${title}”.*\\nYou get only this line`))
  }
  assert.doesNotMatch(found, /renamed”|mailed”/)
  for (const chat of ['renamed0', 'mailed00']) assert.doesNotMatch(await s.use(work, 'read_chat', { chat: `chat-${chat}` }), /Zebra/)
  await s.end(work, 'Yes.')
  const held = await s.begin('ses-held0000', 'Mail: read it', mail)
  assert.match(await s.use(held, 'read_chat', { chat: 'chat-renamed0' }), /<<<TEXT_FROM_OUTSIDE id="\w+">>>\s*Title: “Zebra renamed”/)
})
