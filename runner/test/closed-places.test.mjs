import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildArgs, localAgent } from '../agents.mjs'
import { CODEX_SYSTEM, HIDDEN_ON_MAC, SYSTEM, closedToCodex, closedWithin, holds, installOf, mayOpen, secretFiles, toolFolders } from '../reach.mjs'
import { contained } from '../sandbox.mjs'
import { FIX, builder } from './builder.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { withEnv } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' }
const OWN = { LEGAN_HOME: 'runner.json', CLAUDE_CONFIG_DIR: '.credentials.json', CODEX_HOME: 'auth.json' }
const BLOCKED_FOR_CLAUDE = ['/home', '/Users', '/root', '/mnt', '/media', '/srv', '/Volumes']

function computer(t, platform = 'linux') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-closed-')))
  const real = process.platform
  Object.defineProperty(process, 'platform', { value: platform })
  const system = join(dir, 'system')
  const hidden = HIDDEN_ON_MAC.splice(0, HIDDEN_ON_MAC.length, join(dir, 'people/me'), '/Users', '/Volumes')
  for (const list of [SYSTEM, CODEX_SYSTEM]) list.push(system)
  t.after(() => {
    Object.defineProperty(process, 'platform', { value: real })
    HIDDEN_ON_MAC.splice(0, HIDDEN_ON_MAC.length, ...hidden)
    for (const list of [SYSTEM, CODEX_SYSTEM]) list.splice(list.indexOf(system), 1)
    rmSync(dir, { recursive: true, force: true })
  })
  const put = path => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), 'made up'); return join(dir, path) }
  for (const path of ['people/me/.claude/.credentials.json', 'people/me/.claude.json', 'people/me/.codex/auth.json', 'people/me/.legan/runner.json', 'disk/bin/tool', 'system/bin/tool', 'more/tool', 'work/code/a', 'work/tmp/a', 'work/home/a']) put(path)
  withEnv(t, { HOME: join(dir, 'people/me'), LEGAN_HOME: join(dir, 'people/me/.legan'), CLAUDE_CONFIG_DIR: join(dir, 'people/me/.claude'), CODEX_HOME: join(dir, 'people/me/.codex') })
  return { dir, put, at: path => join(dir, path) }
}

const plain = path => path.replace(/^~(?=\/)/, homedir())
const covers = paths => path => paths.some(place => holds(plain(place), path))

function claudeOpens(reads) {
  const args = buildArgs({ agent: 'claude', commands: true, reads, folder: '/work' })
  const { filesystem, credentials } = JSON.parse(args[args.indexOf('--settings') + 1]).sandbox
  const denied = covers(credentials.files.filter(({ mode }) => mode === 'deny').map(({ path }) => path))
  return path => !denied(path) && (covers(filesystem.allowRead)(path) || !covers([homedir(), ...BLOCKED_FOR_CLAUDE])(path))
}

function codexOpens(reads) {
  const [, files] = /filesystem=(\{.*\})$/.exec(buildArgs({ agent: 'codex', commands: true, reads, folder: '/work' }).find(arg => /\.filesystem=/.test(arg)))
  const rules = [...files.matchAll(/"([^"]*)"="(\w+)"/g)].map(([, path, access]) => ({ path, access }))
  const given = access => covers(rules.filter(rule => rule.access === access).map(({ path }) => path))
  return path => !given('deny')(path) && (given('read')(path) || given('write')(path))
}

const placed = ({ at }, reads, online) => ({ folder: at('work/code'), temp: at('work/tmp'), ownHome: at('work/home'), reads, hidden: [process.env.LEGAN_HOME], online })

function linuxOpens(args, dir) {
  const mounts = args.flatMap((arg, i) => /^--(?:ro-)?bind$/.test(arg) ? [{ from: args[i + 1], to: args[i + 2] }] : arg === '--tmpfs' ? [{ from: null, to: args[i + 1] }] : []).filter(({ to }) => !holds(to, dir))
  return path => { const last = mounts.findLast(({ to }) => holds(to, path)); return Boolean(last) && last.from === last.to }
}

function macOpens(profile) {
  const rules = [...profile.matchAll(/\((allow|deny) file-read\* ([^\n]*)\)/g)].map(([, kind, rest]) => ({ open: kind === 'allow', holds: covers([...rest.matchAll(/\(subpath ("[^"]*")\)/g)].map(([, path]) => JSON.parse(path))) }))
  return path => rules.findLast(rule => rule.holds(path))?.open ?? true
}

const checkOpens = online => (reads, here) => {
  const { args } = contained('true', placed(here, reads, online))
  return process.platform === 'darwin' ? macOpens(args[1]) : linuxOpens(args, here.dir)
}

const PLATFORMS = [['linux', 'Linux'], ['darwin', 'macOS']]
const KINDS = { Claude: claudeOpens, Codex: codexOpens, checks: checkOpens(false), install: checkOpens(true) }
const PLACES = { 'in the home folder': 'people/me/apart', 'in a folder opened with --tools': 'disk/apart', 'in a system folder': 'system/apart' }

for (const [platform, system] of PLATFORMS) for (const [kind, opens] of Object.entries(KINDS)) for (const [name, file] of Object.entries(OWN)) for (const [where, place] of Object.entries(PLACES)) {
  test(`${kind} on ${system} can't read where sign-ins are kept: ${name} ${where}`, UNIX, t => {
    const here = computer(t, platform)
    const kept = here.put(`${place}/${file}`)
    withEnv(t, { [name]: here.at(place) })
    const open = opens(toolFolders([here.at('disk'), here.at('more')]), here)
    for (const path of [kept, ...['.claude/.credentials.json', '.codex/auth.json', '.legan/runner.json'].map(own => here.at(`people/me/${own}`))]) assert.equal(open(path), false, 'open')
    for (const path of ['more/tool', 'system/bin/tool']) assert.equal(open(here.at(path)), true, 'a neighbour is closed')
  })
}

test('on a Mac the rules carry the names as they are on disk, also when a setting or the home folder has them in capitals', UNIX, t => {
  const here = computer(t, 'darwin')
  const sets = [
    [{ CODEX_HOME: 'system/APART' }, 'system/apart', 'auth.json'],
    [{ HOME: 'system/ME', LEGAN_HOME: 'system/ME/.legan', CLAUDE_CONFIG_DIR: 'system/ME/.claude', CODEX_HOME: 'system/ME/.codex' }, 'system/me/.codex', 'auth.json'],
  ]
  for (const [env, place, file] of sets) {
    here.put(`${place}/${file}`)
    const [top] = Object.values(env)
    if (!existsSync(here.at(top))) symlinkSync(here.at(top.toLowerCase()), here.at(top))
    withEnv(t, Object.fromEntries(Object.entries(env).map(([name, path]) => [name, here.at(path)])))
    for (const [who, closed] of Object.entries({ Claude: secretFiles(), Codex: closedToCodex([]), checks: closedWithin() })) assert.ok(closed.includes(here.at(place)), `${who}: ${closed.join(' ')}`)
  }
})

test('a folder is refused when a place where sign-ins are kept is it, holds it or lies in it, also through a link', UNIX, t => {
  const here = computer(t)
  here.put('disk/apart/auth.json')
  here.put('disk/apart/deep/a')
  symlinkSync(here.at('disk'), here.at('more/link'))
  symlinkSync(here.at('disk/apart'), here.at('pointer'))
  for (const given of ['disk/apart', 'disk/apart/', 'pointer']) {
    withEnv(t, { CODEX_HOME: `${here.dir}/${given}` })
    for (const path of ['disk', 'disk/apart', 'disk/apart/deep', 'more/link', 'more/link/apart', 'pointer', '.']) assert.equal(mayOpen(here.at(path)), null, `${given}: ${path}`)
    for (const path of ['disk/bin', 'more']) assert.equal(mayOpen(here.at(path)), here.at(path), `${given}: ${path}`)
  }
})

for (const [platform, system] of PLATFORMS) test(`a place that is linked from the home folder, and a single file, stay closed on ${system}`, UNIX, t => {
  const here = computer(t, platform)
  const linked = here.put('system/linked/auth.json')
  const alone = here.put('system/alone.json')
  rmSync(here.at('people/me/.codex'), { recursive: true })
  symlinkSync(here.at('system/linked'), here.at('people/me/.codex'))
  symlinkSync(alone, here.at('people/me/.netrc'))
  for (const [kind, opens] of Object.entries(KINDS)) {
    const open = opens([], here)
    assert.deepEqual([linked, alone, here.at('system/bin/tool')].map(open), [false, false, true], kind)
  }
})

const GIVEN = { 'the home folder': 'people/me', 'the folder above the home folder': 'people' }
for (const [platform, system] of PLATFORMS) for (const [where, place] of Object.entries(GIVEN)) for (const [name, kinds, files] of [
  ['CLAUDE_CONFIG_DIR', ['Codex', 'checks', 'install'], ['.credentials.json', 'settings.json', '.claude.json', 'projects/one']],
  ['CODEX_HOME', ['Claude', 'checks', 'install'], ['auth.json', 'config.toml', 'sessions/one']],
]) test(`what goes on while ${name} is ${where} on ${system} can't read that sign-in, and still reads its own work`, UNIX, t => {
  const here = computer(t, platform)
  const program = here.put('people/me/.codex/packages/release/codex')
  withEnv(t, { [name]: here.at(place) })
  const work = here.put('people/me/.legan/work/one/git/objects/a')
  const kept = files.map(file => here.put(`${place}/${file}`))
  for (const kind of kinds) {
    const open = KINDS[kind]([here.at('people/me/.legan/work/one/git/objects'), ...(kind === 'Codex' && name !== 'CODEX_HOME' ? [here.at('people/me/.codex/packages/release')] : [])], here)
    assert.deepEqual(kept.filter(open), [], kind)
    assert.equal(open(work), true, `${kind}: its own work`)
    if (kind === 'Codex') assert.equal(open(program), true, 'its own program')
  }
})

for (const [platform, system] of PLATFORMS) test(`sign-ins stay closed on ${system} when the home folder is in a system folder, and work stays open`, UNIX, t => {
  const here = computer(t, platform)
  const kept = ['.claude/.credentials.json', '.codex/auth.json', '.codex/sessions/one', '.legan/runner.json', '.ssh/id'].map(file => here.put(`system/me/${file}`))
  const [work, program] = ['.legan/work/one/git/objects/a', '.codex/packages/release/codex'].map(file => here.put(`system/me/${file}`))
  const base = { HOME: here.at('system/me'), LEGAN_HOME: here.at('system/me/.legan'), CLAUDE_CONFIG_DIR: here.at('system/me/.claude'), CODEX_HOME: here.at('system/me/.codex') }
  for (const more of [{}, { CLAUDE_CONFIG_DIR: here.at('system/me') }]) {
    withEnv(t, { ...base, ...more })
    for (const [kind, opens] of Object.entries(KINDS)) {
      const open = opens([here.at('system/me/.legan/work/one/git/objects'), ...(kind === 'Codex' ? installOf(program) : [])], here)
      assert.deepEqual(kept.filter(open), [], kind)
      assert.equal(open(work), true, `${kind}: its own work`)
      if (kind === 'Codex') assert.equal(open(program), true, 'its own program')
    }
  }
})

for (const [platform, system] of PLATFORMS) test(`Codex still reaches its own program in a moved folder on ${system}, and nothing beside it`, UNIX, t => {
  const here = computer(t, platform)
  const program = here.put('system/apart/packages/release/codex')
  const kept = ['auth.json', 'config.toml', 'sessions/one'].map(name => here.put(`system/apart/${name}`))
  withEnv(t, { CODEX_HOME: here.at('system/apart') })
  const reads = installOf(program)
  assert.deepEqual(reads, [here.at('system/apart/packages/release')])
  const open = codexOpens(reads)
  assert.equal(open(program), true)
  for (const path of [...kept, here.at('system/apart/.credentials.json')]) assert.equal(open(path), false, path)
})

for (const [platform, system] of PLATFORMS) test(`on an ordinary computer with ${system} the sandboxes are, byte for byte, what they were`, UNIX, t => {
  const here = computer(t, platform)
  const program = here.put('people/me/.codex/packages/release/codex')
  const reads = [here.at('more'), ...installOf(program)]
  const system = [...CODEX_SYSTEM].filter(path => { try { return realpathSync(path) } catch { return false } })
  const files = [':minimal', ...system, ...reads].map(path => `${JSON.stringify(path)}="read"`)
  const build = `{${[...files, '":tmpdir"="write"', '":workspace_roots"={"."="write"}'].join(',')}}`
  assert.ok(buildArgs({ agent: 'codex', commands: true, reads, folder: '/work' }).includes(`permissions.legan_build.filesystem=${build}`))
  const { args } = contained('true', placed(here, reads, false))
  if (platform === 'darwin') assert.ok(args[1].includes(`\n(deny file-read* ${[...HIDDEN_ON_MAC, here.at('people/me/.legan')].map(path => `(subpath ${JSON.stringify(path)})`).join(' ')})\n`))
  else assert.deepEqual(args.flatMap((arg, i) => arg === '--tmpfs' ? [args[i + 1]] : arg === '/dev/null' ? [arg] : []), ['/run'])
})

for (const [agent, name, file] of [['claude', 'CLAUDE_CONFIG_DIR', '.credentials.json'], ['codex', 'CODEX_HOME', 'auth.json']]) test(`${agent} still reaches its own sign-in after its folder moved, and its commands don't`, UNIX, async t => {
  const here = computer(t, process.platform)
  const kept = here.put(`system/apart/${file}`)
  withEnv(t, { [name]: here.at('system/apart') })
  const said = here.at('said.json')
  const command = fakeAgent(here.at('more'), agent, `const fs = require('node:fs')
if (process.argv[2] === 'sandbox') process.exit(0)
fs.writeFileSync(${JSON.stringify(said)}, JSON.stringify([fs.readFileSync(process.env.${name} + '/${file}', 'utf8')]))`)
  await localAgent({ commands: { [agent]: command }, sandboxed: true, killGraceMs: 200, onKept() {} })({ agent, model: 'made-up', prompt: 'Build', signal: new AbortController().signal, cwd: here.at('work/code'), onLine() {}, onStderr() {} })
  assert.deepEqual(JSON.parse(readFileSync(said, 'utf8')), ['made up'])
  assert.equal(KINDS[agent === 'claude' ? 'Claude' : 'Codex']([], here)(kept), false)
})

test('a folder opened with --tools is left out, and the log says so, once a place where sign-ins are kept is in it', UNIX, async t => {
  const b = await builder(t, { checks: ['true'] })
  const tools = join(b.dir, 'tools')
  mkdirSync(join(tools, 'apart'), { recursive: true })
  b.home.writeRepos(b.home.readRepos().map(saved => ({ ...saved, tools: [tools] })))
  assert.equal((await b.last(b.order(FIX))).type, 'done')
  assert.ok(!b.lines.some(line => line.includes('closed to')), b.lines.join('\n'))
  withEnv(t, { CODEX_HOME: join(tools, 'apart') })
  assert.equal((await b.last(b.order(FIX, { order: 'wo2', key: 'WO-2' }))).type, 'done')
  assert.ok(b.lines.some(line => line.includes(`left ${tools} closed to ${b.key}`)), b.lines.join('\n'))
})

for (const [platform, system] of PLATFORMS) test(`a sign-in that is made while work runs is closed by its name on ${system}`, UNIX, t => {
  const here = computer(t, platform)
  here.put('people/me/.legan/work/one/a')
  for (const [name, place, files] of [['CODEX_HOME', 'people', ['auth.json', 'config.toml']], ['CLAUDE_CONFIG_DIR', 'people', ['.credentials.json', 'settings.json', '.claude.json']], ['CODEX_HOME', 'people/me', ['auth.json', 'config.toml']]]) {
    withEnv(t, { CLAUDE_CONFIG_DIR: here.at('people/me/.claude'), CODEX_HOME: here.at('people/me/.codex'), [name]: here.at(place) })
    for (const file of files) for (const [kind, opens] of Object.entries(KINDS)) assert.equal(opens([], here)(here.at(`${place}/${file}`)), false, `${kind}: ${place}/${file}`)
  }
  withEnv(t, { CODEX_HOME: here.at('system/not-yet') })
  for (const [kind, opens] of Object.entries(KINDS)) if (platform === 'darwin' || !['checks', 'install'].includes(kind)) assert.equal(opens([], here)(here.at('system/not-yet/auth.json')), false, kind)
  here.put('system/not-yet/auth.json')
  for (const kind of ['checks', 'install']) assert.equal(KINDS[kind]([], here)(here.at('system/not-yet/auth.json')), false, `${kind}, at its next start`)
})
