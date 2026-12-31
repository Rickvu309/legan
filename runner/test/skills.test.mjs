import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import files from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { legan } from '../home.mjs'
import { dropLeftChecks, keepsToTheRequest } from '../lent-check.mjs'
import { lentArgs, startAgent } from '../proxy-agent.mjs'
import { LookTookTooLong, personalSkills, skillsInCopy, withoutSkills } from '../skills.mjs'
import { fakeAgent, lentCodex } from './fake-agents.mjs'
import { eventually, withEnv } from './harness.mjs'
import { lookFor } from './recorded.mjs'

const POSIX = { skip: process.platform === 'win32' && 'Legan builds on Linux and macOS' }
const REAL = { skip: !process.env.LEGAN_CODEX && 'It needs a real Codex, named in LEGAN_CODEX' }

function computer(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-lent-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const [home, codexHome, work] = ['home', 'home/.codex', 'work'].map(name => join(dir, name))
  for (const folder of [codexHome, work]) mkdirSync(folder, { recursive: true })
  withEnv(t, { HOME: home, CODEX_HOME: codexHome })
  const put = (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text) }
  const link = (from, to) => { mkdirSync(dirname(join(dir, from)), { recursive: true }); symlinkSync(join(dir, to), join(dir, from)) }
  const skill = (folder, name, text = 'Text', front = `---\nname: ${name}\ndescription: d\n---`) => put(join(folder, 'SKILL.md'), `${front}\n${text}\n`)
  return { dir, home, codexHome, work, put, link, skill }
}

test('every personal skill file is on the list, once and by its real path', POSIX, async t => {
  const { dir, work, put, link, skill } = computer(t)
  const outside = ['home/.codex/skills/a', 'home/.agents/skills/group/deep/b', 'away/linked', 'away/pack/skills/c', '.agents/skills/above', '.codex/skills/above']
  for (const folder of outside) skill(folder, 'x')
  link('home/.codex/skills/linked', 'away/linked')
  link('home/.agents/skills/linked-too', 'away/linked')
  link('home/.agents/skills/pack', 'away/pack')
  link('home/.agents/skills/round', 'home/.agents/skills')
  link('home/.agents/skills/gone', 'nowhere')
  put('away/one-file.md', 'Text')
  link('home/.agents/skills/file/Skill.md', 'away/one-file.md')
  skill('home/.codex/skills/.system/comes-with-codex', 'x')
  const copy = join(work, 'in/copy')
  mkdirSync(copy, { recursive: true })
  skill('work/in/copy/.agents/skills/own', 'x')
  assert.deepEqual(await personalSkills(copy), [...outside.map(folder => join(folder, 'SKILL.md')), 'away/one-file.md', 'home/.agents/skills/file/Skill.md'].map(path => join(dir, path)).toSorted())
  assert.equal(withoutSkills(['/a "b"/SKILL.md']), 'skills.config=[{path="/a \\"b\\"/SKILL.md",enabled=false}]')
  await assert.rejects(personalSkills(copy, { most: 3 }), /too many folders/)
})

function onRead(t, before) {
  const { readdir } = files
  t.mock.method(files, 'readdir', async (path, options) => { await before(path); return readdir(path, options) })
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
}

test('a folder that goes away while it is looked at refuses the list', POSIX, async t => {
  const { dir, work, skill } = computer(t)
  skill('home/.agents/skills/a', 'x')
  const going = join(dir, 'home/.agents/skills/a')
  onRead(t, path => { if (path === going) rmSync(going, { recursive: true, force: true }) })
  await assert.rejects(personalSkills(work), { message: `ENOENT at ${JSON.stringify(going)}` })
  assert.deepEqual(await personalSkills(work), [])
})

test('a folder that doesn’t answer ends the look in time and by name, and holds one look at most', POSIX, async t => {
  const { dir, work, skill } = computer(t)
  skill('home/.agents/skills/a', 'x')
  const slow = join(dir, 'home/.agents/skills/a')
  const silent = Promise.withResolvers()
  let asked = 0
  onRead(t, path => { if (path === slow) { asked++; return silent.promise } })
  const late = error => error instanceof LookTookTooLong && error.message === `no answer in 0.2 seconds from ${JSON.stringify(slow)}`
  await assert.rejects(personalSkills(work, { lookMs: 200 }), late)
  await assert.rejects(personalSkills(work, { lookMs: 200 }), late)
  const stop = new AbortController()
  const stopped = assert.rejects(personalSkills(work, { signal: stop.signal }), error => error === stop.signal.reason)
  stop.abort(new Error('stopped'))
  await stopped
  assert.equal(asked, 1)
  silent.resolve()
  assert.deepEqual(await personalSkills(work), [join(slow, 'SKILL.md')])
})

const bytes = (...parts) => Buffer.concat(parts.map(part => typeof part === 'string' ? Buffer.from(part) : Buffer.from([part])))

test('a name that isn’t readable text refuses the list and the sent copy', { skip: process.platform !== 'linux' && 'Only Linux keeps such names' }, async t => {
  const { dir, work, skill } = computer(t)
  const folder = bytes(dir, '/away-', 0xe9)
  mkdirSync(folder)
  writeFileSync(Buffer.concat([folder, Buffer.from('/SKILL.md')]), 'Text')
  mkdirSync(join(dir, 'home/.agents/skills'), { recursive: true })
  const refusedFor = async (path, to) => {
    if (to) symlinkSync(to, path)
    else mkdirSync(path)
    await assert.rejects(personalSkills(work), /a name that can’t be read/)
    rmSync(path, { recursive: true })
  }
  await refusedFor(join(dir, 'home/.agents/skills/a'), folder)
  await refusedFor(bytes(dir, '/home/.agents/skills/', 0xe9))
  mkdirSync(join(dir, 'home/.agents/skills/file'))
  await refusedFor(join(dir, 'home/.agents/skills/file/SKILL.md'), Buffer.concat([folder, Buffer.from('/SKILL.md')]))
  assert.deepEqual(await personalSkills(work), [])
  skill('work/.agents/skills/own', 'x')
  symlinkSync(folder, bytes(work, '/step-', 0xe9))
  assert.equal(await skillsInCopy(work), 'inside')
  symlinkSync(bytes('../../step-', 0xe9), join(work, '.agents/skills/a'))
  assert.equal(await skillsInCopy(work), 'out')
})

test('a sent copy is one whose skill folders stay inside it', POSIX, async t => {
  const { dir, work, skill, link } = computer(t)
  const at = (path, to) => { mkdirSync(dirname(join(work, path)), { recursive: true }); symlinkSync(to, join(work, path)); return join(work, path) }
  skill('elsewhere/d', 'x')
  skill('work-beside/e', 'x')
  assert.equal(await skillsInCopy(work), 'inside')
  skill('work/.agents/skills/own', 'x')
  skill('work/tools/skills/kept', 'x')
  link('home/.agents/skills/away', 'elsewhere/d')
  at('.agents/skills/kept', '../../tools/skills/kept')
  at('.agents/skills/later', '../../tools/none/../../../..')
  at('.agents/skills/again', '..')
  at('.agents/skills/.hidden', '/')
  at('docs/away', '/')
  at('.codex', './tools')
  assert.equal(await skillsInCopy(work), 'inside')
  assert.equal(await skillsInCopy(work, { most: 3 }), 'many')
  await assert.rejects(skillsInCopy(work, { signal: AbortSignal.abort(new Error('stopped')) }), /stopped/)
  const outside = {
    '.agents/skills/d': join(dir, 'elsewhere/d'), '.agents/skills/e': '../../../work-beside/e', '.agents/skills/gone': '/no/such/folder', '.agents/skills/gone-too': '../../../none',
    '.agents/skills/back': '../../../work/tools', '.agents/skills/group/deep/f': '../../../../../elsewhere', '.agents/skills/own/SKILL-2.md': join(dir, 'elsewhere/d/SKILL.md'),
    'tools/skills/kept/g': '/', '.agents/skills/round': 'round',
  }
  for (const [path, to] of Object.entries(outside)) {
    const made = at(path, to)
    assert.equal(await skillsInCopy(work), 'out', path)
    rmSync(made)
  }
  at('step', '..')
  const made = at('.agents/skills/steps', '../../step/elsewhere')
  assert.equal(await skillsInCopy(work), 'out')
  rmSync(made)
  for (const path of ['.codex', '.agents/skills', '.agents']) {
    rmSync(join(work, path), { recursive: true })
    const whole = at(path, join(dir, 'elsewhere'))
    assert.equal(await skillsInCopy(work), 'out', path)
    rmSync(whole)
  }
  assert.equal(await skillsInCopy(work), 'inside')
})

test('a build on another account keeps to its limits', POSIX, async t => {
  const { dir, work, put, link, skill } = computer(t)
  const ran = join(dir, 'ran')
  const program = options => fakeAgent(dir, 'codex-program', `${lentCodex(options)}
require('node:fs').writeFileSync(${JSON.stringify(ran)}, JSON.stringify({ args: process.argv.slice(2), prompt: require('node:fs').readFileSync(0, 'utf8') }))`)
  const start = async (codex, more) => {
    rmSync(ran, { force: true })
    const { exited } = await startAgent({ agent: 'codex', model: null, prompt: Buffer.from('Use $invoices, it costs $5'), work, home: legan(join(dir, 'home/.legan')), commands: { codex }, stallMs: 1000, graceMs: 200, onKept() {}, ...more })
    await exited
    return JSON.parse(readFileSync(ran, 'utf8'))
  }
  const refused = (codex, why, more) => assert.rejects(start(codex, more), error => {
    assert.equal(error.reason, 'sandbox_unavailable')
    assert.match(error.message, why)
    assert.ok(!error.message.includes(dir) && !error.message.includes('invoices'))
    assert.equal(existsSync(ran), false)
    return true
  })
  skill('home/.codex/skills/a', 'invoices')
  const seen = join(dir, 'seen')
  withEnv(t, { GIT_PLANTED: 'made-up-value' })
  const homes = ['HOME', 'CODEX_HOME']
  const proxies = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']
  const recording = program({ seen, asked: [...homes, ...proxies] })
  const held = lookFor(recording, ['made-up-value'])
  const { args, prompt } = await start(recording)
  const inCheck = JSON.parse(readFileSync(seen, 'utf8'))
  held(inCheck)
  for (const name of homes) assert.match(inCheck.env[name], /\/home\/\.legan\/lent-check-[^/]+\/home/, name)
  for (const name of proxies) assert.equal(inCheck.env[name], 'http://127.0.0.1:9', name)
  const checks = () => readdirSync(join(dir, 'home/.legan')).filter(name => name.startsWith('lent-check-'))
  assert.deepEqual(checks(), [])
  put('home/.legan/lent-check-0b9f1c1e-2a3b-4c5d-8e9f-0123456789ab/a', '')
  await dropLeftChecks(legan(join(dir, 'home/.legan')))
  assert.deepEqual(checks(), [])
  assert.equal(prompt, 'Use $invoices, it costs $5')
  for (const setting of [`skills.config=[{path=${JSON.stringify(join(dir, 'home/.codex/skills/a/SKILL.md'))},enabled=false},{name="invoices",enabled=false},{name="5",enabled=false}]`, 'agents.enabled=false', 'features.multi_agent=false']) assert.equal(args[args.indexOf(setting) - 1], '-c', setting)
  const full = await start(program(), { prompt: Buffer.from(`${Array.from({ length: 20_000 }, (_, i) => `$name${i}`).join(' ')} $invoices`) })
  assert.ok(full.args.includes(`skills.config=[{path=${JSON.stringify(join(dir, 'home/.codex/skills/a/SKILL.md'))},enabled=false}]`))
  assert.match(full.prompt, /^\$ name0 \$ name1 /)
  assert.doesNotMatch(full.prompt, /\$[\w:-]/)
  for (const options of [{ deaf: true }, { helpers: true }, { status: 1 }, { mute: true }]) await refused(program(options), /doesn’t keep to the limits of a lent build.*Update Codex on that computer/)
  await refused(fakeAgent(dir, 'codex-silent', `if (process.argv[2] === 'sandbox') { if (!process.argv.at(-1).includes('.legan-check-')) process.exit(1); process.stdout.write('shown') }`), /doesn’t keep to the limits of a lent build/)

  link('home/.agents/skills/itself', 'home/.agents/skills/itself')
  await refused(program(), /can’t be read in full, so nothing was run there\. The runner’s log on that computer names the folder/)
  rmSync(join(dir, 'home/.agents/skills/itself'))
  if (process.getuid() !== 0) {
    put('home/.agents/skills/shut/a', '')
    chmodSync(join(dir, 'home/.agents/skills/shut'), 0)
    await refused(program(), /can’t be read in full/)
    await assert.rejects(personalSkills(work), { message: `EACCES at ${JSON.stringify(join(dir, 'home/.agents/skills/shut'))}` })
    chmodSync(join(dir, 'home/.agents/skills/shut'), 0o700)
  }
  const asked = join(dir, 'asked')
  await refused(program({ seen: asked, hangs: true }), /took too long to answer the check before a build.*Build again/, { answerMs: 500 })
  rmSync(asked, { force: true })
  const stop = new AbortController()
  const build = start(program({ seen: asked, hangs: true }), { signal: stop.signal })
  await eventually(() => existsSync(asked), 'the check before a build to start its program', undefined, { during: build }).finally(() => stop.abort(new Error('stopped')))
  const since = Date.now()
  await assert.rejects(build, error => error === stop.signal.reason)
  assert.ok(Date.now() - since < 10_000)
  assert.equal(existsSync(ran), false)

  for (const to of [join(dir, 'home'), '/no/such/folder']) {
    mkdirSync(join(work, '.agents/skills'), { recursive: true })
    symlinkSync(to, join(work, '.agents/skills/away'))
    await refused(program(), /^A link in the skill folders of this repository .* leads out of the repository.*Take the link out/)
    rmSync(join(work, '.agents'), { recursive: true })
  }
  const many = join(work, '.agents/skills')
  mkdirSync(many, { recursive: true })
  for (let n = 0; n < 5000; n++) mkdirSync(join(many, String(n)))
  await refused(program(), /^The skill folders of this repository .* hold too many folders to look through/)
  rmSync(join(work, '.agents'), { recursive: true })
  const started = join(dir, 'home/.legan/proxy-check')
  rmSync(started)
  const before = AbortSignal.abort(new Error('stopped before the look'))
  await assert.rejects(start(program(), { signal: before }), error => error === before.reason)
  assert.equal(existsSync(started), false, 'a stopped build ends at the look at the copy')
  const silent = Promise.withResolvers()
  onRead(t, path => path === join(dir, 'home/.codex/skills/a') ? silent.promise : undefined)
  await refused(program(), /didn’t answer in time, so nothing was run there\. .*Build again when it answers/, { lookMs: 200 })
  silent.resolve()
  const long = 'x'.repeat(200)
  for (let n = 0; n < 600; n++) skill(`home/.agents/skills/${long}${n}`, 'x')
  await refused(program(), /too many personal Codex skills to switch them off/)
})

test('the skill folders were compared with the ones this Codex reads', () => {
  const pinned = /@openai\/codex@([\d.]+)/.exec(readFileSync(new URL('../install/check.mjs', import.meta.url), 'utf8'))?.[1]
  assert.equal(pinned, '0.177.3', 'A new Codex: compare the folders in runner/skills.mjs with the ones it reads skills from, then put its version here')
})

test('a real Codex keeps to the request', REAL, async t => {
  const { dir } = computer(t)
  const check = change => keepsToTheRequest(process.env.LEGAN_CODEX, args => change(lentArgs({ agent: 'codex', model: null, ...args })), { home: legan(join(dir, 'home/.legan')) })
  assert.equal(await check(args => args), true)
  assert.equal(await check(args => args.map(arg => arg.replace(/^skills\.config=/, 'skills.renamed='))), false)
})
