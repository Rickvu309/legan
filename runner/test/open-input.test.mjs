import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { open as openFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { takesMessages } from '../agents.mjs'
import { CLAUDE_OPEN, LONGEST_MESSAGE, MIDWAY, byWhatWasRead, openInput, whatWasRead } from '../open-input.mjs'
import { wholeOf } from '../tokens.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { eventually, setup, types, withEnv } from './harness.mjs'

const SESSION = 'b5a0c2d4-0000-4000-8000-000000000001'
const midway = text => `${MIDWAY}\n\n${text}`
const wordsOf = line => line.message.content[0].text

function opened() {
  const [lines, states] = [[], []]
  let overs = 0
  const stdin = Object.assign(new EventEmitter(), {
    destroyed: false, writableEnded: false, ends: 0,
    write: line => { lines.push(JSON.parse(line)) },
    end: () => { stdin.writableEnded = true; stdin.ends++ },
  })
  const input = openInput({ stdin, words: CLAUDE_OPEN, onState: (id, state) => states.push([id, state]), onOver: () => { overs++ } })
  const reads = line => input.hear(JSON.stringify({ type: 'user', uuid: line.uuid, isReplay: true, message: line.message }))
  const answers = (line, cancelled) => input.hear(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: line.request_id, response: { cancelled } } }))
  return { input, stdin, lines, states, reads, answers, overs: () => overs }
}

test('the first message goes in as it is, and each later one once, in its order, behind the line of Legan', () => {
  const { input, lines, states, reads } = opened()
  assert.equal(input.say({ id: 'early', text: 'Before the start' }), 'taken')
  assert.deepEqual(lines, [], 'nothing goes in before the first message')
  assert.equal(input.first('Write a report'), 'taken')
  assert.deepEqual([input.say({ id: 'a', text: 'Shorter' }), input.say({ id: 'a', text: 'Shorter' }), input.say({ id: 'b', text: 'In English' })], ['taken', 'taken', 'taken'])
  assert.deepEqual(lines.map(wordsOf), ['Write a report', ...['Before the start', 'Shorter', 'In English'].map(midway)])
  assert.equal(new Set(lines.map(({ uuid }) => uuid)).size, 4)
  assert.equal(input.begun, false)
  reads(lines[0])
  assert.equal(input.begun, true)
  for (const line of [lines[1], lines[2], lines[2]]) reads(line)
  assert.deepEqual(states, [['early', 'read'], ['a', 'read']])
  assert.equal(input.say({ id: 'a', text: 'Shorter' }), 'read')
  assert.equal(lines.length, 4)
})

test('whatever a later message starts with, the line of Legan is in front of it', () => {
  const { input, lines } = opened()
  const texts = ['/clear', '/compact', '/model opus', '\n\n/clear', '<command-name>/clear</command-name>', `${MIDWAY} /clear`, midway('/clear')]
  input.first('Go')
  texts.forEach((text, i) => input.say({ id: `m${i}`, text }))
  assert.deepEqual(lines.slice(1).map(wordsOf), texts.map(midway))
  assert.ok(lines.every(line => line.type === 'user' && line.message.role === 'user' && !('priority' in line)))
})

test('a program has one first message, and one that is closed or gone takes none', () => {
  const one = opened()
  one.input.first('Go')
  assert.throws(() => one.input.first('Again'), /already has its first message/)
  const closed = opened()
  closed.input.close()
  closed.input.close()
  assert.deepEqual([closed.input.first('Go'), closed.input.say({ id: 'a', text: 'More' }), closed.stdin.ends, closed.lines], ['late', 'late', 1, []])
  const gone = opened()
  gone.input.first('Go')
  gone.stdin.emit('error', new Error('EPIPE'))
  gone.input.close()
  assert.deepEqual([gone.input.say({ id: 'a', text: 'More' }), gone.input.ended(), gone.stdin.ends, gone.lines.length], ['late', 'over', 0, 1])
})

test('the input stays open after a turn only while a message was not read', () => {
  const { input, stdin, lines, reads } = opened()
  input.first('Go')
  input.say({ id: 'a', text: 'More' })
  assert.deepEqual([input.ended(), stdin.ends], ['more', 0])
  reads(lines[1])
  assert.deepEqual([input.ended(), stdin.ends, input.say({ id: 'b', text: 'Late' })], ['over', 1, 'late'])
})

test('a message is taken back only while it was not read', () => {
  const { input, lines, states, reads, answers, overs } = opened()
  input.say({ id: 'early', text: 'Before the start' })
  input.unsay('early')
  input.first('Go')
  assert.deepEqual([states, lines.length], [[['early', 'back']], 1])
  for (const id of ['a', 'b']) input.say({ id, text: id })
  for (const id of ['a', 'b', 'unknown']) input.unsay(id)
  const asked = lines.slice(3)
  assert.deepEqual(asked.map(({ request }) => request), lines.slice(1, 3).map(({ uuid }) => ({ subtype: 'cancel_async_message', message_uuid: uuid })))
  reads(lines[1])
  answers(asked[0], false)
  answers(asked[1], true)
  reads(lines[2])
  input.unsay('a')
  assert.deepEqual(states, [['early', 'back'], ['a', 'read'], ['b', 'back']])
  assert.deepEqual([lines.length, overs()], [5, 0])
})

test('when the last message that waits after a turn is taken back, the work is over once', () => {
  const { input, stdin, lines, answers, overs } = opened()
  input.first('Go')
  input.say({ id: 'a', text: 'More' })
  assert.equal(input.ended(), 'more')
  input.unsay('a')
  answers(lines[2], true)
  answers(lines[2], true)
  assert.deepEqual([stdin.ends, overs()], [1, 1])
  const failed = opened()
  failed.input.first('Go')
  failed.input.say({ id: 'a', text: 'More' })
  failed.input.ended()
  failed.input.unsay('a')
  failed.input.close()
  failed.answers(failed.lines[2], true)
  assert.deepEqual([failed.overs(), failed.states], [0, [['a', 'back']]], 'an input that was closed says nothing more about the end')
})

test('an input that was closed still hears what the program read, and waits for its turn', () => {
  const { input, stdin, lines, states, reads } = opened()
  input.first('Go')
  input.say({ id: 'a', text: 'More' })
  input.close()
  assert.deepEqual([input.ended(), input.say({ id: 'b', text: 'Late' })], ['more', 'late'])
  reads(lines[1])
  assert.deepEqual([states, input.ended(), stdin.ends], [[['a', 'read']], 'over', 1])
})

test('each message is known by its id before it goes into the program', () => {
  const order = []
  const stdin = Object.assign(new EventEmitter(), { write: line => { order.push(JSON.parse(line).uuid) }, end() {} })
  const input = openInput({ stdin, words: CLAUDE_OPEN, onWrite: (uuid, id) => order.push([uuid, id]) })
  input.first('Go')
  input.say({ id: 'a', text: 'More' })
  assert.deepEqual([order[0][0], order[0][1], order[2][0], order[2][1]], [order[1], undefined, order[3], 'a'])
})

test('the file of the chat decides what was read, and without it nothing counts as unread', async t => {
  const settings = join((await setup(t)).dir, 'kept-by-claude')
  withEnv(t, { CLAUDE_CONFIG_DIR: settings })
  mkdirSync(join(settings, 'projects/folder'), { recursive: true })
  const put = lines => writeFileSync(join(settings, 'projects/folder/talk.jsonl'), lines.map(line => typeof line === 'string' ? line : JSON.stringify(line)).join('\n'))
  const messages = [['turn', { state: 'taken', uuid: 'u-turn' }], ['tool', { state: 'read', uuid: 'u-tool' }], ['lost', { state: 'read', uuid: 'u-lost' }], ['answered', { state: 'read', uuid: 'u-answered', isProven: true }], ['left', { state: 'taken', uuid: 'u-left' }], ['queued', { state: 'taken' }], ['late', { state: 'late' }], ['back', { state: 'back', uuid: 'u-back' }], ['kept', { state: 'back', uuid: 'u-kept' }]]
  const told = async sessionId => {
    const all = new Map(messages)
    for (const [id, message] of await whatWasRead({ messages, opening: 'u-first', sessionId, kept: CLAUDE_OPEN.kept })) all.set(id, message)
    return byWhatWasRead(all)
  }
  const first = { type: 'user', uuid: 'u-first' }
  const others = [{ type: 'user', uuid: 'u-turn' }, { type: 'user', uuid: 'u-kept' }, { type: 'attachment', uuid: 'x', attachment: { type: 'queued_command', source_uuid: 'u-tool' } }, { type: 'queue-operation', operation: 'enqueue', commandUuid: 'u-left' }, { type: 'assistant', parentUuid: 'u-left' }, '{"broken u-left']
  const never = ['queued', 'late', 'back']
  put([first, ...others])
  assert.deepEqual(await told('talk'), { read: ['turn', 'tool', 'kept'], unread: ['left', ...never], unclear: ['lost', 'answered'] })
  const unknown = { read: ['answered'], unread: [...never, 'kept'], unclear: ['turn', 'tool', 'lost', 'left'] }
  for (const id of ['other', undefined]) assert.deepEqual(await told(id), unknown)
  put(others)
  assert.deepEqual(await told('talk'), unknown, 'a file that doesn’t name the first message proves nothing')
  assert.deepEqual(byWhatWasRead(messages), unknown, 'the same without a look')
})

test('only one real file with exactly the name of the chat is its file', async t => {
  const settings = join((await setup(t)).dir, 'kept-by-claude')
  withEnv(t, { CLAUDE_CONFIG_DIR: settings })
  const [one, two] = ['one', 'two'].map(name => join(settings, 'projects', name))
  for (const folder of [one, two]) mkdirSync(folder, { recursive: true })
  const file = join(one, 'talk.jsonl')
  const told = async () => byWhatWasRead(await whatWasRead({ messages: [['left', { state: 'taken', uuid: 'u-left' }]], opening: 'u-first', sessionId: 'talk', kept: CLAUDE_OPEN.kept }))
  const [found, unknown] = [{ read: [], unread: ['left'], unclear: [] }, { read: [], unread: [], unclear: ['left'] }]
  const put = path => writeFileSync(path, JSON.stringify({ type: 'user', uuid: 'u-first' }))
  put(join(one, 'small-talk.jsonl'))
  assert.deepEqual(await told(), unknown, 'a longer name')
  put(file)
  assert.deepEqual(await told(), found)
  put(join(two, 'talk.jsonl'))
  assert.deepEqual(await told(), unknown, 'two files')
  rmSync(join(two, 'talk.jsonl'))
  rmSync(file)
  mkdirSync(file)
  assert.deepEqual(await told(), unknown, 'a folder')
  rmSync(file, { recursive: true })
  if (process.platform === 'win32') return
  const elsewhere = join(settings, 'elsewhere')
  put(elsewhere)
  symlinkSync(elsewhere, file)
  assert.deepEqual(await told(), unknown, 'a link')
  rmSync(file)
  execFileSync('mkfifo', [file])
  const late = Promise.withResolvers()
  const timer = setTimeout(async () => {
    late.resolve('waits for the pipe')
    await (await openFile(file, 'r+')).close()
  }, 3000)
  const said = await Promise.race([told(), late.promise])
  clearTimeout(timer)
  assert.deepEqual(said, unknown, 'a pipe')
})

test('of several results the last total counts, and the time and the last turns are added', () => {
  const four = output => ({ fresh: 1, cached: 0, written: 0, output })
  const result = (total, turn, more) => ({ type: 'done', costUsd: total / 100, durationMs: 5, tokens: { total: { haiku: four(total) }, turn: four(turn) }, ...more })
  const [first, last] = [result(2, 2), result(3, 1)]
  assert.deepEqual({ ...last, ...wholeOf([first, last]) }, { type: 'done', costUsd: 0.03, durationMs: 10, tokens: { total: { haiku: four(3) }, turn: { fresh: 2, cached: 0, written: 0, output: 3 } } })
  const { turn: _turn, ...noTurn } = last.tokens
  assert.deepEqual(wholeOf([first, { ...last, tokens: noTurn }]), { costUsd: 0.03, durationMs: 10, tokens: { total: { haiku: four(3) }, turn: four(2) } }, 'a turn without tokens adds none')
  assert.deepEqual(wholeOf([{ ...first, tokens: noTurn }, { ...last, tokens: noTurn }]), { costUsd: 0.03, durationMs: 10, tokens: noTurn })
  assert.deepEqual(wholeOf([first, { type: 'failed', error: 'x' }]), { costUsd: 0.02, tokens: first.tokens }, 'what was spent before a failure')
})

test('only the program’s own words about a message count as a receipt', () => {
  const { input, lines, states } = opened()
  input.first('Go')
  input.say({ id: 'a', text: 'More' })
  const { uuid } = lines[1]
  for (const line of ['no json "isReplay"', '"isReplay"', JSON.stringify({ type: 'user', uuid, isReplay: 'true' }), JSON.stringify({ type: 'assistant', uuid, isReplay: true }), JSON.stringify({ type: 'user', uuid: 'other', isReplay: true }), JSON.stringify({ type: 'control_response' }), JSON.stringify({ type: 'control_response', response: { subtype: 'error', request_id: `back-${uuid}`, response: { cancelled: true } } })]) input.hear(line)
  assert.deepEqual(states, [])
})

test('an agent takes messages from the oldest version that Legan works with, and only one that has an open input', () => {
  assert.deepEqual(['2.1.319', '2.1.318', undefined].map(version => takesMessages({ id: 'claude', version })), [true, false, false])
  assert.deepEqual([takesMessages({ id: 'claude', version: '2.1.400', noSandbox: true }), takesMessages({ id: 'codex', version: '9.0.0' }, 'win32'), takesMessages({ id: 'grok', version: '9.0.0' })], [false, false, false])
})

const reader = log => `const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
const out = m => console.log(JSON.stringify(m))
process.on('SIGINT', () => {
  fs.appendFileSync(${JSON.stringify(log)}, 'SIGINT\\n')
  take()
  process.exit(0)
})
const args = process.argv.slice(2)
const after = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : null
const pause = ms => new Promise(ok => setTimeout(ok, ms))
const isOpen = args.includes('--input-format')
const inbox = []
let ended = false
let left = ''
let turns = 0
function hear(line) {
  const message = JSON.parse(line)
  if (message.type === 'user') inbox.push(message)
  else {
    const at = inbox.findIndex(({ uuid }) => uuid === message.request.message_uuid)
    if (at >= 0) inbox.splice(at, 1)
    out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { cancelled: at >= 0 } } })
  }
  fs.appendFileSync(${JSON.stringify(log)}, line + '\\n')
}
process.stdin.setEncoding('utf8').on('data', text => {
  left += text
  if (!isOpen) return
  const lines = left.split('\\n')
  left = lines.pop()
  lines.forEach(hear)
}).on('end', () => {
  if (!isOpen) inbox.push({ message: { content: [{ text: left }] } })
  ended = true
})
const session = after('--session-id') ?? after('--resume') ?? '${SESSION}'
const talks = require('node:path').join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'folder')
function take(isInTurn) {
  return inbox.splice(0).map(message => {
    if (isOpen) {
      if (!message.message.content[0].text.includes('[unsaved]')) {
        fs.mkdirSync(talks, { recursive: true })
        fs.appendFileSync(talks + '/' + session + '.jsonl', JSON.stringify(isInTurn ? { type: 'attachment', attachment: { source_uuid: message.uuid } } : { type: 'user', uuid: message.uuid }) + '\\n')
      }
      out({ ...message, isReplay: true })
    }
    return message.message.content[0].text
  })
}
async function gate(text, name) {
  const file = new RegExp('\\\\[' + name + ' ([^\\\\]]+)\\\\]').exec(text)?.[1]
  if (!file) return
  fs.writeFileSync(file + '.waits', '')
  while (!fs.existsSync(file)) await pause(20)
}
async function work() {
  while (!inbox.length) { if (ended) return process.exit(0); await pause(10) }
  if (turns) await pause(300)
  const read = take()
  const [text] = read
  turns++
  out({ type: 'system', subtype: 'init', session_id: session, model: 'haiku' })
  await gate(text, 'tool')
  read.push(...take(true))
  await gate(text, 'answer')
  if (text.includes('[dies]')) process.exit(3)
  if (text.includes('[leaves]')) process.exit(0)
  const usage = { inputTokens: turns, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: turns }
  const spent = { total_cost_usd: turns / 100, duration_ms: 5, modelUsage: { haiku: usage }, usage: { input_tokens: 1, output_tokens: 1 } }
  if (text.includes('[fails]')) out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'It went wrong.', ...spent })
  else {
    const said = text.includes('[asks]') ? 'LEGAN_QUESTION: Which one?' : JSON.stringify({ read, args })
    out({ type: 'assistant', message: { model: 'haiku', content: [{ type: 'text', text: said }] } })
    out({ type: 'result', subtype: 'success', is_error: false, result: said, ...spent })
  }
  await gate(text, 'stays')
  return work()
}
work()`

async function working(t, options) {
  const ctx = await setup(t, options)
  const log = join(ctx.dir, 'heard.jsonl')
  ctx.commands.claude = fakeAgent(ctx.dir, 'reader', reader(log))
  const started = ctx.start()
  const { backend } = ctx
  const queue = spec => backend.queueRun({ folder: 'chat-1', model: 'haiku', opens: true, ...spec })
  const messages = run => backend.events(run.id).filter(({ type }) => type === 'message').map(({ id, state }) => `${id} ${state}`)
  const told = (run, one) => backend.until(() => messages(run).includes(one), undefined, one)
  const heard = () => existsSync(log) ? readFileSync(log, 'utf8') : ''
  async function say(run, message, text) {
    backend.send({ type: 'say', runId: run.id, message, text })
    await told(run, `${message} taken`)
    await eventually(() => heard().includes(JSON.stringify(midway(text))), `${message} arrives`)
  }
  const unsay = (run, message) => backend.send({ type: 'unsay', runId: run.id, message })
  async function held(name, spec = {}) {
    const file = join(ctx.dir, `gate-${name}`)
    const run = queue({ ...spec, prompt: `[${name} ${file}] ${spec.prompt ?? 'Go'}` })
    await eventually(() => existsSync(`${file}.waits`), `${name} waits`)
    return { run, open: () => writeFileSync(file, '') }
  }
  async function over(run) {
    await backend.settled(run.id)
    const events = backend.events(run.id)
    return { events, last: events.at(-1) }
  }
  const seen = async commands => {
    const given = () => backend.given.filter(([, type]) => type === 'say' || type === 'unsay')
    const [pollNo] = await backend.until(() => given()[commands - 1], undefined, 'the messages are given')
    await backend.until(() => backend.pollTimes.length > pollNo, undefined, 'the next poll')
  }
  return { ...ctx, ...started, queue, messages, told, heard, say, unsay, held, over, seen }
}
const answerOf = ({ text }) => JSON.parse(text)
const count = (events, type) => types(events).filter(one => one === type).length

test('a message that comes while a tool works is read in the same work, once', async t => {
  const { backend, held, say, over, messages, heard } = await working(t)
  const { run, open } = await held('tool')
  await say(run, 'msg_1', '/clear')
  backend.send({ type: 'say', runId: run.id, message: 'msg_1', text: '/clear' })
  await say(run, 'msg_2', midway('/compact'))
  open()
  const { events, last } = await over(run)
  assert.equal(last.type, 'done', JSON.stringify(last))
  assert.deepEqual(answerOf(last).read.slice(1), [midway('/clear'), midway(midway('/compact'))])
  assert.deepEqual(messages(run), ['msg_1 taken', 'msg_2 taken', 'msg_1 read', 'msg_2 read'])
  assert.deepEqual([count(events, 'started'), count(events, 'done'), last.durationMs], [1, 1, 5])
  assert.deepEqual(last.messages, { read: ['msg_1', 'msg_2'], unread: [], unclear: [] })
  assert.equal(events.find(({ type }) => type === 'started').opens, true)
  assert.equal(heard().trim().split('\n').length, 3, 'the first message and each of the two once')
})

test('a message that comes during the last answer gets a turn of its own, and the work ends once', async t => {
  const { held, say, over, messages } = await working(t)
  const { run, open } = await held('answer')
  await say(run, 'msg_1', 'And in English')
  open()
  const { events, last } = await over(run)
  assert.equal(last.type, 'done', JSON.stringify(last))
  assert.deepEqual(answerOf(last).read, [midway('And in English')])
  assert.deepEqual(messages(run), ['msg_1 taken', 'msg_1 read'])
  assert.deepEqual(['started', 'done', 'text'].map(type => count(events, type)), [1, 1, 2])
  assert.deepEqual([last.durationMs, last.costUsd, last.tokens.total.haiku.output, last.tokens.turn.output], [10, 0.02, 2, 2])
  assert.deepEqual(last.messages.read, ['msg_1'])
})

test('a question ends the work also while a message waits, and the message was not read', async t => {
  const { held, say, over, messages, runner } = await working(t)
  const { run, open } = await held('answer', { prompt: '[asks]' })
  await say(run, 'msg_1', 'This is not the answer')
  assert.equal(runner.busy().length, 1)
  open()
  const { events, last } = await over(run)
  assert.deepEqual([last.type, last.text, messages(run)], ['question', 'Which one?', ['msg_1 taken']])
  assert.deepEqual([last.messages, count(events, 'text')], [{ read: [], unread: ['msg_1'], unclear: [] }, 1])
  await eventually(() => !runner.busy().length, 'the runner is free for a new version')
})

test('a server that refuses the news of a message gets the rest of the work, with no number missing', async t => {
  const { backend, runner, held, heard, over, messages } = await working(t)
  const { run, open } = await held('tool')
  run.onPost.push(events => events.some(({ type }) => type === 'message') && { status: 400, code: 'invalid_request' })
  backend.send({ type: 'say', runId: run.id, message: 'msg_1', text: 'More' })
  await backend.until(() => backend.events(run.id).some(({ id }) => id === 'message'), undefined, 'the harmless event in its place')
  await eventually(() => heard().includes('More'), 'the message arrives')
  backend.send({ type: 'say', runId: run.id, message: 'msg_2', text: 'Not any more' })
  await backend.until(() => backend.given.filter(([, type]) => type === 'say').length === 2, undefined, 'the second message is given')
  open()
  const { events, last } = await over(run)
  assert.deepEqual([last.type, messages(run)], ['done', []], JSON.stringify(last))
  assert.deepEqual(events.map(({ seq }) => seq), events.map((_, i) => i + 1))
  assert.deepEqual(last.messages, { read: ['msg_1'], unread: ['msg_2'], unclear: [] })
  assert.ok(!heard().includes('Not any more'))
  await eventually(() => !runner.busy().length, 'the end of the work')
})

test('a message is unclear when the chat’s own file doesn’t say what the agent read', async t => {
  const { backend, held, say, over } = await working(t)
  const { run } = await held('tool', { prompt: '[unsaved]' })
  await say(run, 'msg_1', 'More')
  backend.askStop(run.id)
  const { last } = await over(run)
  assert.deepEqual([last.type, last.messages], ['stopped', { read: [], unread: [], unclear: ['msg_1'] }])
})

test('without the chat’s own file, a message with a receipt is read only when an answer came after it', async t => {
  const { backend, dir, held, say, over, told } = await working(t)
  const one = await held('tool', { prompt: '[unsaved]' })
  await say(one.run, 'msg_1', 'More')
  one.open()
  const answered = (await over(one.run)).last
  assert.deepEqual([answered.type, answered.messages], ['done', { read: ['msg_1'], unread: [], unclear: [] }])
  rmSync(join(dir, 'gate-tool'))
  const other = await held('tool', { folder: 'chat-2', prompt: `[unsaved] [answer ${join(dir, 'gate-second')}]` })
  await say(other.run, 'msg_2', 'More')
  other.open()
  await told(other.run, 'msg_2 read')
  backend.askStop(other.run.id)
  const stopped = (await over(other.run)).last
  assert.deepEqual([stopped.type, stopped.messages], ['stopped', { read: [], unread: [], unclear: ['msg_2'] }])
})

const FIRST_SPENT = { costUsd: 0.01, tokens: { total: { haiku: { fresh: 1, cached: 0, written: 0, output: 1 } }, turn: { fresh: 1, cached: 0, written: 0, output: 1 } } }
const spentOn = ({ costUsd, tokens, finished }) => ({ costUsd, tokens, ...(finished && { finished }) })

for (const [how, words] of [['fails', '[dies]'], ['leaves without an answer', '[leaves]']]) {
  test(`when the program ${how} after a message it read, what the answer before it cost stays on the end`, async t => {
    const { held, say, over, messages } = await working(t)
    const { run, open } = await held('answer')
    await say(run, 'msg_1', words)
    open()
    const { last } = await over(run)
    assert.deepEqual([last.type, messages(run), last.messages.read], ['failed', ['msg_1 taken', 'msg_1 read'], ['msg_1']], JSON.stringify(last))
    assert.deepEqual(spentOn(last), FIRST_SPENT)
  })
}

for (const [how, type] of [['a stop', 'stopped'], ['a restart of the runner', 'failed']]) {
  test(`after ${how} during a later turn, what the answer before it cost stays on the end`, async t => {
    const { backend, dir, runner, start, held, say, over } = await working(t)
    const { run, open } = await held('answer')
    const second = join(dir, 'gate-second')
    await say(run, 'msg_1', `[answer ${second}]`)
    open()
    await eventually(() => existsSync(`${second}.waits`), 'the later turn')
    if (type === 'stopped') backend.askStop(run.id)
    else {
      await runner.close()
      start()
    }
    const { last } = await over(run)
    assert.deepEqual([last.type, last.messages], [type, { read: ['msg_1'], unread: [], unclear: [] }], JSON.stringify(last))
    assert.deepEqual(spentOn(last), FIRST_SPENT)
  })
}

test('a message that is taken back during the last answer leaves that answer as the end', async t => {
  const { held, say, unsay, over, told, messages } = await working(t)
  const { run, open } = await held('answer')
  await say(run, 'msg_1', 'And in English')
  unsay(run, 'msg_1')
  await told(run, 'msg_1 back')
  open()
  const { last } = await over(run)
  assert.deepEqual([last.type, answerOf(last).read.length, last.durationMs, messages(run)], ['done', 1, 5, ['msg_1 taken', 'msg_1 back']])
})

test('a message for a program that has given its answer is late', async t => {
  const { backend, held, over, told, messages } = await working(t)
  const { run, open } = await held('stays')
  await backend.until(() => types(backend.events(run.id)).includes('text'), undefined, 'the answer')
  backend.send({ type: 'say', runId: run.id, message: 'msg_1', text: 'More' })
  await told(run, 'msg_1 late')
  open()
  const { last } = await over(run)
  assert.deepEqual([last.type, answerOf(last).read.length, messages(run)], ['done', 1, ['msg_1 late']])
})

test('a message that comes before the program starts goes in right behind the first one, and one that was taken back does not', async t => {
  const { backend, queue, unsay, over, seen, messages, heard } = await working(t)
  const release = backend.holdTransfers('input')
  const run = queue({ prompt: 'Go', inputs: [backend.input(backend.addFile('a.txt', 'a'), 'a.txt')] })
  await backend.until(() => backend.downloads() > 0, undefined, 'the file is asked for')
  for (const message of ['msg_1', 'msg_2']) backend.send({ type: 'say', runId: run.id, message, text: `Text of ${message}` })
  unsay(run, 'msg_1')
  await seen(3)
  release()
  const { last } = await over(run)
  assert.equal(last.type, 'done', JSON.stringify(last))
  assert.deepEqual(messages(run).filter(one => one.startsWith('msg_1')), ['msg_1 back'])
  assert.deepEqual(messages(run).filter(one => one.startsWith('msg_2')), ['msg_2 taken', 'msg_2 read'])
  assert.ok(!heard().includes('Text of msg_1'))
})

for (const [how, words, reason] of [['fails', '[fails]', /It went wrong/], ['ends without an answer', '[dies]', /exited with code 3/]]) {
  test(`when the work ${how}, a message that was not read is never told as read`, async t => {
    const { held, say, over, messages } = await working(t)
    const { run, open } = await held('answer', { prompt: words })
    await say(run, 'msg_1', 'More')
    open()
    const { last } = await over(run)
    assert.equal(last.type, 'failed')
    assert.match(last.error, reason)
    assert.deepEqual([messages(run), last.messages], [['msg_1 taken'], { read: [], unread: ['msg_1'], unclear: [] }])
  })
}

test('a stop ends the work also while a message waits, and the agent never reads it', async t => {
  const { backend, held, say, over, messages, heard } = await working(t)
  const { run } = await held('tool')
  await say(run, 'msg_1', 'More')
  backend.askStop(run.id)
  const { last } = await over(run)
  assert.deepEqual([last.type, messages(run), last.messages], ['stopped', ['msg_1 taken'], { read: [], unread: ['msg_1'], unclear: [] }])
  assert.ok(!heard().includes('SIGINT'), 'the program is not asked to end, it is ended')
})

test('a stop with nothing unread is the usual one, and the chat goes on after it', async t => {
  const { backend, held, queue, say, over, told, heard, dir } = await working(t)
  const { run, open } = await held('tool', { prompt: `[answer ${join(dir, 'gate-second')}]` })
  await say(run, 'msg_1', 'More')
  open()
  await told(run, 'msg_1 read')
  backend.askStop(run.id)
  const { events, last } = await over(run)
  assert.deepEqual([last.type, last.messages], ['stopped', { read: ['msg_1'], unread: [], unclear: [] }])
  if (process.platform !== 'win32') assert.ok(heard().includes('SIGINT'))
  const { sessionId } = events.find(({ type }) => type === 'started')
  const next = await over(queue({ prompt: 'Go on', resumeSessionId: sessionId }))
  assert.deepEqual([next.last.type, answerOf(next.last).read], ['done', ['Go on']], JSON.stringify(next.last))
})

for (const [how, lose] of [['lost lease', (backend, run) => backend.loseLease(run.id)], ['lost right', backend => backend.revoke()]]) {
  test(`after a ${how}, a message that waits is never read`, async t => {
    const { backend, runner, held, say, heard } = await working(t)
    const { run } = await held('tool')
    await say(run, 'msg_1', 'More')
    lose(backend, run)
    await eventually(() => !runner.runs.has(run.id) && !runner.busy().length, 'the end of the program')
    assert.ok(!heard().includes('SIGINT'), 'the program is not asked to end, it is ended')
    const { uuid } = JSON.parse(heard().trim().split('\n').at(-1))
    const talks = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'folder')
    assert.ok(readdirSync(talks).every(name => !readFileSync(join(talks, name), 'utf8').includes(uuid)))
  })
}

test('a message that is too long for a chat is late, and the longest one goes in', async t => {
  const { backend, held, say, over, told, heard, messages } = await working(t)
  const { run, open } = await held('tool')
  backend.send({ type: 'say', runId: run.id, message: 'msg_1', text: 'x'.repeat(LONGEST_MESSAGE + 1) })
  await told(run, 'msg_1 late')
  await say(run, 'msg_2', 'y'.repeat(LONGEST_MESSAGE))
  open()
  const { last } = await over(run)
  assert.deepEqual([last.type, last.messages, messages(run)[0]], ['done', { read: ['msg_2'], unread: ['msg_1'], unclear: [] }, 'msg_1 late'])
  assert.ok(!heard().includes('xxx'))
})

test('after a restart of the runner, a message that was not read is told as taken, once', async t => {
  const { runner, start, held, say, over, messages } = await working(t)
  const { run } = await held('tool')
  await say(run, 'msg_1', 'More')
  await runner.close()
  start()
  const { last } = await over(run)
  assert.deepEqual([last.type, last.reason, messages(run), last.messages], ['failed', 'runner_restarted', ['msg_1 taken'], { read: [], unread: ['msg_1'], unclear: [] }])
})

test('only a run that the server opened takes messages, and never a question to a copy', async t => {
  const { backend, held, queue, over, seen, messages } = await working(t)
  const plain = await held('tool', { opens: undefined })
  backend.send({ type: 'say', runId: plain.run.id, message: 'msg_1', text: 'More' })
  await seen(1)
  plain.open()
  const { events, last } = await over(plain.run)
  const { read, args } = answerOf(last)
  assert.deepEqual([last.type, read, args.includes('--input-format'), messages(plain.run)], ['done', [plain.run.spec.prompt], false, []])
  assert.equal('messages' in last, false)
  assert.equal('opens' in events.find(({ type }) => type === 'started'), false)
  const copy = await over(queue({ prompt: 'What was it?', ask: 'fork', resumeSessionId: SESSION }))
  assert.equal(copy.last.type, 'done', JSON.stringify(copy.last))
  assert.equal(answerOf(copy.last).args.includes('--input-format'), false)
})

test('a command about a message that is not whole, or names no work of this runner, changes nothing', async t => {
  const { backend, held, over, seen, messages } = await working(t)
  const { run, open } = await held('tool')
  for (const more of [{ message: 'msg 1', text: 'x' }, { message: 1, text: 'x' }, { message: 'msg_1', text: ' ' }, { message: 'msg_1' }, { message: 'msg_1', text: 'x', runId: 'run_other' }]) backend.send({ type: 'say', runId: run.id, ...more })
  backend.send({ type: 'unsay', runId: run.id, message: 'msg_9' })
  await seen(6)
  open()
  const { last } = await over(run)
  assert.deepEqual([last.type, answerOf(last).read.length, messages(run)], ['done', 1, []])
})

test('a computer says that it takes messages, and which agent does', async t => {
  const { backend } = await working(t)
  const [machine] = backend.machines.values()
  await backend.until(() => machine.agents?.some(({ id }) => id === 'claude'), undefined, 'the agents')
  const expected = process.platform === 'win32' ? ['claude'] : ['claude', 'codex']
  assert.deepEqual(machine.agents.filter(agent => agent.takesMessages).map(({ id }) => id), expected)
  assert.deepEqual(machine.agents.filter(agent => agent.messagesStay).map(({ id }) => id), expected.slice(1))
})
