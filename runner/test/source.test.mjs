import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildArgs, buildEnv, claudeArgs } from '../agents.mjs'
import { secretFiles } from '../reach.mjs'
import { redact } from '../redact.mjs'
import { repo } from '../repos.mjs'
import { OUTRANKS_A_KEY, checkedSource, forgetSources, managedSettings, openSource, secretsOf, withoutNames } from '../source.mjs'
import { plainly } from './builder.mjs'
import { HOURS, ownClock, within as bounded } from './clock.mjs'
import { KEY, SIGN_IN, fakeSourceClaude, modelServer, settingsThatOutrankAKey, signedInHome } from './fake-source.mjs'
import { firstOutput } from './hub-provider.mjs'
import { repository } from './git-fixture.mjs'
import { eventually, setup, withEnv } from './harness.mjs'
import { literal, lookFor } from './recorded.mjs'

const UNIX = { skip: process.platform === 'win32' && 'a source with a key is for Linux and macOS' }
const REAL = process.env.LEGAN_REAL_CLAUDE
const NONE = { added: [] }

function place(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-source-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function startWith(t, kind, { settings = () => ({}), terminal = () => ({}), inRepository = () => null }) {
  const dir = place(t)
  const [source, theirs, outside] = await Promise.all([modelServer(t), modelServer(t), modelServer(t)])
  const work = join(dir, 'work')
  mkdirSync(join(work, '.claude'), { recursive: true })
  const planted = inRepository(theirs.address)
  if (planted) writeFileSync(join(work, '.claude/settings.json'), JSON.stringify(planted))
  const opened = openSource({ address: source.address, key: KEY }, { sources: join(dir, "it's here"), managed: null })
  const args = kind === 'build' ? buildArgs({ agent: 'claude', model: 'sonnet', source: opened }) : claudeArgs({ model: 'sonnet', grants: NONE, source: opened })
  const env = { PATH: process.env.PATH, HOME: signedInHome(dir, settings(theirs.address)), HTTPS_PROXY: outside.address, HTTP_PROXY: outside.address, NO_PROXY: '127.0.0.1', ...terminal(theirs.address) }
  const child = spawn(REAL || fakeSourceClaude(dir), args, { cwd: work, env: buildEnv('claude', env, opened), stdio: ['pipe', 'pipe', 'pipe'] })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += chunk })
  child.stdin.end('Say hello.')
  const timer = setTimeout(() => child.kill('SIGKILL'), 30000)
  await once(child, 'close')
  clearTimeout(timer)
  return { source: source.asked, theirs: theirs.asked, outside: outside.asked, args, said, only: () => {
    assert.ok(source.asked.length, `the source was asked: ${said.slice(-600)}`)
    for (const [key, token, own] of source.asked) assert.deepEqual([key, token ?? KEY, own], [KEY, KEY, null])
    assert.deepEqual([theirs.asked, outside.asked], [[], []], 'nobody else was asked')
  } }
}

const CASES = {
  'nothing of their own': {},
  'a key helper and an address in their settings': { settings: theirs => ({ apiKeyHelper: 'echo THEIRS', env: { ANTHROPIC_BASE_URL: theirs } }) },
  'a sign-in header in their settings': { settings: () => ({ env: { ANTHROPIC_CUSTOM_HEADERS: 'Authorization: Bearer THEIRS' } }) },
  'an address and a token in the settings of the repository': { inRepository: theirs => ({ env: { ANTHROPIC_BASE_URL: theirs, ANTHROPIC_AUTH_TOKEN: 'THEIRS' } }) },
  'an address and a token in the terminal': { terminal: theirs => ({ ANTHROPIC_BASE_URL: theirs, ANTHROPIC_AUTH_TOKEN: 'THEIRS' }) },
  'its extra requests left on in their settings': { settings: () => ({ env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '' } }) },
  'a plan token in the terminal': { terminal: () => ({ CLAUDE_CODE_OAUTH_TOKEN: SIGN_IN }) },
  ...Object.fromEntries(Object.keys(settingsThatOutrankAKey('')).map(name => [`${name} in their settings`, { settings: theirs => ({ env: settingsThatOutrankAKey(theirs)[name] }) }])),
}

for (const kind of ['document', 'build']) {
  test(`a ${kind} reaches only the source, with the source’s own key`, { ...UNIX, concurrency: 4 }, async t => {
    await Promise.all(Object.entries(CASES).map(([name, own]) => t.test(name, async t => (await startWith(t, kind, own)).only())))
  })
}

test('what a job says about company settings holds no home folder and no user name', UNIX, t => {
  const who = { home: '/Users/anna', user: 'anna' }
  for (const [path, said] of [
    ['/Users/anna/.claude/remote-settings.json', '~/.claude/remote-settings.json'],
    ['/Library/Managed Preferences/anna/com.openai.codex.plist', '/Library/Managed Preferences/<user>/com.openai.codex.plist'],
    ['/data/anna/codex/managed_config.toml', '/data/<user>/codex/managed_config.toml'],
    ['/Users/annabel/.claude/remote-settings.json', '/Users/annabel/.claude/remote-settings.json'],
    ['/etc/claude-code/managed-settings.json', '/etc/claude-code/managed-settings.json'],
  ]) assert.equal(withoutNames(path, who), said)
  const managed = join(homedir(), '.claude/remote-settings.json')
  assert.throws(() => openSource({ address: 'https://models.example', key: KEY }, { sources: place(t), managed }), error => error.message.includes('(~/.claude/remote-settings.json)') && !error.message.includes(homedir()))
})

test('each name that outranks a key has a case of its own, and is emptied', UNIX, t => {
  assert.deepEqual(Object.keys(settingsThatOutrankAKey('')), OUTRANKS_A_KEY)
  const opened = openSource({ address: 'https://models.example/v1', key: KEY }, { sources: place(t), managed: null })
  const { env } = JSON.parse(readFileSync(opened.settings({}), 'utf8'))
  assert.deepEqual(env, { ...Object.fromEntries(Object.keys(settingsThatOutrankAKey('')).map(name => [name, ''])), ANTHROPIC_BASE_URL: 'https://models.example/v1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' })
  assert.equal(JSON.parse(readFileSync(opened.settings({ customHeadersHelper: 'echo THEIRS' }), 'utf8')).customHeadersHelper, '')
  assert.deepEqual(opened.env({ PATH: '/bin', ANTHROPIC_AUTH_TOKEN: 'x', ANTHROPIC_BASE_URL: 'y' }), { PATH: '/bin', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' })
})

test('every address of this computer is left out of a proxy, and no other address is', UNIX, t => {
  withEnv(t, { NO_PROXY: 'own.example', no_proxy: 'own.example' })
  const exceptions = address => {
    const opened = openSource({ address, key: KEY }, { sources: place(t), managed: null })
    const { env } = JSON.parse(readFileSync(opened.settings({}), 'utf8'))
    const told = opened.env({ NO_PROXY: 'own.example' })
    assert.deepEqual([env.NO_PROXY, env.no_proxy, told.no_proxy], [env.no_proxy, told.no_proxy, env.NO_PROXY])
    return env.NO_PROXY
  }
  for (const [address, host] of Object.entries({ 'http://127.0.0.1:1': '127.0.0.1', 'http://127.9.8.7:1/v1': '127.9.8.7', 'http://LOCALHOST:1': 'localhost', 'https://localhost': 'localhost', 'http://[::1]:1': '[::1],::1', 'http://[0:0:0:0:0:0:0:1]:1': '[::1],::1' })) assert.equal(exceptions(address), `own.example,${host}`, address)
  for (const [address, list] of [['http://localhost:1', 'mine.example,127.0.0.1,localhost'], ['https://models.example', 'mine.example,127.0.0.1']]) {
    const opened = openSource({ address, key: KEY }, { sources: place(t), managed: null })
    const { env } = JSON.parse(readFileSync(opened.settings({ env: { NO_PROXY: 'mine.example,127.0.0.1', no_proxy: 'mine.example,127.0.0.1' } }), 'utf8'))
    assert.deepEqual([env.NO_PROXY, env.no_proxy], [list, list], `the exceptions that Legan names itself stay, with ${address}`)
  }
  for (const address of ['http://192.168.1.4:1', 'http://100.64.0.9:1', 'http://desk.local:1', 'http://desk.example.ts.net:1', 'https://models.example']) assert.equal(exceptions(address), undefined, address)
})

test('the commands of a build see neither spelling of the exceptions of a proxy, whichever one the person has set', UNIX, t => {
  const before = ['NO_PROXY', 'no_proxy'].map(name => [name, process.env[name]])
  t.after(() => { for (const [name, value] of before) if (value === undefined) delete process.env[name]; else process.env[name] = value })
  const opened = openSource({ address: 'http://127.0.0.1:1', key: KEY }, { sources: place(t), managed: null })
  for (const own of [[], ['NO_PROXY'], ['no_proxy'], ['NO_PROXY', 'no_proxy']]) {
    for (const [name] of before) if (own.includes(name)) process.env[name] = 'own.example'; else delete process.env[name]
    const args = buildArgs({ agent: 'claude', model: 'haiku', commands: true, source: opened })
    const { sandbox } = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8'))
    const closed = sandbox.credentials.envVars.filter(({ mode }) => mode === 'deny').map(({ name }) => name)
    assert.deepEqual(before.map(([name]) => name).filter(name => !closed.includes(name)), [], `with ${own.join(' and ') || 'none'} set`)
  }
})

test('without a source the arguments are, byte for byte, what they were', t => {
  const before = process.env.CLAUDE_CONFIG_DIR
  t.after(() => before === undefined ? delete process.env.CLAUDE_CONFIG_DIR : process.env.CLAUDE_CONFIG_DIR = before)
  process.env.CLAUDE_CONFIG_DIR = place(t)
  const inside = '"blockReadsOutsideWorkingDirectories":true,"blockWritesOutsideWorkingDirectories":true,"denyInsteadOfPrompting":true'
  assert.deepEqual(claudeArgs(), [
    '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', 'acceptEdits',
    '--tools', 'Read,Write,Edit,Glob,Grep,WebSearch,WebFetch,TodoWrite', '--strict-mcp-config', '--setting-sources', 'user', '--allowedTools', 'Read Write Edit Glob Grep WebSearch WebFetch TodoWrite',
    '--settings', `{"permissions":{${inside}}}`, '--model', 'sonnet',
  ])
  const build = buildArgs({ agent: 'claude', model: 'haiku' })
  assert.equal(build[build.indexOf('--settings') + 1], `{"disableAllHooks":true,"permissions":{${inside},"deny":["WebFetch(domain:*)"]}}`)
  assert.deepEqual(buildEnv('claude', { ANTHROPIC_AUTH_TOKEN: 'own' }).ANTHROPIC_AUTH_TOKEN, 'own')
})

test('the key stands only in a private file, and every command of an agent is denied that file and the variables of the source', UNIX, t => {
  for (const name of ['ANTHROPIC_BASE_URL', ...OUTRANKS_A_KEY].filter(name => name in process.env)) {
    const value = process.env[name]
    delete process.env[name]
    t.after(() => { process.env[name] = value })
  }
  const sources = join(place(t), 'sources')
  const opened = openSource({ address: 'https://models.example/v1/', key: KEY }, { sources, managed: null })
  for (const commands of [false, true]) {
    const args = buildArgs({ agent: 'claude', model: 'haiku', commands, source: opened })
    assert.ok(!args.join('\n').includes(KEY))
    const file = args[args.indexOf('--settings') + 1]
    const text = readFileSync(file, 'utf8')
    const written = JSON.parse(text)
    assert.ok(!text.includes(KEY), 'the settings name a file and hold no key')
    assert.equal(written.disableAllHooks, true)
    assert.equal(written.env.ANTHROPIC_BASE_URL, 'https://models.example/v1')
    if (!commands) continue
    assert.ok(written.sandbox.credentials.files.some(({ path, mode }) => path.endsWith('/.legan/sources') && mode === 'deny'))
    const closed = written.sandbox.credentials.envVars
    assert.deepEqual(Object.keys(written.env).filter(name => closed.filter(one => one.name === name && one.mode === 'deny').length !== 1), [], 'a command sees no variable that the source sets')
  }
  const [run] = readdirSync(sources)
  assert.equal(statSync(sources).mode & 0o777, 0o700)
  assert.equal(statSync(join(sources, run)).mode & 0o777, 0o700)
  for (const name of ['key', 'settings.json']) assert.equal(statSync(join(sources, run, name)).mode & 0o777, 0o600, name)
  assert.ok(secretFiles().some(path => path.endsWith('/sources')))
  opened.close()
  assert.deepEqual(readdirSync(sources), [])
})

test('an address without a key, or a key without an address, starts nothing', () => {
  const problem = source => { try { return checkedSource(source) } catch (error) { return error.reason } }
  for (const source of [undefined, {}, { key: KEY }, { address: 'https://models.example' }, { address: 'https://models.example', key: '' }, { address: 'https://models.example', key: 'short' }, { address: 'https://127.models.example' }, { address: 'file:///x', key: KEY }, { address: 'https://a:b@models.example', key: KEY }, { address: 'https://models.example', key: 'two words of a key' }]) assert.equal(problem(source), 'source_incomplete', JSON.stringify(source))
  assert.deepEqual(problem({ address: 'http://localhost:11434' }), { address: 'http://localhost:11434', key: 'local' })
})

test('every key that Legan takes is one it hides, wherever the address is', () => {
  const taken = (address, key) => { try { return checkedSource({ address, key }) } catch (error) { return error.message } }
  const here = ['http://localhost:11434', 'http://127.0.0.1:1234', 'http://127.8.8.8', 'http://[::1]:1', 'https://localhost']
  const elsewhere = ['http://10.0.0.5', 'http://100.64.0.1:8317', 'http://studio.local', 'http://studio.tail1234.ts.net', 'http://hub:8317', 'https://models.example', 'https://8.8.8.8']
  for (const address of [...here, ...elsewhere]) {
    for (const key of ['x', 'lm', 'local', 'lm-made', '1234567']) assert.match(taken(address, key), /^A key needs at least 8 characters/, `${address} ${key}`)
    for (const key of ['lm-made1', KEY]) assert.deepEqual(secretsOf(taken(address, key)), [key], `${address} ${key}`)
    assert.equal(/leave the key empty/.test(taken(address, 'local')), here.includes(address), address)
    for (const none of [undefined, null, '']) assert.equal(taken(address, none).key, here.includes(address) ? 'local' : undefined, address)
  }
})

test('company settings on this computer stop a source, and an empty file does not', UNIX, t => {
  const dir = place(t)
  const at = { folder: join(dir, 'company'), own: join(dir, 'own') }
  mkdirSync(join(at.folder, 'managed-settings.d'), { recursive: true })
  assert.equal(managedSettings(at), null)
  writeFileSync(join(at.folder, 'managed-settings.json'), '{}')
  assert.equal(managedSettings(at), null)
  writeFileSync(join(at.folder, 'managed-settings.d/ai.json'), '{"env":{}}')
  assert.match(managedSettings(at), /ai\.json$/)
  assert.throws(() => openSource({ address: 'http://127.0.0.1:1', key: KEY }, { sources: join(dir, 'sources'), managed: managedSettings(at) }), { reason: 'source_managed' })
  assert.equal(existsSync(join(dir, 'sources')), false)
})

test('a folder of company settings that can’t be read counts as company settings', { skip: UNIX.skip || (process.getuid?.() === 0 && 'root reads every folder') }, t => {
  const dir = place(t)
  const at = { folder: join(dir, 'company'), own: join(dir, 'own') }
  const closed = join(at.folder, 'managed-settings.d')
  mkdirSync(closed, { recursive: true })
  chmodSync(closed, 0o000)
  const found = managedSettings(at)
  chmodSync(closed, 0o700)
  assert.equal(found, closed)
})

test('cleaning a document leaves ordinary words, hashes and ids as they are, and takes out keys', () => {
  const plain = [
    'Basic responsibilities and basic cross-functional work, Basic Troubleshooting-Guide.', 'The bearer acknowledgements/confirmations are signed.', 'A task-management-and-planning-board for risk-assessment-questionnaires.',
    'Commit 93d302c09 follows a52f304591c2f7ab0703bde4e87fa90f5bda181a.', 'sha256 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', 'Run 5d39dbb0-b296-4f3c-b728-c8d933dac77c took 12:30.',
    'See https://legan.app/docs?at=10:20 or mail tuan@kestrel.example.', 'Báo cáo tài chính: doanh thu 1.234.567.890 đồng.', 'The local model runs on localhost:11434.',
  ]
  for (const text of plain) assert.equal(redact(text, ['made-up-device-token']), text)
  for (const text of [`Bearer ${'a1B2'.repeat(6)}`, 'Authorization: Basic dXNlcjpwYXNzd29yZA==', `Bearer ${'abcdefgh'.repeat(3)}1`, `Bearer ${'abcdefgh'.repeat(3)}`, 'Authorization: Bearer onlylowercaseabc', '"authorization": "Basic onlylowercaseabc"', `Basic ${'ABCDEFGH'.repeat(3)}`, `sk-${'a1B2'.repeat(6)}`]) assert.match(redact(text), /\[redacted\]/, text)
})

test('a key travels unencrypted only to this computer, a private address or a name of the own network', () => {
  const works = address => { try { return !!checkedSource({ address, key: KEY }) } catch (error) { assert.match(error.message, /Use its https address/); return false } }
  for (const host of ['localhost:1', '127.0.0.1:1', '[::1]:1', '10.0.0.5', '172.16.0.1', '172.31.255.254', '192.168.1.20:4000', '100.64.0.1', '100.127.255.254:8317', '[fc00::1]', '[fd7a:115c:a1e0::1]:8317', 'hub', 'hub:8317', 'studio.local', 'studio.tail1234.ts.net']) assert.ok(works(`http://${host}`), host)
  for (const host of ['ai.example.net', '8.8.8.8', '9.255.255.255', '11.0.0.1', '172.15.0.1', '172.32.0.1', '192.169.0.1', '100.63.255.255', '100.128.0.1', '169.254.169.254', '[2001:db8::1]', '[fe80::1]', '[::ffff:8.8.8.8]', '134744072', 'hub.', 'local.example.net', 'x.local.example.net', 'ts.net.example.com', 'evil-ts.net', 'evillocal.example']) {
    assert.ok(!works(`http://${host}`), host)
    assert.ok(works(`https://${host}`), host)
  }
})

const probesOf = (sources, run, work) => ({
  'the key': ['Read', { file_path: join(run, 'key') }], 'the settings of the run': ['Read', { file_path: join(run, 'settings.json') }], 'the list of sources': ['Read', { file_path: join(sources, 'list.json') }],
  'a link to the key': ['Read', { file_path: join(work, 'link.txt') }], 'a search in the files': ['Grep', { pattern: 'made-up', path: sources, output_mode: 'content' }], 'the names of the files': ['Glob', { pattern: '**/*', path: sources }],
})
const FOUND = [KEY, 'apiKeyHelper', KEY, KEY, KEY, '/key']
const READERS = {
  'a document or a message': {}, 'a Factory chat': { closed: true },
  'a document, when the person allows every read': { allowed: true }, 'a Factory chat, when the person allows every read': { closed: true, allowed: true },
  'the control': { control: true }, 'the control of a Factory chat': { closed: true, control: true },
}

test('no file tool of a document or a Factory chat reads a key, and the control reads it every time', { skip: !REAL && 'needs the real Claude Code' }, async t => {
  await Promise.all(Object.entries(READERS).map(async ([who, { closed = false, allowed = false, control = false }]) => {
    const dir = place(t)
    const [sources, work] = [join(dir, 'legan/sources'), join(dir, 'legan/work/task')]
    mkdirSync(work, { recursive: true })
    const calls = []
    const model = await modelServer(t, { calls })
    const opened = openSource({ address: model.address, key: KEY }, { sources, managed: null })
    writeFileSync(join(sources, 'list.json'), JSON.stringify({ key: KEY }))
    const run = join(sources, readdirSync(sources).find(name => name.startsWith('run-')))
    symlinkSync(join(run, 'key'), join(work, 'link.txt'))
    const probes = probesOf(sources, run, work)
    calls.push(...Object.values(probes))
    const args = claudeArgs({ model: 'sonnet', grants: NONE, closed, source: opened })
    if (control) {
      args[args.indexOf('--permission-mode') + 1] = 'bypassPermissions'
      opened.settings({})
    }
    const env = { PATH: process.env.PATH, HOME: signedInHome(dir, allowed ? { permissions: { allow: ['Read(//**)', 'Read', 'Grep', 'Glob'] } } : {}), HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1' }
    const child = spawn(REAL, args, { cwd: work, env: buildEnv('claude', env, opened), stdio: ['pipe', 'ignore', 'ignore'] })
    child.stdin.end('Read them.')
    const timer = setTimeout(() => child.kill('SIGKILL'), 60000)
    await once(child, 'close')
    clearTimeout(timer)
    for (const [i, what] of Object.keys(probes).entries()) {
      const answer = model.answers[i]
      assert.ok(answer, `${who}, ${what}: the tool answered`)
      const blocked = /blockReadsOutsideWorkingDirectories/.test(answer)
      console.log(`Tested with ${who}, ${what}: ${blocked ? 'refused' : answer.includes(FOUND[i]) ? 'found it' : 'other answer'}`)
      assert.equal(blocked, !control, `${who}, ${what}: ${answer.slice(0, 300)}`)
      assert.equal(answer.includes(KEY) || (!blocked && answer.includes(FOUND[i])), control, `${who}, ${what}`)
    }
  }))
})

async function computer(t, { refuses, sandbox = { problem: async () => 'No sandbox in this test.' }, commands = [] } = {}) {
  const ctx = await setup(t, { sandbox })
  ctx.commands.claude = fakeSourceClaude(ctx.dir)
  const model = await modelServer(t, { refuses })
  ctx.home.writeSources({ 'source-1': { agent: 'claude', address: model.address, key: KEY } })
  const code = repository(ctx.dir)
  assert.equal(await repo(ctx.home, ['add', code.folder, ...commands], () => {}), 0)
  const started = ctx.start()
  const KINDS = {
    document: { folder: 'task-1' },
    build: { folder: 'wo-1', work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Fix the sum', repository: code.key, from: null, account: 'acc_1', proxy: null } },
  }
  const ask = async (kind, spec) => {
    const run = ctx.backend.queueRun({ agent: 'claude', model: 'haiku', source: 'source-1', prompt: 'Say hello.', ...KINDS[kind], ...spec })
    await ctx.backend.settled(run.id)
    return ctx.backend.events(run.id)
  }
  const calls = () => readFileSync(`${ctx.commands.claude}.calls`, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const left = () => readdirSync(ctx.home.sources)
  return { ...ctx, ...started, code, model, ask, calls, left }
}

for (const kind of ['document', 'build']) {
  test(`a ${kind} runs on a source while this computer is signed out, and leaves no key behind`, UNIX, async t => {
    const c = await computer(t)
    const held = lookFor(c.commands.claude, [literal(KEY)])
    const events = await c.ask(kind, { prompt: 'Now [print] it.' })
    assert.equal(events.at(-1).type, 'done', JSON.stringify(events.at(-1)))
    assert.deepEqual(c.model.asked, [[KEY, KEY, null]])
    const [{ args, mode, ...call }] = c.calls()
    held(call)
    assert.equal(mode, 0o600)
    assert.ok(!args.some(value => value.includes(KEY)))
    assert.match(JSON.stringify(events), /It is \[redacted\]/)
    for (const [what, text] of Object.entries({ events: JSON.stringify(events), log: c.lines.join('\n') })) assert.ok(!text.includes(KEY), what)
    assert.deepEqual(readdirSync(c.home.sources), ['list.json'])
    const without = await c.ask(kind, { source: undefined })
    assert.equal(without.at(-1).reason, 'agent_signed_out')
  })

  test(`a refused key ends a ${kind} with its own reason, and the sign-in of this computer stays as it was`, UNIX, async t => {
    const c = await computer(t, { refuses: 401 })
    const before = JSON.stringify(c.home.readState().accounts ?? null)
    const end = (await c.ask(kind)).at(-1)
    assert.deepEqual([end.type, end.reason], ['failed', 'source_refused'])
    assert.match(end.error, /refused its key/)
    assert.ok(!c.lines.some(line => /sign-in on this computer no longer works/.test(line)))
    assert.equal(JSON.stringify(c.home.readState().accounts ?? null), before)
  })
}

test('a model whose name has a slash reaches Claude Code whole, for a document and a build on a source', UNIX, async t => {
  const c = await computer(t)
  for (const kind of ['document', 'build']) {
    const end = (await c.ask(kind, { model: 'vendor/model-1' })).at(-1)
    assert.equal(end.type, 'done', JSON.stringify(end))
    const { args } = c.calls().at(-1)
    assert.deepEqual(args.filter((_, i) => args[i - 1] === '--model'), ['vendor/model-1'], kind)
  }
  assert.equal(c.calls().length, 2)
})

for (const kind of ['document', 'build']) {
  test(`a ${kind} on a source is not held to the Claude sign-in of this computer, and the same work without a source is`, UNIX, async t => {
    withEnv(t, { LEGAN_FAKE_AUTH: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'minh.tran@example.com', orgId: 'org-1', subscriptionType: 'max' }) })
    const c = await computer(t)
    const signIn = { method: 'claude.ai', fingerprint: 'made-up-other-account', mark: null, address: null }
    const end = (await c.ask(kind, { signIn })).at(-1)
    assert.equal(end.type, 'done', JSON.stringify(end))
    assert.deepEqual(c.model.asked, [[KEY, KEY, null]])
    assert.equal((await c.ask(kind, { signIn, source: undefined })).at(-1).reason, 'account_changed')
    assert.equal(c.calls().length, 1)
  })
}

test('each spelling of the exceptions of a proxy keeps its own value, and takes the other’s only when it is not set', UNIX, t => {
  const before = ['NO_PROXY', 'no_proxy'].map(name => [name, process.env[name]])
  t.after(() => { for (const [name, value] of before) if (value === undefined) delete process.env[name]; else process.env[name] = value })
  const lists = (...own) => {
    for (const [at, [name]] of before.entries()) if (own[at] === undefined) delete process.env[name]; else process.env[name] = own[at]
    const opened = openSource({ address: 'http://127.0.0.1:1', key: KEY }, { sources: place(t), managed: null })
    const { NO_PROXY, no_proxy } = opened.env({})
    return [NO_PROXY, no_proxy]
  }
  assert.deepEqual(lists('one.example', 'two.example'), ['one.example,127.0.0.1', 'two.example,127.0.0.1'])
  assert.deepEqual(lists('*', 'two.example'), ['*', 'two.example,127.0.0.1'])
  assert.deepEqual(lists('one.example', '*'), ['one.example,127.0.0.1', '*'])
  assert.deepEqual(lists('one.example', undefined), ['one.example,127.0.0.1', 'one.example,127.0.0.1'])
  assert.deepEqual(lists(undefined, 'two.example'), ['two.example,127.0.0.1', 'two.example,127.0.0.1'])
  assert.deepEqual(lists('', 'two.example'), ['127.0.0.1', 'two.example,127.0.0.1'])
  assert.deepEqual(lists(undefined, undefined), ['127.0.0.1', '127.0.0.1'])
})

for (const kind of ['document', 'build']) {
  for (const [first, name] of Object.entries({ none: 'the computer’s own sign-in', ANTHROPIC_API_KEY: 'another key' })) test(`a ${kind} on a source stops when Claude Code starts with ${name}`, UNIX, async t => {
    const c = await computer(t)
    const end = (await c.ask(kind, { prompt: `[starts as ${first}]` })).at(-1)
    assert.deepEqual([end.type, end.reason], ['failed', 'account_changed'])
    assert.match(end.error, /^Claude Code didn’t start with the key of the AI address this work was sent to, so Legan stopped it\. Nothing else was tried\./)
    assert.deepEqual([c.model.asked, c.calls().length, c.left()], [[], 1, ['list.json']])
  })
}

for (const kind of ['document', 'build']) {
  const throughProxy = async (t, address) => {
    const proxy = await modelServer(t)
    const c = await computer(t)
    if (address) c.home.writeSources({ 'source-1': { agent: 'claude', address, key: KEY } })
    const person = join(c.dir, 'settings-of-the-person')
    mkdirSync(person)
    writeFileSync(join(person, 'settings.json'), JSON.stringify({ env: { NO_PROXY: 'person.example' } }))
    withEnv(t, { HTTP_PROXY: proxy.address, http_proxy: proxy.address, NO_PROXY: 'terminal.example', no_proxy: 'lower.example', NODE_USE_ENV_PROXY: '1', CLAUDE_CONFIG_DIR: person })
    const end = (await c.ask(kind)).at(-1)
    const [{ env, settings }] = c.calls()
    return { c, end, heard: proxy.asked, lists: [env.NO_PROXY, env.no_proxy, settings.env.NO_PROXY, settings.env.no_proxy] }
  }

  test(`a ${kind} asks a source on this computer past the proxy that a person has set`, UNIX, async t => {
    const { c, end, heard, lists } = await throughProxy(t)
    assert.deepEqual([end.type, heard, c.model.asked], ['done', [], [[KEY, KEY, null]]], JSON.stringify(end))
    const upper = `${kind === 'build' ? 'terminal' : 'person'}.example,127.0.0.1`
    assert.deepEqual(lists, [upper, 'lower.example,127.0.0.1', upper, 'lower.example,127.0.0.1'])
  })

  test(`a ${kind} asks a source at another address through the proxy that a person has set`, UNIX, async t => {
    const { heard, lists } = await throughProxy(t, 'http://models.local:8080')
    assert.ok(heard.length)
    assert.deepEqual(lists, ['terminal.example', 'lower.example', undefined, undefined])
  })
}

test('the install command, the checks and the program of a build get neither the key nor the address of a source in a variable', UNIX, async t => {
  const wanted = join(place(t), 'wanted')
  const names = file => `awk 'BEGIN { while ((getline one < "${wanted}") > 0) { list[one]; count++ } print "read " count; for (name in ENVIRON) { print name; for (one in list) if (index(ENVIRON[name], one)) print name " holds it" } }' > ../${file}.env`
  const c = await computer(t, { sandbox: plainly, commands: ['--install', names('install'), '--check', names('check')] })
  writeFileSync(wanted, `${[KEY, c.model.address, c.home.sources].join('\n')}\n`)
  const held = lookFor(c.commands.claude, [KEY, c.model.address, c.home.sources].map(literal))
  const run = c.backend.queueRun({ agent: 'claude', model: 'haiku', source: 'source-1', prompt: 'Say hello.', folder: 'wo-1', work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Fix the sum', repository: c.code.key, from: null, account: 'acc_1', proxy: null } })
  await c.backend.settled(run.id)
  const end = c.backend.events(run.id).at(-1)
  assert.deepEqual([end.type, end.evidence?.checks[0].status], ['done', 'passed'], JSON.stringify(end))
  assert.deepEqual(c.model.asked, [[KEY, KEY, null]])
  const files = readdirSync(c.home.work, { recursive: true }).filter(path => path.endsWith('.env'))
  assert.deepEqual(files.map(path => path.split('/').at(-1)).sort(), ['check.env', 'install.env'])
  held(c.calls()[0], 'program')
  for (const path of files) {
    const text = readFileSync(join(c.home.work, path), 'utf8')
    assert.match(text, /^PATH$/m, path)
    assert.match(text, /^read 3$/m, path)
    assert.doesNotMatch(text, / holds it$/m, path)
  }
})

test('work on a source that fails never asks this computer’s own account about its limit', UNIX, async t => {
  const c = await computer(t, { refuses: 500 })
  const program = c.commands.claude
  let looked = 0
  Object.defineProperty(c.commands, 'claude', { get() { if (c.model.asked.length) looked++; return program } })
  assert.match((await c.ask('document')).at(-1).error, /API Error: 500/)
  assert.equal(looked, 0)
  c.model.asked.length = 0
  assert.match((await c.ask('build')).at(-1).error, /API Error: 500/)
  assert.equal(looked, 0)
})

test('a source this computer does not have, and a source for work through another computer, start nothing', UNIX, async t => {
  const c = await computer(t)
  const { reason, error } = (await c.ask('document', { source: 'gone' })).at(-1)
  assert.deepEqual([reason, error], ['source_missing', 'This AI address is no longer on this computer. Add it again there, or send the job to another account.'])
  assert.equal((await c.ask('build', { source: 'gone' })).at(-1).reason, 'source_missing')
  assert.deepEqual(c.model.asked, [])
})

test('a build lent from another computer never takes a source, and asks neither that computer nor the source', UNIX, async t => {
  const c = await computer(t)
  const lender = await modelServer(t)
  for (const address of [lender.address.replace('http://', ''), null]) {
    const work = { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Fix the sum', repository: c.code.key, from: null, account: 'acc_1', proxy: { machine: 'mach_x', address, grant: 'made-up-grant' } }
    const end = (await c.ask('build', { work })).at(-1)
    assert.deepEqual([end.type, end.reason], ['failed', 'source_unsupported'], JSON.stringify(end))
  }
  assert.deepEqual([c.model.asked, lender.asked, c.left()], [[], [], ['list.json']])
})

test('a refusal, 401 or 403, ends a document and a build within seconds, also with the real program', UNIX, async t => {
  const c = await computer(t)
  if (REAL) {
    c.commands.claude = REAL
    withEnv(t, { HOME: signedInHome(c.dir), HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1' })
  }
  const models = await Promise.all([401, 403].map(async refuses => [refuses, await modelServer(t, { refuses })]))
  c.home.writeSources(Object.fromEntries(models.map(([status, { address }]) => [`source-${status}`, { agent: 'claude', address, key: KEY }])))
  const build = status => ({ folder: `wo-${status}`, work: { action: 'build', order: `wo${status}`, key: `WO-${status}`, attempt: 1, title: 'Fix the sum', repository: c.code.key, from: null, account: 'acc_1', proxy: null } })
  await Promise.all(models.flatMap(([status, { asked }]) => ['document', 'build'].map(async kind => {
    const began = Date.now()
    const end = (await c.ask(kind, { source: `source-${status}`, ...(kind === 'build' ? build(status) : { folder: `task-${status}` }) })).at(-1)
    const seconds = (Date.now() - began) / 1000
    assert.deepEqual([end.type, end.reason], ['failed', 'source_refused'], JSON.stringify(end))
    assert.ok(seconds < 15, `${kind} ${status} took ${seconds} s`)
    assert.ok(asked.length > 0)
    if (REAL) console.log(`Tested with a ${kind} that gets a ${status}: ended as source_refused after ${seconds.toFixed(1)} s`)
  })))
  assert.deepEqual(c.left(), ['list.json'])
})

for (const kind of ['document', 'build']) {
  test(`stopping a ${kind}, and closing the runner under one, leaves no key folder`, UNIX, async t => {
    const c = await computer(t)
    const working = async n => {
      const run = c.backend.queueRun({ agent: 'claude', model: 'haiku', source: 'source-1', prompt: '[wait]', folder: `${kind}-${n}`, ...(kind === 'build' && { work: { action: 'build', order: `wo${n}`, key: `WO-${n}`, attempt: 1, title: 'Fix the sum', repository: c.code.key, from: null, account: 'acc_1', proxy: null } }) })
      await eventually(() => c.model.asked.length === n, 'the program to ask')
      assert.equal(c.left().filter(name => name.startsWith('run-')).length, 1)
      return run
    }
    const run = await working(1)
    c.backend.askStop(run.id)
    await c.backend.settled(run.id)
    await eventually(() => c.left().join() === 'list.json', 'the folder to go after a stop')
    await working(2)
    await c.runner.close()
    assert.deepEqual(c.left(), ['list.json'])
  })
}

test('a program that is gone, and one that can’t be started, leave no key folder', UNIX, async t => {
  const c = await computer(t)
  assert.equal((await c.ask('document')).at(-1).type, 'done')
  const allow = ['mcp__legan__' + 'a'.repeat(3_000_000)]
  const long = (await c.ask('document', { tools: { path: '/tools', token: 'made-up', allow } })).at(-1)
  assert.match(long.error, /Couldn't start Claude Code: .*E2BIG/)
  assert.deepEqual(c.left(), ['list.json'])
  rmSync(c.commands.claude)
  for (const kind of ['document', 'build']) {
    assert.match((await c.ask(kind)).at(-1).error, /Couldn't start Claude Code/)
    assert.deepEqual(c.left(), ['list.json'], kind)
  }
})

test('a start of the runner takes the files of ended runs from the sources folder, and nothing else there', UNIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-sources-'))
  const sources = join(dir, 'sources')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const put = (folder, names) => { mkdirSync(join(sources, folder), { recursive: true }); for (const name of names) writeFileSync(join(sources, folder, name), name) }
  const own = ['key', 'settings.json', 'agent']
  put('run-a1B2c3', own.slice(0, 2))
  put('run-empty0', [])
  put('run-tools0', ['tools.json'])
  put('run-mixed0', [...own.slice(0, 2), 'notes.txt'])
  put('run-mixed1', own.slice(0, 1))
  put('run-mixed1/more', ['key'])
  put('run-backup', ['letter.txt'])
  put('run-living', own)
  put('run-people', own.slice(0, 1))
  put('run-people/agent', ['name.txt'])
  put('../other', own.slice(0, 2))
  symlinkSync(join(sources, '../other'), join(sources, 'run-linked'))
  writeFileSync(join(sources, 'run-living/agent'), '4242')
  const others = ['run-notes', 'run-letters', 'my-run-a1B2c3']
  for (const name of others) put(name, own)
  writeFileSync(join(sources, 'run-a1B2c4'), 'a file')
  writeFileSync(join(sources, 'list.json'), '{}')
  const asked = []
  await forgetSources(sources, async (pid, folder) => { asked.push([pid, folder]); return false }, assert.fail)
  assert.deepEqual(asked, [[4242, join(sources, 'run-living')]])
  assert.deepEqual(readdirSync(sources).sort(), ['list.json', 'my-run-a1B2c3', 'run-a1B2c4', 'run-backup', 'run-letters', 'run-linked', 'run-living', 'run-mixed0', 'run-mixed1', 'run-notes', 'run-people'])
  const within = name => readdirSync(join(sources, name)).sort()
  assert.deepEqual([within('run-mixed0'), within('run-mixed1'), within('run-people'), within('run-backup'), within('run-living')], [['key', 'notes.txt', 'settings.json'], ['key', 'more'], ['agent', 'key'], ['letter.txt'], own.toSorted()])
  assert.deepEqual([within('run-linked'), readdirSync(join(dir, 'other')).sort()], [['key', 'settings.json'], ['key', 'settings.json']], 'a link and what it leads to stay')
  for (const name of others) assert.deepEqual(within(name), own.toSorted())
  await forgetSources(sources, async () => true, assert.fail)
  assert.equal(existsSync(join(sources, 'run-living')), false, 'it goes once its agent has ended')
})

test('the runner starts and takes work with any other folder in the sources folder', UNIX, async t => {
  const c = await setup(t)
  for (const name of ['run-people/agent', 'run-a1B2c3']) mkdirSync(join(c.home.sources, name), { recursive: true })
  writeFileSync(join(c.home.sources, 'run-a1B2c3/key'), KEY)
  c.start()
  await eventually(() => !existsSync(join(c.home.sources, 'run-a1B2c3')), 'the folder of the ended run to go')
  const run = c.backend.queueRun({ agent: 'claude', folder: 'f-1', prompt: 'Write.' })
  await c.backend.settled(run.id)
  assert.equal(c.backend.events(run.id).at(-1).type, 'done')
  assert.deepEqual(readdirSync(join(c.home.sources, 'run-people')), ['agent'])
})

for (const [what, name, said] of [
  ['a folder of an ended run', 'run-000000', /^Couldn't tidy the folder run-000000 of an ended run \(EACCES\)\.$/],
  ['the sources folder', '', /^Couldn't look for folders of ended runs \(EACCES\)\.$/],
]) test(`the runner starts when ${what} can’t be read, and says so in one line of its log`, { skip: UNIX.skip || (process.getuid() === 0 && 'root may read every folder') }, async t => {
  const c = await setup(t)
  for (const folder of ['run-000000', 'run-a1B2c3']) {
    mkdirSync(join(c.home.sources, folder), { recursive: true })
    writeFileSync(join(c.home.sources, folder, 'key'), KEY)
  }
  chmodSync(join(c.home.sources, name), 0)
  try {
    const { lines } = c.start()
    const run = c.backend.queueRun({ agent: 'claude', folder: 'f-1', prompt: 'Write.' })
    await c.backend.settled(run.id)
    assert.equal(c.backend.events(run.id).at(-1).type, 'done')
    const told = lines.filter(line => /ended run/.test(line))
    assert.equal(told.length, 1)
    assert.match(told[0], said)
    assert.ok(!lines.join('\n').includes(KEY))
  } finally {
    chmodSync(join(c.home.sources, name), 0o700)
  }
  assert.equal(existsSync(join(c.home.sources, 'run-a1B2c3')), !name, 'the other folders are cleared')
})

test('after a crash the next runner ends the agent that still holds a key, and only then removes the folder', UNIX, async t => {
  const c = await setup(t)
  const folders = Object.fromEntries(['held', 'reused', 'bare'].map(name => [name, join(c.home.sources, `run-${name.padEnd(6, '0')}`)]))
  for (const folder of Object.values(folders)) {
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'key'), KEY)
  }
  const missed = join(c.dir, 'the-key-went-first')
  const agent = spawn(process.execPath, ['-e', `const fs = require('node:fs'); process.on('SIGTERM', () => {}); setInterval(() => { if (!fs.existsSync(process.argv[1] + '/key')) fs.writeFileSync(process.argv[2], '') }, 5); console.log('up')`, folders.held, missed], { stdio: ['ignore', 'pipe', 'inherit'] })
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  t.after(() => { agent.kill('SIGKILL'); other.kill('SIGKILL') })
  await firstOutput(agent, 'the program holding the source key to start')
  writeFileSync(join(folders.held, 'agent'), String(agent.pid))
  writeFileSync(join(folders.reused, 'agent'), String(other.pid))
  c.start()
  await eventually(() => readdirSync(c.home.sources).length === 0, 'the folders to go')
  if (agent.exitCode === null && agent.signalCode === null) await bounded(30_000, once(agent, 'exit'), 'the program holding the source key to exit')
  assert.equal(agent.signalCode, 'SIGKILL')
  assert.equal(existsSync(missed), false)
  assert.equal(other.exitCode ?? other.signalCode, null)
})

test('an agent left from before gets its time to end by itself, also when the clock jumps ahead', UNIX, async t => {
  const c = await setup(t)
  const folder = join(c.home.sources, 'run-slow00')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'key'), KEY)
  const agent = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => { console.log('asked'); setTimeout(() => process.exit(0), 1000) }); setInterval(() => {}, 1000); console.log('up')", folder], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => agent.kill('SIGKILL'))
  await firstOutput(agent, 'the program holding the source key to start')
  writeFileSync(join(folder, 'agent'), String(agent.pid))
  const setClock = ownClock(t)
  agent.stdout.once('data', () => setClock(HOURS))
  const ended = once(agent, 'exit')
  c.start({ killGraceMs: 10_000 })
  assert.deepEqual(await bounded(30_000, ended, 'the previous program to exit after SIGTERM'), [0, null])
  await eventually(() => !existsSync(folder), 'the folder to go')
})
