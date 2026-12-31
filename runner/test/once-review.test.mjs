import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { CLAUDE_OPEN, byWhatWasRead, whatWasRead } from '../open-input.mjs'
import { claudeTokens, wholeOf } from '../tokens.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { eventually, setup } from './harness.mjs'

const SESSION = 'b5a0c2d4-0000-4000-8000-0000000000ac'
const line = value => JSON.stringify(value)
const user = uuid => line({ type: 'user', uuid })
const four = output => ({ fresh: 1, cached: 0, written: 0, output })

function place(root, name) {
  const dir = join(root, name)
  mkdirSync(join(dir, 'projects', 'folder'), { recursive: true })
  return dir
}

function put(dir, session, ...rows) {
  writeFileSync(join(dir, 'projects', 'folder', `${session}.jsonl`), `${rows.join('\n')}\n`)
}

async function told(dir, messages, sessionId = SESSION) {
  const previous = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = dir
  try {
    const all = new Map(messages)
    for (const [id, message] of await whatWasRead({ messages, opening: 'u-first', sessionId, kept: CLAUDE_OPEN.kept })) all.set(id, message)
    return byWhatWasRead(all)
  } finally {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = previous
  }
}

test('a chat file that has the message counts that message as read', async t => {
  const root = mkdtempSync(join(tmpdir(), 'leg-once-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = place(root, 'file')
  put(dir, SESSION, user('u-first'), user('u-turn'), line({ type: 'attachment', attachment: { source_uuid: 'u-tool' } }), line({ type: 'queue-operation', commandUuid: 'u-left' }), line({ type: 'user', uuid: 'other', message: { content: [{ text: 'u-lost' }] } }), '{"type":"user","uuid":"u-cut"')
  const lists = await told(dir, [
    ['turn', { state: 'taken', uuid: 'u-turn' }],
    ['tool', { state: 'read', uuid: 'u-tool' }],
    ['lost', { state: 'read', uuid: 'u-lost' }],
    ['left', { state: 'taken', uuid: 'u-left' }],
    ['cut', { state: 'read', uuid: 'u-cut' }],
  ])
  assert.deepEqual(lists, { read: ['turn', 'tool'], unread: ['left'], unclear: ['lost', 'cut'] })
})

test('a chat file that cannot be read does not count a receipt as read', async t => {
  const root = mkdtempSync(join(tmpdir(), 'leg-once-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const messages = [['lost', { state: 'read', uuid: 'u-lost' }], ['left', { state: 'taken', uuid: 'u-left' }]]
  const missing = place(root, 'missing')
  const noOpening = place(root, 'no-opening')
  put(noOpening, SESSION, user('u-turn'))
  const directory = place(root, 'directory')
  mkdirSync(join(directory, 'projects', 'folder', `${SESSION}.jsonl`))
  const got = {
    missing: await told(missing, messages),
    noOpening: await told(noOpening, messages),
    directory: await told(directory, messages),
  }
  const calledRead = Object.entries(got).filter(([, lists]) => lists.read.includes('lost')).map(([name]) => name)
  assert.deepEqual(calledRead, [], JSON.stringify(got))
})

test('a link named like the chat file does not count a missing message as unread', async t => {
  const root = mkdtempSync(join(tmpdir(), 'leg-once-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = place(root, 'linked')
  const other = join(root, 'other-program.txt')
  writeFileSync(other, `${user('u-first')}\n`)
  try {
    symlinkSync(other, join(dir, 'projects', 'folder', `${SESSION}.jsonl`))
  } catch (error) {
    return t.skip(error.code ?? 'no symlink')
  }
  const lists = await told(dir, [['left', { state: 'taken', uuid: 'u-left' }], ['lost', { state: 'read', uuid: 'u-lost' }]])
  assert.equal(lists.unread.includes('left'), false, JSON.stringify(lists))
})

test('a message the chat file still has is not unread', async t => {
  const root = mkdtempSync(join(tmpdir(), 'leg-once-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = place(root, 'back')
  put(dir, SESSION, user('u-first'), user('u-turn'))
  const lists = await told(dir, [['turn', { state: 'taken', uuid: 'u-turn' }], ['backInFile', { state: 'back', uuid: 'u-turn' }]])
  assert.deepEqual({ read: lists.read, backUnread: lists.unread.includes('backInFile') }, { read: ['turn'], backUnread: false }, JSON.stringify(lists))
})

test('of two results the last total stays and the turns add', () => {
  const first = { type: 'done', costUsd: 0.02, durationMs: 5, tokens: { total: { haiku: four(2) }, turn: four(2) } }
  const last = { type: 'done', costUsd: 0.03, durationMs: 5, tokens: { total: { haiku: four(3) }, turn: four(1) } }
  const end = { ...last, ...wholeOf([first, last]) }
  assert.deepEqual(end, { type: 'done', costUsd: 0.03, durationMs: 10, tokens: { total: { haiku: four(3) }, turn: { fresh: 2, cached: 0, written: 0, output: 3 } } })
})

test('a turn that wrote no output tokens is still added', () => {
  const spent = claudeTokens({
    modelUsage: { haiku: { inputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 0 } },
    usage: { input_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0 },
  })
  const first = { type: 'done', costUsd: 0.02, durationMs: 5, tokens: { total: { haiku: four(2) }, turn: four(2) } }
  const last = { type: 'done', costUsd: 0.03, durationMs: 5, ...spent, tokens: { ...spent.tokens, total: { haiku: four(2) } } }
  const end = { ...last, ...wholeOf([first, last]) }
  assert.equal(end.tokens.turn?.output, 2, JSON.stringify({ costUsd: end.costUsd, durationMs: end.durationMs, tokens: end.tokens }))
  assert.equal(end.costUsd, 0.03)
  assert.equal(end.durationMs, 10)
})

test('a result that came before a failure still counts on the failure', () => {
  const first = { type: 'done', costUsd: 0.02, durationMs: 5, tokens: { total: { haiku: four(2) }, turn: four(2) } }
  const failed = { type: 'failed', error: 'x' }
  const end = { ...failed, ...wholeOf([first, failed]) }
  assert.equal(end.tokens?.total?.haiku?.output, 2, JSON.stringify(end))
  assert.equal(end.costUsd, 0.02)
})

const heldReader = log => `const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
const out = m => console.log(JSON.stringify(m))
process.on('SIGINT', () => {})
const pause = ms => new Promise(ok => setTimeout(ok, ms))
const session = ${JSON.stringify(SESSION)}
const talks = require('node:path').join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'folder')
const inbox = []
let left = ''
function hear(row) {
  const message = JSON.parse(row)
  if (message.type !== 'user') return
  inbox.push(message)
  fs.appendFileSync(${JSON.stringify(log)}, row + '\\n')
}
process.stdin.setEncoding('utf8').on('data', text => {
  left += text
  const rows = left.split('\\n')
  left = rows.pop()
  for (const row of rows) if (row) hear(row)
})
async function work() {
  while (!inbox.length) await pause(10)
  const first = inbox.shift()
  fs.mkdirSync(talks, { recursive: true })
  fs.appendFileSync(talks + '/' + session + '.jsonl', JSON.stringify({ type: 'user', uuid: first.uuid }) + '\\n')
  out({ type: 'system', subtype: 'init', session_id: session, model: 'haiku' })
  out({ ...first, isReplay: true })
  const gate = /\\[held ([^\\]]+)\\]/.exec(first.message.content[0].text)?.[1]
  fs.writeFileSync(gate + '.waits', '')
  while (!fs.existsSync(gate)) await pause(20)
  while (!inbox.length) await pause(10)
  const usage = { inputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 2 }
  out({ type: 'assistant', message: { model: 'haiku', content: [{ type: 'text', text: 'ANSWER-TEXT' }] } })
  out({ type: 'result', subtype: 'success', is_error: false, result: 'ANSWER-TEXT', total_cost_usd: 0.02, duration_ms: 5, modelUsage: { haiku: usage }, usage: { input_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 2 } })
  out({ ...inbox.shift(), isReplay: true })
  await pause(50)
  process.exit(0)
}
work()
`

test('a result that waited for a message is the end once that message is read', async t => {
  const ctx = await setup(t)
  const log = join(ctx.dir, 'heard.jsonl')
  ctx.commands.claude = fakeAgent(ctx.dir, 'reader', heldReader(log))
  const { backend } = ctx
  ctx.start()
  const file = join(ctx.dir, 'gate-held')
  const run = backend.queueRun({ folder: 'chat-1', model: 'haiku', opens: true, prompt: `[held ${file}] Go` })
  await eventually(() => existsSync(`${file}.waits`), 'the program is ready')
  backend.send({ type: 'say', runId: run.id, message: 'msg_1', text: 'While you work' })
  await backend.until(() => backend.events(run.id).some(({ type, id, state }) => type === 'message' && id === 'msg_1' && state === 'taken'), undefined, 'the message is taken')
  await eventually(() => existsSync(log) && readFileSync(log, 'utf8').includes('While you work'), 'the message arrives')
  writeFileSync(file, '')
  await backend.settled(run.id)
  const events = backend.events(run.id)
  const last = events.at(-1)
  const seen = { type: last?.type, error: last?.error, costUsd: last?.costUsd, durationMs: last?.durationMs, output: last?.tokens?.total?.haiku?.output, turn: last?.tokens?.turn?.output, messages: last?.messages }
  assert.deepEqual(seen, { type: 'done', error: undefined, costUsd: 0.02, durationMs: 5, output: 2, turn: 2, messages: { read: [], unread: [], unclear: ['msg_1'] } }, JSON.stringify(seen))
})
