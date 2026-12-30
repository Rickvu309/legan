import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { agentFolderProblem, buildArgs, buildProblem, probeAgents } from '../agents.mjs'
import { agentLines } from '../cli.mjs'
import { startAgent } from '../proxy-agent.mjs'
import { CODEX_ALWAYS, SYSTEM, folderProblem, toolFolders } from '../reach.mjs'
import { contained } from '../sandbox.mjs'
import { FIX, builder } from './builder.mjs'
import { setup, withEnv } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' }
const NAMES = { LEGAN_HOME: null, CLAUDE_CONFIG_DIR: 'claude', CODEX_HOME: 'codex' }
const OTHER = { claude: 'codex', codex: 'claude' }

function person(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-wrong-')))
  const at = path => join(dir, path)
  for (const path of ['people/me/work/claude', 'srv/claude', 'system/deep', 'code', 'temp', 'own']) mkdirSync(at(path), { recursive: true })
  symlinkSync(at('people/me'), at('link'))
  SYSTEM.push(at('system/deep'))
  t.after(() => { SYSTEM.splice(SYSTEM.indexOf(at('system/deep')), 1); rmSync(dir, { recursive: true, force: true }) })
  withEnv(t, { HOME: at('people/me'), LEGAN_HOME: at('people/me/.legan'), CLAUDE_CONFIG_DIR: at('people/me/.claude'), CODEX_HOME: at('people/me/.codex') })
  return { dir, at }
}
const words = () => [null, 'claude', 'codex'].map(agent => (agent ? agentFolderProblem(agent) : folderProblem())?.problem ?? null)

for (const [name, agent] of Object.entries(NAMES)) test(`${name} is refused as the home folder, above it, or around a system folder, and nowhere else`, UNIX, t => {
  const { dir } = person(t)
  assert.deepEqual(words(), [null, null, null])
  const own = agent ? [null, 'claude', 'codex'].map(one => one === agent ? 'own_folder' : null) : ['legan_folder', 'legan_folder', 'legan_folder']
  for (const [place, wanted, said] of [['people/me', own, /your home folder/], ['people/me/', own, /your home folder/], ['link', own, /your home folder/], ['people', own, /holds your home folder/], ['system', Array(3).fill('system_folder'), /system folder/], ['system/deep', Array(3).fill('system_folder'), /system folder/], ['/', Array(3).fill('system_folder'), /system folder/]]) {
    withEnv(t, { [name]: place === '/' ? place : `${dir}/${place}` })
    assert.deepEqual(words(), wanted, place)
    const { error } = agentFolderProblem(agent ?? 'claude')
    assert.match(error, said)
    assert.ok(error.startsWith(`${name} on this computer`), error)
    assert.ok(error.endsWith(agent ? 'Set it to a folder of its own, then restart Legan on this computer.' : 'Set it to a new folder, then run a fresh command from Add computer in Legan (Router) in the same terminal. After that, remove the old computer in Legan (Router).'), error)
  }
  for (const place of ['people/me/work/claude', 'people/me/work/claude/', 'srv/claude', 'srv/not-yet']) {
    withEnv(t, { [name]: `${dir}/${place}` })
    assert.deepEqual(words(), [null, null, null], place)
  }
  delete process.env[name]
  assert.deepEqual(words(), [null, null, null], 'not set')
})

test('GROK_HOME is refused in the same places, and only for Grok Build', UNIX, t => {
  const { at } = person(t)
  for (const [place, wanted] of [['people/me', 'own_folder'], ['link', 'own_folder'], ['people', 'own_folder'], ['srv/grok', undefined]]) {
    withEnv(t, { GROK_HOME: at(place) })
    assert.deepEqual([folderProblem('grok')?.problem, ...words()], [wanted, null, null, null], place)
  }
  assert.match((withEnv(t, { GROK_HOME: at('people/me') }), folderProblem('grok').error), /^GROK_HOME on this computer is set to your home folder\. .* it starts none with Grok Build here\./)
  withEnv(t, { GROK_HOME: at('system') })
  assert.deepEqual(words(), Array(3).fill('system_folder'))
  withEnv(t, { GROK_HOME: at('people/me/.grok') })
})

test('on a Mac the home folder is the home folder in any case of its letters', UNIX, t => {
  const { at } = person(t)
  const { platform } = process
  t.after(() => Object.defineProperty(process, 'platform', { value: platform }))
  withEnv(t, { CLAUDE_CONFIG_DIR: at('PEOPLE/Me') })
  assert.equal(folderProblem('claude'), null)
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  assert.equal(folderProblem('claude')?.problem, 'own_folder')
})

test('a folder with too many other files is refused, and one just below is not', UNIX, t => {
  const { at } = person(t)
  withEnv(t, { LEGAN_HOME: at('srv/.legan') })
  const weight = () => Math.max(...buildArgs({ agent: 'claude', commands: true, reads: toolFolders(), folder: at('code') }).map(arg => Buffer.byteLength(arg)))
  for (const [name, wanted] of [['CLAUDE_CONFIG_DIR', 'own_folder'], ['CODEX_HOME', 'system_folder']]) {
    withEnv(t, { CLAUDE_CONFIG_DIR: at('people/me/.claude'), CODEX_HOME: at('people/me/.codex'), [name]: at('srv') })
    let files = 0
    const add = () => writeFileSync(at(`srv/${'a'.repeat(200)}-${files++}`), '')
    while (weight() <= 96 * 1024 - 400) add()
    assert.equal(agentFolderProblem('claude'), null)
    for (let more = 0; more < 3; more++) add()
    const { problem, error } = agentFolderProblem('claude')
    assert.equal(problem, wanted)
    assert.ok(error.startsWith(name), error)
    assert.ok(weight() < 128 * 1024)
    assert.equal(folderProblem(), null)
    rmSync(at('srv'), { recursive: true })
    mkdirSync(at('srv'))
  }
})

test('the computer reports it, and its status names the variable and the place', UNIX, async t => {
  const ctx = await setup(t)
  const ask = async () => Object.fromEntries((await probeAgents(ctx.commands, join(ctx.dir, 'scratch'))).map(({ id, problem }) => [id, problem]))
  assert.deepEqual(await ask(), { claude: undefined, codex: undefined })
  withEnv(t, { CLAUDE_CONFIG_DIR: process.env.HOME })
  assert.deepEqual(await ask(), { claude: 'own_folder', codex: undefined })
  const lines = agentLines(await probeAgents(ctx.commands, join(ctx.dir, 'scratch')))
  assert.match(lines[0], /○ Claude Code\s+Wrong folder/)
  assert.match(lines[1], /CLAUDE_CONFIG_DIR on this computer is set to your home folder\./)
  assert.match(lines[2], /✓ Codex\s+Ready/)
  withEnv(t, { LEGAN_HOME: '/' })
  assert.deepEqual(await ask(), { claude: 'system_folder', codex: 'system_folder' })
})

for (const [name, agent] of Object.entries(NAMES)) test(`with ${name} as the home folder no work starts that could read it, and other work goes on`, UNIX, async t => {
  const b = await builder(t, { checks: ['true'] })
  withEnv(t, { [name]: process.env.HOME })
  const refused = agent ?? 'claude'
  const end = async (spec, work) => { const { type, reason } = await b.last(b.backend.queueRun(spec === null ? { folder: 'checks', agent: null, model: null, prompt: '', work: { action: 'checks', order: null, key: null, attempt: null, repository: b.key, commit: null, install: true, online: true } } : { folder: `f-${Math.random().toString(36).slice(2)}`, model: null, prompt: FIX, ...spec, ...(work && { work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Fix the sum', repository: b.key, from: null, account: 'acc_1', proxy: null, ...work } }) })); return [type, reason] }
  const wide = agent ? 'account_folder' : 'computer_folder'
  assert.deepEqual(await end({ agent: refused }), ['failed', undefined], 'a document')
  assert.deepEqual(await end({ agent: refused, closed: true }), ['failed', undefined], 'a chat')
  assert.deepEqual(await end({ agent: refused, source: 'source-1' }), ['failed', undefined], 'an address')
  if (refused === 'claude') assert.deepEqual(await end({ agent: refused, hub: { join: 'join-1', name: 'Desktop', kind: 'chat' } }), ['failed', undefined], 'a hub')
  assert.deepEqual(await end({ agent: refused }, {}), ['failed', wide], 'a build')
  const elsewhere = await end({ agent: refused }, { proxy: { machine: 'mach_x', address: '127.0.0.1:9', grant: `lgg_${'a'.repeat(43)}` } })
  assert.equal(elsewhere[1] === 'computer_folder', !agent, 'an account of another computer')
  assert.deepEqual(await end(null), agent ? ['done', undefined] : ['failed', 'computer_folder'], 'checks')
  if (agent === 'codex') assert.deepEqual(await end({ agent: OTHER[agent] }, {}), ['done', undefined], 'the other agent')
  await assert.rejects(startAgent({ agent: refused, work: b.dir, home: b.home, commands: b.commands, stallMs: 100, graceMs: 100, onKept() {} }), { reason: 'account_folder' })
  withEnv(t, { [name]: join(b.dir, 'apart') })
  assert.deepEqual(await end({ agent: 'claude' }, {}), ['done', undefined], 'the folder is right again')
})

test('with Legan\'s folder in a place that Codex always reads, no work starts with Codex, and Claude Code goes on', { skip: process.platform !== 'linux' && 'for Linux' }, async t => {
  const b = await builder(t, { checks: ['true'] })
  CODEX_ALWAYS.push(b.home.home)
  t.after(() => CODEX_ALWAYS.splice(CODEX_ALWAYS.indexOf(b.home.home), 1))
  withEnv(t, { LEGAN_HOME: b.home.home })
  const agents = await probeAgents(b.commands, join(b.dir, 'scratch'))
  assert.deepEqual(agents.map(({ id, problem }) => [id, problem]), [['claude', undefined], ['codex', 'codex_folder']])
  assert.match(agentLines(agents).join('\n'), /○ Codex\s+Wrong folder\n\s+Legan's own folder on this computer is in .* run a fresh command from Add computer in Legan \(Router\) in the same terminal\. After that, remove the old computer in Legan \(Router\)\./)
  const { type, reason, error } = await b.last(b.order(FIX, {}, { agent: 'codex' }))
  assert.deepEqual([type, reason, error.startsWith('Legan\'s own folder')], ['failed', 'computer_folder', true])
  assert.equal((await b.last(b.order(FIX, { order: 'wo2', key: 'WO-2' }))).type, 'done')
})

test('a build with Claude Code says which setting to change when Legan’s own folder is in a place for sign-ins', UNIX, async t => {
  const b = await builder(t, { checks: ['true'] })
  const refusal = commands => buildProblem({ agent: 'claude', version: '9.0.0', commands })
  for (const [folder, place] of [['.claude', '~/.claude'], ['.config/legan', '~/.config'], ['.legan', null], ['.config-legan', null]]) {
    withEnv(t, { LEGAN_HOME: join(process.env.HOME, folder) })
    assert.equal(refusal(false), null, folder)
    assert.equal(refusal(true)?.reason, place ? 'computer_folder' : undefined, folder)
    assert.equal(buildProblem({ agent: 'codex', version: '9.0.0', commands: true }), null, folder)
    if (place) assert.ok(refusal(true).error.startsWith(`Legan's own folder on this computer is in ${place}, where sign-ins are kept.`) && refusal(true).error.includes(`outside ${place}: set LEGAN_HOME to it`), refusal(true).error)
  }
  withEnv(t, { LEGAN_HOME: join(process.env.HOME, '.claude') })
  const { type, reason, error } = await b.last(b.order(FIX))
  assert.deepEqual([type, reason, error], ['failed', 'computer_folder', refusal(true).error])
  assert.equal((await b.last(b.backend.queueRun({ folder: 'document', prompt: "done('Noted.')" }))).type, 'done')
})

test('a delivery and a check are refused around a system folder, whichever variable it is', UNIX, async t => {
  const b = await builder(t, { checks: ['true'] })
  for (const name of Object.keys(NAMES)) {
    withEnv(t, { [name]: '/' })
    assert.throws(() => contained('true', { folder: b.dir, temp: b.dir, ownHome: b.dir }), new RegExp(`^Error: ${name} on this computer`))
    const run = b.backend.queueRun({ folder: `d-${name}`, agent: null, model: null, prompt: '', work: { action: 'deliver', order: 'wo1', key: 'WO-1', attempt: 1, repository: b.key } })
    const { type, reason, error } = await b.last(run)
    assert.deepEqual([type, reason], ['failed', 'computer_folder'])
    assert.ok(error.startsWith(name), error)
    withEnv(t, { [name]: join(b.dir, name) })
  }
})

test('on Windows the folder settings stay as they are', t => {
  const { platform } = process
  t.after(() => Object.defineProperty(process, 'platform', { value: platform }))
  for (const name of Object.keys(NAMES)) withEnv(t, { [name]: process.env.HOME })
  Object.defineProperty(process, 'platform', { value: 'win32' })
  assert.deepEqual(words(), [null, null, null])
})

test('on Windows a document starts with the folder settings as they are', { skip: process.platform !== 'win32' && 'for Windows' }, async t => {
  const ctx = await setup(t)
  withEnv(t, { CLAUDE_CONFIG_DIR: process.env.HOME })
  ctx.start()
  const run = ctx.backend.queueRun({ agent: 'claude', folder: 'f-1', prompt: 'Write.' })
  await ctx.backend.settled(run.id)
  assert.equal(ctx.backend.events(run.id).at(-1).type, 'done')
})

test('Codex on a lending computer is measured with the folder of its own program', UNIX, async t => {
  const ctx = await setup(t)
  const { at } = person(t)
  const program = at('system/deep/codex/packages/one/codex')
  mkdirSync(at('system/deep/codex/packages/one'), { recursive: true })
  writeFileSync(program, '', { mode: 0o755 })
  withEnv(t, { CODEX_HOME: at('system/deep/codex') })
  for (let files = 0; files < 600; files++) writeFileSync(at(`system/deep/codex/${'a'.repeat(200)}-${files}`), '')
  assert.equal(agentFolderProblem('codex'), null)
  assert.equal(agentFolderProblem('codex', program)?.problem, 'own_folder')
  assert.match(agentLines([{ id: 'codex', problem: 'own_folder' }], { codex: program }).join('\n'), /○ Codex\s+Wrong folder\n\s+CODEX_HOME on this computer is set to a folder that holds too many other files/)
  await assert.rejects(startAgent({ agent: 'codex', work: ctx.dir, home: ctx.home, commands: { codex: program }, stallMs: 100, graceMs: 100, onKept() {} }), { reason: 'account_folder' })
})
