import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { buildArgs, codexArgs } from '../agents.mjs'
import { lentArgs, startAgent } from '../proxy-agent.mjs'
import { SHARED_ON_MAC, tempForRuns } from '../reach.mjs'
import { fakeAgent, lentCodex } from './fake-agents.mjs'
import { withEnv } from './harness.mjs'
import { REMOVE } from './remove.mjs'

const REAL = process.platform
const USUAL = [...SHARED_ON_MAC]
const UNIX = { skip: process.platform === 'win32' }

function mac(t, platform = 'darwin') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-shared-')))
  const at = path => join(dir, path)
  SHARED_ON_MAC.splice(0, SHARED_ON_MAC.length, at('shared/tmp'), at('shared/var/tmp'))
  Object.defineProperty(process, 'platform', { value: platform })
  t.after(() => {
    Object.defineProperty(process, 'platform', { value: REAL })
    SHARED_ON_MAC.splice(0, SHARED_ON_MAC.length, ...USUAL)
    rmSync(dir, REMOVE)
  })
  for (const path of [...SHARED_ON_MAC, ...['me/.legan', 'me/.codex', 'own', 'run/work', 'run/tmp', 'programs'].map(at)]) mkdirSync(path, { recursive: true })
  withEnv(t, { HOME: at('me'), LEGAN_HOME: at('me/.legan'), CODEX_HOME: at('me/.codex'), CLAUDE_CONFIG_DIR: at('me/.claude'), TMPDIR: at('own') })
  return at
}

const RUNS = {
  'an own build': temp => buildArgs({ agent: 'codex', commands: true, folder: '/work', temp }),
  'a document run': temp => codexArgs({ task: '/work', temp }),
  'a closed document run': temp => codexArgs({ task: '/work', temp, closed: true }),
  'a lent build': temp => lentArgs({ agent: 'codex', model: null, folder: '/work', temp }),
}
const filesOf = args => args.find(arg => /^permissions\.\w+\.filesystem=/.test(arg))
const prefixOf = args => args.find(arg => arg.startsWith('shell_environment_policy.set.TMPPREFIX='))

for (const [what, argsOf] of Object.entries(RUNS)) test(`${what} with Codex on a Mac has both shared temp folders closed`, UNIX, t => {
  const at = mac(t)
  for (const folder of SHARED_ON_MAC) assert.ok(filesOf(argsOf(at('run/tmp'))).includes(`${JSON.stringify(folder)}="deny"`), folder)
  mac(t, 'linux')
  for (const folder of SHARED_ON_MAC) assert.ok(!filesOf(argsOf(null)).includes(folder), folder)
})

test('a shell on a Mac keeps its own files in the temp folder of the run, in each run that writes', UNIX, t => {
  const temp = mac(t)('run/tmp')
  for (const [what, argsOf] of Object.entries(RUNS)) assert.equal(prefixOf(argsOf(temp)), what === 'a closed document run' ? undefined : `shell_environment_policy.set.TMPPREFIX=${JSON.stringify(join(temp, 'zsh'))}`, what)
  const passed = RUNS['an own build'](temp).find(arg => arg.startsWith('shell_environment_policy.include_only='))
  assert.ok(JSON.parse(passed.split('=')[1]).includes('TMPPREFIX'))
  assert.ok(filesOf(RUNS['a lent build'](temp)).includes(`${JSON.stringify(temp)}="write"`))
  mac(t, 'linux')
  for (const [what, argsOf] of Object.entries(RUNS)) assert.equal(prefixOf(argsOf(temp)), undefined, what)
})

test('the folders of runs lie in the temp folder of the computer, and in Legan’s own when that one is shared on a Mac', UNIX, t => {
  const at = mac(t)
  assert.equal(tempForRuns(), at('own'))
  symlinkSync(at('shared'), at('link'))
  for (const shared of ['shared/tmp', 'shared/var/tmp', 'link/tmp', 'link/var/tmp']) {
    withEnv(t, { TMPDIR: at(shared) })
    assert.equal(tempForRuns(), at('me/.legan/tmp'), shared)
  }
  assert.ok(existsSync(at('me/.legan/tmp')))
  mac(t, 'linux')
  withEnv(t, { TMPDIR: SHARED_ON_MAC[0] })
  assert.equal(tempForRuns(), SHARED_ON_MAC[0])
})

const RUN = `const line = process.argv.slice(process.argv.indexOf('--') + 1)
const run = script => process.stdout.write(require('node:child_process').execFileSync(line[0], ['-c', script, '-', line.at(-1)]))`
const LOOKS = {
  'reads and writes there': [`${RUN}; run(line[2])`, false],
  'only reads there': [`${RUN}; run('cat "$1"; echo looked')`, false],
  'only writes there': [`${RUN}; run('echo open >> "$1"; echo looked')`, false],
  'runs no command': ['process.exit(1)', false],
  'reaches neither': ["process.stdout.write('looked')", true],
}

const lend = async (at, look, { seen = at('seen') } = {}) => {
  const codex = fakeAgent(at('programs'), 'codex', `if (process.argv[2] === 'sandbox' && process.argv.at(-1).endsWith('/made-up')) { require('node:fs').appendFileSync(${JSON.stringify(seen)}, process.argv.at(-1) + '\\n'); ${look}; process.exit(0) }
${lentCodex()}
require('node:fs').writeFileSync(${JSON.stringify(at('ran'))}, JSON.stringify([process.argv.slice(2), process.env.TMPDIR]))`)
  const { exited } = await startAgent({ agent: 'codex', model: null, prompt: 'Build', work: at('run/work'), temp: at('run/tmp'), home: { home: at('me/.legan') }, commands: { codex }, stallMs: 200, graceMs: 200, onKept() {} })
  return (await exited).code
}

for (const [what, [look, lends]] of Object.entries(LOOKS)) test(`a Mac lends ${lends ? '' : 'no '}Codex when a limited command ${what}`, UNIX, async t => {
  const at = mac(t)
  if (lends) assert.equal(await lend(at, look), 0)
  else await assert.rejects(lend(at, look), { reason: 'sandbox_unavailable', message: /temporary folders that all programs on that Mac share/ })
  assert.equal(existsSync(at('ran')), lends)
  const seen = readFileSync(at('seen'), 'utf8').trim().split('\n')
  assert.deepEqual(seen.map(file => dirname(dirname(file))).toSorted(), SHARED_ON_MAC.toSorted())
  for (const folder of SHARED_ON_MAC) assert.deepEqual(readdirSync(folder), [])
})

test('a lent Codex on a Mac gets the temp folder of its run, with the settings that were checked', UNIX, async t => {
  const at = mac(t)
  assert.equal(await lend(at, LOOKS['reaches neither'][0]), 0)
  const [args, temp] = JSON.parse(readFileSync(at('ran'), 'utf8'))
  assert.equal(temp, at('run/tmp'))
  assert.ok(filesOf(args).includes(`${JSON.stringify(temp)}="write"`))
})

test('a Mac lends no Codex when a shared temp folder can’t be looked at, and the other one is left as it was', { skip: UNIX.skip || (process.getuid?.() === 0 && 'root writes everywhere') }, async t => {
  const at = mac(t)
  chmodSync(SHARED_ON_MAC[0], 0o500)
  t.after(() => existsSync(at('shared/tmp')) && chmodSync(at('shared/tmp'), 0o700))
  await assert.rejects(lend(at, LOOKS['reaches neither'][0]), { reason: 'sandbox_unavailable' })
  assert.deepEqual(readdirSync(SHARED_ON_MAC[1]), [])
})

test('a lent Codex on Linux is asked nothing about shared temp folders', UNIX, async t => {
  const at = mac(t, 'linux')
  assert.equal(await lend(at, 'process.exit(1)'), 0)
  assert.equal(existsSync(at('seen')), false)
})
