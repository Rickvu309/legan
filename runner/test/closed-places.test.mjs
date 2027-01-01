import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { agentFolderProblem, buildArgs, codexArgs, localAgent } from '../agents.mjs'
import { CODEX_ALWAYS, CODEX_SYSTEM, HIDDEN_ON_MAC, SHARED_ON_MAC, SYSTEM, closedToCodex, closedWithin, holds, installOf, mayOpen, openedToCodex, secretFiles, toolFolders } from '../reach.mjs'
import { arrangedState, contained } from '../sandbox.mjs'
import { lentArgs, startAgent } from '../proxy-agent.mjs'
import { personalSkills, skillsInCopy, withoutSkills } from '../skills.mjs'
import { FIX, builder, plainly } from './builder.mjs'
import { fakeAgent, lentCodex as lentCheck } from './fake-agents.mjs'
import { eventually, setup, withEnv } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' }
const OWN = { LEGAN_HOME: 'runner.json', CLAUDE_CONFIG_DIR: '.credentials.json', CODEX_HOME: 'auth.json', GROK_HOME: 'auth.json' }
const BLOCKED_FOR_CLAUDE = ['/home', '/Users', '/root', '/mnt', '/media', '/srv', '/Volumes']

function computer(t, platform = 'linux') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-closed-')))
  const real = process.platform
  Object.defineProperty(process, 'platform', { value: platform })
  const system = join(dir, 'system')
  const hidden = HIDDEN_ON_MAC.splice(0, HIDDEN_ON_MAC.length, join(dir, 'people/me'), '/Users', '/Volumes')
  const always = join(system, 'always')
  for (const list of [SYSTEM, CODEX_SYSTEM]) list.push(system)
  CODEX_ALWAYS.push(always)
  t.after(() => {
    Object.defineProperty(process, 'platform', { value: real })
    HIDDEN_ON_MAC.splice(0, HIDDEN_ON_MAC.length, ...hidden)
    for (const list of [SYSTEM, CODEX_SYSTEM]) list.splice(list.indexOf(system), 1)
    CODEX_ALWAYS.splice(CODEX_ALWAYS.indexOf(always), 1)
    rmSync(dir, { recursive: true, force: true })
  })
  const put = path => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), 'made up'); return join(dir, path) }
  for (const path of ['people/me/.claude/.credentials.json', 'people/me/.claude.json', 'people/me/.codex/auth.json', 'people/me/.grok/auth.json', 'people/me/.legan/runner.json', 'people/me/.legan/grok/config.toml', 'disk/bin/tool', 'system/bin/tool', 'system/always/tool', 'more/tool', 'work/code/a', 'work/tmp/a', 'work/home/a']) put(path)
  withEnv(t, { HOME: join(dir, 'people/me'), LEGAN_HOME: join(dir, 'people/me/.legan'), CLAUDE_CONFIG_DIR: join(dir, 'people/me/.claude'), CODEX_HOME: join(dir, 'people/me/.codex'), GROK_HOME: join(dir, 'people/me/.grok') })
  return { dir, put, at: path => join(dir, path) }
}

const plain = path => path.replace(/^~(?=\/)/, homedir())
const covers = paths => path => paths.some(place => holds(plain(place), path))

function claudeOpens(reads, _, own = { code: '/work' }) {
  const args = buildArgs({ agent: 'claude', commands: true, reads, folder: own.code })
  const { filesystem, credentials } = JSON.parse(args[args.indexOf('--settings') + 1]).sandbox
  const denied = covers(credentials.files.filter(({ mode }) => mode === 'deny').map(({ path }) => path))
  return path => !denied(path) && (covers(filesystem.allowRead)(path) || !covers([homedir(), ...BLOCKED_FOR_CLAUDE, ...filesystem.denyRead])(path))
}

function codexOpens(reads, _, own = {}) {
  const args = own.args ?? buildArgs({ agent: 'codex', commands: true, reads, folder: '/work' })
  const [, files] = /filesystem=(\{.*\})$/.exec(args.find(arg => /\.filesystem=/.test(arg)))
  const rules = [...files.matchAll(/"([^"]*)"="(\w+)"/g)].map(([, path, access]) => ({ path, access })).concat([own.code, own.temp].filter(Boolean).map(path => ({ path, access: 'write' })))
  return path => {
    const over = rules.filter(rule => holds(rule.path, path)).toSorted((one, other) => other.path.length - one.path.length)
    const shut = process.platform === 'linux' && over.some(({ access }) => access === 'deny')
    return over[0]?.access === 'write' || (over[0]?.access === 'read' && !shut)
  }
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

const filesystemOf = args => /filesystem=(\{.*\})$/.exec(args.find(arg => /legan_proxy\.filesystem=/.test(arg)))[1]
const lentRules = (folder, command) => Object.entries(JSON.parse(filesystemOf(lentArgs({ agent: 'codex', model: null, folder, command })).replaceAll('"=', '":')))

function lentCodex({ at }, folder, command) {
  const minimal = at(process.platform === 'linux' ? 'system/always' : 'system')
  const rules = lentRules(folder, command).map(([path, access]) => path === ':workspace_roots' ? [folder, access['.']] : [{ ':minimal': minimal, '~': homedir() }[path] ?? path, access])
  const ruleOf = path => rules.filter(([place]) => holds(place, path)).toSorted(([one], [other]) => other.length - one.length)[0]?.[1]
  return { opens: path => [undefined, 'deny'].every(shut => ruleOf(path) !== shut), writes: path => ruleOf(path) === 'write' }
}

function lentClaude(_, folder) {
  const args = lentArgs({ agent: 'claude', model: null, folder })
  const { sandbox, permissions } = JSON.parse(args[args.indexOf('--settings') + 1])
  assert.deepEqual([sandbox, args[args.indexOf('--tools') + 1].includes('Bash'), permissions.denyInsteadOfPrompting], [undefined, false, true])
  const within = shut => path => shut !== true || holds(folder, path)
  return { opens: within(permissions.blockReadsOutsideWorkingDirectories), writes: within(permissions.blockWritesOutsideWorkingDirectories) }
}
const LENT = { Codex: lentCodex, 'Claude Code': lentClaude }

const PLATFORMS = [['linux', 'Linux'], ['darwin', 'macOS']]
const KINDS = { Claude: claudeOpens, Codex: codexOpens, checks: checkOpens(false), install: checkOpens(true) }
const ALWAYS = 'in a system folder that Codex always reads'
const PLACES = { 'in the home folder': 'people/me/apart', 'in a folder opened with --tools': 'disk/apart', 'in a system folder': 'system/apart' }
const LENT_PLACES = { ...PLACES, [ALWAYS]: 'system/always/apart' }

for (const [platform, system] of PLATFORMS) for (const [kind, opens] of Object.entries(KINDS)) for (const [name, file] of Object.entries(OWN)) for (const [where, place] of Object.entries(PLACES)) {
  test(`${kind} on ${system} can't read where sign-ins are kept: ${name} ${where}`, UNIX, t => {
    const here = computer(t, platform)
    const kept = here.put(`${place}/${file}`)
    withEnv(t, { [name]: here.at(place) })
    const open = opens(toolFolders([here.at('disk'), here.at('more')]), here)
    for (const path of [kept, ...['.claude/.credentials.json', '.codex/auth.json', '.grok/auth.json', '.legan/runner.json', '.legan/grok/config.toml'].map(own => here.at(`people/me/${own}`))]) assert.equal(open(path), false, 'open')
    for (const path of ['more/tool', 'system/bin/tool']) assert.equal(open(here.at(path)), true, 'a neighbour is closed')
  })
}

for (const [platform, system] of PLATFORMS) for (const [kind, lent] of Object.entries(LENT)) for (const [name, file] of Object.entries(OWN)) for (const [where, place] of Object.entries(LENT_PLACES)) test(`a lent ${kind} on ${system} can't read where sign-ins are kept: ${name} ${where}`, UNIX, t => {
  const here = computer(t, platform)
  const program = here.put(`${place}/packages/release/codex`)
  withEnv(t, { [name]: here.at(place) })
  for (const kept of [() => here.at(`${place}/${file}`), () => here.put(`${place}/${file}`)]) for (const folder of [here.at('work/code'), here.at('people/me/.legan/lent/one')]) {
    const { opens, writes } = lent(here, folder, program)
    for (const path of [kept(), ...['.claude/.credentials.json', '.codex/auth.json', '.grok/auth.json', '.legan/runner.json', '.legan/grok/config.toml'].map(own => here.at(`people/me/${own}`))]) assert.equal(opens(path), false, path)
    assert.equal(writes(join(folder, 'a')), true, 'its own folder')
    if (kind === 'Codex') assert.deepEqual(['system/always/tool', 'system/bin/tool'].map(path => opens(here.at(path))), [true, platform === 'darwin'], 'its neighbours')
    if (kind === 'Codex' && name === 'CODEX_HOME' && place.startsWith('system/')) assert.equal(opens(program), true, 'its own program')
  }
})

for (const [platform, system] of PLATFORMS) for (const [where, place] of Object.entries(PLACES)) test(`what Legan keeps about its repositories, runs and accounts stays closed on ${system}: its folder ${where}`, UNIX, t => {
  const here = computer(t, platform)
  const kept = ['runner-state.json', 'accounts.json', 'repos.json', 'runner-runs/one.jsonl'].flatMap(name => [name, `${name}.41.tmp`]).map(name => here.put(`${place}/${name}`))
  const work = here.put(`${place}/work/one/git/objects/a`)
  withEnv(t, { LEGAN_HOME: here.at(place) })
  const kinds = { ...KINDS, ...Object.fromEntries(Object.entries(LENT).map(([kind, lent]) => [`a lent ${kind}`, () => lent(here, here.at(`${place}/work/one`)).opens])) }
  for (const [kind, opens] of Object.entries(kinds)) {
    const open = opens([here.at(`${place}/work/one/git/objects`)], here)
    assert.deepEqual(kept.filter(open), [], kind)
    assert.equal(open(work), true, `${kind}: its own work`)
  }
})

for (const [platform, system] of PLATFORMS) for (const [where, place] of Object.entries(PLACES)) {
  test(`an agent on ${system} reads only its own place in Legan's folder ${where}, also after Legan saved something`, UNIX, t => {
    const here = computer(t, platform)
    const [code, temp, objects] = ['code', 'tmp', 'git/objects'].map(name => here.at(`${place}/work/one/${name}`))
    const own = ['code/a', 'git/objects/a'].map(name => here.put(`${place}/work/one/${name}`))
    const kept = ['runner.json', 'runner.log', 'work/two/code/a', 'work/one/out/a', 'work/one/git/index', 'tasks/two/a'].map(name => here.put(`${place}/${name}`))
    withEnv(t, { LEGAN_HOME: here.at(place) })
    const agents = [['Claude Code', claudeOpens([objects], here, { code })], ['Codex', codexOpens([objects], here, { code, temp })]]
    const lent = [['a lent Claude Code', lentClaude(here, here.at('work/code')).opens], ['a lent Codex', lentCodex(here, here.at('work/code')).opens]]
    const later = ['proxy.json', 'runner.log.1', 'hub.log', 'a-new-file', 'work/three/code/a', 'work/one/aside-1/a', 'tasks/three/a'].map(name => here.put(`${place}/${name}`))
    for (const [kind, open] of [...agents, ...lent]) assert.deepEqual([...kept, ...later].filter(open), [], kind)
    for (const [kind, open] of agents) assert.deepEqual(own.map(open), [true, true], `${kind}: its own place`)
  })

  test(`a Codex document and a Codex chat on ${system} read only their own folder in Legan's folder ${where}`, UNIX, t => {
    const here = computer(t, platform)
    const [mine, other, log] = ['tasks/one/a', 'tasks/two/a', 'runner.log'].map(name => here.put(`${place}/${name}`))
    withEnv(t, { LEGAN_HOME: here.at(place) })
    for (const closed of [false, true]) {
      const args = codexArgs({ closed, task: here.at(`${place}/tasks/one`) })
      assert.ok(args.some(arg => arg.includes(`${JSON.stringify(here.at(`${place}/tasks/one`))}="${closed ? 'read' : 'write'}"`)))
      assert.deepEqual([mine, other, log].map(codexOpens([], here, { args })), [true, false, false])
    }
  })
}

for (const [platform, system] of PLATFORMS) for (const [name, file] of Object.entries(OWN)) for (const [where, place] of Object.entries(LENT_PLACES)) test(`a lent Codex on ${system} is given a closing line ${name} ${where} only where it could look`, UNIX, t => {
  const here = computer(t, platform)
  const kept = here.put(`${place}/${file}`)
  withEnv(t, { [name]: here.at(place) })
  const named = lentRules(here.at('work/code')).filter(([path, access]) => access === 'deny' && holds(here.at(place), path)).map(([path]) => path)
  const looks = platform === 'darwin' ? !place.startsWith('people/') : where === ALWAYS
  assert.equal(named.some(path => holds(path, kept)), looks, named.join(' '))
  if (!looks) assert.deepEqual(named, [])
})

const onlyOnce = (args, name, value) => assert.deepEqual(args.filter((arg, at) => args[at - 1] === '-c' && arg.startsWith(`${name}=`)), [`${name}=${value}`])

for (const [platform, system] of PLATFORMS) for (const [where, place] of Object.entries({ 'in the home folder': 'people/me/lib', 'in a system folder': 'system/lib', 'named nowhere': null })) test(`a lent Codex on ${system} asks nobody, follows no rules file and remembers nothing: its program ${where}`, UNIX, t => {
  const here = computer(t, platform)
  const command = place && here.put(`${place}/node_modules/@openai/codex/bin/codex.js`)
  const args = lentArgs({ agent: 'codex', model: null, folder: here.at('work/code'), command })
  if (platform === 'linux' && place === 'people/me/lib') assert.ok(!filesystemOf(args).includes('"deny"'), filesystemOf(args))
  assert.deepEqual([args[0], args.filter(arg => arg === '--ignore-rules').length], ['exec', 1])
  onlyOnce(args, 'approval_policy', '"never"')
  onlyOnce(args, 'features.memories', 'false')
})

test('Codex remembers nothing in an own build and in a document', UNIX, () => {
  for (const args of [buildArgs({ agent: 'codex', commands: true, folder: '/work' }), ...[false, true].flatMap(closed => [null, []].map(servers => codexArgs({ closed, servers, task: '/work' })))]) onlyOnce(args, 'features.memories', 'false')
})

test('beside Legan\'s folder Codex opens what is there, and no link that leads to it or away', UNIX, t => {
  const here = computer(t)
  here.put('system/deep/apart/runner.json')
  here.put('system/tools/a')
  here.put('system/deep/tool')
  for (const [to, name] of [['system/deep/apart', 'into'], ['system/deep', 'around'], ['work', 'away'], ['system/not-there', 'nowhere'], ['system/tools', 'other']]) symlinkSync(here.at(to), here.at(`system/${name}`))
  withEnv(t, { LEGAN_HOME: here.at('system/deep/apart') })
  assert.deepEqual(openedToCodex().filter(path => holds(here.dir, path)).toSorted(), ['system/always', 'system/bin', 'system/deep/tool', 'system/other', 'system/tools'].map(here.at))
  withEnv(t, { LEGAN_HOME: here.at('system/into') })
  assert.ok(!openedToCodex().some(path => holds(path, here.at('system/deep/apart'))))
})

for (const [platform, system] of PLATFORMS) test(`Codex on ${system}, with Legan's folder in a place that it always reads`, UNIX, t => {
  const here = computer(t, platform)
  CODEX_ALWAYS.push(here.at('system'))
  t.after(() => CODEX_ALWAYS.splice(CODEX_ALWAYS.indexOf(here.at('system')), 1))
  assert.equal(agentFolderProblem('codex'), null)
  const [mine, log] = ['work/one/git/objects/a', 'runner.log'].map(name => here.put(`system/apart/${name}`))
  withEnv(t, { LEGAN_HOME: here.at('system/apart') })
  const problem = agentFolderProblem('codex')
  assert.equal(problem?.problem, platform === 'linux' ? 'codex_folder' : undefined)
  if (problem) assert.ok(problem.error.includes(`outside ${here.at('system')}`), problem.error)
  assert.equal(agentFolderProblem('claude'), null)
  assert.deepEqual([mine, log, here.at('system/bin/tool')].map(codexOpens([here.at('system/apart/work/one/git/objects')], here)), [platform === 'darwin', false, true])
})

for (const [platform, system] of PLATFORMS) test(`a place where sign-ins are kept stays closed to Claude Code on ${system} inside a folder that is open to it`, UNIX, t => {
  const here = computer(t, platform)
  const code = here.at('system/apart/work/one/code')
  const kept = here.put('system/apart/work/one/code/own/auth.json')
  withEnv(t, { LEGAN_HOME: here.at('system/apart'), CODEX_HOME: join(code, 'own') })
  const args = buildArgs({ agent: 'claude', commands: true, reads: [], folder: code })
  const { filesystem, credentials } = JSON.parse(args[args.indexOf('--settings') + 1]).sandbox
  assert.ok(filesystem.allowRead.includes(code) && filesystem.denyRead.includes(here.at('system/apart')))
  assert.ok(credentials.files.some(({ path, mode }) => mode === 'deny' && path === join(code, 'own')))
  assert.deepEqual([kept, join(code, 'a')].map(claudeOpens([], here, { code })), [false, true])
})

for (const [platform, system] of PLATFORMS) for (const [name, file] of Object.entries(OWN)) for (const [where, place] of Object.entries(LENT_PLACES)) test(`the skills of a lent Codex on ${system} open no place where sign-ins are kept: ${name} ${where}`, UNIX, async t => {
  const here = computer(t, platform)
  const work = here.at('work/code')
  const own = here.put(`${place}/skills/one/SKILL.md`)
  const kept = [here.put(`${place}/${file}`), here.put(`${place}/skills/${file}`)]
  withEnv(t, { [name]: here.at(place) })
  const found = (await personalSkills(work)).filter(path => holds(here.dir, path))
  assert.deepEqual(found, name === 'CODEX_HOME' ? [own] : [])
  const args = lentArgs({ agent: 'codex', model: null, folder: work, skills: withoutSkills(found) })
  assert.equal(filesystemOf(args), filesystemOf(lentArgs({ agent: 'codex', model: null, folder: work })))
  const { opens } = lentCodex(here, work)
  for (const path of [kept[0], ...(name === 'CODEX_HOME' ? [kept[1], own] : [])]) assert.equal(opens(path), false, path)
  assert.equal(await skillsInCopy(work), 'inside')
  mkdirSync(join(work, '.agents/skills'), { recursive: true })
  symlinkSync(here.at(place), join(work, '.agents/skills/one'))
  assert.equal(await skillsInCopy(work), 'out')
})

test('a lent Codex is checked with the rules it then runs with', UNIX, async t => {
  const here = computer(t, process.platform)
  const said = here.at('said')
  const codex = fakeAgent(here.at('more'), 'codex', `const fs = require('node:fs')
fs.appendFileSync(${JSON.stringify(said)}, JSON.stringify(process.argv.slice(2)) + '\\n')
${lentCheck()}`)
  withEnv(t, { CLAUDE_CONFIG_DIR: here.at('system/always/apart') })
  const { exited } = await startAgent({ agent: 'codex', model: null, prompt: 'Build', work: here.at('work/code'), home: { home: here.at('people/me/.legan') }, commands: { codex }, stallMs: 200, graceMs: 200, onKept() {} })
  assert.equal((await exited).code, 0)
  const rules = readFileSync(said, 'utf8').trim().split('\n').map(line => filesystemOf(JSON.parse(line)))
  assert.ok(rules.length === 4 && rules[0].includes(`${JSON.stringify(here.at('system/always/apart'))}="deny"`), rules[0])
  assert.equal(new Set(rules).size, 1)
})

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
  withEnv(t, { CODEX_HOME: here.at('system/not-yet') })
  assert.ok(closedWithin().includes(here.at('system/not-yet')), 'a folder that isn’t there yet')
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
  ['GROK_HOME', ['Claude', 'Codex', 'checks', 'install'], ['auth.json', 'auth.json.lock', 'auth.json.commit.lock', 'mcp_credentials.json', 'config.toml', 'sessions/one']],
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
  const shut = platform === 'darwin' ? SHARED_ON_MAC.map(path => `${JSON.stringify(path)}="deny"`) : []
  const build = `{${[...files, '":tmpdir"="write"', '":workspace_roots"={"."="write"}', ...shut].join(',')}}`
  assert.ok(buildArgs({ agent: 'codex', commands: true, reads, folder: '/work' }).includes(`permissions.legan_build.filesystem=${build}`))
  assert.ok(lentArgs({ agent: 'codex', model: null, folder: '/work' }).includes(`permissions.legan_proxy.filesystem={":minimal"="read",${existsSync('/System/Library/Perl') ? '"/System/Library/Perl"="read",' : ''}"~"="deny",${shut.map(rule => `${rule},`).join('')}":workspace_roots"={"."="write"}}`))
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

for (const [platform, system] of PLATFORMS) for (const [where, place] of Object.entries(PLACES)) test(`a check that waited for a yes can't read where sign-ins are kept ${where} on ${system}, and still reads its tools`, UNIX, async t => {
  const here = computer(t, process.platform)
  const kept = here.put(`${place}/auth.json`)
  withEnv(t, { CODEX_HOME: here.at(place) })
  const ran = []
  const seen = (command, given) => {
    if (given.online !== undefined) {
      const own = process.platform
      Object.defineProperty(process, 'platform', { value: platform })
      try {
        const { args } = contained(command, given)
        const open = platform === 'darwin' ? macOpens(args[1]) : linuxOpens(args, here.dir)
        ran.push([command, given.online, ...[kept, here.at('people/me/.claude/.credentials.json'), here.at('more/tool'), here.at('system/bin/tool')].map(open)])
      } finally {
        Object.defineProperty(process, 'platform', { value: own })
      }
    }
    return plainly.contained(command, given)
  }
  const b = await builder(t, { sandbox: { ...plainly, contained: seen } })
  const checks = [{ name: 'net', command: 'true', online: true }]
  b.home.writeRepos(b.home.readRepos().map(saved => ({ ...saved, checks, tools: [here.at('disk'), here.at('more')] })))
  const { evidence } = await b.last(b.order(FIX))
  assert.deepEqual([evidence.checks[0].waits, ran.splice(0)], [true, []])
  b.lines.splice(0)
  const end = await b.last(b.order('', { action: 'checks', commit: evidence.head, install: false, online: true, shown: { checks: checks.map(({ command, online }) => ({ command, online })), install: null } }))
  assert.deepEqual([end.type, end.checked?.checks.map(({ status }) => status)], ['done', ['passed']], end.error)
  assert.deepEqual(ran, [['true', true, false, false, true, true]])
  assert.equal(b.lines.some(line => line.includes(`left ${here.at('disk')} closed to ${b.key}`)), place.startsWith('disk'), b.lines.join('\n'))
})

for (const [platform, system] of PLATFORMS) test(`an agent on ${system} can't read a moved folder that isn't there yet`, UNIX, t => {
  const here = computer(t, platform)
  for (const [name, file] of Object.entries(OWN)) {
    withEnv(t, { LEGAN_HOME: here.at('people/me/.legan'), CLAUDE_CONFIG_DIR: here.at('people/me/.claude'), CODEX_HOME: here.at('people/me/.codex'), [name]: here.at('system/not-yet') })
    for (const [kind, opens] of [['Claude', claudeOpens], ['Codex', codexOpens]]) assert.deepEqual([`system/not-yet/${file}`, 'system/bin/tool'].map(path => opens([])(here.at(path))), [false, true], `${kind}: ${name}`)
  }
})

test('commands on Linux see a system folder with a place for sign-ins as it was at the start, and can’t write to it', UNIX, t => {
  const here = computer(t)
  here.put('system/deep/tool')
  symlinkSync('bin/tool', here.at('system/also'))
  withEnv(t, { CLAUDE_CONFIG_DIR: here.at('system/deep/not/yet'), CODEX_HOME: here.at('system/not-yet') })
  const { args } = contained('true', placed(here, [], false))
  const [system, deep] = ['system', 'system/deep'].map(here.at)
  const bind = path => ['--ro-bind-try', here.at(path), here.at(path)]
  const from = args.findIndex((arg, at) => arg === '--tmpfs' && args[at + 1] === system)
  const wanted = ['--tmpfs', system, '--symlink', 'bin/tool', here.at('system/also'), ...bind('system/always'), ...bind('system/bin'), ...bind('system/deep'), '--remount-ro', system, '--tmpfs', deep, ...bind('system/deep/tool'), '--remount-ro', deep]
  assert.deepEqual(args.slice(from, from + wanted.length), wanted)
  withEnv(t, { CLAUDE_CONFIG_DIR: here.at('people/me/not-yet'), CODEX_HOME: here.at('disk/not-yet') })
  assert.ok(!contained('true', placed(here, [], false)).args.includes('--remount-ro'), 'a folder that commands don’t see')
})

test('two places for sign-ins in one system folder leave everything else in it as it is, for commands on Linux', UNIX, t => {
  const here = computer(t)
  const etc = here.at('system/etc')
  const files = Array.from({ length: 200 }, (_, at) => `file-${String(at).padStart(3, '0')}`)
  for (const file of files) here.put(`system/etc/${file}`)
  symlinkSync('../bin/tool', join(etc, 'a-link'))
  symlinkSync('nowhere', join(etc, 'a-loose-link'))
  const all = () => contained('true', placed(here, [], false)).args
  const before = all()
  withEnv(t, { CLAUDE_CONFIG_DIR: join(etc, 'claude'), CODEX_HOME: join(etc, 'codex') })
  const args = all()
  const added = ['--tmpfs', etc, '--symlink', '../bin/tool', join(etc, 'a-link'), '--symlink', 'nowhere', join(etc, 'a-loose-link'), ...files.flatMap(file => ['--ro-bind-try', join(etc, file), join(etc, file)]), '--remount-ro', etc]
  const from = args.findIndex((arg, at) => arg === '--tmpfs' && args[at + 1] === etc)
  assert.deepEqual(args.slice(from, from + added.length), added)
  assert.deepEqual(args.toSpliced(from, added.length), before)
})

test('commands on Linux don’t start when a system folder with a place for sign-ins has too many files, and start once the folder is there', UNIX, t => {
  const here = computer(t)
  for (let at = 0; at < 3000; at += 1) here.put(`system/etc/file-${at}`)
  const all = () => contained('true', placed(here, [], false)).args
  const before = all()
  assert.equal(arrangedState(), null)
  withEnv(t, { CODEX_HOME: here.at('system/etc/codex') })
  const { problem, fix } = arrangedState()
  assert.deepEqual([problem, fix], ['CODEX_HOME on this computer names a folder that can’t be found, and the system folder around it can’t be read or has too many files. Legan can’t start commands safely like this. Make that folder and let your user read it, or set CODEX_HOME to another folder, then restart Legan on this computer.', []])
  assert.throws(all, { message: problem })
  const { HOME } = process.env
  process.env.HOME = here.at('people/nobody')
  try { assert.equal(arrangedState(), null) } finally { process.env.HOME = HOME }
  mkdirSync(here.at('system/etc/codex'))
  assert.equal(arrangedState(), null)
  assert.deepEqual(all().filter(arg => !before.includes(arg)), [here.at('system/etc/codex')])
})

test('when commands on Linux don’t start because of a link in the home folder, the sentence names the link and what to do with it', UNIX, t => {
  const here = computer(t)
  for (let at = 0; at < 3000; at += 1) here.put(`system/etc/file-${at}`)
  for (const [name, to, said] of [
    ['.aws', 'aws', '~/.aws on this computer is a link to a folder that Legan can’t find, so Legan can’t keep it closed to commands. Create that folder if it doesn’t exist, or remove the link.'],
    ['.npmrc', 'npmrc', '~/.npmrc on this computer leads through a link to a place that Legan can’t find, so Legan can’t keep it closed to commands. Remove that link, or point it to a place in your home folder.'],
  ]) {
    symlinkSync(here.at(`system/etc/${to}`), here.at(`people/me/${name}`))
    assert.equal(arrangedState()?.problem, said)
    assert.throws(() => contained('true', placed(here, [], false)), { message: said })
    rmSync(here.at(`people/me/${name}`))
    assert.equal(arrangedState(), null)
  }
})

test('the look at the start leaves room for the folders of a job, so it refuses what a command of that job would refuse', UNIX, t => {
  const here = computer(t)
  for (let at = 0; at < 2400; at += 1) here.put(`system/etc/file-${at}`)
  withEnv(t, { CODEX_HOME: here.at('system/etc/codex') })
  const job = reads => () => contained('true', placed(here, reads, false))
  assert.doesNotThrow(job([]))
  const start = arrangedState()
  assert.ok(start)
  assert.throws(job(Array(300).fill(here.at('more'))), { message: start.problem })
})

const NOT_ROOT = { skip: UNIX.skip || (process.getuid?.() === 0 && 'root reads every folder') }
const ring = at => { symlinkSync(at, at); return at }
const BROKEN = {
  'isn’t there': top => join(top, 'not/yet'),
  'is in a folder that can’t be read': top => { mkdirSync(join(top, 'shut/place'), { recursive: true }); chmodSync(join(top, 'shut'), 0); return join(top, 'shut/place') },
  'is a link that can’t be read': top => { mkdirSync(join(top, 'shut')); symlinkSync(top, join(top, 'shut/link')); chmodSync(join(top, 'shut'), 0); return join(top, 'shut/link') },
  'has a file in the middle of its path': top => { writeFileSync(join(top, 'a-file'), 'made up'); return join(top, 'a-file/place') },
  'is a file': top => { writeFileSync(join(top, 'a-file'), 'made up'); return join(top, 'a-file') },
  'is a link that leads to itself': top => ring(join(top, 'ring')),
  'is behind two links that lead to each other': top => { symlinkSync(join(top, 'two/deep'), join(top, 'one')); symlinkSync(join(top, 'one/deep'), join(top, 'two')); return join(top, 'one/place') },
}

async function whileBroken(top, broken, body) {
  try { await body(broken(top)) } finally { if (existsSync(join(top, 'shut'))) chmodSync(join(top, 'shut'), 0o700) }
}

for (const [how, broken] of Object.entries(BROKEN)) {
  for (const [platform, system] of PLATFORMS) test(`a place for sign-ins that ${how} stays on every closed list on ${system}`, NOT_ROOT, async t => {
    const here = computer(t, platform)
    await whileBroken(here.at('system/always'), broken, place => {
      for (const [name, file] of Object.entries(OWN)) {
        withEnv(t, { LEGAN_HOME: here.at('people/me/.legan'), CLAUDE_CONFIG_DIR: here.at('people/me/.claude'), CODEX_HOME: here.at('people/me/.codex'), [name]: place })
        for (const [who, closed] of Object.entries({ Claude: secretFiles(), Codex: closedToCodex([]), checks: closedWithin() })) assert.ok(covers(closed)(join(place, file)), `${who}, ${name}: ${closed.join(' ')}`)
      }
    })
  })

  test(`the runner starts and connects when each place for sign-ins and the home folder ${how}`, NOT_ROOT, async t => {
    const c = await setup(t)
    const top = join(c.dir, 'places')
    mkdirSync(top)
    await whileBroken(top, broken, async place => {
      withEnv(t, { HOME: place, LEGAN_HOME: place, CLAUDE_CONFIG_DIR: place, CODEX_HOME: place })
      c.start()
      const machine = () => c.backend.machines.get(c.config.machineId)
      await eventually(() => machine().polls > 1 && machine().agents?.length > 0, 'two requests with the agents')
    })
  })
}

test('commands on Linux start nowhere when the home folder can’t be found, and start with a system folder that can’t be listed only when no place for sign-ins is in it', NOT_ROOT, t => {
  const here = computer(t)
  const all = () => contained('true', placed(here, [], false)).args
  const before = all()
  here.put('system/shut/a')
  withEnv(t, { CODEX_HOME: here.at('system/shut/not-yet') })
  assert.ok(all().includes('--remount-ro'))
  chmodSync(here.at('system/shut'), 0)
  try {
    assert.throws(all, { message: arrangedState().problem })
    withEnv(t, { CODEX_HOME: here.at('people/me/.codex') })
    assert.deepEqual(all(), before)
  } finally { chmodSync(here.at('system/shut'), 0o700) }
  for (const home of ['people/nobody', 'system/bin/tool/me', 'people/ring']) {
    if (home === 'people/ring') ring(here.at(home))
    withEnv(t, { HOME: here.at(home) })
    assert.throws(all, { syscall: /^l?stat$/ }, home)
  }
})

test('a linked home folder works the same for commands on Linux', UNIX, t => {
  const here = computer(t)
  mkdirSync(here.at('disk/people/me'), { recursive: true })
  symlinkSync(here.at('disk/people'), here.at('system/people'))
  const home = here.at('system/people/me')
  withEnv(t, { HOME: home, LEGAN_HOME: join(home, '.legan'), CLAUDE_CONFIG_DIR: join(home, '.claude'), CODEX_HOME: join(home, '.codex') })
  const { args } = contained('true', placed(here, [], false))
  assert.ok(!args.includes('--remount-ro'))
  assert.deepEqual(args.filter(arg => arg !== here.at('work/home') && holds(home, arg) || /\.(?:claude|codex|legan)$/.test(arg)), [])
  assert.deepEqual(args.slice(args.indexOf(here.at('work/home')) - 1).slice(0, 3), ['--bind', here.at('work/home'), here.at('disk/people/me')])
})

for (const [platform, system] of PLATFORMS) test(`a sign-in that isn't there yet is closed by its name in the home folder and above it on ${system}`, UNIX, t => {
  const here = computer(t, platform)
  here.put('people/me/.legan/work/one/a')
  for (const [name, place, files] of [['CODEX_HOME', 'people', ['auth.json', 'config.toml']], ['CLAUDE_CONFIG_DIR', 'people', ['.credentials.json', 'settings.json', '.claude.json']], ['CODEX_HOME', 'people/me', ['auth.json', 'config.toml']], ['CLAUDE_CONFIG_DIR', 'people/me', ['.credentials.json', 'settings.json', '.claude.json']], ...['people', 'people/me'].map(place => ['GROK_HOME', place, ['auth.json', 'auth.json.lock', 'auth.json.commit.lock', 'mcp_credentials.json', 'config.toml']])]) {
    withEnv(t, { CLAUDE_CONFIG_DIR: here.at('people/me/.claude'), CODEX_HOME: here.at('people/me/.codex'), GROK_HOME: here.at('people/me/.grok'), [name]: here.at(place) })
    for (const file of files) for (const [kind, opens] of Object.entries(KINDS)) assert.equal(opens([], here)(here.at(`${place}/${file}`)), false, `${kind}: ${place}/${file}`)
  }
})

const SIGNED_IN = { 'where it usually is': ['people/me/.grok/auth.json', {}], 'in a moved folder': ['system/always/grok/auth.json', { GROK_HOME: 'system/always/grok' }], 'named by itself': ['system/always/kept.json', { GROK_AUTH_PATH: 'system/always/kept.json' }] }
for (const [platform, system] of PLATFORMS) for (const [kind, opens] of Object.entries({ ...KINDS, 'a lent Codex': (_, here) => lentCodex(here, here.at('work/code')).opens, 'a lent Claude Code': (_, here) => lentClaude(here, here.at('work/code')).opens })) for (const [where, [file, names]] of Object.entries(SIGNED_IN)) test(`${kind} on ${system} can't read the sign-in of Grok Build ${where}, its locks or the home that Legan makes for it`, UNIX, t => {
  const here = computer(t, platform)
  const kept = [file, `${file}.lock`, `${file}.commit.lock`, 'people/me/.legan/grok/config.toml', 'people/me/.legan/grok/hooks/legan.json'].map(here.put)
  withEnv(t, Object.fromEntries(Object.entries(names).map(([name, path]) => [name, here.at(path)])))
  const open = opens(toolFolders([here.at('more')]), here)
  assert.deepEqual(kept.filter(open), [])
  if (KINDS[kind]) assert.equal(open(here.at('system/always/tool')), true, 'its neighbour')
})
