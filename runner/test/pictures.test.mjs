import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { claudeIsOfficial } from '../accounts.mjs'
import { OUTRANKS_A_KEY, managedSettings } from '../source.mjs'
import { forgetOld } from '../work.mjs'
import { SLOW_BUILD, UNIX, builder, editOnly, plainly } from './builder.mjs'
import { put, run } from './git-fixture.mjs'
import { eventually, setup, withEnv } from './harness.mjs'

const none = () => null
const official = (env = {}, settings = {}, managed = none) => claudeIsOfficial({ settings, env, managed, platform: 'linux' })
const FOLDER = '.git/legan-pictures'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAAAAACMmsGiAAAADklEQVR4nGNoAAIGVAIAUBQIAXAlrj8AAAAASUVORK5CYII=', 'base64')

test('Claude Code counts as at Anthropic’s own address only when nothing this computer knows of sends it elsewhere', () => {
  assert.equal(official(), true)
  for (const address of ['', ' ', 'https://api.anthropic.com', 'https://api.anthropic.com/']) assert.equal(official({ ANTHROPIC_BASE_URL: address }), true, address)
  for (const address of ['https://ai.example.net', 'http://api.anthropic.com', 'https://api.anthropic.com:8443', 'https://api.anthropic.com.example.net', 'not an address', 'file:///etc/passwd']) {
    assert.equal(official({ ANTHROPIC_BASE_URL: address }), false, address)
    assert.equal(official({}, { env: { ANTHROPIC_BASE_URL: address } }), false, address)
  }
  assert.equal(official({ ANTHROPIC_API_KEY: 'a-key', ANTHROPIC_AUTH_TOKEN: 'a-token', CLAUDE_CODE_OAUTH_TOKEN: 'a-token' }, { apiKeyHelper: 'cat key' }), true)
})

test('a cloud provider, a gateway or a socket set by variable or in the settings file is not Anthropic’s own address', () => {
  const names = OUTRANKS_A_KEY.filter(name => /_USE_|SOCKET|MANAGED_BY_HOST|PROFILE/.test(name))
  assert.ok(['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'].every(name => names.includes(name)))
  for (const name of names) for (const value of ['1', 'true', 1, true]) {
    assert.equal(official({}, { env: { [name]: value } }), false, name)
    assert.equal(official({ [name]: String(value) }), false, name)
  }
  assert.equal(official({ CLAUDE_CODE_USE_BEDROCK: '0', CLAUDE_CODE_USE_VERTEX: 'false', CLAUDE_CODE_USE_FOUNDRY: '' }), true)
  assert.equal(official({ CLAUDE_CODE_USE_BEDROCK: '1' }, { env: { CLAUDE_CODE_USE_BEDROCK: '0' } }), false)
})

test('company settings, settings that can’t be read and Windows leave the address not known', t => {
  assert.equal(official({}, {}, agent => agent === 'claude' ? '/etc/claude-code/managed-settings.json' : null), false)
  assert.equal(official({}, {}, agent => agent === 'codex' ? '/etc/codex/requirements.toml' : null), true)
  assert.equal(official({}, {}, () => { throw new Error('EACCES') }), false)
  assert.equal(claudeIsOfficial({ settings: {}, env: {}, managed: none, platform: 'win32' }), false)
  const folder = process.env.CLAUDE_CONFIG_DIR
  const own = join(folder, 'pictures-own')
  mkdirSync(own, { recursive: true })
  withEnv(t, { CLAUDE_CONFIG_DIR: own })
  assert.equal(claudeIsOfficial({ env: {}, managed: none, platform: 'linux' }), true)
  writeFileSync(join(own, 'settings.json'), '{ half')
  assert.equal(claudeIsOfficial({ env: {}, managed: none, platform: 'linux' }), false)
})

const company = ctx => () => managedSettings({ folder: join(ctx.dir, 'company'), own: join(ctx.dir, 'nothing') })
const decide = ctx => put(join(ctx.dir, 'company'), { 'managed-settings.json': JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://ai.example.net' } }) })
const claudeOf = ctx => ctx.backend.machines.get(ctx.config.machineId).accounts?.find(({ agent }) => agent === 'claude')
const signedIn = ctx => writeFileSync(join(ctx.dir, 'claude.account.json'), JSON.stringify({ loggedIn: true, authMethod: 'oauth_token' }))

test('the computer reports what it knows of the address beside the sign-in, and company settings change only that', UNIX, async t => {
  const ctx = await setup(t)
  signedIn(ctx)
  ctx.start({ managed: company(ctx) })
  await ctx.backend.until(() => claudeOf(ctx), 30000, 'the account')
  const { official: before, ...account } = claudeOf(ctx)
  assert.deepEqual([before, account.address], [true, null])
  decide(ctx)
  await ctx.backend.until(() => claudeOf(ctx)?.official === false, 30000, 'the company settings')
  const { official: after, ...same } = claudeOf(ctx)
  assert.deepEqual([after, same], [false, account])
})

test('work that got pictures because of the address does not start once company settings decide it; other work does', UNIX, async t => {
  const ctx = await setup(t)
  signedIn(ctx)
  ctx.start({ managed: company(ctx) })
  const signIn = { method: 'oauth_token', fingerprint: null, mark: null, address: null }
  const ended = async more => {
    const task = ctx.backend.queueRun({ prompt: 'Write one line.', signIn: { ...signIn, ...more } })
    await ctx.backend.settled(task.id)
    return ctx.backend.events(task.id).at(-1)
  }
  assert.equal((await ended({ official: true })).type, 'done')
  decide(ctx)
  const refused = await ended({ official: true })
  assert.deepEqual([refused.type, refused.reason], ['failed', 'account_changed'])
  assert.match(refused.error, /holds pictures.*another address than Anthropic’s own/)
  assert.equal((await ended({})).type, 'done')
})

test('work that got pictures because of the address checks it when it starts, not before it has reached Legan', UNIX, async t => {
  const ctx = await setup(t)
  signedIn(ctx)
  ctx.start({ managed: company(ctx) })
  const task = ctx.backend.queueRun({ prompt: 'Write one line.', signIn: { method: 'oauth_token', fingerprint: null, mark: null, address: null, official: true } })
  let refused = 0
  ctx.backend.runs.get(task.id).onPost.push(() => !existsSync(join(ctx.dir, 'company')) && { status: 503, tries: ++refused })
  await eventually(() => refused > 0, 'the first report')
  await sleep(2000)
  decide(ctx)
  await ctx.backend.settled(task.id)
  const { type, reason } = ctx.backend.events(task.id).at(-1)
  assert.deepEqual([type, reason], ['failed', 'account_changed'])
})

async function pictured(t, { count = 2, ...options } = {}) {
  const b = await builder(t, options)
  const inputs = Array.from({ length: count }, (_, at) => b.backend.input(b.backend.addFile('screen.png', Buffer.concat([PNG, Buffer.from([at])])), `${FOLDER}/picture-${at + 1}.png`))
  const work = join(b.home.work)
  const left = () => readdirSync(work, { recursive: true }).filter(path => /picture/.test(path))
  return { ...b, inputs, left }
}
const TELLS = `const pictures = '${FOLDER}'; const there = fs.existsSync(pictures) ? fs.readdirSync(pictures).sort() : []; const sizes = there.map(name => fs.readFileSync(pictures + '/' + name).length); fs.writeFileSync('src/sum.js', 'fixed\\n'); done(JSON.stringify({ there, sizes, missing: prompt.split('Legan couldn’t ' + 'get ')[1] ?? null }));`
const said = done => { assert.equal(done.type, 'done', JSON.stringify(done)); return JSON.parse(done.text) }

for (const [how, sandbox] of [['with commands', plainly], ['that can only edit', editOnly]]) test(`a build ${how} sees its pictures in its folder, and they are in no change, no commit and no folder after it`, UNIX, async t => {
  const b = await pictured(t, { sandbox, checks: [`test ! -e ${FOLDER}`] })
  const task = b.order(TELLS, {}, { inputs: b.inputs })
  const done = await b.last(task, SLOW_BUILD)
  assert.deepEqual(said(done), { there: ['picture-1.png', 'picture-2.png'], sizes: [PNG.length + 1, PNG.length + 1], missing: null })
  assert.deepEqual(done.evidence.files.map(({ path }) => path), ['src/sum.js'])
  assert.doesNotMatch(run(b.folder, 'ls-tree', '-r', '--name-only', done.evidence.head), /picture/)
  if (sandbox === plainly) assert.deepEqual(done.evidence.checks.map(({ status }) => status), ['passed'])
  await eventually(() => !b.runner.busy().length, 'the build to end')
  assert.deepEqual(b.left(), [])
})

test('a build that fails or is stopped leaves no picture on the computer', UNIX, async t => {
  const b = await pictured(t)
  const failed = b.order("done('Nothing to do.')", {}, { inputs: b.inputs })
  assert.equal((await b.last(failed, SLOW_BUILD)).reason, 'no_changes')
  await eventually(() => !b.runner.busy().length, 'the failed build to end')
  assert.deepEqual(b.left(), [])
  const stopped = b.order(`fs.writeFileSync('started', ''); say('Started.'); wait()`, { attempt: 2 }, { inputs: b.inputs, folder: 'wo-2' })
  await b.backend.until(() => b.backend.events(stopped.id).some(event => event.text === 'Started.'), SLOW_BUILD, 'the agent')
  assert.ok(b.left().length > 0)
  b.backend.askStop(stopped.id)
  await b.backend.settled(stopped.id, SLOW_BUILD)
  await eventually(() => !b.runner.busy().length, 'the stopped build to end')
  assert.deepEqual(b.left(), [])
})

test('a picture that is gone, changed on its way or named for another place is left out, and the agent is told while the build goes on', UNIX, async t => {
  const b = await pictured(t, { count: 5 })
  const [good, gone, other, short, outside] = b.inputs
  const task = b.order(TELLS, {}, { inputs: [good, { ...gone, fileId: 'file_gone' }, { ...other, sha256: 'a'.repeat(64) }, { ...short, size: 3 }, { ...outside, path: 'src/picture-5.png' }] })
  const done = await b.last(task, SLOW_BUILD)
  const { there, missing } = said(done)
  assert.deepEqual(there, ['picture-1.png'])
  assert.match(missing, /^4 pictures onto this computer/)
  for (const n of [2, 3, 4]) assert.ok(missing.includes(`- ${FOLDER}/picture-${n}.png\n`), missing)
  assert.ok(missing.includes('- src/picture-5.png\n') && !missing.includes('picture-1.png'), missing)
  assert.deepEqual(done.evidence.files.map(({ path }) => path), ['src/sum.js'])
})

test('a picture that is cut off once on its way is fetched again', UNIX, async t => {
  const b = await pictured(t, { count: 1, backend: { cutInputs: 1 } })
  assert.deepEqual(said(await b.last(b.order(TELLS, {}, { inputs: b.inputs }), SLOW_BUILD)), { there: ['picture-1.png'], sizes: [PNG.length + 1], missing: null })
})

test('once company settings decide the address, a build goes on without the pictures it was given for that address', UNIX, async t => {
  const b = await pictured(t, { managed: () => '/etc/claude-code/managed-settings.json' })
  const signIn = { method: 'other', fingerprint: null, mark: null, official: true }
  const { there, missing } = said(await b.last(b.order(TELLS, {}, { inputs: b.inputs, signIn }), SLOW_BUILD))
  assert.deepEqual([there, b.backend.downloads()], [[], 0])
  assert.match(missing, /^2 pictures onto this computer/)
})

test('pictures that a runner left when it was killed go with the next tidy, and the rest of the build stays', UNIX, async t => {
  const ctx = await setup(t)
  const folder = join(ctx.home.work, 'run_01kdvdna00j8bvsbvvq2yea2h6'.toUpperCase().replace('RUN', 'run'))
  put(folder, { 'pictures/picture-1.png': 'x', [`code/${FOLDER}/picture-1.png`]: 'x', 'code/src/sum.js': 'kept' })
  chmodSync(join(folder, 'pictures'), 0o500)
  await forgetOld(ctx.home.work, [], { olderThanMs: 60_000, log: assert.fail })
  assert.deepEqual([existsSync(join(folder, 'pictures')), existsSync(join(folder, 'code', FOLDER))], [false, false])
  assert.equal(readFileSync(join(folder, 'code/src/sum.js'), 'utf8'), 'kept')
})
