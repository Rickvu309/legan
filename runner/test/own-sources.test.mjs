import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { PassThrough } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { Refused, Revoked, Unreachable } from '../api.mjs'
import { legan } from '../home.mjs'
import { saying } from './fake-agents.mjs'
import { within } from './clock.mjs'
import { repository } from './git-fixture.mjs'
import { eventually, setup as bench, WIDE } from './harness.mjs'
import { nodeOptions } from './node-options.mjs'
import { repo, savedRepos } from '../repos.mjs'
import { askOn, reportSources, sourceCommand } from '../own-sources.mjs'

const UNIX = { skip: process.platform === 'win32' && 'a source with a key is for Linux and macOS' }
const KEY = 'made-up-key-of-a-person'
const ADDRESS = 'https://ai.example.net/v1'
const managed = () => null

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-own-sources-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(dir)
  home.writeConfig({ server: 'https://legan.test', machineId: 'mach_1', name: 'Desk', token: 'made-up-device-token' })
  const lines = []
  let seconds = 1_800_000_000
  const say = (args, answers = [], over = {}) => sourceCommand(home, args, { print: line => lines.push(line), api: { me: async () => ({ sources: true }) }, managed, now: () => seconds * 1000, terminal: () => ({ ask: async () => answers.shift() ?? '', close() {} }), ...over })
  return { dir, home, lines, say, later: () => { seconds += 60 }, report: () => reportSources(home, { managed }) }
}

test('a source is added by its name, address, key and model, and the report has only the host of it', UNIX, async t => {
  const { home, lines, say, report } = setup(t)
  assert.equal(await say(['add'], ['My gateway', ADDRESS, KEY, 'big-model']), 0)
  const [{ id, rev, ...rest }] = report()
  assert.match(id, /^src-[0-9a-f]{16}$/)
  assert.equal(rev, 1_800_000_000)
  assert.deepEqual(rest, { agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', problem: null })
  assert.equal(statSync(join(home.sources, 'list.json')).mode & 0o777, 0o600)
  await say(['list'])
  assert.ok(lines.includes('My gateway  ai.example.net  big-model  Claude Code'))
  assert.ok(lines.some(line => /can cost money for each use/.test(line)) && lines.some(line => /can read what the work sends/.test(line)))
  assert.ok(!lines.join('\n').includes(KEY))
})

test('the address command offers only the programs that take an address', UNIX, async t => {
  const { say, lines, report } = setup(t)
  assert.equal(await say([]), 64)
  assert.match(lines.at(-1), /--agent claude\|codex/)
  assert.doesNotMatch(lines.at(-1), /grok/i)
  const prompts = []
  const answers = ['Desk', ADDRESS, KEY, 'big', 'grok']
  const terminal = () => ({ ask: async question => { prompts.push(question); return answers.shift() }, close() {} })
  assert.equal(await say(['add', '--agent', 'grok'], [], { terminal }), 1)
  assert.deepEqual(prompts, [])
  assert.match(lines.at(-1), /Choose claude or codex/)
  assert.equal(await say(['add'], [], { terminal }), 1)
  assert.match(prompts.at(-1), /claude or codex/)
  assert.match(lines.at(-1), /Choose claude or codex/)
  assert.doesNotMatch([...lines, ...prompts].join(' '), /grok/i)
  assert.deepEqual(report(), [])
})

test('at twenty addresses a person can change a key or remove one to make room', UNIX, async t => {
  const { say, lines, home, report } = setup(t)
  const add = (name, key = KEY) => say(['add'], [name, ADDRESS, key])
  for (let n = 1; n <= 20; n++) assert.equal(await add(`Desk ${n}`), 0)
  const before = home.readSources()
  const questions = []
  const terminal = () => ({ ask: async question => { questions.push(question); return 'Extra' }, close() {} })
  assert.equal(await say(['add'], [], { terminal }), 1)
  assert.deepEqual(questions, ['Name, as you will see it in Legan: '])
  assert.match(lines.at(-1), /20 AI addresses.*at most 20.*remove 1 first/)
  assert.match(lines.at(-1), /legan source list/)
  assert.match(lines.at(-1), /legan source remove <name>/)
  assert.deepEqual(home.readSources(), before)
  assert.equal(await add('desk 1', `${KEY}-new`), 0)
  assert.equal(Object.values(home.readSources())[0].key, `${KEY}-new`)
  assert.equal(await say(['remove', 'Desk 2']), 0)
  assert.equal(await add('Extra'), 0)
  assert.equal(report().length, 20)
  assert.equal(report().at(-1).name, 'Extra')
})

test('a list from an older runner can shrink and change but cannot grow past twenty', UNIX, async t => {
  const { say, lines, home } = setup(t)
  const add = (n, key = KEY) => say(['add'], [`Desk ${n}`, ADDRESS, key])
  for (let n = 1; n <= 20; n++) assert.equal(await add(n), 0)
  const first = home.readSources()
  home.writeSources({})
  for (let n = 21; n <= 25; n++) assert.equal(await add(n), 0)
  const all = { ...first, ...home.readSources() }
  home.writeSources(all)
  assert.equal(await add(26), 1)
  assert.match(lines.at(-1), /25 AI addresses.*at most 20.*remove 6 first/)
  assert.deepEqual(home.readSources(), all)
  assert.equal(await add(20, `${KEY}-changed`), 0)
  assert.ok(!lines.some(line => line.includes('only the first 20')))
  assert.equal(await add(21, `${KEY}-new`), 0)
  assert.ok(lines.some(line => line.includes('only the first 20')))
  assert.deepEqual(Object.values(home.readSources()).slice(19, 21).map(one => one.key), [`${KEY}-changed`, `${KEY}-new`])
  assert.equal(await say(['remove', 'Desk 25']), 0)
  assert.equal(Object.keys(home.readSources()).length, 24)
})

test('the same name keeps its id and gets a higher number, also after it was removed', UNIX, async t => {
  const { say, later, report, lines } = setup(t)
  await say(['add'], ['My gateway', ADDRESS, KEY])
  const [first] = report()
  await say(['add'], ['my gateway', ADDRESS, `${KEY}-two`])
  const [second] = report()
  assert.deepEqual([second.id, second.rev > first.rev], [first.id, true])
  assert.equal(await say(['remove', 'My', 'gateway']), 0)
  assert.deepEqual(report(), [])
  later()
  await say(['add'], ['My gateway', ADDRESS, KEY])
  assert.deepEqual([report()[0].id, report()[0].rev > second.rev], [first.id, true])
  assert.equal(await say(['remove', 'another']), 1)
  assert.match(lines.at(-1), /No AI address here has that name/)
})

test('a model on this computer needs no key, and one with a key counts as paid', UNIX, async t => {
  const { say, report } = setup(t)
  await say(['add'], ['Local', 'http://127.0.0.1:11434', ''])
  await say(['add'], ['Local with a key', 'http://localhost:4000', KEY])
  assert.deepEqual(report().map(({ name, kind }) => [name, kind]), [['Local', 'local'], ['Local with a key', 'key']])
})

test('a key in a command, a name, a model or an address is refused and never repeated', UNIX, async t => {
  const { say, report, lines } = setup(t)
  for (const args of [['add', KEY], ['add', '--key', KEY], ['add', `--key=${KEY}`]]) assert.equal(await say(args), 64)
  for (const answers of [[`${KEY} gateway`, ADDRESS, KEY], ['sk-made-up', ADDRESS, KEY], ['Gateway', `https://${KEY}.example.net`, KEY], ['Gateway', ADDRESS, KEY, KEY], ['Gateway', `https://person:${KEY}@ai.example.net`, KEY], ['Gateway', `${ADDRESS}?key=${KEY}`, KEY], ['Gateway', ADDRESS, '']]) assert.equal(await say(['add'], answers), 1, answers[0])
  assert.deepEqual(report(), [])
  assert.ok(!lines.join('\n').includes(KEY))
})

test('a key that is too short to hide is not saved, on this computer too, and the refusal says what to do', UNIX, async t => {
  const { say, report, lines } = setup(t)
  for (const address of ['http://127.0.0.1:11434', ADDRESS]) assert.equal(await say(['add'], ['Local lm-made', address, 'lm-made', 'lm-made']), 1)
  assert.deepEqual([report(), lines], [[], [
    'A key needs at least 8 characters, or Legan can’t keep it out of what it shows. Add the address again with a longer key, or leave the key empty if the address needs none. Nothing was started.',
    'A key needs at least 8 characters, or Legan can’t keep it out of what it shows. Add the address again with a longer key. Nothing was started.',
  ]])
})

const HERE = 'http://127.0.0.1:1234/v1'
const NOT_SHOWN = /Not shown in Legan: its address holds a key that is saved on this computer\. If that key is only a placeholder, add the AI address again under the same name, with another key, or with none if its program needs none\. Then run .*legan restart\.$/m

function withRepository(t, name) {
  const s = setup(t)
  const { folder } = repository(s.dir, name)
  const repos = async (...args) => {
    const from = s.lines.length
    assert.equal(await repo(legan(s.dir), args, line => s.lines.push(line)), 0, s.lines.join('\n'))
    return s.lines.slice(from)
  }
  return { ...s, folder, repos, shown: () => savedRepos(legan(s.dir)).length }
}

test('the question for a key says that most programs on this computer need none, and says it only there', UNIX, async t => {
  const { say } = setup(t)
  for (const [address, words] of [[HERE, 'Key (most programs on this computer need none, so leave it empty): '], ['http://[::1]:1234', 'Key (most programs on this computer need none, so leave it empty): '], [ADDRESS, 'Key (it stays hidden): '], ['no address', 'Key (it stays hidden): ']]) {
    const asked = []
    const ask = async question => { asked.push(question); return ['Name', address][asked.length - 1] ?? '' }
    await say(['add'], [], { terminal: () => ({ ask, close() {} }) })
    assert.equal(asked[2], words, address)
  }
})

test('whatever is added as an AI address leaves the address of every repository shown, and a refusal repeats no key', UNIX, async t => {
  const { say, folder, repos, shown, report, lines } = withRepository(t, 'LM-Studio-plugins')
  await repos('add', folder)
  assert.equal(shown(), 1)
  for (const [key, code] of [['lm-studio', 1], ['LM-STUDIO', 1], ['studio-p', 1], ['acme/lm-studio-plugins', 1], ['lm-studio-2', 0], ['not-needed', 0], [KEY, 0], ['', 0]]) {
    const [before, known] = [lines.length, report().length]
    assert.equal(await say(['add'], [`Local ${known}`, HERE, key]), code, key)
    assert.equal(shown(), 1, `${key} hides nothing`)
    assert.equal(report().length, known + (code ? 0 : 1), key)
    const said = lines.slice(before).join('\n')
    if (code) assert.equal(said, 'This key is also in the address of a repository here, so Legan would hide that repository. Leave the key empty if the program needs none, or use another key.')
    if (key) assert.ok(!said.toLowerCase().includes(key.toLowerCase()), key)
  }
  assert.equal(await say(['add'], ['Local', HERE, 'lm-stud']), 1)
  assert.match(lines.at(-1), /at least 8 characters/, 'a key too short to hide is refused for that, not for the repository')
})

test('a repository added after such a key is saved with a word about it, and the steps it names show it again', UNIX, async t => {
  const { say, folder, repos, shown, home } = withRepository(t, 'lm-studio-plugins')
  assert.equal(await say(['add'], ['Local', HERE, 'lm-studio']), 0)
  const added = await repos('add', folder)
  assert.match(added.join('\n'), NOT_SHOWN)
  assert.doesNotMatch(added.join('\n'), /Legan may now build/)
  assert.ok(!added.filter(line => NOT_SHOWN.test(line)).join('').includes('lm-studio'))
  assert.deepEqual([home.readRepos().length, shown()], [1, 0])
  const [listed, why] = await repos('list')
  assert.match(listed, /^git\.example\.com\/acme\/lm-studio-plugins in /)
  assert.match(why, NOT_SHOWN)
  assert.ok(!why.includes('lm-studio'))
  assert.equal(await say(['add'], ['Local', HERE, '']), 0)
  assert.equal(shown(), 1, 'the same name with no key takes the old key away')
  assert.doesNotMatch((await repos('list')).join('\n'), /Not shown/)
  assert.match((await repos('add', folder))[0], /^Legan may now build work in git\.example\.com\/acme\/lm-studio-plugins/)
})

test('company settings are reported with the source, and said when it is added', UNIX, async t => {
  const { home, say, lines } = setup(t)
  await say(['add'], ['My gateway', ADDRESS, KEY], { managed: () => '/etc/company.json' })
  assert.match(lines.at(-1), /Company settings on this computer/)
  assert.equal(reportSources(home, { managed: () => '/etc/company.json' })[0].problem, 'company_settings')
})

test('the real command reads the key from its input and prints it nowhere', UNIX, async t => {
  const ctx = await bench(t, { backend: { me: { sources: true } } })
  const run = spawn(process.execPath, [join(import.meta.dirname, '../cli.mjs'), 'source', 'add', '--name', 'My gateway'], { env: { PATH: process.env.PATH, HOME: ctx.dir, NODE_OPTIONS: nodeOptions(), LEGAN_HOME: ctx.home.home, LEGAN_SETUP: '1' } })
  t.after(() => run.kill('SIGKILL'))
  let said = ''
  for (const stream of [run.stdout, run.stderr]) stream.on('data', chunk => { said += chunk })
  run.stdin.end(`${ADDRESS}\n${KEY}\n\n`)
  assert.equal((await within(WIDE, once(run, 'close'), 'the end of legan source add'))[0], 0, said)
  assert.ok(!said.includes(KEY))
  assert.ok(readFileSync(ctx.home.sourceList, 'utf8').includes(KEY))
})

test('no address is asked for or saved unless Legan says that they are open, and the list and the removal still work', UNIX, async t => {
  const { home, say, lines } = setup(t)
  const failing = error => async () => { throw error }
  for (const [me, words] of [
    [async () => ({ sources: false }), /AI addresses are not open for this workspace yet, so nothing was added/], [async () => ({}), /are not open for this workspace yet/],
    [failing(new Unreachable('offline')), /Couldn’t reach Legan/], [failing(new Revoked('gone')), /no longer accepts this computer/], [failing(new Refused(500, 'internal', 'Not now.')), /refused to add an address: Not now/],
  ]) {
    assert.equal(await say(['add'], [], { api: { me }, terminal: () => assert.fail('it asked') }), 1)
    assert.match(lines.at(-1), words)
  }
  home.writeConfig({ server: 'https://legan.test' })
  assert.equal(await say(['add'], [], { terminal: () => assert.fail('it asked') }), 1)
  assert.match(lines.at(-1), /not connected to Legan yet/)
  assert.equal(existsSync(home.sourceList), false)
  home.writeConfig({ server: 'https://legan.test', token: 'made-up-device-token' })
  assert.equal(await say(['add'], ['My gateway', ADDRESS, KEY]), 0)
  const closed = { api: { me: async () => assert.fail('it asked Legan') } }
  assert.equal(await say(['list'], [], closed), 0)
  assert.equal(await say(['remove', 'My', 'gateway'], [], closed), 0)
})

test('the runner tells Legan about a saved address only while Legan says that they are open', UNIX, async t => {
  const me = { sources: false }
  const ctx = await bench(t, { backend: { me, holdMs: 50 } })
  ctx.home.writeSources({ 'src-0123456789abcdef': { agent: 'claude', name: 'My gateway', address: ADDRESS, key: KEY, model: null, rev: 1 } })
  ctx.start({ managed: () => null })
  const machine = () => ctx.backend.machines.get(ctx.config.machineId)
  const quiet = () => machine().sourcesHeld === true && machine().sources === undefined
  await eventually(() => machine().polls > 2, 'three polls')
  assert.ok(quiet())
  assert.equal(machine().named, undefined)
  me.sources = true
  await eventually(() => machine().sources?.[0]?.name === 'My gateway', 'the address to be told')
  for (const over of [() => { me.sources = false }, () => { delete me.sources }]) {
    over()
    await eventually(quiet, 'the address to be told no more')
    me.sources = true
    await eventually(() => machine().sources?.length, 'the address to be told again')
  }
})

const SAVED = { agent: 'claude', name: 'My gateway', address: ADDRESS, key: KEY, model: null, rev: 1 }
const LOOK_MS = 50

async function waitingRunner(t) {
  const ctx = await bench(t, { backend: { me: { sources: true }, holdMs: 50 } })
  const write = over => ctx.home.writeSources({ 'src-0123456789abcdef': { ...SAVED, ...over } })
  write({})
  const { lines } = ctx.start({ managed, wakeCheckMs: LOOK_MS })
  const machine = () => ctx.backend.machines.get(ctx.config.machineId)
  const told = () => machine().sources?.map(({ rev }) => rev)
  await eventually(() => told()?.[0] === 1, 'the address to be told')
  ctx.backend.behave({ holdMs: 3 * WIDE })
  let polls
  const rests = async () => {
    polls = machine().polls
    await sleep(10 * LOOK_MS)
    return machine().polls === polls
  }
  await eventually(rests, 'a request that stays open')
  return { ...ctx, write, lines, machine, told, polls }
}

test('a waiting request ends when an address is changed, removed or added, and the next one tells it', UNIX, async t => {
  const { home, write, lines, told } = await waitingRunner(t)
  write({ key: `${KEY}-two`, rev: 2 })
  await eventually(() => told()?.[0] === 2, 'the changed key to be told')
  rmSync(home.sourceList)
  await eventually(() => told()?.length === 0, 'the removal to be told')
  write({ rev: 3 })
  await eventually(() => told()?.[0] === 3, 'the added address to be told')
  assert.deepEqual(lines.filter(line => /Couldn't poll|Polling .*again\./.test(line)), [])
})

test('a waiting request stays open when the list of addresses is saved again with nothing changed in it', UNIX, async t => {
  const { home, machine, polls } = await waitingRunner(t)
  const { mtimeMs } = statSync(home.sourceList)
  utimesSync(home.sourceList, new Date(), new Date(mtimeMs + 60_000))
  await sleep(10 * LOOK_MS)
  assert.equal(machine().polls, polls)
})

test('a runner goes on while the folder of its addresses can’t be read, and tells them again when it can', { skip: UNIX.skip || (process.getuid?.() === 0 && 'root reads every folder') }, async t => {
  const { home, machine, told, polls } = await waitingRunner(t)
  chmodSync(home.sources, 0)
  try {
    await eventually(() => machine().polls > polls, 'the next request')
    await eventually(() => told() === undefined, 'a report without addresses')
  } finally {
    chmodSync(home.sources, 0o700)
  }
  await eventually(() => told()?.[0] === 1, 'the address to be told again')
})

const LISTS = {
  'the list of its addresses': { file: 'sourceList', write: home => home.writeSources({ 'src-0123456789abcdef': SAVED }), told: machine => machine.sources?.length, broke: undefined },
  'the list of its repositories': { file: 'repos', write: async (home, dir) => assert.equal(await repo(home, ['add', repository(dir).folder], () => {}), 0), told: machine => machine.repos?.length, broke: 1 },
}
const BROKEN = {
  'isn’t there': () => {},
  'can’t be read': file => { writeFileSync(file, '{}'); chmodSync(file, 0) },
  'is a folder': file => mkdirSync(file),
  'is a link that leads to itself': file => symlinkSync(file, file),
}
const IN_A_FILE = { 'is in a file where a folder is expected': (file, home) => { rmSync(home.sources, { recursive: true }); writeFileSync(home.sources, 'made up') } }

for (const [what, { file, write, told, broke }] of Object.entries(LISTS)) for (const [how, broken] of Object.entries({ ...BROKEN, ...(file === 'sourceList' && IN_A_FILE) })) test(`the runner starts, connects and goes on when ${what} ${how}`, { skip: UNIX.skip || (process.getuid?.() === 0 && 'root reads every file') }, async t => {
  const { dir, home, backend, config, start } = await bench(t, { backend: { me: { sources: true }, holdMs: LOOK_MS } })
  const machine = () => backend.machines.get(config.machineId)
  const looks = async why => { const { polls } = machine(); await sleep(5 * LOOK_MS); await eventually(() => machine().polls > polls + 1, why) }
  const clear = () => { rmSync(home.sources, { recursive: true, force: true }); mkdirSync(home.sources); rmSync(home[file], { recursive: true, force: true }) }
  const missing = broken === BROKEN['isn’t there']
  clear()
  broken(home[file], home)
  start({ managed, wakeCheckMs: LOOK_MS })
  await looks('requests after the start')
  assert.equal(told(machine()), missing ? 0 : undefined, 'an empty list only when there is none')
  clear()
  await write(home, dir)
  await eventually(() => told(machine()) === 1, 'the list to be told')
  clear()
  broken(home[file], home)
  await looks('requests after the list broke')
  assert.equal(told(machine()), missing ? 0 : broke, 'no empty list for one that can’t be read')
})

test('a key that was typed can’t be brought back at the next question', UNIX, async () => {
  const [input, output] = [Object.assign(new PassThrough(), { isTTY: true }), new PassThrough()]
  let shown = ''
  output.on('data', chunk => { shown += chunk })
  const { ask, close } = askOn(input, output)
  const key = ask('Key: ', { secret: true })
  input.write(`${KEY}\r`)
  assert.equal(await key, KEY)
  const model = ask('Model: ')
  input.write('\x1b[A')
  input.write('\r')
  assert.equal(await model, '')
  close()
  assert.ok(!shown.includes(KEY))
})

test('settings of a company that can’t be read never stop the computer from asking for work', UNIX, async t => {
  const ctx = await bench(t)
  ctx.home.writeSources({ 'src-0123456789abcdef': { agent: 'claude', name: 'My gateway', address: ADDRESS, key: KEY, model: null, rev: 1 } })
  const asked = []
  ctx.start({ managed: () => { asked.push(1); throw Object.assign(new Error('EACCES'), { code: 'EACCES' }) } })
  await eventually(() => asked.length && ctx.backend.machines.get(ctx.config.machineId).polls > 0, 'a poll')
})

test('a key that is added while Legan runs is cleaned from its log before a job uses it', UNIX, async t => {
  const ctx = await bench(t)
  const { lines } = ctx.start({ managed: () => null })
  const polls = () => ctx.backend.machines.get(ctx.config.machineId).polls
  await eventually(() => polls() > 0, 'a poll')
  ctx.home.writeSources({ 'src-0123456789abcdef': { agent: 'claude', name: 'My gateway', address: ADDRESS, key: KEY, model: null, rev: 1 } })
  const before = polls()
  await eventually(() => polls() > before + 1, 'the next polls')
  const run = ctx.backend.queueRun({ prompt: saying([], { code: 1, stderr: `The gateway said no to ${KEY}.` }) })
  await eventually(() => ctx.backend.events(run.id).some(({ type }) => type === 'failed'), 'the run to end')
  const told = JSON.stringify(ctx.backend.events(run.id))
  assert.match(told, /The gateway said no/)
  assert.ok(!told.includes(KEY))
  assert.ok(!lines.join('\n').includes(KEY))
})

test('an address can be for Codex, keeps that when its key changes, and has its own company settings', UNIX, async t => {
  const { home, say, lines, report } = setup(t)
  assert.equal(await say(['add'], ['Gateway', ADDRESS, KEY, 'open-models/big-model:free', 'codex']), 0)
  assert.ok(lines.some(line => /Responses API/.test(line)))
  assert.equal(await say(['add'], ['Gateway', ADDRESS, `${KEY}-two`, 'open-models/big-model:free']), 0)
  assert.deepEqual(report().map(({ agent, model }) => [agent, model]), [['codex', 'open-models/big-model:free']])
  assert.equal(await say(['add', '--agent', 'another'], ['Second', ADDRESS, KEY]), 1)
  await say(['add'], ['Second', ADDRESS, KEY])
  const blocked = reportSources(home, { managed: agent => agent === 'codex' ? '/etc/codex/requirements.toml' : null })
  assert.deepEqual(blocked.map(({ agent, problem }) => [agent, problem]), [['codex', 'company_settings'], ['claude', null]])
})

test('the key of an added address is known as a stored value, also to a runner that already works', UNIX, async t => {
  const { home, config, start } = await bench(t, { managed })
  const { runner } = start()
  await eventually(() => runner.secrets.includes(config.token), 'the runner to start')
  const own = readFileSync(join(home.home, 'accounts.key'), 'utf8')
  assert.deepEqual(home.secrets(), [config.token, own])
  const answers = ['My gateway', ADDRESS, KEY]
  assert.equal(await sourceCommand(home, ['add'], { print() {}, api: { me: async () => ({ sources: true }) }, managed, terminal: () => ({ ask: async () => answers.shift() ?? '', close() {} }) }), 0)
  assert.deepEqual(home.secrets(), [config.token, own, KEY])
  await eventually(() => runner.secrets.includes(KEY), 'the runner to know the key')
})
