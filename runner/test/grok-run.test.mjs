import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { watchAccounts } from '../accounts.mjs'
import { grokArgs, runProblem } from '../agents.mjs'
import { UNUSED_DAYS, grokHome, removeUnused } from '../grok-home.mjs'
import { UNREACHED } from '../grok-door.mjs'
import { openGrokWall } from '../grok-wall.mjs'
import { NOT_CHECKED, answerIn, keptAnswer, troubleIn } from '../grok-session.mjs'
import { calls, fakeAgent } from './fake-agents.mjs'
import { fakeGrok as account } from './fake-grok.mjs'
import { stands, through } from './open-wall.mjs'
import { UNIX, withGrok } from './with-grok.mjs'
import { CACHED, NO_TAILSCALE, WIDE, alive, eventually, gated, sleep, types, withEnv } from './harness.mjs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const OLD = '70052d2a-a5eb-4681-9f1c-3d1e605a4175'

const after = (args, flag) => args[args.indexOf(flag) + 1]

test('a run gets the prompt on its input and only the tools its work may use', () => {
  const NEW = '11111111-2222-4333-8444-555555555555'
  const plain = grokArgs({ newSession: NEW, web: false })
  assert.equal(plain[0], '-p')
  assert.ok(plain[1].startsWith('-'), 'the prompt is not an argument')
  assert.deepEqual([after(plain, '-s'), after(plain, '--output-format'), after(plain, '--permission-mode')], [NEW, 'streaming-json', 'dontAsk'])
  assert.deepEqual(after(plain, '--tools').split(',').sort(), ['grep', 'list_dir', 'read_file', 'search_replace', 'todo_write', 'write'])
  for (const flag of ['--verbatim', '--no-memory', '--no-subagents', '--no-plan', '--disable-web-search']) assert.ok(plain.includes(flag), flag)
  assert.ok(!plain.includes('-r') && !plain.includes('--model'))
  const next = grokArgs({ newSession: NEW, sessionId: OLD, model: 'grok-one', web: true })
  assert.deepEqual([after(next, '-r'), after(next, '--model'), next.includes('-s'), next.includes('--disable-web-search')], [OLD, 'grok-one', false, false])
  assert.ok(after(next, '--tools').split(',').includes('web_search'))
  const fence = ['--deny', 'Read(//elsewhere/**)']
  for (const more of [{}, { sessionId: OLD }]) assert.deepEqual(grokArgs({ newSession: NEW, fence, ...more }).slice(-2), fence)
  const closed = grokArgs({ newSession: NEW, web: true, closed: true })
  assert.deepEqual(after(closed, '--tools').split(',').sort(), ['grep', 'list_dir', 'read_file', 'todo_write'])
  assert.deepEqual([closed.includes('--allow'), closed.includes('--disable-web-search')], [false, true])
})

test('a version older than the one Legan knows starts nothing and says what to do', UNIX, () => {
  assert.equal(runProblem({ agent: 'grok', version: '1.0.121' }), null)
  assert.match(runProblem({ agent: 'grok', version: '1.0.120' }), /Grok Build 1\.0\.120 is too old .* Update it to 1\.0\.121 or newer/)
  assert.equal(runProblem({ agent: 'grok', version: '1.0.121', chat: true }), null)
  assert.match(runProblem({ agent: 'codex', version: '1.0.121', chat: true }), /Codex can't answer a chat .* Choose Claude Code/)
})

test('a run reads its file, writes a document, and reports text, steps, thinking, tokens and the file', UNIX, async t => {
  const { dir, home, backend, start, run } = await withGrok(t)
  start()
  const brief = backend.addFile('brief.md', 'brief\n')
  const { queued, events } = await run({ prompt: 'Write a note', folder: 'g1', model: 'grok-one', streams: ['textDelta', 'writeDelta'], inputs: [{ fileId: brief, path: 'inputs/brief.md' }] })
  assert.deepEqual(types(events).filter(type => type !== 'textDelta'), ['started', 'text', 'step', 'stepDone', 'step', 'stepDone', 'text', 'done'])
  assert.ok(types(events).includes('textDelta'))
  const [call] = calls(dir, 'grok')
  assert.deepEqual([call.cwd, after(call.args, '--model')], [join(home.tasks, 'g1'), 'grok-one'])
  assert.match(after(call.args, '-s'), UUID)
  assert.deepEqual([events[0].sessionId, events[0].model], [after(call.args, '-s'), 'grok-one'])
  assert.deepEqual(events.filter(({ type }) => type === 'step').map(({ tool, label }) => [tool, label]), [['Read', 'Read inputs/brief.md'], ['Write', 'Wrote note.md']])
  const done = events.at(-1)
  assert.deepEqual([done.text, done.tokens.total['grok-one'].output, 'costUsd' in done], ['Wrote note.md.', 20, false])
  assert.deepEqual(queued.uploads.map(({ path }) => path), ['note.md'])
  assert.ok(!call.args.join(' ').includes('Write a note'))
})

test('the program gets the environment made for it, not the one of the runner', UNIX, async t => {
  const { dir, start, run } = await withGrok(t)
  withEnv(t, { LEGAN_TEST_OWN: 'x', XAI_API_KEY: 'made-up-key', GROK_MODELS_BASE_URL: 'http://127.0.0.1:9' })
  start()
  await run({ prompt: 'Write', folder: 'g2' })
  const { env } = calls(dir, 'grok')[0]
  assert.deepEqual(['LEGAN_TEST_OWN', 'XAI_API_KEY', 'GROK_MODELS_BASE_URL', 'GROK_HOME'].map(name => env.includes(name)), [false, false, false, true])
})

test('each start names the chosen model in its arguments and in its own home, and leaves renewing the sign-in to Legan', UNIX, async t => {
  const { dir, start, run } = await withGrok(t)
  start()
  const first = await run({ prompt: 'Write', folder: 'named', model: 'grok-one' })
  await run({ prompt: 'Write', folder: 'named', model: 'grok-two', resumeSessionId: first.events[0].sessionId })
  await run({ prompt: 'Say hello', folder: 'c0', mode: 'chat', model: 'grok-one' })
  assert.deepEqual(calls(dir, 'grok').map(({ args, models, early }) => [after(args, '--model'), models, early]), ['grok-one', 'grok-two', 'grok-one'].map(name => [name, [`[model."${name}"]`], '0']))
})

test('where no wall can stand Grok Build doesn’t start, for a document, a conversation that goes on or a chat', UNIX, async t => {
  const { dir, start, run } = await withGrok(t)
  const state = { mac: false, sandboxState: async () => ({ problem: 'It is not there.', fix: ['install it'] }) }
  start({ wall: options => openGrokWall(options, { state }) })
  for (const spec of [{ folder: 'w1' }, { folder: 'w2', resumeSessionId: OLD }, { mode: 'chat', folder: 'w3' }]) {
    const { events: [first, ...more] } = await run({ prompt: 'Write', ...spec })
    assert.deepEqual([first.type, first.reason, more], ['failed', 'sandbox_unavailable', []], spec.folder)
    assert.match(first.error, /safety sandbox.*It is not there/)
  }
  assert.equal(existsSync(join(dir, 'grok.calls')), false)
})

test('work at another AI address without a model starts nothing and asks for one', UNIX, async t => {
  const { dir, home, start, run } = await withGrok(t)
  home.writeSources({ away: { address: 'http://127.0.0.1:9/v1', key: 'made-up-key', agent: 'grok' } })
  start()
  const { events } = await run({ prompt: 'Write', folder: 'away', source: 'away', signIn: null })
  assert.deepEqual(events, [{ seq: 1, type: 'failed', error: 'Grok Build needs the name of a model for this AI address, so the work didn’t start. Choose a model, then try again.', reason: 'model' }])
  assert.equal(existsSync(join(dir, 'grok.calls')), false)
})

test('the web is open only when the work has it', UNIX, async t => {
  const { dir, start, run } = await withGrok(t)
  start()
  await run({ prompt: 'a', folder: 'w1', web: true })
  await run({ prompt: 'b', folder: 'w2', web: false })
  assert.deepEqual(calls(dir, 'grok').map(({ args }) => [after(args, '--tools').includes('web_search'), args.includes('--disable-web-search')]), [[true, false], [false, true]])
})

test('the words of a prompt come back in the answer as they were', UNIX, async t => {
  const { dir, home, start, run } = await withGrok(t)
  mkdirSync(join(home.tasks, 'p1'), { recursive: true })
  writeFileSync(join(home.tasks, 'beside.txt'), 'BESIDE')
  writeFileSync(join(home.tasks, 'p1/within.txt'), 'WITHIN')
  start()
  const first = await run({ prompt: `/compact [copy] @../beside.txt @${join(home.tasks, 'beside.txt')} (@within.txt) @minh lan@example.com`, folder: 'p1' })
  const next = await run({ prompt: '[copy] @../beside.txt', folder: 'p1', resumeSessionId: first.events[0].sessionId })
  for (const [{ queued, events }, said] of [[first, '/compact [copy] @../beside.txt'], [next, '[copy] @../beside.txt']]) {
    assert.equal(queued.status, 'done')
    assert.ok(events.at(-1).text.startsWith(said), events.at(-1).text)
    const all = JSON.stringify(events)
    for (const word of ['BESIDE', 'WITHIN', '\u2060', 'u2060']) assert.ok(!all.includes(word), word)
  }
  assert.ok(first.events.at(-1).text.includes('@minh lan@example.com'))
  assert.equal(calls(dir, 'grok').length, 2)
  const other = await run({ prompt: '[copy] lan@example.com', folder: 'p1' })
  const signed = ({ events }) => JSON.parse(readFileSync(join(grokHome(), 'used', events[0].sessionId), 'utf8')).signed
  assert.deepEqual([signed(first), signed(other)], [true, false])
})

test('a question waits for the person, and the answer goes on in the same conversation', UNIX, async t => {
  const { dir, start, run } = await withGrok(t)
  start()
  const { queued: asking, events } = await run({ prompt: '[ask]', folder: 'q1' })
  assert.deepEqual([events.at(-1).type, events.at(-1).text, asking.status], ['question', 'Which year?', 'waiting_input'])
  assert.deepEqual(asking.uploads, [])
  const { queued: answer, events: later } = await run({ prompt: '2026', folder: 'q1', resumeSessionId: events[0].sessionId })
  assert.equal(answer.status, 'done')
  assert.deepEqual([after(calls(dir, 'grok')[1].args, '-r'), later[0].sessionId], [events[0].sessionId, events[0].sessionId])
  assert.deepEqual(answer.uploads.map(({ path }) => path).sort(), ['draft.md', 'note.md'])
})

test('a stop ends the program and is reported as stopped after it has closed, also when it does not listen, and sends no file', UNIX, async t => {
  const { dir, backend, start } = await withGrok(t)
  start({ killGraceMs: 600 })
  for (const [i, prompt] of ['[wait]', '[wait] [ignore-int]'].entries()) {
    const run = backend.queueRun({ agent: 'grok', mode: 'work', prompt, folder: `s${i}` })
    await eventually(() => types(backend.events(run.id)).includes('started'), 'the start')
    await eventually(() => calls(dir, 'grok').length > i, 'the call')
    const { pid } = calls(dir, 'grok')[i]
    let running
    run.onEvent.push(({ type }) => { if (type === 'stopped') running = alive(pid) })
    backend.askStop(run.id)
    await backend.settled(run.id)
    assert.deepEqual([run.status, running, types(backend.events(run.id)).at(-1), run.uploads], ['stopped', false, 'stopped', []], prompt)
  }
})

const besideTalks = ({ home }) => readdirSync(join(home, 'grok/conversations')).flatMap(id => readdirSync(join(home, 'grok/conversations', id))).filter(name => name !== 'sessions')

function programs(t, { home, commands }) {
  return () => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./grok-starter.mjs', import.meta.url))], { env: { ...process.env, LEGAN_TAILSCALE: NO_TAILSCALE, LEGAN_HOME: home.home, LEGAN_CLAUDE: commands.claude, LEGAN_CODEX: commands.codex, LEGAN_GROK: commands.grok }, stdio: 'ignore' })
    t.after(() => child.kill('SIGKILL'))
    return child
  }
}

test('a run whose runner and keeper are both killed is ended by the next runner before anything is said or started, and only its conversation stays', UNIX, async t => {
  const ctx = await withGrok(t)
  const { dir, home, backend } = ctx
  const cli = programs(t, ctx)
  const first = cli()
  const run = backend.queueRun({ agent: 'grok', mode: 'work', prompt: '[wait]', folder: 'left' })
  await backend.until(() => types(backend.events(run.id)).includes('started'), WIDE, 'the start')
  await eventually(() => home.readState().runs[run.id]?.kept, 'the program in the saved state')
  const [{ pid }] = calls(dir, 'grok')
  t.after(() => alive(pid) && process.kill(pid, 'SIGKILL'))
  const keeper = home.readState().runs[run.id].kept.pid
  process.kill(keeper, 'SIGSTOP')
  first.kill('SIGKILL')
  await once(first, 'exit')
  process.kill(keeper, 'SIGKILL')
  await eventually(() => !alive(keeper), 'the keeper to end')
  assert.ok(alive(pid), 'the program is still there')
  assert.ok(besideTalks(home).includes('experiments_remote.json'))
  cli()
  await backend.settled(run.id)
  assert.deepEqual([backend.events(run.id).at(-1).reason, alive(pid), calls(dir, 'grok').length], ['runner_restarted', false, 1])
  await eventually(() => !besideTalks(home).length, 'the next runner to leave only the conversation')
})

test('a run whose runner is killed ends with it and leaves only its conversation, which goes on afterwards, and is reported and not started again', UNIX, async t => {
  const ctx = await withGrok(t)
  const { dir, home, backend } = ctx
  const cli = programs(t, ctx)
  const first = cli()
  const run = backend.queueRun({ agent: 'grok', mode: 'work', prompt: '[wait]', folder: 'killed' })
  await backend.until(() => types(backend.events(run.id)).includes('started'), WIDE, 'the start')
  await eventually(() => home.readState().runs[run.id]?.kept, 'the program in the saved state')
  const [{ pid }] = calls(dir, 'grok')
  assert.ok(besideTalks(home).includes('experiments_remote.json'))
  first.kill('SIGKILL')
  await once(first, 'exit')
  await eventually(() => !alive(pid), 'the program to end with its runner')
  await eventually(() => !besideTalks(home).length, 'the keeper to leave only the conversation')
  cli()
  await backend.settled(run.id)
  const events = backend.events(run.id)
  assert.deepEqual(events.map(event => event.seq), events.map((_, at) => at + 1))
  assert.deepEqual([events.at(-1).type, events.at(-1).reason, calls(dir, 'grok').length], ['failed', 'runner_restarted', 1])
  const next = backend.queueRun({ agent: 'grok', mode: 'work', prompt: 'go on', folder: 'killed', resumeSessionId: backend.events(run.id)[0].sessionId })
  await backend.settled(next.id)
  assert.equal(next.status, 'done')
})

test('what the program noted of the account is gone after an end, after the program was killed, and after its runner was killed and started again', UNIX, async t => {
  const ctx = await withGrok(t)
  const { dir, home, backend } = ctx
  const at = join(home.home, 'grok')
  const holding = () => ['conversations', 'runs'].filter(name => existsSync(join(at, name))).flatMap(name => readdirSync(join(at, name), { recursive: true, withFileTypes: true })).filter(one => one.isFile() && readFileSync(join(one.parentPath, one.name), 'utf8').includes('made-up-user')).map(({ name }) => name).sort()
  const NOTED = ['experiments_remote.json', 'unified.jsonl']
  const cli = programs(t, ctx)
  const first = cli()
  const begin = (prompt, folder) => backend.queueRun({ agent: 'grok', mode: 'work', prompt, folder })
  for (const [prompt, status] of [['Write', 'done'], ['the first [killed]', 'failed']]) {
    const run = begin(prompt, status)
    await backend.settled(run.id)
    assert.deepEqual([run.status, holding()], [status, []], prompt)
  }
  const run = begin('[wait]', 'cut')
  await eventually(() => calls(dir, 'grok').length === 3, 'the call')
  const { pid } = calls(dir, 'grok')[2]
  await eventually(() => holding().length === 2, 'the notes of the program')
  assert.deepEqual(holding(), NOTED)
  first.kill('SIGKILL')
  await once(first, 'exit')
  await eventually(() => !alive(pid), 'the program to end with its runner')
  cli()
  await backend.settled(run.id)
  await eventually(() => !holding().length, 'the notes to be gone')
})

test('a chat whose runner was killed is gone from the computer once a runner has started again', UNIX, async t => {
  const ctx = await withGrok(t)
  const { dir, home, backend } = ctx
  const cli = programs(t, ctx)
  const first = cli()
  const run = backend.queueRun({ agent: 'grok', mode: 'chat', prompt: '[wait]', folder: 'c9' })
  await eventually(() => calls(dir, 'grok').length, 'the call')
  const [{ pid }] = calls(dir, 'grok')
  const runs = join(home.home, 'grok/runs')
  first.kill('SIGKILL')
  await once(first, 'exit')
  assert.equal(readdirSync(runs).length, 1)
  await eventually(() => !alive(pid), 'the program to end with its runner')
  cli()
  await backend.settled(run.id)
  await eventually(() => !readdirSync(runs).length, 'the next runner to remove the chat')
})

test('a conversation without use for a month is removed while the runner works, but not one that a waiting run goes on with', UNIX, async t => {
  const { dir, backend, start, run } = await withGrok(t)
  withEnv(t, { LEGAN_HOME: join(dir, 'grok-place') })
  const { lines } = start({ probeEveryMs: 100 })
  const [unused, needed] = [await run({ prompt: 'one', folder: 'k1' }), await run({ prompt: 'two', folder: 'k2' })].map(({ events }) => events[0].sessionId)
  const place = id => join(grokHome(), 'conversations', id)
  const noted = id => join(grokHome(), 'used', id)
  const month = 31 * 24 * 60 * 60 * 1000
  const given = Date.now() - month / 10
  const old = id => writeFileSync(noted(id), JSON.stringify({ used: Date.now() - month, old: given }))
  const release = backend.holdTransfers('input')
  const next = backend.queueRun({ agent: 'grok', mode: 'work', prompt: 'go on', folder: 'k2', resumeSessionId: needed, inputs: [{ fileId: backend.addFile('brief.md', 'brief\n'), path: 'inputs/brief.md' }] })
  await eventually(() => backend.downloads() === 1, 'the waiting run')
  for (const id of [needed, unused]) old(id)
  await eventually(() => !existsSync(place(unused)) && JSON.parse(readFileSync(noted(needed), 'utf8')).old !== given, 'both conversations to be looked at')
  assert.ok(existsSync(place(needed)))
  release()
  await backend.settled(next.id)
  assert.equal(next.status, 'done')
  chmodSync(join(grokHome(), 'conversations'), 0o500)
  const said = () => lines.filter(line => /unused conversations/.test(line))
  try {
    await eventually(() => said().length || old(needed), 'the line about the removal that failed')
    await sleep(400)
  } finally {
    chmodSync(join(grokHome(), 'conversations'), 0o700)
  }
  assert.equal(said().length, 1)
  assert.match(said()[0], /Couldn't remove the unused conversations with Grok Build \(EACCES\)\. Legan tries again later\.$/)
  assert.ok(existsSync(place(needed)))
})

test('every end that is not a finished answer is a failure with a sentence, and sends no file', UNIX, async t => {
  const { start, run } = await withGrok(t)
  start()
  const cases = [
    ['[cancelled]', /stopped before it finished/], ['[no-end]', /exited with code 0 before it finished/], ['[killed]', /before it finished/], ['[empty]', /without an answer/],
  ]
  for (const [i, [prompt, said]] of cases.entries()) {
    const { queued, events } = await run({ prompt, folder: `f${i}` })
    assert.equal(queued.status, 'failed', prompt)
    assert.match(events.at(-1).error, said)
    assert.deepEqual(queued.uploads, [])
  }
})

test('work that could write nothing in its own folder ends as failed below its answer, and other refusals leave it done', UNIX, async t => {
  const { start, run } = await withGrok(t)
  start()
  const { queued, events } = await run({ prompt: '[shut-out]', folder: 's0' })
  assert.deepEqual([queued.status, events.at(-2).text, queued.uploads], ['failed', 'Here is the answer.', []])
  assert.match(events.at(-1).error, /^Grok Build couldn’t write files in the folder of this work\. Start the work again\./)
  assert.ok(events.at(-1).tokens)
  for (const [i, prompt] of ['[shut-out-beside]', '[shut-out-once]', '[shut-out-changed]'].entries()) assert.equal((await run({ prompt, folder: `s${i + 1}` })).queued.status, 'done', prompt)
})

test('a person reads Legan’s own words for an error of the service, and the log holds the program’s without an address or a path', UNIX, async t => {
  const { start, run } = await withGrok(t)
  const { lines } = start()
  for (const [folder, prompt, shown, logged] of [['e1', '[service-500]', /^Grok Build’s service had a problem/, /boom at \[address\] for \[address\]/], ['e2', '[last-words]', /^Grok Build stopped with an error that Legan doesn’t know/, /stopped at \[path\]/]]) {
    const { events } = await run({ prompt, folder })
    assert.match(events.at(-1).error, shown)
    assert.doesNotMatch(JSON.stringify(events), /boom|example|\/home\/person/)
    const said = lines.filter(line => /ended with an error/.test(line)).at(-1)
    assert.match(said, logged)
    assert.doesNotMatch(said, /example|\/home\/person/)
  }
})

test('after a program that died in the middle of an answer, the next message starts a new one in the same conversation', UNIX, async t => {
  const { dir, start, run } = await withGrok(t)
  withEnv(t, { LEGAN_HOME: join(dir, 'grok-place') })
  start()
  const died = await run({ prompt: 'the first [killed]', folder: 'k1' })
  const { sessionId } = died.events[0]
  assert.equal(died.queued.status, 'failed')
  const next = await run({ prompt: 'the second', folder: 'k1', resumeSessionId: sessionId })
  assert.deepEqual([next.queued.status, next.events[0].sessionId], ['done', sessionId])
  const [one, two] = calls(dir, 'grok')
  assert.deepEqual([one.pid === two.pid, after(one.args, '-s'), after(two.args, '-r')], [false, sessionId, sessionId])
  const records = join(grokHome(), 'conversations', sessionId, 'sessions')
  const [file] = readdirSync(records, { recursive: true }).filter(name => name.endsWith('chat_history.jsonl'))
  assert.deepEqual(readFileSync(join(records, file), 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(({ type }) => type === 'user').map(({ content }) => content[0].text.split('\n\n').at(-1)), ['the first [killed]', 'the second'])
})

test('on Windows no computer names Grok Build, and work with it is refused with a sentence before anything starts', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-windows-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const command = join(dir, 'grok.exe')
  writeFileSync(command, 'no program')
  const code = `Object.defineProperty(process, 'platform', { value: 'win32' })
const { probeAgents, runProblem } = await import(${JSON.stringify(new URL('../agents.mjs', import.meta.url).href)})
const { openGrokHome } = await import(${JSON.stringify(new URL('../grok-home.mjs', import.meta.url).href)})
const [command, cwd] = ${JSON.stringify([command, dir])}
const named = [await probeAgents({ grok: command }, cwd), await probeAgents({ grok: command }, cwd, { whole: true, wallProblem: async () => null }), await probeAgents({ grok: command }, cwd, { open: () => false })]
const refused = await openGrokHome({ command, cwd }).then(() => null, ({ message, reason }) => [message, reason])
console.log(JSON.stringify({ named, refused, chat: runProblem({ agent: 'grok', version: '1.0.121', cwd, chat: true }), work: runProblem({ agent: 'grok', version: '1.0.121', cwd }) }))`
  const said = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 60000 }))
  assert.deepEqual(said.named, [[], [], []])
  assert.deepEqual(said.refused, ['Legan doesn’t work with Grok Build on Windows. Choose another agent on this computer.', 'computer_folder'])
  assert.deepEqual([said.work, said.chat], Array(2).fill('Legan doesn’t work with Grok Build on Windows. Choose another agent on this computer.'))
})

test('a conversation that is gone, also one removed after a month, is reported as its own reason and as nothing else', UNIX, async t => {
  const { start, run } = await withGrok(t)
  start()
  const { events } = await run({ prompt: 'and on', folder: 'gone', resumeSessionId: OLD })
  assert.deepEqual([types(events), events.at(-1).reason], [['failed'], 'conversation_gone'])
  const first = await run({ prompt: 'Write', folder: 'old' })
  const resumeSessionId = first.events[0].sessionId
  assert.equal((await run({ prompt: 'and on', folder: 'old', resumeSessionId })).events.at(-1).type, 'done')
  for (const words of ['Session does not exist locally (a setting)', `No session found with ID: ${resumeSessionId}`]) {
    const said = await run({ prompt: `[say]${JSON.stringify({ lines: [{ type: 'text', data: words }, { type: 'error', message: 'It broke.' }], stderr: 'Error: It broke.\n', code: 1 })}`, folder: 'old', resumeSessionId })
    assert.deepEqual([said.events.at(-1).type, said.events.at(-1).reason === 'conversation_gone'], ['failed', false], words)
  }
  for (const day of [UNUSED_DAYS + 1, UNUSED_DAYS + 2.1]) await removeUnused({ now: Date.now() + day * 24 * 60 * 60 * 1000 })
  const late = await run({ prompt: 'and on', folder: 'old', resumeSessionId })
  assert.deepEqual([types(late.events), late.events[0].reason], [['failed'], 'conversation_gone'])
})

test('work that Grok Build can’t do yet starts nothing and names what to choose', UNIX, async t => {
  const { dir, start, run } = await withGrok(t)
  start()
  const build = await run({ prompt: 'Build', folder: 'b1', work: { action: 'build', key: 'LEG-1', repository: 'example.com/a/b' } })
  const hub = await run({ prompt: 'Write', folder: 'h1', hub: { join: 'j1', name: 'desk', kind: 'chat' } })
  for (const { events } of [build, hub]) {
    assert.equal(events.at(-1).type, 'failed')
    assert.match(events.at(-1).error, /Choose Claude Code/)
  }
  assert.deepEqual(calls(dir, 'grok'), [])
})

test('an answer in a chat opens no file and no page, and keeps nothing on the computer', UNIX, async t => {
  const { dir, home, start, run } = await withGrok(t)
  withEnv(t, { LEGAN_HOME: join(dir, 'grok-place') })
  start()
  const { queued, events } = await run({ prompt: '[broken]', folder: 'c1', mode: 'chat', web: true })
  const [{ args }] = calls(dir, 'grok')
  assert.deepEqual([queued.status, events.at(-1).text], ['done', 'Whole answer.'])
  assert.deepEqual([after(args, '--tools'), args.includes('--disable-web-search'), args.includes('--allow')], ['todo_write', true, false])
  assert.ok(after(args, '--disallowed-tools').split(',').includes('todo_write'))
  assert.equal(after(args, '-s'), events[0].sessionId)
  await eventually(() => !existsSync(join(home.tasks, 'c1')), 'the folder of the chat to go')
  assert.deepEqual([readdirSync(join(grokHome(), 'runs')), existsSync(join(grokHome(), 'conversations'))], [[], false])
})

test('a server that knows Grok Build hears of it at once, and one that doesn’t never gets it and keeps the others', UNIX, async t => {
  const ids = ({ agents }) => agents?.map(({ id }) => id)
  const newer = await withGrok(t, { holdMs: 60_000 })
  newer.start()
  await newer.backend.until(() => ids(newer.machine())?.includes('grok'), 15000, 'the third agent')
  assert.equal(newer.machine().agentsHeld, undefined)
  const older = await withGrok(t, { knownAgents: null })
  older.start()
  await older.backend.until(() => older.machine().polls >= 4 && ids(older.machine())?.length, 15000, 'a few polls')
  assert.deepEqual([ids(older.machine()), older.machine().agentsHeld], [['claude', 'codex'], ['grok']])
  for (const told of older.machine().told) assert.ok(!told.includes('grok'), told)
  const done = older.backend.queueRun({ prompt: 'write', folder: 'other' })
  await older.backend.settled(done.id)
  assert.equal(done.status, 'done')
})

test('where the server leaves Grok Build out, no program of it starts and the others work as before, until an answer names it', UNIX, async t => {
  const { dir, backend, start, run, machine } = await withGrok(t, { knownAgents: ['claude', 'codex'] })
  const { lines } = start({ probeEveryMs: 150 })
  await backend.until(() => machine().agentsHeld?.includes('grok') && machine().accounts?.length === 2, 15000, 'the agents and sign-ins of the others')
  const polls = machine().polls
  await sleep(1200)
  assert.ok(machine().polls - polls <= 7, `${machine().polls - polls} polls in six pauses`)
  for (const agent of ['claude', 'codex']) assert.equal((await run({ agent, prompt: 'write', folder: agent })).queued.status, 'done')
  assert.equal(existsSync(join(dir, 'grok.starts')), false)
  for (const told of machine().told) assert.ok(!told.includes('grok'), told)
  assert.ok(lines.filter(line => /grok/i.test(line)).length <= 1)
  backend.behave({ knownAgents: ['claude', 'codex', 'grok'] })
  await backend.until(() => machine().agents.some(({ id }) => id === 'grok') && machine().accounts.some(({ agent }) => agent === 'grok'), 15000, 'the third agent')
  assert.deepEqual([machine().agentsHeld, (await run({ prompt: 'write', folder: 'later' })).queued.status], [undefined, 'done'])
})

test('a computer without Grok Build holds none back', UNIX, async t => {
  const { dir, commands, start, backend, machine } = await withGrok(t, { knownAgents: ['claude', 'codex'] })
  commands.grok = join(dir, 'nowhere/grok')
  start()
  await backend.until(() => machine().accounts?.length === 2, 15000, 'the sign-ins of the others')
  assert.equal(machine().agentsHeld, undefined)
})

test('while the server leaves Grok Build out, a change of its sign-in asks nothing of the others again', UNIX, async t => {
  const { dir, home, commands, signedInAt } = await withGrok(t)
  let open = false
  const accounts = watchAccounts({ commands, home, open: agent => open || agent !== 'grok' })
  await accounts.check()
  writeFileSync(signedInAt, '{"another":true}')
  await accounts.check()
  assert.equal(accounts.due(), false)
  assert.equal(existsSync(join(dir, 'grok.starts')), false)
  open = true
  assert.equal(accounts.due(), true)
})

test('Grok Build is named also when its first look takes longer than usual', UNIX, async t => {
  const { dir, start, backend, machine } = await withGrok(t)
  const held = join(dir, 'held')
  writeFileSync(held, '')
  account(join(dir, 'account'), { held })
  start()
  await backend.until(() => machine().accounts?.length >= 2, 15000, 'the sign-ins of the others')
  await sleep(4000)
  rmSync(held)
  await backend.until(() => machine().agents?.some(({ id }) => id === 'grok'), 15000, 'Grok Build')
})

test('a server that names Grok Build and refuses the report that names it hears of it only after pauses that grow, and the others work on', UNIX, async t => {
  const { backend, start, run, machine } = await withGrok(t, { refusesAgent: 'grok' })
  const began = Date.now()
  let now = began
  start({ clock: () => now, wakeCheckMs: 3_600_000 })
  await backend.until(() => backend.naming.some(({ refused }) => refused), 15000, 'the first refusal')
  const said = []
  for (; now - began < 3_600_000; now += 10_000) {
    if (backend.naming.length > said.length) said.push(...backend.naming.slice(said.length).map(() => (now - began) / 60_000))
    await sleep(20)
  }
  const refusals = backend.naming.filter(({ refused }) => refused).length
  const times = said.filter((minute, i) => i === 0 || minute - said[i - 1] >= 1).length
  assert.ok(times <= 5 && refusals <= 3 * times, `${backend.naming.length} requests named it in one hour, ${refusals} were refused, at the minutes ${said}`)
  assert.ok(times >= 3, 'it is asked again later')
  assert.deepEqual(machine().agents.map(({ id }) => id), ['claude', 'codex'])
  for (const agent of ['claude', 'codex']) assert.equal((await run({ agent, prompt: 'write', folder: agent })).queued.status, 'done')
})

test('a server that answers each naming of Grok Build at once, without opening it, is not asked faster than usual', UNIX, async t => {
  const { backend, start, machine } = await withGrok(t, { knownAgents: ['claude', 'codex'], answersHeld: true, holdMs: 400 })
  start({ quickAnswerMs: 200 })
  await backend.until(() => machine().accounts?.length === 2, 15000, 'the sign-ins of the others')
  const polls = machine().polls
  await sleep(2000)
  assert.ok(machine().polls - polls <= 12, `${machine().polls - polls} polls in five pauses`)
})

test('once a server named Grok Build it is not held back again, whatever this computer finds of it', UNIX, async t => {
  const oldOne = "if (process.argv.includes('--version')) { console.log('grok 1.0.99 (0000000)'); process.exit(0) }"
  const silent = 'process.exit(1)'
  const later = "if (process.argv.includes('--version')) { console.log('grok 1.9.0 (0000000)'); process.exit(0) }\nprocess.exit(1)"
  for (const [name, code] of [['too old', oldOne], ['missing', silent], ['unchecked', later]]) {
    const { dir, backend, commands, start, machine } = await withGrok(t)
    commands.grok = fakeAgent(dir, 'other-grok', code)
    start({ probeEveryMs: 150 })
    await backend.until(() => backend.naming.length && !machine().agentsHeld, 15000, name)
    const [{ polls }, named] = [machine(), backend.naming.length]
    await sleep(1200)
    assert.ok(machine().polls - polls <= 9, `${name}: ${machine().polls - polls} polls in six pauses`)
    assert.equal(backend.naming.length, named, name)
    assert.equal(machine().agentsHeld, undefined)
  }
})

const MISSING = { claude: '/nowhere/claude', codex: '/nowhere/codex' }

test('while the sign-ins are still being read, a server that doesn’t know Grok Build hears that they are not known yet, and not that there are none', UNIX, async t => {
  const { dir, backend, commands, home, start, machine } = await withGrok(t, { knownAgents: null })
  await watchAccounts({ commands: { ...MISSING, grok: commands.grok }, home }).check()
  const probe = gated(t, dir)
  home.writeState({ ...home.readState(), agents: CACHED })
  start()
  await backend.until(() => machine().polls >= 2, 15000, 'two polls while the sign-ins are read')
  assert.deepEqual([...new Set(machine().told.map(told => JSON.stringify(JSON.parse(told).accounts)))], ['null'])
  probe.open()
  await backend.until(() => Array.isArray(machine().accounts), 15000, 'the sign-ins')
  for (const told of machine().told) assert.ok(!told.includes('grok'), told)
})

test('the end of the first look at the sign-ins is told once, also when one was already known', UNIX, async t => {
  const { commands, home } = await withGrok(t)
  const watch = onChange => watchAccounts({ commands: { ...MISSING, grok: commands.grok }, home, onChange })
  await watch(() => {}).check()
  let changes = 0
  const accounts = watch(() => changes++)
  assert.deepEqual([accounts.report().map(({ agent }) => agent), accounts.report(({ agent }) => agent !== 'grok')], [['grok'], null])
  await accounts.check()
  assert.deepEqual([changes, accounts.report(({ agent }) => agent !== 'grok')], [1, []])
  await accounts.check()
  assert.equal(changes, 1)
})

test('a server that refuses a report hears next only of the agents that every server knows', UNIX, async t => {
  const { backend, start, machine } = await withGrok(t, { holdMs: 500 })
  start()
  await backend.until(() => machine().agents?.some(({ id }) => id === 'grok'), 15000, 'the third agent')
  const before = machine().told.length
  backend.behave({ knownAgents: null, refusesAgent: 'grok' })
  await backend.until(() => machine().told.length > before && !machine().told.at(-1).includes('grok'), 15000, 'the next report')
  assert.equal(machine().agentsHeld, undefined)
  assert.deepEqual(machine().agents.map(({ id }) => id), ['claude', 'codex'])
})

test('a run of Grok Build goes on to its end while the server doesn’t say that it knows it', UNIX, async t => {
  const { dir, backend, start, machine } = await withGrok(t, { knownAgents: null })
  start()
  await backend.until(() => machine().agentsHeld?.includes('grok'), 15000, 'the agent that is held back')
  const run = backend.queueRun({ agent: 'grok', mode: 'work', prompt: '[wait]', folder: 'held' })
  await eventually(() => calls(dir, 'grok').length === 1, 'the call')
  await backend.until(() => machine().running.includes(run.id), 15000, 'a poll that names the run')
  assert.deepEqual([machine().agentsHeld, machine().agents.some(({ id }) => id === 'grok')], [['grok'], false])
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.equal(run.status, 'stopped')
})

test('an answer that broke off and was given again reads as the whole answer, also in a follow-up', UNIX, async t => {
  const { start, run } = await withGrok(t)
  start()
  const first = await run({ prompt: '[broken]', folder: 'k1', streams: ['textDelta'] })
  const next = await run({ prompt: '[broken]', folder: 'k1', resumeSessionId: first.events[0].sessionId })
  for (const { queued, events } of [first, next]) assert.deepEqual([queued.status, events.at(-1).text], ['done', 'Whole answer.'])
  const live = first.events.filter(({ type }) => type === 'textDelta').map(({ text }) => text).join('')
  assert.equal(live, 'Half an Whole answer.')
  for (const { events } of [first, next]) assert.deepEqual([events.at(-2).type, events.at(-2).text], ['text', 'Whole answer.'])
})

test('an answer that can’t be checked is kept with its files and says so, also when an earlier one was kept', UNIX, async t => {
  const { start, run } = await withGrok(t)
  start()
  const alone = await run({ prompt: '[unkept]', folder: 'u1' })
  const first = await run({ prompt: '[broken]', folder: 'u2' })
  const later = await run({ prompt: '[unkept]', folder: 'u2', resumeSessionId: first.events[0].sessionId })
  assert.deepEqual(alone.queued.uploads.map(({ path }) => path), ['note.md'])
  assert.equal(alone.queued.status, 'done')
  assert.equal(alone.events.at(-1).text, `Half an Whole answer.\n\n${NOT_CHECKED}`)
  assert.equal(alone.events.at(-2).text, alone.events.at(-1).text)
  assert.deepEqual([later.queued.status, later.events.at(-1).text], ['done', `Half an Whole answer.\n\n${NOT_CHECKED}`])
})

test('a run whose limits don’t hold is ended at once and fails, whatever it answers', UNIX, async t => {
  const { dir, start, run } = await withGrok(t)
  start()
  for (const [i, prompt] of ['[unheld]', '[unheld] [slow]'].entries()) {
    const { queued, events } = await run({ prompt, folder: `n${i}` })
    assert.deepEqual([queued.status, events.at(-1).reason, queued.uploads], ['failed', 'sandbox_unavailable', []], prompt)
    assert.equal(alive(calls(dir, 'grok')[i].pid), false)
  }
})

test('a program that has said why it failed and stays open is ended, and the reason stands', UNIX, async t => {
  const { dir, start, run } = await withGrok(t)
  start({ failedEndsMs: 300 })
  const { queued, events } = await run({ prompt: '[lingers]', folder: 'l1' })
  assert.deepEqual([queued.status, events.at(-1).reason], ['failed', 'account_expired'])
  assert.equal(alive(calls(dir, 'grok')[0].pid), false)
})

test('a limit that the program tells only in what it keeps is reported as a limit', UNIX, async t => {
  const { start, run } = await withGrok(t)
  start()
  const { queued, events } = await run({ prompt: '[limited]', folder: 'm1' })
  assert.deepEqual([queued.status, events.at(-1).reason, events.at(-1).limit], ['failed', 'plan_limit', {}])
  assert.match(events.at(-1).error, /reached a limit/)
})

for (const [work, spec] of [['document', {}], ['chat', { mode: 'chat' }]]) test(`a lost connection ends the work on a ${work} with what to check, and what came before stays`, UNIX, async t => {
  const { start, run, machine } = await withGrok(t)
  start()
  for (const [prompt, folder] of [['[lost]', 'n1'], ['[lost half]', 'n2']]) {
    const { queued, events } = await run({ ...spec, prompt, folder })
    assert.deepEqual([queued.status, events.at(-1).reason, events.at(-1).error], ['failed', 'source_unreachable', UNREACHED])
    assert.equal(events.some(({ type, text }) => type.startsWith('text') && !!text?.includes('Half an')), prompt === '[lost half]')
    assert.doesNotMatch(JSON.stringify(events), /ai\.example/)
  }
  assert.ok(!machine().accounts?.some(({ refused }) => refused))
})

test('a limit or a refused sign-in between lost connections stays what it is, and a deadline alone names no cause', UNIX, async t => {
  const { start, run } = await withGrok(t)
  start()
  for (const [prompt, folder, reason] of [['[lost silent]', 'n3', undefined], ['[lost limit]', 'n4', 'plan_limit'], ['[lost refused]', 'n5', 'account_expired']]) {
    const { queued, events } = await run({ prompt, folder })
    assert.deepEqual([queued.status, events.at(-1).reason], ['failed', reason], prompt)
    assert.notEqual(events.at(-1).error, UNREACHED)
  }
})

test('a service that fails each time until the deadline is named as the service, not as the connection', UNIX, async t => {
  const { start, run } = await withGrok(t)
  start()
  for (const [prompt, folder] of [['[lost failing]', 'n9'], ['[lost away]', 'n10']]) {
    const { queued, events } = await run({ prompt, folder })
    assert.deepEqual([queued.status, events.at(-1).reason], ['failed', undefined])
    assert.match(events.at(-1).error, /^Grok Build’s service had a problem, so this work ended\./, prompt)
  }
})

test('a turn that fails says nothing of a connection that an earlier turn lost', UNIX, async t => {
  const { start, run } = await withGrok(t)
  start()
  const first = await run({ prompt: '[lost]', folder: 'n6' })
  assert.equal(first.events.at(-1).reason, 'source_unreachable')
  const { queued, events } = await run({ prompt: '[lost silent]', folder: 'n6', resumeSessionId: first.events[0].sessionId })
  assert.equal(queued.status, 'failed')
  assert.equal(events.at(-1).reason, undefined)
  assert.notEqual(events.at(-1).error, UNREACHED)
})

test('what the way out says of a proxy stands, and the reason is still the lost connection', UNIX, async t => {
  const { start, run } = await withGrok(t)
  const words = 'Check that proxy, then try again.'
  start({ wall: async given => ({ ...await through(given), trouble: () => words }), wallProblem: stands })
  for (const [prompt, folder, reason, stays] of [['[lost]', 'n7', 'source_unreachable', true], ['[lost limit]', 'n8', 'plan_limit', false]]) {
    const { events } = await run({ prompt, folder })
    assert.deepEqual([events.at(-1).reason, events.at(-1).error === words], [reason, stays])
  }
})

test('behind the deadline the last cause of the latest tries counts, and a limit or a refusal among them before a lost connection', () => {
  const GONE = 'error sending request for url (http://127.0.0.1:1/)'
  const END = 'The model did not answer within 300s, the headless retry deadline.'
  const reads = (...notes) => troubleIn(notes.map(([type, reason, attempt], at) => `${JSON.stringify({ timestamp_us: (at + 1) * 1000, params: { update: { sessionUpdate: 'retry_state', type, reason, attempt } } })}\n`).join(''), 0)
  const end = ['exhausted', END]
  assert.equal(reads(['retrying', GONE, 1], end), GONE)
  assert.equal(reads(['retrying', 'status 429', 1], ['retrying', GONE, 2], end), 'status 429')
  assert.equal(reads(['retrying', 'status 401', 1], ['retrying', GONE, 2], ['failed', GONE]), 'status 401')
  assert.equal(reads(['retrying', 'status 429', 1], ['retrying', GONE, 1], end), GONE)
  assert.equal(reads(['retrying', GONE, 1], ['retrying', 'status 503', 2], end), 'status 503')
  assert.equal(reads(['retrying', 'Re-authenticated after 401; retrying request', 1], ['retrying', GONE, 2], end), GONE)
  assert.equal(reads(['retrying', GONE, 1], ['failed', 'status 404']), 'status 404')
  assert.equal(reads(end), END)
})

test('behind the deadline a cause counts only when its last try lies within that time', () => {
  const reads = (...notes) => troubleIn(notes.map(([seconds, type, reason, attempt]) => `${JSON.stringify({ timestamp_us: seconds * 1e6, params: { update: { sessionUpdate: 'retry_state', type, reason, attempt } } })}\n`).join(''), 0)
  const END = 'The model did not answer within 300s, the headless retry deadline.'
  for (const cause of ['status 429', 'Unauthorized (401)', 'error sending request for url (http://127.0.0.1:1/)', 'API error (status 503 Service Unavailable): made up']) {
    assert.equal(reads([10, 'retrying', cause, 1], [1300, 'exhausted', END]), END)
    assert.equal(reads([10, 'retrying', cause, 1], [310.4, 'exhausted', END]), cause)
    assert.equal(reads([10, 'retrying', cause, 1], [200, 'retrying', cause, 2], [480, 'exhausted', END]), cause)
    assert.equal(reads([10, 'retrying', cause, 1], [1300, 'exhausted', 'The headless run ended: the headless retry deadline.']), cause, 'words that name no time')
  }
})

test('the kept trouble is the last one of this run', () => {
  const line = (at, update) => `${JSON.stringify({ timestamp_us: at * 1000, params: { update: { sessionUpdate: 'retry_state', ...update } } })}\n`
  const limit = line(10, { type: 'exhausted', reason: 'status 429' })
  assert.equal(troubleIn(limit, 10), 'status 429')
  assert.equal(troubleIn(limit, 11), null)
  assert.equal(troubleIn(limit + line(12, { type: 'failed', message: 'status 500' }), 5), 'status 500')
  assert.equal(troubleIn(limit + line(12, { type: 'retrying', reason: 'broken' }), 5), null)
})

test('the kept answer is the last one after the latest question, and never an earlier one', () => {
  const asked = index => ({ type: 'user', content: [{ type: 'text', text: 'go' }], prompt_index: index })
  const said = (content, more) => ({ type: 'assistant', content, model_id: 'grok-one', ...more })
  const reads = lines => answerIn(lines.map(line => `${JSON.stringify(line)}\n`).join(''))
  assert.equal(reads([asked(0), said('First.')]), 'First.')
  assert.equal(reads([asked(0), said('First.'), asked(1), said('I look.', { tool_calls: [{}] }), { type: 'tool_result', content: 'x' }, said('Second.')]), 'Second.')
  assert.equal(reads([asked(0), said('First.'), asked(1), { type: 'user', content: [], synthetic_reason: 'system_reminder' }]), null)
  assert.equal(reads([asked(0), said('First.'), asked(1), said(' ')]), null)
  assert.equal(reads([said('First.')]), null)
  assert.equal(keptAnswer('/nowhere', OLD), null)
  assert.equal(keptAnswer('/nowhere', '../x'), null)
})
