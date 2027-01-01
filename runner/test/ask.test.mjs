import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs, { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { dueFor, goneOnIn, madeSince, rememberCopies } from '../copies.mjs'
import { claudeArgs, codexArgs, codexProfileOf, forks, grokArgs } from '../agents.mjs'
import { CHECK_FILE } from '../files.mjs'
import { COPY_FOLDER } from '../copy.mjs'
import { clearLeft, grokHome, openGrokHome } from '../grok-home.mjs'
import { copyConversation } from '../grok-session.mjs'
import { codexTools } from '../tools.mjs'
import { calls, fakeAgent } from './fake-agents.mjs'
import { eventually, setup, withEnv } from './harness.mjs'
import { UNIX, withGrok } from './with-grok.mjs'

const [FIRST, OTHER] = ['b5a0c2d4-0000-4000-8000-000000000001', 'b5a0c2d4-0000-4000-8000-000000000002']
const last = list => list.at(-1)
const copyIn = events => events.find(({ type }) => type === 'started')?.sessionId
const after = (args, flag) => args[args.indexOf(flag) + 1]

const TALKER = `const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
const out = m => console.log(JSON.stringify(m))
const args = process.argv.slice(2)
const resume = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null
const forked = args.includes('--fork-session')
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', async () => {
  out({ type: 'system', subtype: 'init', session_id: prompt.includes('[third]') ? '${OTHER}' : forked && !prompt.includes('[stays]') ? args[args.indexOf('--session-id') + 1] : resume ?? '${FIRST}', model: 'haiku' })
  const hold = /\\[until (\\S+)\\]/.exec(prompt)?.[1]
  if (hold) { fs.writeFileSync(hold + '.waits', ''); while (!fs.existsSync(hold)) await new Promise(ok => setTimeout(ok, 20)) }
  if (prompt.includes('[write]')) fs.writeFileSync('made.md', '# Made')
  if (prompt.includes('[reads-check]')) {
    out({ type: 'assistant', message: { model: 'haiku', content: [{ type: 'tool_use', id: 'c1', name: 'Read', input: { file_path: process.cwd() + '/${CHECK_FILE}' } }] } })
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'read' }] } })
  }
  const text = prompt.includes('[ask]') ? 'LEGAN_QUESTION: Which one?' : JSON.stringify({ prompt, args, cwd: process.cwd(), files: fs.readdirSync('.').sort() })
  out({ type: 'assistant', message: { model: 'haiku', content: [{ type: 'text', text }] } })
  out({ type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0, duration_ms: 1 })
})`

async function talking(t) {
  const ctx = await setup(t)
  ctx.commands.claude = fakeAgent(ctx.dir, 'talker', TALKER)
  const started = ctx.start()
  const folder = join(ctx.home.tasks, 'chat-1')
  const queue = spec => ctx.backend.queueRun({ folder: 'chat-1', model: 'haiku', ...spec })
  const over = async run => { await ctx.backend.settled(run.id); return ctx.backend.events(run.id) }
  const ask = spec => over(queue({ prompt: 'What was it?', ask: 'fork', resumeSessionId: FIRST, ...spec }))
  const held = async (name, spec) => {
    const file = join(ctx.dir, name)
    const run = queue({ ...spec, prompt: `${spec.prompt} [until ${file}]` })
    await eventually(() => existsSync(`${file}.waits`), `${name} waits`)
    return { run, open: () => writeFileSync(file, '') }
  }
  return { ...ctx, ...started, folder, queue, over, ask, held }
}

test('a question is answered from a copy while the chat itself works, and only the chat sends its files', async t => {
  const { backend, ask, over, held, folder } = await talking(t)
  const chat = await held('chat', { prompt: '[write]' })
  writeFileSync(join(folder, 'half.md'), 'Half of a file')
  const events = await ask()
  const done = last(events)
  assert.deepEqual([done.type, done.files], ['done', []], JSON.stringify(done))
  const { args, prompt, files } = JSON.parse(done.text)
  assert.deepEqual([prompt, files.includes('half.md')], ['What was it?', true])
  assert.notEqual(copyIn(events), FIRST)
  assert.deepEqual([after(args, '--resume'), args.includes('--fork-session'), after(args, '--session-id'), after(args, '--tools')], [FIRST, true, copyIn(events), 'Read,Glob,Grep,TodoWrite'])
  chat.open()
  const own = last(await over(chat.run))
  assert.deepEqual([own.type, own.files.length], ['done', 2])
  assert.deepEqual([...new Set(backend.log.filter(({ route }) => route === 'artifact').map(({ runId }) => runId))], [chat.run.id], 'the question sends no file of the chat')
})

test('whatever comes with a question, its copy only reads, and what lies in the folder stays', async t => {
  const { ask, folder, queue, over } = await talking(t)
  await over(queue({ prompt: 'Hello' }))
  const lying = [join(COPY_FOLDER, 'README.md'), CHECK_FILE, 'half.md']
  for (const file of lying) {
    mkdirSync(join(folder, file, '..'), { recursive: true })
    writeFileSync(join(folder, file), 'stays')
  }
  const done = last(await ask({ closed: false, mode: 'work', web: true, read: { repository: 'github.com/me/app' }, tools: { path: '/api/tools', token: 'made-up', allow: ['mcp__legan__find_records'] } }))
  assert.equal(done.type, 'done', JSON.stringify(done))
  const { args, prompt } = JSON.parse(done.text)
  assert.deepEqual([prompt, after(args, '--tools'), args.includes('--mcp-config'), done.files], ['What was it?', 'Read,Glob,Grep,TodoWrite', false, []])
  assert.deepEqual(lying.map(file => readFileSync(join(folder, file), 'utf8')), ['stays', 'stays', 'stays'])
  const next = last(await over(queue({ prompt: 'Go on', resumeSessionId: FIRST })))
  assert.ok(next.files.length > 0, 'the files are still the chat’s own to send')
})

test('a second question goes to the same copy, and a copy answers one question at a time', async t => {
  const { ask, over, queue, held } = await talking(t)
  await over(queue({ prompt: 'Hello' }))
  const copy = copyIn(await ask())
  const second = await held('second', { prompt: 'And then?', ask: 'again', resumeSessionId: copy })
  const [again, fresh] = [last(await ask({ ask: 'again', resumeSessionId: copy })), last(await ask())]
  assert.deepEqual([again.type, again.reason, fresh.type], ['failed', 'folder_busy', 'done'])
  second.open()
  const chat = await held('chat', { prompt: 'Go on', resumeSessionId: FIRST })
  assert.equal(last(await ask({ ask: 'again', resumeSessionId: FIRST })).reason, 'not_a_copy', 'a question never goes into the chat itself')
  chat.open()
  const { args } = JSON.parse(last(await over(second.run)).text)
  assert.deepEqual([after(args, '--resume'), args.includes('--fork-session')], [copy, false])
})

test('a question goes on only in a copy that this runner made with this agent, also after a restart', async t => {
  const { ask, over, queue, runner, start, home } = await talking(t)
  await over(queue({ prompt: 'Hello' }))
  const refused = async spec => (await ask({ ask: 'again', ...spec })).map(({ type, reason }) => [type, reason])
  const NOT_A_COPY = [['failed', 'not_a_copy']]
  assert.deepEqual([await refused({ resumeSessionId: FIRST }), await refused({ resumeSessionId: OTHER })], [NOT_A_COPY, NOT_A_COPY])
  const copy = copyIn(await ask())
  await runner.close()
  assert.deepEqual(Object.keys(home.readState().copies), [`claude/${copy}`])
  start()
  const { args } = JSON.parse(last(await ask({ ask: 'again', resumeSessionId: copy })).text)
  assert.deepEqual([after(args, '--resume'), args.includes('--fork-session')], [copy, false])
  assert.deepEqual([await refused({ resumeSessionId: FIRST }), await refused({ agent: 'codex', resumeSessionId: copy }), await refused({ agent: 'codex', resumeSessionId: FIRST })], [NOT_A_COPY, NOT_A_COPY, NOT_A_COPY])
})

test('a copy that someone went on in is not asked again', async t => {
  const { dir, ask, over, queue, home } = await talking(t)
  withEnv(t, { CLAUDE_CONFIG_DIR: join(dir, 'claude-home') })
  await over(queue({ prompt: 'Hello' }))
  const copy = copyIn(await ask())
  const file = join(dir, 'claude-home/projects/one', `${copy}.jsonl`)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, '')
  const again = async () => last(await ask({ ask: 'again', resumeSessionId: copy }))
  assert.equal((await again()).type, 'done', 'its own end is not a later change')
  const later = new Date(Date.now() + 120_000)
  utimesSync(file, later, later)
  assert.equal((await again()).reason, 'not_a_copy')
  assert.equal(home.readState().copies?.[`claude/${copy}`], undefined)
})

test('a copy with Codex that someone went on in is seen in its own file', async t => {
  const { dir } = await setup(t)
  const codexHome = join(dir, 'codex-home')
  withEnv(t, { CODEX_HOME: codexHome })
  const at = Date.now()
  assert.equal(await goneOnIn('codex', OLD, at), false, 'no file')
  const file = join(codexHome, 'sessions/2026/12/31', `rollout-${OLD}.jsonl`)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, '')
  const found = []
  for (const more of [0, 50_000, 70_000]) {
    utimesSync(file, new Date(at + more), new Date(at + more))
    found.push(await goneOnIn('codex', OLD, at))
  }
  assert.deepEqual(found, [false, false, true])
  assert.equal(await goneOnIn('grok', OLD, at), false)
})

test('the mark of a copy carries the end of its last question', async t => {
  const { over, queue, held, home } = await talking(t)
  await over(queue({ prompt: 'Hello' }))
  const { run, open } = await held('slow', { prompt: 'What was it?', ask: 'fork', resumeSessionId: FIRST })
  const mark = () => Object.values(home.readState().copies ?? {})[0]
  await eventually(() => mark(), 'the copy is marked at its start')
  const [started, ending] = [mark(), Date.now()]
  open()
  await over(run)
  assert.ok(started <= ending && mark() >= ending, JSON.stringify([started, ending, mark()]))
})

test('an agent that answers in the chat, or in any other conversation than its copy, is stopped, and that conversation never counts as a copy', async t => {
  const { ask, over, queue } = await talking(t)
  await over(queue({ prompt: 'Hello' }))
  for (const [prompt, id] of [['[stays]', FIRST], ['[third]', OTHER]]) {
    assert.deepEqual((await ask({ prompt })).map(({ type, reason }) => [type, reason]), [['failed', 'not_a_copy']], prompt)
    assert.equal(last(await ask({ ask: 'again', resumeSessionId: id })).reason, 'not_a_copy', prompt)
  }
  const copy = copyIn(await ask())
  assert.equal(last(await ask({ prompt: '[third]', ask: 'again', resumeSessionId: copy })).reason, 'not_a_copy')
  assert.equal(last(await ask({ ask: 'again', resumeSessionId: OTHER })).reason, 'not_a_copy')
})

test('the id of a conversation that carries its time tells whether it was made since the start', () => {
  const start = Date.UTC(2026, 11, 31)
  const at = (ms, version = 7) => { const hex = ms.toString(16).padStart(12, '0'); return `${hex.slice(0, 8)}-${hex.slice(8)}-${version}483-9b3b-68167cd22470` }
  assert.deepEqual([at(start), at(start + 5), at(start - 1), at(start + 5, 4), FIRST, undefined, null].map(id => madeSince(id, start)), [true, true, false, false, false, false, false])
})

test('a copy counts for 30 days after its last question', () => {
  const day = 24 * 60 * 60 * 1000
  let now = 100 * day
  const copies = rememberCopies({ [`claude/${FIRST}`]: 75 * day, [`codex/${FIRST}`]: 'later' }, () => now)
  assert.deepEqual([copies.has('claude', FIRST), copies.has('codex', FIRST), copies.has('claude', OTHER)], [true, false, false])
  copies.use('claude', OTHER)
  now += 10 * day
  assert.deepEqual([copies.has('claude', FIRST), copies.has('claude', OTHER)], [false, true])
  assert.deepEqual(rememberCopies(copies.saved(), () => now).saved(), { [`claude/${OTHER}`]: 100 * day }, 'older marks go when the runner starts')
})

const [OLD, NEW, LAST] = ['01a2ca8b-2082-7fa3-9038-cc91b90a1f04', '01a2ca8b-2172-7e90-a6a1-6a8809b9cd84', '01a2ca8b-4aaf-70d3-baeb-937d327c8aa5']

test('an old copy with Codex keeps its mark until it is deleted, for 30 more days at most', () => {
  const day = 24 * 60 * 60 * 1000
  let now = 100 * day
  const copies = rememberCopies({ [`codex/${OLD}`]: 69 * day, [`codex/${NEW}`]: 71 * day, [`claude/${OLD}`]: 69 * day, 'codex/--all': 69 * day }, () => now)
  assert.deepEqual([copies.has('codex', OLD), copies.old()], [false, [{ id: OLD, at: 69 * day }]])
  copies.forget('codex', OLD)
  assert.deepEqual([copies.old(), copies.saved()], [[], { [`codex/${NEW}`]: 71 * day, 'codex/--all': 69 * day }])
  now = 131 * day
  assert.equal(rememberCopies(copies.saved(), () => now).saved(), undefined)
})

test('a copy is deleted only when nobody went on in it', () => {
  const day = 24 * 60 * 60 * 1000
  const now = 100 * day
  const due = (at, changed) => dueFor({ at: at * day, changed: changed === null ? null : changed * day, now })
  const minutes = count => count / (24 * 60)
  assert.deepEqual([due(69, 69), due(69, 69 + minutes(0.5)), due(69, 69 + minutes(2)), due(69, 71), due(69, 99), due(69, null)], ['delete', 'delete', 'theirs', 'theirs', 'theirs', 'keep'])
  assert.equal(due(70 - minutes(0.2), 70 + minutes(0.2)), 'keep')
})

const COPY_ENDS = {
  'is deleted': { file: 'sessions', changed: 31, deletes: true, marked: false },
  'that is put away is deleted': { file: 'archived_sessions', changed: 31, deletes: true, marked: false },
  'keeps its mark when the deletion fails': { file: 'sessions', changed: 31, fails: true, deletes: true, marked: true },
  'in which the person went on stays, and is no copy any more': { file: 'sessions', changed: 2, deletes: false, marked: false },
  'without a file is left alone': { deletes: false, marked: true },
  ...(process.platform !== 'win32' && { 'whose file can’t be read is left alone, and the next one is still looked at': { broken: true, deletes: false, marked: true } }),
}
for (const [what, { file, changed, fails, broken, deletes, marked }] of Object.entries(COPY_ENDS)) test(`an old copy with Codex ${what}`, async t => {
  const ctx = await setup(t)
  const day = 24 * 60 * 60 * 1000
  const [asked, own] = [join(ctx.dir, 'deleted.txt'), join(ctx.dir, 'own-codex')]
  withEnv(t, { CODEX_HOME: own })
  const put = (folder, id, days) => {
    const [at, path] = [new Date(Date.now() - days * day), join(own, folder, '2026/12/01')]
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, `rollout-${id}.jsonl`), '{}')
    utimesSync(join(path, `rollout-${id}.jsonl`), at, at)
  }
  if (file) put(file, OLD, changed)
  put('sessions', LAST, 31)
  if (broken) symlinkSync(join(own, 'nowhere'), join(own, 'sessions', `rollout-${OLD}.jsonl`))
  ctx.commands.codex = fakeAgent(ctx.dir, 'deletes', `if (process.argv.includes('delete')) { require('node:fs').appendFileSync(${JSON.stringify(asked)}, process.argv.slice(2).join(' ') + '\\n'); process.exit(process.argv.includes('${OLD}') && ${!!fails} ? 1 : 0) }
console.log('codex-cli 0.180.0')`)
  const marks = () => Object.keys(ctx.home.readState().copies)
  ctx.home.writeState({ ...ctx.home.readState(), copies: { [`codex/${OLD}`]: Date.now() - 31 * day, [`codex/${NEW}`]: Date.now() - day, [`codex/${LAST}`]: Date.now() - 31 * day } })
  ctx.start()
  await eventually(() => !marks().includes(`codex/${LAST}`), 'the runner has looked at every old copy')
  assert.deepEqual(readFileSync(asked, 'utf8').trim().split('\n'), [...(deletes ? [`delete --force ${OLD}`] : []), `delete --force ${LAST}`])
  assert.deepEqual(marks(), [...(marked ? [`codex/${OLD}`] : []), `codex/${NEW}`])
})

test('the chat takes its next message while a question is answered from a copy of it', async t => {
  const { backend, ask, over, queue, held } = await talking(t)
  await over(queue({ prompt: 'Hello' }))
  const asked = await held('asked', { prompt: 'What was it?', ask: 'fork', resumeSessionId: FIRST })
  assert.equal(last(await over(queue({ prompt: 'Go on', resumeSessionId: FIRST }))).type, 'done')
  assert.equal(last(await ask({ ask: 'again', resumeSessionId: copyIn(backend.events(asked.run.id)) })).reason, 'folder_busy', 'the copy itself is at work')
  asked.open()
  assert.equal(last(await over(asked.run)).type, 'done')
})

test('a question whose copy reads the check of the chat starts no check', async t => {
  const { backend, ask, folder, queue, over } = await talking(t)
  await over(queue({ prompt: 'Hello' }))
  writeFileSync(join(folder, CHECK_FILE), 'stays')
  const sent = () => backend.log.filter(({ route }) => route === 'artifact').length
  const before = sent()
  const events = await ask({ prompt: '[reads-check]' })
  const steps = events.filter(({ type }) => type === 'step')
  assert.deepEqual([last(events).type, last(events).unchecked, steps.length, steps[0]?.tool, sent()], ['done', undefined, 1, 'Read', before], JSON.stringify(events))
  assert.match(steps[0].label, /\.legan-check\.md$/)
})

test('a question that is stopped leaves the chat at work', async t => {
  const { backend, over, held } = await talking(t)
  const chat = await held('chat', { prompt: '[write]' })
  const asked = await held('asked', { prompt: 'What was it?', ask: 'fork', resumeSessionId: FIRST })
  backend.askStop(asked.run.id)
  assert.equal(last(await over(asked.run)).type, 'stopped')
  chat.open()
  assert.equal(last(await over(chat.run)).type, 'done')
})

test('an answer that reads like a question to the person is still the answer', async t => {
  const { ask, over, queue } = await talking(t)
  await over(queue({ prompt: 'Hello' }))
  const done = last(await ask({ prompt: '[ask]' }))
  assert.deepEqual([done.type, done.text], ['done', 'LEGAN_QUESTION: Which one?'])
})

test('a question that can’t be answered from a copy starts no agent and makes no folder', async t => {
  const { ask, folder, over, queue } = await talking(t)
  const gone = last(await ask())
  assert.deepEqual([gone.type, gone.reason, existsSync(folder)], ['failed', 'conversation_gone', false])
  await over(queue({ prompt: 'Hello' }))
  for (const wrong of [{ ask: 'later' }, { ask: true }, { ask: '' }, { resumeSessionId: null }, { inputs: [{ fileId: 'f1', path: 'a.md' }] }]) {
    const events = await ask(wrong)
    assert.deepEqual([events.map(({ type }) => type), existsSync(join(folder, 'a.md'))], [['failed'], false], JSON.stringify(wrong))
  }
})

test('the computer says which agents can answer from a copy', async t => {
  const { backend, config, start } = await setup(t)
  start()
  const said = () => backend.machines.get(config.machineId).agents ?? []
  await eventually(() => said().length === 2, 'both agents are reported')
  const codex = said().find(({ id }) => id === 'codex')
  assert.deepEqual([said().find(({ id }) => id === 'claude').forks, codex.forks === true], [true, forks(codex)])
})

test('an agent answers from a copy only in a version that was tried, and where its sandbox holds', () => {
  const claude = { id: 'claude', version: '2.1.319' }
  const codex = { id: 'codex', version: '0.177.3' }
  assert.deepEqual([claude, codex, { ...codex, version: '0.180.0' }].map(forks), [true, true, true])
  assert.deepEqual([{ ...claude, version: '2.1.318' }, { ...codex, version: '0.177.2' }, { ...codex, version: '0.177.0-alpha.1' }, { ...codex, noSandbox: true }, { ...codex, version: undefined }].map(forks), [false, false, false, false, false])
  assert.equal(forks({ id: 'grok', version: '1.0.121' }), process.platform === 'linux')
})

test('only the copy of a conversation gets the words for a copy', () => {
  const closed = { closed: true, web: false, sessionId: FIRST, model: 'one' }
  const claude = fork => claudeArgs({ ...closed, grants: { added: [] }, newSession: OTHER, fork })
  assert.deepEqual(claude(true).filter(arg => !claude(false).includes(arg)), ['--fork-session', '--session-id', OTHER])
  const tools = codexTools({ allow: ['mcp__legan__find_chats'], file: '/made-up/run/tools.json' }, { servers: [], system: 'linux' })
  const codex = fork => codexArgs({ ...closed, task: '/one', tools, fork })
  assert.deepEqual([codex(true)[3], codex(false)[3]], ['fork', 'resume'])
  const rest = args => args.slice(4).map(word => word.replaceAll(codexProfileOf(args), 'profile'))
  assert.deepEqual(rest(codex(true)), rest(codex(false)))
  for (const setting of ['mcp_servers.legan_work.enabled=true', 'features.shell_snapshot=false']) assert.ok(codex(true).includes(setting), setting)
  const grok = fork => grokArgs({ ...closed, newSession: OTHER, fork })
  assert.deepEqual([after(grok(true), '-r'), after(grok(true), '-s'), grok(true).includes('--fork-session')], [FIRST, OTHER, true])
  assert.deepEqual([grok(false).includes('-s'), grok(false).includes('--fork-session')], [false, false])
})

const whole = folder => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => [join(entry.parentPath, entry.name), readFileSync(join(entry.parentPath, entry.name), 'utf8')]))

test('Grok Build answers from a copy in a home of its own, and the first conversation stays the same', UNIX, async t => {
  const { dir, start, run } = await withGrok(t)
  start()
  const first = (await run({ prompt: 'Say hello', folder: 'one' })).events.find(({ type }) => type === 'started').sessionId
  const talks = join(grokHome(), 'conversations')
  const before = whole(join(talks, first))
  const { events } = await run({ prompt: 'What was it?', folder: 'one', ask: 'fork', resumeSessionId: first })
  assert.equal(last(events).type, 'done', JSON.stringify(last(events)))
  const copy = events.find(({ type }) => type === 'started').sessionId
  assert.notEqual(copy, first)
  assert.deepEqual(readdirSync(talks).sort(), [first, copy].sort())
  assert.deepEqual(whole(join(talks, first)), before)
  const { args } = last(calls(dir, 'grok'))
  assert.deepEqual([after(args, '-r'), after(args, '-s'), after(args, '--tools'), args.includes('--allow')], [first, copy, 'read_file,list_dir,grep,todo_write', false])
  const again = (await run({ prompt: 'And then?', folder: 'one', ask: 'again', resumeSessionId: copy })).events
  assert.deepEqual([last(again).type, again.find(({ type }) => type === 'started').sessionId, after(last(calls(dir, 'grok')).args, '-r')], ['done', copy, copy])
})

test('a conversation with Grok Build that is gone has no copy, and nothing is left behind', UNIX, async t => {
  const { home, start, run } = await withGrok(t)
  start()
  const first = (await run({ prompt: 'Say hello', folder: 'one' })).events.find(({ type }) => type === 'started').sessionId
  const kept = readdirSync(join(grokHome(), 'conversations'))
  assert.ok(kept.includes(first))
  const { events } = await run({ prompt: 'What was it?', folder: 'one', ask: 'fork', resumeSessionId: OTHER })
  assert.deepEqual([last(events).type, last(events).reason], ['failed', 'conversation_gone'])
  assert.deepEqual(readdirSync(join(grokHome(), 'conversations')), kept)
  await assert.rejects(openGrokHome({ command: 'grok', cwd: home.home, conversation: first, copyOf: first }), /not valid/)
})

test('a question never opens the conversation of a chat with Grok Build itself', UNIX, async t => {
  const { dir, start, run } = await withGrok(t)
  start()
  const first = (await run({ prompt: 'Say hello', folder: 'one' })).events.find(({ type }) => type === 'started').sessionId
  const beside = join(grokHome(), 'conversations', first, 'beside.txt')
  writeFileSync(beside, 'stays')
  const before = calls(dir, 'grok').length
  const { events } = await run({ prompt: 'What was it?', folder: 'one', ask: 'again', resumeSessionId: first })
  assert.deepEqual([events.map(({ type, reason }) => [type, reason]), readFileSync(beside, 'utf8'), calls(dir, 'grok').length], [[['failed', 'not_a_copy']], 'stays', before])
})

async function grokTalk(t) {
  const ctx = await withGrok(t)
  ctx.commands.claude = fakeAgent(ctx.dir, 'talker', TALKER)
  const { runner } = ctx.start()
  const first = (await ctx.run({ prompt: 'Say hello', folder: 'one' })).events.find(({ type }) => type === 'started').sessionId
  const [talks, runs, used] = ['conversations', 'runs', 'used'].map(name => join(grokHome(), name))
  const sessions = join(talks, first, 'sessions')
  const talk = readdirSync(sessions).map(name => join(sessions, name, first)).find(path => existsSync(path))
  const lying = () => [talks, runs, used].map(path => readdirSync(path).sort())
  return { ...ctx, runner, first, talk, runs, lying, copy: { command: ctx.commands.grok, cwd: join(ctx.home.tasks, 'one'), conversation: OTHER, copyOf: first, closed: true } }
}

test('a copy with Grok Build that fails half-way leaves nothing behind', UNIX, async t => {
  const { runner, lying, copy } = await grokTalk(t)
  await runner.close()
  const before = lying()
  const real = fs.promises.open
  let written = 0
  t.mock.method(fs.promises, 'open', async (path, ...rest) => {
    const file = await real(path, ...rest)
    if (!String(path).includes('/sessions/')) return file
    written++
    await file.close()
    throw Object.assign(new Error('The disk is full.'), { code: 'ENOSPC' })
  })
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  await assert.rejects(openGrokHome(copy), { code: 'ENOSPC' })
  assert.deepEqual([written, lying()], [1, before])
})

test('a copy with Grok Build whose runner is killed half-way is removed later, and never counts as a conversation', UNIX, async t => {
  const { runner, runs, lying, copy } = await grokTalk(t)
  await runner.close()
  const before = lying()
  const { signal, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const { openGrokHome } = await import(${JSON.stringify(new URL('../grok-home.mjs', import.meta.url).href)})
const real = fs.promises.open
fs.promises.open = async (path, ...rest) => { const file = await real(path, ...rest); if (String(path).includes('/sessions/')) process.kill(process.pid, 'SIGKILL'); return file }
syncBuiltinESMExports()
await openGrokHome(${JSON.stringify(copy)})`], { encoding: 'utf8' })
  assert.equal(signal, 'SIGKILL', stderr)
  const [talks, left, used] = lying()
  assert.deepEqual([talks, left.length, used], [before[0], before[1].length + 1, before[2]])
  assert.ok(left.some(name => existsSync(join(runs, name, 'sessions'))), 'half of the copy lies there')
  await clearLeft()
  assert.deepEqual(lying(), before)
})

test('a copy with Grok Build whose settings can’t be written leaves nothing behind', UNIX, async t => {
  const { runner, lying, copy } = await grokTalk(t)
  await runner.close()
  const before = lying()
  const write = fs.writeFileSync
  t.mock.method(fs, 'writeFileSync', (path, ...rest) => {
    if (String(path).endsWith('config.toml')) throw Object.assign(new Error('The disk is full.'), { code: 'ENOSPC' })
    return write(path, ...rest)
  })
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  await assert.rejects(openGrokHome(copy), { code: 'ENOSPC' })
  assert.deepEqual(lying(), before)
})

test('a conversation with Grok Build that has a link or a special file in it is not copied, and the sentence says so', UNIX, async t => {
  const { run, first, talk, lying } = await grokTalk(t)
  const before = lying()
  const extra = join(talk, 'also.jsonl')
  const puts = {
    'a hard link': () => linkSync(join(talk, 'chat_history.jsonl'), extra),
    'a link': () => symlinkSync(join(talk, 'chat_history.jsonl'), extra),
    'a pipe': () => assert.equal(spawnSync('/usr/bin/mkfifo', [extra]).status, 0),
  }
  for (const [name, put] of Object.entries(puts)) {
    put()
    const { type, reason, error } = last((await run({ prompt: 'What was it?', folder: 'one', ask: 'fork', resumeSessionId: first })).events)
    assert.deepEqual([type, reason, lying()], ['failed', 'conversation_not_copied', before], name)
    assert.match(error, /^Grok Build’s saved conversation of this chat has a link/, name)
    rmSync(extra)
  }
  assert.equal(last((await run({ prompt: 'What was it?', folder: 'one', ask: 'fork', resumeSessionId: first })).events).type, 'done')
})

test('a saved conversation without any message has no copy', UNIX, async t => {
  const { run, first, talk, lying } = await grokTalk(t)
  const before = lying()
  const gone = async () => { const { type, reason, error } = last((await run({ prompt: 'What was it?', folder: 'one', ask: 'fork', resumeSessionId: first })).events); return [type, reason, error, lying()] }
  for (const files of [{ 'summary.json': '{}', 'chat_history.jsonl': '' }, { 'summary.json': '{}' }, {}]) {
    rmSync(talk, { recursive: true })
    mkdirSync(talk)
    for (const [name, text] of Object.entries(files)) writeFileSync(join(talk, name), text)
    assert.deepEqual(await gone(), ['failed', 'conversation_gone', 'Grok Build has saved nothing of this chat yet, so there is nothing to answer from.', before], Object.keys(files).join())
  }
})

test('while a conversation is copied, other work goes on from its start to its end', UNIX, async t => {
  const { backend, run, first } = await grokTalk(t)
  const real = fs.promises.open
  let other = null
  t.mock.method(fs.promises, 'open', async (path, ...rest) => {
    const file = await real(path, ...rest)
    if (String(path).includes('/sessions/')) await (other ??= run({ agent: 'claude', model: 'haiku', prompt: 'Hello', folder: 'two' }))
    return file
  })
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  const { queued, events } = await run({ prompt: 'What was it?', folder: 'one', ask: 'fork', resumeSessionId: first })
  assert.equal(last(events).type, 'done')
  assert.equal(last((await other).events).type, 'done')
  const at = id => backend.log.findIndex(({ route, runId }) => route === 'event' && runId === id)
  assert.ok(at((await other).queued.id) < at(queued.id), 'the other work spoke while the copy was made')
})

test('a large conversation is copied in pieces, and other work gets its turn between them', UNIX, async t => {
  const { dir } = await setup(t)
  const [from, to] = [join(dir, 'from'), join(dir, 'to')]
  const talk = join(from, 'sessions/%2Fone', FIRST)
  mkdirSync(talk, { recursive: true })
  const text = `${JSON.stringify({ text: 'x'.repeat(300 * 1024) })}\n`.repeat(100)
  writeFileSync(join(talk, 'chat_history.jsonl'), `${text}{"half`)
  let turns = 0
  let going = true
  const turn = () => { turns++; if (going) setImmediate(turn) }
  setImmediate(turn)
  assert.equal(await copyConversation(from, to, FIRST), true)
  going = false
  assert.ok(turns > 100, `${turns} turns`)
  assert.ok(readFileSync(join(to, 'sessions/%2Fone', FIRST, 'chat_history.jsonl'), 'utf8') === text)
  const over = new AbortController()
  setImmediate(() => over.abort())
  await assert.rejects(copyConversation(from, join(dir, 'stopped'), FIRST, { signal: over.signal }), { name: 'AbortError' })
})

test('a question with a refused sign-in ends, and is never asked in the chat itself', UNIX, async t => {
  const { dir, run, first, talk } = await grokTalk(t)
  const [before, asked] = [readFileSync(join(talk, 'chat_history.jsonl'), 'utf8'), calls(dir, 'grok').length]
  const { events } = await run({ prompt: '[early-401]', folder: 'one', ask: 'fork', resumeSessionId: first })
  assert.deepEqual([last(events).type, last(events).reason, calls(dir, 'grok').length - asked], ['failed', 'account_expired', 1])
  assert.equal(readFileSync(join(talk, 'chat_history.jsonl'), 'utf8'), before)
})

test('a chat that is too long for a copy is said so, and nothing is copied', UNIX, async t => {
  const { run, first, talk, lying } = await grokTalk(t)
  const before = lying()
  for (const name of ['one.jsonl', 'two.jsonl']) {
    writeFileSync(join(talk, name), '')
    truncateSync(join(talk, name), 200 * 1024 * 1024)
  }
  const { events } = await run({ prompt: 'What was it?', folder: 'one', ask: 'fork', resumeSessionId: first })
  assert.deepEqual([last(events).type, last(events).reason, lying()], ['failed', 'conversation_too_large', before])
  assert.match(last(events).error, /more than 256 MB/)
})

test('a conversation that is copied while it is written loses only its half last line', UNIX, async t => {
  const { dir } = await setup(t)
  const [from, to] = [join(dir, 'from'), join(dir, 'to')]
  const talk = join(from, 'sessions/%2Fone', FIRST)
  mkdirSync(talk, { recursive: true })
  const lines = '{"type":"user"}\n{"type":"assistant"}\n'
  const files = { 'chat_history.jsonl': `${lines}{"type":"us`, 'updates.jsonl': `${lines}{"whole":true}`, 'summary.json': '{}', 'summary.json.lock': '', 'summary.json.01a2.tmp': '{' }
  for (const [name, text] of Object.entries(files)) writeFileSync(join(talk, name), text)
  symlinkSync(join(dir, 'home'), join(talk, 'passing.tmp'))
  writeFileSync(join(from, 'sessions/session_search.sqlite'), 'x')
  assert.equal(await copyConversation(from, to, FIRST), true)
  const copied = join(to, 'sessions/%2Fone', FIRST)
  assert.deepEqual(readdirSync(copied).sort(), ['chat_history.jsonl', 'summary.json', 'updates.jsonl'])
  assert.deepEqual([readFileSync(join(copied, 'chat_history.jsonl'), 'utf8'), readFileSync(join(copied, 'updates.jsonl'), 'utf8')], [lines, files['updates.jsonl']])
  assert.equal(readFileSync(join(talk, 'chat_history.jsonl'), 'utf8'), files['chat_history.jsonl'])
  assert.equal(await copyConversation(from, to, OTHER), false)
})

test('a file or folder that goes away while its conversation is copied is left out, and the rest is copied', UNIX, async t => {
  const { dir } = await setup(t)
  const [from, to] = [join(dir, 'from'), join(dir, 'to')]
  const talk = join(from, 'sessions/%2Fone', FIRST)
  mkdirSync(join(talk, 'passing'), { recursive: true })
  for (const name of ['chat_history.jsonl', 'moment.json', 'summary.json', 'passing/part.json']) writeFileSync(join(talk, name), '{}\n')
  const list = fs.readdirSync
  t.mock.method(fs, 'readdirSync', (path, options) => {
    const found = list(path, options)
    if (path === talk) for (const name of ['moment.json', 'passing']) rmSync(join(talk, name), { recursive: true })
    return found
  })
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  assert.equal(await copyConversation(from, to, FIRST), true)
  const copied = join(to, 'sessions/%2Fone', FIRST)
  assert.deepEqual(list(copied, { withFileTypes: true }).filter(entry => entry.isFile()).map(({ name }) => name).sort(), ['chat_history.jsonl', 'summary.json'])
  assert.equal(readFileSync(join(copied, 'summary.json'), 'utf8'), '{}\n')
})
