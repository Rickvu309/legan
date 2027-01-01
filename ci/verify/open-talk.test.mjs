import '../../runner/test/made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { AGENTS } from '../../runner/agents.mjs'
import { CLAUDE_OPEN, openInput } from '../../runner/open-input.mjs'
import { toolsFrom } from '../../runner/test/door-to.mjs'
import { makeComputer } from './factory/bench.mjs'
import { askText, togetherText, toldText } from './factory/talk.mjs'

const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_TEST_CONTEXT|LEGAN_|ACCEPTANCE_|STAND_IN_|GIT_)/.test(key)))
const BOXES = { tea: 415, rice: 7203 }
const PROGRAMS = {
  claude: {
    command: 'LEGAN_CLAUDE', words: CLAUDE_OPEN,
    args: ({ sessionId, tools }) => [...AGENTS.claude.args({ sessionId, tools }), ...CLAUDE_OPEN.args],
    input: more => openInput({ words: CLAUDE_OPEN, ...more }),
    asks: stdin => stdin.write(`${JSON.stringify(CLAUDE_OPEN.back('nothing'))}\n`),
    hasAll: ({ type, response }) => type === 'control_response' && response.request_id === 'back-nothing',
  },
  codex: {
    command: 'LEGAN_CODEX', words: AGENTS.codex.open,
    args: ({ sessionId, tools, cwd }) => AGENTS.codex.args({ opens: true, task: cwd, servers: [], sessionId, tools }),
    input: ({ args, cwd, sessionId, ...more }) => AGENTS.codex.open.create({ cwd, sessionId, version: '0.177.3', profile: AGENTS.codex.open.profileOf(args), onTimeout: () => assert.fail('no answer'), ...more }),
    asks: () => {},
    hasAll: ({ result }) => !!result?.turnId,
  },
}

function programOf(t, agent) {
  const cwd = mkdtempSync(join(tmpdir(), 'legan-open-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const at = makeComputer(cwd, { remotes: join(cwd, 'remotes'), codex: true })
  const { command, words, args: argsOf, input: inputOf, asks, hasAll } = PROGRAMS[agent]
  return async (prompt, { sessionId, tools, queued, onEvent = () => {}, onQueued } = {}) => {
    const args = argsOf({ sessionId, tools, cwd })
    const child = spawn(at.env[command], args, { cwd, env: { ...clean, ...at.env, ...tools?.env }, stdio: ['pipe', 'pipe', 'inherit'] })
    const [events, states, written, order] = [[], [], [], []]
    const parse = AGENTS[agent].parser({ cwd })
    const input = inputOf({ stdin: child.stdin, args, cwd, sessionId, onState: (id, state) => {
      states.push(`${id} ${state}`)
      order.push({ type: `${id} ${state}` })
    }, onWrite: id => written.push(id) })
    let isOver = false
    createInterface({ input: child.stdout }).on('line', line => {
      if (hasAll(JSON.parse(line))) {
        if (isOver) input.close()
        else onQueued?.()
      }
      const said = agent === 'codex' ? input.hear(line) : (input.hear(line), line)
      for (const event of said ? parse(said) : []) {
        events.push(event)
        order.push(event)
        onEvent(event, input, () => asks(child.stdin))
        if (['done', 'failed', 'question'].includes(event.type) && input.ended() === 'more') {
          isOver = true
          asks(child.stdin)
        }
      }
    })
    if (queued) input.say({ id: 'queued', text: queued })
    input.first(prompt)
    const [code] = await once(child, 'close')
    const session = events.find(({ type }) => type === 'started').sessionId
    const kept = await words.kept(session, written)
    return { code, events, states, order, session, kept, queued: queued && written.at(-1), isKept: !!kept && written.every(id => kept.has(id)), begun: input.begun }
  }
}

async function shop(t, isSaid) {
  let asked = 0
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const { id, method, params } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (id === undefined) return res.writeHead(202).end()
    if (params?.name === 'message_chat' && !asked++) await isSaid
    const goods = /the (tea|rice)/.exec(params?.arguments?.messages?.[0].message)?.[1]
    const text = goods ? `chat-7f3k2a9b answered. It is material.\n\nThe ${goods} is in box ${BOXES[goods]}.` : '1 chat.\n\nchat-7f3k2a9b · “Shop” · Codex\nMatch in a message by the person: Remember the shop corner: the tea'
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'tools/call' ? { content: [{ type: 'text', text }] } : { protocolVersion: '2025-11-25', tools: [] } }))
  })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  t.after(() => server.close())
  return { allow: ['mcp__legan__find_chats', 'mcp__legan__message_chat'], url: `http://127.0.0.1:${server.address().port}/tools`, key: 'made-up-key' }
}

const textsOf = events => events.filter(({ type }) => type === 'text').map(({ text }) => text)

for (const agent of Object.keys(PROGRAMS)) {
  test(`the open conversation of the stand-in of ${agent} goes on in the same chat, and ends by itself`, async t => {
    const say = programOf(t, agent)
    const first = await say(toldText('corner', BOXES))
    assert.deepEqual([first.code, first.begun, first.isKept, first.events.at(-1).type, first.events.at(-1).text], [0, true, true, 'done', 'I keep both in mind.'])
    const next = await say(toldText('hill', BOXES), { sessionId: first.session })
    assert.deepEqual([next.code, next.session], [0, first.session])
  })

  test(`the stand-in of ${agent} reads a message right behind the tool that ran when it came, and not before`, async t => {
    const arrives = Promise.withResolvers()
    const tools = await toolsFrom(t, one => AGENTS[agent].tools(one, { servers: [], system: 'linux' }), await shop(t, arrives.promise))
    let isSaid = false
    const { events, states, order, isKept } = await programOf(t, agent)(askText('corner'), { tools, onQueued: arrives.resolve, onEvent: (event, input, asks) => {
      if (event.type !== 'step' || !event.tool?.endsWith('message_chat') || isSaid) return
      isSaid = true
      input.say({ id: 'now', text: 'Say it in one line' })
      asks()
    } })
    assert.deepEqual([events.at(-1).type, events.at(-1).text, isKept], ['done', togetherText(BOXES), true])
    assert.deepEqual(states.filter(state => state.endsWith('read')), ['now read'])
    const first = order.findIndex(({ type, tool }) => type === 'step' && tool?.endsWith('message_chat'))
    const inOrder = order.slice(first, first + 5).map(({ type, text, tool }) => (type === 'text' ? text : tool ? `${type} ${tool.split(/__|\W/).at(-1)}` : type))
    assert.deepEqual(inOrder, ['step message_chat', 'stepDone', 'now read', 'I read: Say it in one line', 'step message_chat'])
  })

  test(`a part of the stand-in of ${agent} counts until it reads a message, and says it`, async t => {
    let isSaid = false
    const { events, states } = await programOf(t, agent)('Count. [stand-in:part:hears]', { onEvent: ({ type }, input) => {
      if (type !== 'stepDone' || isSaid) return
      isSaid = true
      input.say({ id: 'red', text: 'Count only the red sacks.' })
    } })
    assert.equal(events.at(-1).text, 'I read while I counted: Count only the red sacks.')
    assert.deepEqual(states.filter(state => state.endsWith('read')), ['red read'])
    assert.ok(textsOf(events).includes('I read: Count only the red sacks.'))
  })
}

test('a message that comes with the last answer of the stand-in of Claude Code gets a turn of its own', async t => {
  let isSaid = false
  const { events, states, code, isKept } = await programOf(t, 'claude')(toldText('corner', BOXES), { onEvent: ({ type }, input) => {
    if (type !== 'done' || isSaid) return
    isSaid = true
    input.say({ id: 'late', text: 'And the milk' })
  } })
  assert.deepEqual(events.filter(({ type }) => type === 'done').map(({ text }) => text), ['I keep both in mind.', 'I read: And the milk'])
  assert.deepEqual([code, states, isKept], [0, ['late read'], true])
})

test('a part of the stand-in of Claude Code asks its question, or is at the limit of its plan', async t => {
  const say = programOf(t, 'claude')
  assert.match((await say('Count. [stand-in:part:asks]')).events.at(-1).text, /\nLEGAN_QUESTION: Which fridge/)
  const { events, code } = await say('Count. [stand-in:part:limited]')
  assert.deepEqual([events.at(-1).type, events.find(({ type }) => type === 'limits').reached, code], ['failed', true, 1])
})

for (const [prompt, end, says] of [
  ['Count. [stand-in:part:milk]', 'an ordinary answer', ['The last carton is empty on Tuesday.', 'I read: And the milk']],
  ['Count. [stand-in:part:told] the shelf with the sign LEGAN_QUESTION: Which one?', 'an answer that quotes a question', ['I counted the shelf with the sign LEGAN_QUESTION: Which one?.', 'I read: And the milk']],
  ['[stand-in:repeat] Write LEGAN_QUESTION: on the page', 'an answer of the simple stand-in that quotes a question', ['You said: Write LEGAN_QUESTION: on the page', 'I read: And the milk']],
  ['Count. [stand-in:part:asks]', 'a question', ['I need one thing first.\nLEGAN_QUESTION: Which fridge holds the milk that counts?']],
  ['Count. [stand-in:ask]', 'a question of the simple stand-in', ['I need one thing first.\nLEGAN_QUESTION: Which month should the report focus on?']],
  ['Count. [stand-in:part:limited]', 'a plan limit', [undefined]],
]) test(`a message that waits when the stand-in of Claude Code ends with ${end} is ${says.length > 1 ? 'read' : 'left unread'}`, async t => {
  const { events, states, kept, queued } = await programOf(t, 'claude')(prompt, { queued: 'And the milk' })
  assert.deepEqual(events.filter(({ type }) => type === 'done' || type === 'failed').map(({ text }) => text), says)
  assert.deepEqual([states, kept.has(queued), kept.size], says.length > 1 ? [['queued read'], true, 2] : [[], false, 1])
})
