import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { resolveCommand } from '../launch.mjs'
import { fakeSourceClaude } from './fake-source.mjs'
import { WIDE, alive, eventually } from './harness.mjs'
import { nodeOptions } from './node-options.mjs'
import { SWITCH, withoutSwitch } from './real-processes.mjs'
import { literal, lookFor } from './recorded.mjs'
import { REMOVE } from './remove.mjs'

const HERE = import.meta.dirname
const ONE = join(HERE, 'made-up-homes.mjs')
const started = (script, env = {}) => spawnSync(process.execPath, ['--input-type=module', '-e', `import ${JSON.stringify(new URL('made-up-homes.mjs', import.meta.url).href)}\n${script}`], { encoding: 'utf8', env: { ...process.env, ...env } })

const reaches = (file, seen = new Set()) => {
  if (file === ONE) return true
  if (seen.has(file) || !existsSync(file)) return false
  seen.add(file)
  return [...readFileSync(file, 'utf8').matchAll(/^import (?:[^'\n]*from )?'(\.[^']+)'/gm)].some(([, path]) => reaches(resolve(dirname(file), path), seen))
}

const withEnds = (files, end) => Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.replace(/\r?\n/g, end)]))
const outsideCi = files => {
  const found = withoutSwitch(withEnds(files, '\n'))
  assert.deepEqual(withoutSwitch(withEnds(files, '\r\n')), found, 'the same with the line ends of Windows')
  return found
}

test('every test file starts with folders of its own, and no program that the tests’ files serve does', () => {
  const runner = dirname(HERE)
  const all = readdirSync(runner, { recursive: true }).filter(path => /\.[cm]?js$/.test(path) && !path.includes('node_modules')).map(path => join(runner, path))
  const files = all.filter(path => /\.test\.[cm]?js$/.test(path))
  assert.ok(files.includes(join(HERE, 'stored.test.mjs')))
  const without = files.filter(file => !reaches(file)).map(file => `Add as the first line of ${relative(runner, file)}: import '${relative(dirname(file), ONE).replaceAll('\\', '/').replace(/^(?!\.)/, './')}'`)
  assert.deepEqual(without, [], without.join('\n'))
  assert.ok(all.includes(join(runner, 'install/build-check.mjs')))
  assert.deepEqual(all.filter(file => !file.startsWith(HERE) && !files.includes(file) && reaches(file)), [])
})

test('a test that starts the installer, or hands on a process it did not start, runs in CI only', () => {
  const files = Object.fromEntries(readdirSync(HERE).filter(name => name.endsWith('.mjs') && join(HERE, name) !== import.meta.filename).map(name => [name, readFileSync(join(HERE, name), 'utf8')]))
  assert.deepEqual(outsideCi(files), [], 'give each of these ciOnly(…) from real-processes.mjs in the place of its options')
  const ends = 'await endLeft([left], 100)'
  const risky = {
    'process 2': `const left = await recordOf(2)\n  ${ends}`,
    'the process above': `const left = { pid: process.ppid }\n  ${ends}`,
    'a number': `const left = { pid: 4_321, started: 1 }\n  ${ends}`,
    'a signal': 'process.kill(1234)',
    'the installer': "startMadeUp(dir, ['-c', text], env)",
    'a function of the file': 'remove(here)',
    'a function in a function': 'here.main([])',
    'a list of functions': 'ROUTES.one()',
    'a function of another file': 'elsewhere(t)',
    'the text of the installer': "spawnSync('bash', ['-c', installer()])",
    'a constant with that text': "spawnSync('bash', ['-c', WHOLE])",
    'text over several lines': 'const text = `a\n}\nb`\n  remove(here)',
  }
  const text = (body, options) => `const remove = here => {
  startMadeUp(here.dir, [], {})
}
function computer(t) {
  const main = args => startMadeUp(t, args, {})
  return { main }
}
const WHOLE = installer().trim()
const ROUTES = {
  one: here => remove(here),
}
const CI_ONLY = ciOnly({ skip: false })

for (const one of [1, 2]) test(\`it (\${one})\`, ${options}, async t => {
  ${body}
})

test('another', async t => {
  const child = spawn('sleep', ['1'])
  await endLeft([{ pid: child.pid }, { pid: 2 ** 22 + 1 }, { pid: 99_999_999 }])
})
`
  const found = (body, options) => outsideCi({ 'helper.mjs': 'export function elsewhere(t) {\n  return startMadeUp(t, [], {})\n}\n', 'one.test.mjs': text(body, options) })
  for (const [what, body] of Object.entries(risky)) {
    assert.deepEqual([found(body, '{}').length, found(body, 'CI_ONLY'), found(body, 'ciOnly({ skip: false })')], [1, [], []], what)
  }
  assert.deepEqual(found('computer(t)', '{}'), [])
  assert.deepEqual(found("computer(t)\n  assert.match(WHOLE, /ciOnly/)", '{}'), [])
  const file = (code, name = 'one.test.mjs') => outsideCi({ 'helper.mjs': 'export function elsewhere(t) {\n  return startMadeUp(t, [], {})\n}\n', [name]: `${code}\n` })
  const others = {
    'it': "it('ends it', () => {\n  process.kill(1234)\n})",
    'only': "test.only('ends it', () => {\n  process.kill(1234)\n})",
    'before the tests': 'before(() => {\n  elsewhere()\n})',
    'the top of the file': 'process.kill(1234)',
    'a constant at the top': 'const { status } = elsewhere({})',
    'a new name for it': "import { startMadeUp as start } from './installer.mjs'",
    'a word in the name only': "test('it is ciOnly({})', {}, () => {\n  process.kill(1234)\n})",
    'a word in the body only': "test('ends it', () => ciOnly({}) && process.kill(1234))",
    'a name that is not set': "test('ends it', CI_ONLY, () => {\n  process.kill(1234)\n})",
  }
  for (const [what, code] of Object.entries(others)) assert.equal(file(code).length, 1, what)
  assert.deepEqual(file("const remove = () => elsewhere({})\nfunction more() {\n  elsewhere({})\n}\nit('ends it', ciOnly({}), () => {\n  remove()\n})"), [])
})

test('the installer is refused where the tests of CI are left out', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-refused-'))
  t.after(() => rmSync(dir, REMOVE))
  const { status, stderr } = started(`const { startMadeUp } = await import(${JSON.stringify(new URL('installer.mjs', import.meta.url).href)})\nstartMadeUp(${JSON.stringify(dir)}, [], { PATH: '' })`, { [SWITCH]: '' })
  assert.equal(status, 1)
  assert.match(stderr, new RegExp(`the installer runs in CI only, with ${SWITCH}=1`))
})

test('what a test started ends when the test is cut short, also a program that listens to no signal and one that is held up', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-cut-short-'))
  t.after(() => rmSync(dir, REMOVE))
  const [gate, programs] = ['gate', 'programs'].map(name => join(dir, name))
  for (const folder of [gate, programs]) mkdirSync(folder)
  const deaf = "for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(name, () => {}); setInterval(() => {}, 1000)"
  const more = `const { pid } = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(deaf)}], { detached: true, stdio: 'ignore' }); console.log(String(pid)); ${deaf}`
  const cut = spawn(process.execPath, ['--input-type=module', '-e', `import ${JSON.stringify(pathToFileURL(ONE).href)}
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { fakeClaude } from ${JSON.stringify(pathToFileURL(join(HERE, 'fake-agents.mjs')).href)}
const held = fakeClaude(${JSON.stringify(programs)}).replace(/\\.cmd$/, '.js')
for (const [args, env] of [[['-e', ${JSON.stringify(more)}]], [[held, '--version'], { LEGAN_FAKE_PROBE_GATE: ${JSON.stringify(gate)} }]]) {
  const child = spawn(process.execPath, args, { detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ...env } })
  child.stdout.pipe(process.stdout, { end: false })
  console.log(String(child.pid))
}`], { stdio: ['ignore', 'pipe', 'inherit'] })
  let said = ''
  cut.stdout.on('data', data => { said += data })
  const pids = () => said.split('\n').slice(0, -1).filter(line => /^\d+$/.test(line)).map(Number).filter(pid => pid > 1)
  let over = false
  t.after(() => {
    cut.kill('SIGKILL')
    if (!over) for (const pid of pids()) if (alive(pid)) process.kill(pid, 'SIGKILL')
  })
  await eventually(() => pids().length === 3 && existsSync(join(gate, 'claude-version')), 'the three programs')
  assert.deepEqual(pids().map(alive), [true, true, true])
  const ended = once(cut, 'exit')
  cut.kill('SIGKILL')
  await ended
  await eventually(() => !pids().some(alive), 'the end of what the test started')
  over = true
  const late = spawnSync(process.execPath, ['-e', deaf], { env: { ...process.env, LEGAN_TEST_PROCESS: String(cut.pid) }, timeout: WIDE, killSignal: 'SIGKILL' })
  assert.deepEqual([late.status, late.signal], [1, null], 'a program that starts after the end of its test')
})

const PLANTED = 'planted-outside-by-this-test-'

test('a stand-in agent sees nothing that was set outside', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-outside-'))
  t.after(() => rmSync(dir, REMOVE))
  const planted = Object.fromEntries(['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDECODE', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CONFIG_DIR', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_HOME', 'LEGAN_HOME', 'LEGAN_TOKEN', 'LEGAN_DEPLOY_KEY', 'HOME', 'GH_TOKEN', 'DEPLOY_KEY', 'DEPLOY-KEY(2)', '2_DEPLOY_KEY', `DEPLOY_KEY_${'A'.repeat(100)}`].map(name => [name, `${PLANTED}${name}`]))
  planted['ProgramFiles(x86)'] = 'a folder'
  const { file, prefix, identity } = resolveCommand(fakeSourceClaude(dir))
  const held = lookFor(identity, [PLANTED])
  const record = (more = '') => {
    const { status, stderr } = started(`
import { spawnSync } from 'node:child_process'
await import(${JSON.stringify(new URL('fake-source.mjs', import.meta.url).href)})
${more}
spawnSync(${JSON.stringify(file)}, ${JSON.stringify([...prefix, '--settings', '{}'])}, { input: '' })`, planted)
    assert.equal(status, 0, stderr)
    const text = readFileSync(`${identity}.calls`, 'utf8').trim().split('\n').at(-1)
    assert.ok(!text.includes(`${PLANTED}key`))
    return JSON.parse(text)
  }
  const plain = record()
  held(plain)
  assert.ok(plain.names.includes('ProgramFiles(x86)'))
  const odd = record(`process.env.ODD_PLACE = 'x ${PLANTED}key x'`)
  assert.deepEqual([odd.holding, odd.names.includes('ODD_PLACE')], [{ [PLANTED]: ['ODD_PLACE'] }, true])
  assert.throws(() => held(odd), assert.AssertionError)
  rmSync(`${identity}.looks-for`)
  assert.throws(() => held(record()), assert.AssertionError)
})

test('what a test sets for itself stays, also when more of the tests’ files are loaded', () => {
  const { stdout, stderr } = started(`
process.env.DEPLOY_KEY = process.env.ANTHROPIC_AUTH_TOKEN = process.env.LEGAN_TOKEN = 'made up here'
await import(${JSON.stringify(new URL('harness.mjs', import.meta.url).href)})
const { spawnSync } = await import('node:child_process')
process.stdout.write(spawnSync(process.execPath, ['-p', 'process.env.DEPLOY_KEY + ", " + process.env.ANTHROPIC_AUTH_TOKEN + ", " + process.env.LEGAN_TOKEN + ", " + process.env.LEGAN_PLACE'], { encoding: 'utf8' }).stdout)`, { DEPLOY_KEY: 'made up outside', LEGAN_TOKEN: 'made up outside', LEGAN_PLACE: 'a place' })
  assert.equal(stdout, 'made up here, made up here, made up here, a place\n', stderr)
})

test('a test that opens the settings of the person who runs it fails, also when a program it starts does', t => {
  const person = mkdtempSync(join(tmpdir(), 'legan-person-'))
  t.after(() => rmSync(person, REMOVE))
  mkdirSync(join(person, '.claude'))
  for (const name of ['.claude/settings.json', 'other.json']) writeFileSync(join(person, name), 'made up')
  const path = name => JSON.stringify(join(person, name))
  const open = name => `try { process.stdout.write(require('node:fs').readFileSync(${path(name)}, 'utf8')) } catch {}`
  const address = name => `import { readFileSync } from 'node:fs'\nimport { pathToFileURL } from 'node:url'\ntry { process.stdout.write(readFileSync(pathToFileURL(${path(name)}), 'utf8')) } catch {}`
  const itself = name => `import { createRequire } from 'node:module'\nconst require = createRequire(import.meta.url)\n${open(name)}`
  const program = name => `import { spawnSync } from 'node:child_process'\nprocess.stdout.write(spawnSync(process.execPath, ['-e', ${JSON.stringify(open(name))}], { encoding: 'utf8' }).stdout)`
  for (const script of [itself, address, program]) {
    const [other, own] = ['other.json', '.claude/settings.json'].map(name => started(script(name), { LEGAN_PERSON: person }))
    assert.deepEqual([other.status, other.stdout], [0, 'made up'], other.stderr)
    assert.deepEqual([own.status, own.stdout], [1, ''], own.stderr)
    assert.match(own.stderr, /Tests read only folders they made/)
  }
})

test('a test that copies the settings of the person who runs it fails, the whole home too, and other copies stay free', t => {
  const person = mkdtempSync(join(tmpdir(), 'legan-person-'))
  t.after(() => rmSync(person, REMOVE))
  for (const name of ['.claude', 'other']) mkdirSync(join(person, name))
  for (const name of ['.claude/settings.json', 'other/one.json']) writeFileSync(join(person, name), 'made up')
  const calls = {
    cpSync: (from, to) => `fs.cpSync(${from}, ${to}, { recursive: true })`,
    cp: (from, to) => `await new Promise((done, failed) => fs.cp(${from}, ${to}, { recursive: true }, error => error ? failed(error) : done()))`,
    'promises.cp': (from, to) => `await fs.promises.cp(${from}, ${to}, { recursive: true })`,
    copyFileSync: (from, to) => `fs.copyFileSync(${from}, ${to})`,
    copyFile: (from, to) => `await new Promise((done, failed) => fs.copyFile(${from}, ${to}, error => error ? failed(error) : done()))`,
    'promises.copyFile': (from, to) => `await fs.promises.copyFile(${from}, ${to})`,
  }
  const copied = "process.env.TMPDIR + '/copied'"
  for (const [name, call] of Object.entries(calls)) {
    const one = name.includes('File')
    const copy = (from, to = copied) => started(`import * as fs from 'node:fs'\ntry { ${call(JSON.stringify(join(person, from)), to)} } catch {}\nprocess.stdout.write(String(fs.existsSync(${to})))`, { LEGAN_PERSON: person })
    const free = copy(one ? 'other/one.json' : 'other')
    assert.deepEqual([free.status, free.stdout], [0, 'true'], `${name} ${free.stderr}`)
    for (const from of one ? ['.claude/settings.json'] : ['.claude', '']) {
      const shut = copy(from)
      assert.deepEqual([shut.status, shut.stdout], [1, 'false'], `${name} ${from}`)
      assert.match(shut.stderr, /Tests read only folders they made/)
    }
    const into = copy(one ? 'other/one.json' : 'other', JSON.stringify(join(person, '.claude/new')))
    assert.deepEqual([into.status, into.stdout], [1, 'false'], `${name} into`)
  }
})

const setsOptions = text => text.replace(/\bNODE_OPTIONS: nodeOptions\(|(?<!delete )\bprocess\.env\.NODE_OPTIONS\b(?!\s*(?:\?\?|\|\||&&|\+)?=(?!=))/g, '').includes('NODE_OPTIONS')

test('a test that sets options for Node keeps the guard of the real folders', () => {
  const files = readdirSync(HERE).filter(name => /\.[cm]?js$/.test(name) && join(HERE, name) !== import.meta.filename)
  assert.ok(files.includes('hub-provider.mjs'))
  assert.deepEqual(files.filter(name => setsOptions(readFileSync(join(HERE, name), 'utf8'))), [], 'write NODE_OPTIONS: nodeOptions(…) from node-options.mjs, or name the file here with the reason why it must not have the guard')
  const without = ['{ NODE_OPTIONS: OWN }', '{ NODE_OPTIONS: process.env.NODE_OPTIONS }', "{ 'NODE_OPTIONS': OWN }", '{ NODE_OPTIONS, ...env }', 'env.NODE_OPTIONS = OWN', "env['NODE_OPTIONS'] = OWN", 'here.env.NODE_OPTIONS += OWN', 'process.env.NODE_OPTIONS = OWN', 'process.env.NODE_OPTIONS += OWN', 'process.env.NODE_OPTIONS ??= OWN', 'delete process.env.NODE_OPTIONS', "'NODE_OPTIONS=--import=x node y'"]
  assert.deepEqual(without.filter(text => !setsOptions(text)), [])
  assert.deepEqual(['{ NODE_OPTIONS: nodeOptions(OWN) }', 'write(file, process.env.NODE_OPTIONS)', "process.env.NODE_OPTIONS === ''"].filter(setsOptions), [])
})

test('the options of a test join those of its process, and the guard is there once', () => {
  const guards = text => text.split('only-made-up.cjs').length - 1
  const own = '--import=data:text/javascript,1'
  const joined = nodeOptions(own, '--no-warnings')
  assert.ok(joined.endsWith(` ${own} --no-warnings`), joined)
  assert.deepEqual([guards(process.env.NODE_OPTIONS), guards(nodeOptions()), guards(joined), guards(nodeOptions(joined))], [1, 1, 1, 1])
  const below = started('process.stdout.write(process.env.NODE_OPTIONS)', { NODE_OPTIONS: nodeOptions('--no-warnings') })
  assert.equal(below.status, 0, below.stderr)
  assert.deepEqual([guards(below.stdout), below.stdout.includes('--no-warnings')], [1, true])
})

test('a record or an output with a value from outside fails, and only the name is said', () => {
  const value = ['made', 'up', 'outside', 'value'].join('-')
  const write = (text, more = '') => `import * as fs from 'node:fs'
const file = process.env.TMPDIR + '/record'
fs.writeFileSync(file, ${text})
${more}`
  const whole = JSON.stringify(value)
  const kept = {
    'in a file': write(whole),
    'in a file that is removed': write(whole, 'fs.rmSync(file)'),
    'in a folder that is removed': `import * as fs from 'node:fs'\nconst dir = process.env.TMPDIR + '/a'\nfs.mkdirSync(dir + '/b', { recursive: true })\nfs.writeFileSync(dir + '/b/record', ${whole})\nfs.rmSync(dir, { recursive: true })`,
    'in two bytes a letter': write(`Buffer.from(${whole}, 'utf16le')`),
    'on the output': `console.log('it is ' + ${whole})`,
    'on the error output': `console.error('it is ' + ${whole})`,
    'in the message of a failure': `import assert from 'node:assert'\nimport test from 'node:test'\ntest('one', () => assert.equal(${whole}, 'other'))`,
  }
  for (const name of ['DEPLOY_KEY', 'ANTHROPIC_AUTH_TOKEN', 'DEPLOY-KEY(2)']) for (const [where, script] of Object.entries(kept)) {
    const { status, stdout, stderr } = started(script, { [name]: value })
    assert.deepEqual([status, (stdout + stderr).includes(value)], [1, false], where)
    assert.match(stderr, new RegExp(`keep no copy of the environment.*: ${literal(name)}\n`), where)
  }
  const header = started(write(whole), { ANTHROPIC_CUSTOM_HEADERS: `x-one: 1\nAuthorization: Bearer ${value}` })
  assert.deepEqual([header.status, header.stderr.includes(value)], [1, false])
  const free = { 'something else': [write("'other'"), value], 'too short to mean anything': [write("'a short word'"), 'short'], 'a folder under an odd name': [write(whole), value, 'CLAUDE_DIR(2)'] }
  for (const [what, [script, set, name = 'DEPLOY_KEY']] of Object.entries(free)) assert.equal(started(script, { [name]: set }).status, 0, what)
})

test('the folders of a test that was stopped go with the next one, and nobody else’s', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-stopped-'))
  t.after(() => rmSync(dir, REMOVE))
  const env = { TMPDIR: dir, TMP: dir, TEMP: dir }
  const shut = `import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
const folder = process.env.TMPDIR + '/a/shut'
mkdirSync(folder, { recursive: true })
writeFileSync(folder + '/kept', '')
chmodSync(folder, 0o500)
`
  assert.equal(started(shut, env).status, 0)
  assert.deepEqual(readdirSync(dir), [])
  const stopped = started(`${shut}process.kill(process.pid, 'SIGKILL')`, env)
  const [stoppedFolder] = readdirSync(dir)
  const old = name => utimesSync(join(dir, name), new Date(0), new Date(0))
  assert.equal(started('', env).status, 0)
  assert.deepEqual(readdirSync(dir), [stoppedFolder], 'one that is younger than an hour stays')
  old(stoppedFolder)
  if (process.getuid) {
    const other = spawnSync(process.execPath, ['--input-type=module', '-e', `process.getuid = () => ${process.getuid() + 1}\nawait import(${JSON.stringify(new URL('made-up-homes.mjs', import.meta.url).href)})`], { encoding: 'utf8', env: { ...process.env, ...env } })
    assert.equal(other.status, 0, other.stderr)
    assert.deepEqual(readdirSync(dir), [stoppedFolder], 'one of another user stays')
  }
  const others = [`legan-t${process.pid}-abcdef`, `legan-t${stopped.pid}-abcdef-mine`, 'legan-runner-test-abcdef', 'legan-t-abcdef']
  for (const name of others) {
    mkdirSync(join(dir, name))
    old(name)
  }
  const link = `legan-t${stopped.pid}-linked`
  const elsewhere = join(dir, 'elsewhere')
  mkdirSync(elsewhere, { mode: 0o755 })
  if (process.platform !== 'win32') chmodSync(elsewhere, 0o755)
  old('elsewhere')
  symlinkSync(elsewhere, join(dir, link))
  others.push(link, 'elsewhere')
  assert.equal(started('', env).status, 0)
  assert.deepEqual(readdirSync(dir).sort(), others.sort())
  if (process.platform !== 'win32') assert.equal(statSync(elsewhere).mode & 0o777, 0o755)
})
