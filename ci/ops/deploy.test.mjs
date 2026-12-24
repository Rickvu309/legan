import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { isGuarded, walkNpm } from '../../app/scripts/npm-walk.mjs'
import { run } from './deploy.mjs'
import { collect, fakeTools, makeRepo, startPlatform } from './release/harness.mjs'

const MUTATING = c => (c.name === 'railway' && c.args[0] !== 'whoami' && c.args[0] !== 'deployment') || (c.name === 'bun' && c.args[0] !== '--version') || c.name === 'npm' || (c.name === 'npx' && c.args.at(-1) !== 'whoami')
const NOW = Date.UTC(2026, 11, 18, 12, 0, 0)
const settleClock = () => {
  let at = 0
  return { now: () => at, pause: async ms => { at += ms } }
}

async function setup(t, { tools = {}, platform: platformOptions = {} } = {}) {
  const platform = await startPlatform(platformOptions)
  const repo = makeRepo({ backendOrigin: platform.backend })
  platform.state.site = { commit: repo.first, dirty: false }
  platform.state.backend = repo.first
  const fakes = fakeTools(platform, tools)
  t.after(async () => { await platform.close(); repo.remove(); fakes.remove() })
  const deploy = async (...args) => {
    repo.git('pull', '--quiet', '--ff-only', 'origin', 'main')
    const out = collect(repo.work, fakes.env)
    const code = await run(['--site-url', platform.site, '--poll', '0.02', '--wait', '5', '--settle-answers', '3', '--settle-gap', '0.02', ...args], out.io, { now: () => NOW, settleClock })
    return { code, text: out.text() }
  }
  return { platform, repo, fakes, deploy }
}

test('a dry run prints the plan, Worker first when the runner changed, and changes nothing', async t => {
  const { platform, repo, fakes, deploy } = await setup(t)
  repo.commit({ 'runner/cli.mjs': 'export const r = 2\n', 'server/src/main.ts': 'export const s = 2\n' })
  const { code, text } = await deploy('--dry-run')
  assert.equal(code, 0, text)
  assert.match(text, /^Plan: site, then backend \(the runner changed, so the Worker goes first\)\.$/m)
  const plan = text.split('\n').filter(line => /^ {2}(site|backend|smoke)/.test(line)).map(line => line.trim().split(/\s+/).slice(0, 3).join(' '))
  assert.deepEqual(plan, [
    'site bun install', 'site bun install', 'site bun run', 'site wait until', 'site wait until',
    'backend railway variable', 'backend railway up', 'backend wait until',
    'smoke node ci/smoke.mjs',
  ])
  assert.match(text, /^Dry run: nothing was changed\.$/m)
  assert.deepEqual(fakes.calls().filter(MUTATING), [])
  assert.deepEqual(fakes.calls().map(c => `${c.name} ${c.args.at(-1)}`).sort(), ['bun --version', 'gh headSha,status,conclusion', 'gh status,conclusion', 'npx whoami', 'railway --json', 'railway whoami'])
  assert.deepEqual(platform.state.controls, [])
  assert.deepEqual(platform.state.writes, [])
  assert.equal(platform.state.backend, repo.first)
})

test('a deploy puts both parts live in order, smoke-checks both commits, and a second run does nothing', async t => {
  const { platform, repo, fakes, deploy } = await setup(t)
  const sha = repo.commit({ 'app/src/App.jsx': 'export const a = 2\n', 'server/src/main.ts': 'export const s = 2\n' })
  const { code, text } = await deploy()
  assert.equal(code, 0, text)
  assert.match(text, /^Plan: backend, then site \(the runner did not change, so the backend goes first\)\.$/m)
  assert.deepEqual(fakes.calls().filter(MUTATING).map(c => [c.name, ...c.args].join(' ')), [
    `railway variable set LEGAN_VERSION=${sha} --project 47929477-d4e1-42a9-98ef-73442ccab8e7 --environment production --service api --skip-deploys`,
    `railway up server --path-as-root --project 47929477-d4e1-42a9-98ef-73442ccab8e7 --environment production --service api --detach --message ${sha}`,
    'bun install --frozen-lockfile --cwd app', 'bun install --frozen-lockfile --cwd site', 'bun run --cwd site deploy',
  ])
  assert.match(text, new RegExp(`^ok {6}the backend answers ${sha.slice(0, 7)} after \\d+s$`, 'm'))
  assert.match(text, new RegExp(`^ok {6}the site settled on ${sha.slice(0, 7)} after \\d+s: 3 answers in a row over \\d+s, 2 new hashed files answered 200 each time; first new answer after \\d+s; saw 0 old answers, 0 after the first new one, 0 missing file answers$`, 'm'))
  assert.deepEqual([...new Set(platform.state.fileRequests)].sort(), [`/assets/app/App-${sha.slice(0, 8)}.js`, `/assets/app/App-${sha.slice(8, 16)}.css`].sort())
  assert.match(text, /^All 8 checks passed\.$/m)
  assert.match(text, new RegExp(`^Deployed backend and site at ${sha.slice(0, 7)}\\.$`, 'm'))
  assert.deepEqual(platform.state.site, { commit: sha, dirty: false })
  assert.equal(platform.state.backend, sha)

  const before = fakes.calls().length
  const again = await deploy()
  assert.equal(again.code, 0)
  assert.match(again.text, /^Nothing to deploy: site and backend already serve origin\/main\.$/m)
  assert.deepEqual(fakes.calls().slice(before).filter(MUTATING), [])
})

test('a runner release publishes the Worker, checks its runner manifest, then deploys the backend', async t => {
  const { platform, repo, fakes, deploy } = await setup(t)
  const sha = repo.commit({ 'runner/package.json': JSON.stringify({ version: '0.2.3' }), 'server/src/main.ts': 'export const s = 12\n' })
  const { code, text } = await deploy()
  assert.equal(code, 0, text)
  assert.match(text, /^ {2}site {5}wait until .*\/runner\/manifest\.json answers version 0\.2\.3 from runner\/package\.json$/m)
  const lines = text.split('\n')
  const manifest = lines.findIndex(line => /^ok {6}the site serves runner 0\.2\.3 after \d+s$/.test(line))
  const backend = lines.findIndex(line => line.startsWith('run     railway variable set'))
  assert.ok(manifest > 0 && manifest < backend, 'the manifest is checked before the backend is touched')
  assert.equal(platform.state.backend, sha)
  assert.equal(fakes.calls().filter(MUTATING).at(0).name, 'bun')
})

test('a Worker that serves an old runner manifest stops the deploy before the backend', async t => {
  const { platform, repo, fakes, deploy } = await setup(t, { tools: { staleManifest: true } })
  repo.commit({ 'runner/package.json': JSON.stringify({ version: '0.2.3' }), 'server/src/main.ts': 'export const s = 13\n' })
  const { code, text } = await deploy('--wait', '0.3')
  assert.equal(code, 1)
  assert.match(text, /^failed {2}the site serves runner 0\.2\.3: not within 0s$/m)
  assert.match(text, /^Deploy failed at the site\./m)
  assert.equal(fakes.calls().some(MUTATING), true)
  assert.equal(fakes.calls().filter(MUTATING).some(c => c.name === 'railway'), false)
  assert.equal(platform.state.backend, repo.first)
})

test('only the part with changes is deployed, and the smoke check uses the commit each part runs', async t => {
  const { platform, repo, fakes, deploy } = await setup(t)
  const sha = repo.commit({ 'server/src/main.ts': 'export const s = 3\n' })
  const { code, text } = await deploy()
  assert.equal(code, 0, text)
  assert.equal(fakes.calls().some(c => c.name === 'bun' || c.name === 'npm' || c.name === 'npx'), false)
  assert.equal(platform.state.backend, sha)
  assert.deepEqual(platform.state.site, { commit: repo.first, dirty: false })
  assert.match(text, /^All 8 checks passed\.$/m)
})

test('--site and --backend limit what is deployed', async t => {
  const { repo, fakes, deploy } = await setup(t)
  repo.commit({ 'app/src/App.jsx': 'export const a = 4\n', 'server/src/main.ts': 'export const s = 4\n' })
  const { code, text } = await deploy('--site')
  assert.equal(code, 0, text)
  assert.deepEqual(fakes.calls().filter(MUTATING).map(c => c.name), ['bun', 'bun', 'bun'])
  assert.match(text, /^Deployed site at/m)
})

test('it refuses a dirty checkout, a HEAD that is not origin/main, and red ci, and changes nothing', async t => {
  await t.test('dirty', async t => {
    const { repo, fakes, deploy } = await setup(t)
    repo.commit({ 'server/src/main.ts': 'export const s = 5\n' })
    writeFileSync(join(repo.work, 'server/extra.ts'), 'x\n')
    const { code, text } = await deploy()
    assert.equal(code, 1)
    assert.match(text, /^refuse {2}the checkout has uncommitted or untracked files$/m)
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
  })
  await t.test('behind origin/main', async t => {
    const { repo, fakes, platform } = await setup(t)
    repo.commit({ 'server/src/main.ts': 'export const s = 6\n' })
    repo.git('reset', '--quiet', '--hard', 'HEAD~1')
    const out = collect(repo.work, fakes.env)
    const code = await run(['--site-url', platform.site], out.io)
    assert.equal(code, 1)
    assert.match(out.text(), /^refuse {2}HEAD is not origin\/main/m)
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
  })
  await t.test('red ci', async t => {
    const { repo, fakes, deploy } = await setup(t, { tools: { ci: 'failure' } })
    fakes.set({ runs: { [repo.first]: 'success' } })
    repo.commit({ 'server/src/main.ts': 'export const s = 7\n' })
    const { code, text } = await deploy()
    assert.equal(code, 1)
    assert.match(text, new RegExp(`^refuse {2}ci is not green for \\w{7}: ci failure\\. Newest green is ${repo.first.slice(0, 7)}: git switch --detach ${repo.first} && node ci/ops\\.mjs deploy --commit ${repo.first}$`, 'm'))
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
  })
})

test('missing sign-in is a setup problem: exit 2, and nothing is deployed', async t => {
  const { repo, fakes, deploy } = await setup(t, { tools: { railway: false, wrangler: false, bun: false } })
  repo.commit({ 'app/src/App.jsx': 'export const a = 8\n', 'server/src/main.ts': 'export const s = 8\n' })
  const { code } = await deploy()
  assert.equal(code, 2)
  assert.deepEqual(fakes.calls().filter(MUTATING), [])
})

test('a backend release with a new migration needs a fresh backup named', async t => {
  const { platform, repo, fakes, deploy } = await setup(t)
  const sha = repo.commit({ 'server/src/modules/files/migrations/002_more.sql': 'alter table files add column n int;\n' })
  let { code, text } = await deploy()
  assert.equal(code, 1)
  assert.match(text, /^refuse {2}the backend release adds a migration: take one with node ci\/ops\.mjs backup db/m)
  ;({ code, text } = await deploy('--backup-taken', 'latest.dump'))
  assert.match(text, /^refuse {2}--backup-taken latest\.dump is not a dump name/m)
  ;({ code, text } = await deploy('--backup-taken', 'legan-20261216T220405Z.dump'))
  assert.match(text, /more than 24 hours old/)
  assert.deepEqual(fakes.calls().filter(MUTATING), [])
  ;({ code, text } = await deploy('--backup-taken', 'legan-20261218T110000Z.dump'))
  assert.equal(code, 0, text)
  assert.equal(platform.state.backend, sha)
})

test('the backend alone is refused when the runner changed and the Worker is behind', async t => {
  const { repo, fakes, deploy } = await setup(t)
  repo.commit({ 'runner/cli.mjs': 'export const r = 9\n', 'server/src/main.ts': 'export const s = 9\n' })
  const { code, text } = await deploy('--backend')
  assert.equal(code, 1)
  assert.match(text, /^refuse {2}the runner changed and the Worker does not serve origin\/main yet/m)
  assert.deepEqual(fakes.calls().filter(MUTATING), [])
})

test('a failed step stops the deploy and points at its log without printing it', async t => {
  const { repo, deploy } = await setup(t, { tools: { siteDeployFails: true } })
  repo.commit({ 'app/src/App.jsx': 'export const a = 10\n' })
  const { code, text } = await deploy()
  assert.equal(code, 1)
  assert.match(text, /^failed {2}bun run exited 1, its output is in .*site-deploy\.log$/m)
  assert.match(text, /^Deploy failed at the site\./m)
})

test('a backend that never answers the new commit fails after the wait', async t => {
  const { repo, deploy } = await setup(t, { platform: { upDelayMs: 60_000 } })
  repo.commit({ 'server/src/main.ts': 'export const s = 11\n' })
  const { code, text } = await deploy('--wait', '0.3')
  assert.equal(code, 1)
  assert.match(text, /^failed {2}the backend answers \w{7}: not within 0s$/m)
})

async function greenBehindTip(t, { green: greenState = 'success' } = {}) {
  const world = await setup(t)
  const green = world.repo.commit({ 'app/src/App.jsx': 'export const a = 30\n', 'server/src/main.ts': 'export const s = 30\n' })
  const tip = world.repo.commit({ 'server/src/main.ts': 'export const s = 31\n' })
  world.fakes.set({ ci: null, runs: { [world.repo.first]: 'success', [green]: greenState, [tip]: 'in_progress' } })
  const at = async (sha, ...args) => {
    world.repo.git('switch', '--quiet', '--detach', sha)
    const out = collect(world.repo.work, world.fakes.env)
    const code = await run(['--site-url', world.platform.site, '--poll', '0.02', '--wait', '5', '--settle-answers', '3', '--settle-gap', '0.02', ...args], out.io, { now: () => NOW, settleClock })
    return { code, text: out.text() }
  }
  return { ...world, green, tip, at }
}

test('--commit deploys a green commit behind the tip, shows the carry line, and a second run does nothing', async t => {
  const { platform, fakes, green, at } = await greenBehindTip(t)
  const { code, text } = await at(green, '--commit', green.slice(0, 10))
  assert.equal(code, 0, text)
  assert.match(text, new RegExp(`^commit {7}${green.slice(0, 7)}, ci success$`, 'm'))
  assert.match(text, /^ok {6}Carried 3 files \(12 KB\) from 0123456; 40 hashed files in this release$/m)
  assert.match(text, /^Logs are in .+\.$/m)
  assert.match(text, new RegExp(`^Deployed backend and site at ${green.slice(0, 7)}\\.$`, 'm'))
  assert.equal(platform.state.backend, green)
  assert.deepEqual(platform.state.site, { commit: green, dirty: false })
  const before = fakes.calls().length
  const again = await at(green, '--commit', green)
  assert.equal(again.code, 0)
  assert.match(again.text, new RegExp(`^Nothing to deploy: site and backend already serve ${green.slice(0, 7)}\\.$`, 'm'))
  assert.deepEqual(fakes.calls().slice(before).filter(MUTATING), [])
})

test('the tip in progress refuses in one line that names the newest green commit and its command', async t => {
  const { fakes, green, tip, at } = await greenBehindTip(t)
  const { code, text } = await at(tip)
  assert.equal(code, 1)
  assert.match(text, new RegExp(`^refuse {2}ci is not green for ${tip.slice(0, 7)}: ci in_progress\\. Newest green is ${green.slice(0, 7)}: git switch --detach ${green} && node ci/ops\\.mjs deploy --commit ${green}$`, 'm'))
  assert.deepEqual(fakes.calls().filter(MUTATING), [])
})

test('--commit refuses a red or in-progress commit, a checkout elsewhere, and a commit not on main', async t => {
  await t.test('red', async t => {
    const { fakes, green, at } = await greenBehindTip(t, { green: 'failure' })
    const { code, text } = await at(green, '--commit', green)
    assert.equal(code, 1)
    assert.match(text, new RegExp(`^refuse {2}ci is not green for ${green.slice(0, 7)}: ci failure\\.`, 'm'))
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
  })
  await t.test('in progress, with HEAD at another commit', async t => {
    const { fakes, green, tip, at } = await greenBehindTip(t, { green: 'in_progress' })
    const { code, text } = await at(tip, '--commit', green)
    assert.equal(code, 1)
    assert.match(text, /ci in_progress\./)
    assert.match(text, new RegExp(`^refuse {2}HEAD is not ${green.slice(0, 7)}: run git switch --detach ${green}$`, 'm'))
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
  })
  await t.test('not on main', async t => {
    const { repo, fakes, at } = await greenBehindTip(t)
    repo.git('switch', '--quiet', '-c', 'side')
    writeFileSync(join(repo.work, 'server/src/main.ts'), 'export const side = 1\n')
    repo.git('commit', '--quiet', '-am', 'side')
    const side = repo.git('rev-parse', 'HEAD')
    fakes.set({ runs: { [side]: 'success' } })
    let { code, text } = await at(side, '--commit', side)
    assert.equal(code, 1)
    assert.match(text, new RegExp(`^refuse {2}${side.slice(0, 7)} is not on origin/main$`, 'm'))
    ;({ code, text } = await at(side, '--commit', 'f'.repeat(40)))
    assert.equal(code, 1)
    assert.match(text, /^refuse {2}f{40} is not a commit this checkout knows: run git fetch origin$/m)
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
  })
})

test('--commit never rolls a part back: it refuses when asked for that part, and skips it otherwise', async t => {
  const { platform, fakes, green, tip, at } = await greenBehindTip(t)
  platform.state.backend = tip
  let { code, text } = await at(green, '--commit', green, '--backend')
  assert.equal(code, 1)
  assert.match(text, new RegExp(`^refuse {2}the backend already runs ${tip.slice(0, 7)}, newer than ${green.slice(0, 7)}: deploy never rolls back\\. Roll back with node ci/ops\\.mjs rollback --to ${green} --backend$`, 'm'))
  assert.deepEqual(fakes.calls().filter(MUTATING), [])
  ;({ code, text } = await at(green, '--commit', green))
  assert.equal(code, 0, text)
  assert.match(text, new RegExp(`^backend {6}${tip.slice(0, 7)}, newer than ${green.slice(0, 7)}$`, 'm'))
  assert.equal(fakes.calls().filter(MUTATING).some(c => c.name === 'railway'), false)
  assert.equal(platform.state.backend, tip)
  assert.deepEqual(platform.state.site, { commit: green, dirty: false })
})

const BACKEND_CASES = [
  ['a test file', { 'server/src/main.test.ts': 'test\n' }, false],
  ['a testing/ door', { 'server/src/modules/files/testing/door.ts': 'export {}\n' }, false],
  ['a fixture', { 'server/src/modules/files/fixtures/notes.txt': 'x\n' }, false],
  ['pack metadata', { 'server/src/modules/files/pack.yml': 'layer: server-files\n', 'server/src/modules/files/pack_todo.yml': 'x: 1\n' }, false],
  ['markdown', { 'server/AGENTS.md': 'guide\n', 'server/src/modules/files/README.md': 'notes\n' }, false],
  ['dev config and scripts', { 'server/tsconfig.json': '{}\n', 'server/scripts/test.mjs': 'export {}\n' }, false],
  ['runtime code', { 'server/src/main.ts': 'export const s = 40\n' }, true],
  ['a type-only edit, which still counts', { 'server/src/main.ts': 'export type S = string\n' }, true],
  ['package.json', { 'server/package.json': '{"version":"0.1.2"}\n' }, true],
  ['the Dockerfile', { 'server/Dockerfile': 'FROM node\n' }, true],
  ['the .dockerignore itself', { 'server/.dockerignore': '*\n!src/\n' }, true],
  ['the entrypoint', { 'server/docker-entrypoint.sh': 'exec "$@"\n' }, true],
  ['the address rules', { 'server/src/modules/identity/address.json': '{}\n' }, true],
]

for (const [name, files, runtime] of BACKEND_CASES) {
  test(`the backend is ${runtime ? '' : 'not '}deployed for ${name}`, async t => {
    const { platform, repo, fakes, deploy } = await setup(t)
    const sha = repo.commit(files)
    const { code, text } = await deploy('--dry-run')
    assert.equal(code, 0, text)
    const paths = Object.keys(files).filter(path => path.startsWith('server/'))
    const runtimeLine = text.split('\n').find(line => line.startsWith('  runtime ')) ?? ''
    const otherLine = text.split('\n').find(line => line.startsWith('  not runtime ')) ?? ''
    for (const path of paths) assert.ok((runtime ? runtimeLine : otherLine).includes(path), `${path} is judged ${runtime ? 'runtime' : 'not runtime'}:\n${text}`)
    if (runtime) assert.match(text, /^ {2}backend {2}railway up/m)
    else {
      assert.match(text, /^backend {6}\w{7}, 1 commit behind, touching server\/, nothing to deploy, no change to what the backend image runs$/m)
      assert.doesNotMatch(text, /railway up/)
    }
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
    assert.notEqual(platform.state.backend, sha)
  })
}

test('--backend still deploys the backend when only files it does not run changed', async t => {
  const { platform, repo, deploy } = await setup(t)
  const sha = repo.commit({ 'server/src/main.test.ts': 'test\n', 'server/AGENTS.md': 'guide\n' })
  const plain = await deploy()
  assert.equal(plain.code, 0, plain.text)
  assert.match(plain.text, /^Nothing to deploy: nothing the site or the backend runs changed since their live commits\. --site or --backend deploys one anyway\.$/m)
  assert.match(plain.text, /^ {2}not runtime {2}2: server\/AGENTS\.md server\/src\/main\.test\.ts$/m)
  const forced = await deploy('--backend')
  assert.equal(forced.code, 0, forced.text)
  assert.match(forced.text, /^note {4}--backend deploys the backend although nothing it runs changed$/m)
  assert.equal(platform.state.backend, sha)
})

test('a site that keeps answering the old commit now and then fails the deploy with the mixed answers, before smoke', async t => {
  const { repo, deploy } = await setup(t, { platform: { staleEvery: 2 } })
  const sha = repo.commit({ 'app/src/App.jsx': 'export const a = 50\n' })
  const { code, text } = await deploy('--wait', '0.5', '--settle-gap', '0.05')
  assert.equal(code, 1, text)
  assert.match(text, new RegExp(`^failed {2}the site did not settle on ${sha.slice(0, 7)} within 1s: longest run 1 of 3 answers$`, 'm'))
  assert.match(text, new RegExp(`^ {2}old answers {5}${repo.first.slice(0, 7)} x\\d+, \\d+ after the first new one at 0s$`, 'm'))
  assert.match(text, /^Deploy failed at the site\./m)
  assert.doesNotMatch(text, /checks (passed|failed)/)
})

test('every guarded entry point a deploy plans starts under the guard with the reason the release states, and waits for a slot', async t => {
  const { repo, deploy } = await setup(t)
  repo.commit({ 'runner/cli.mjs': 'export const r = 2\n', 'server/src/main.ts': 'export const s = 2\n' })
  const { code, text } = await deploy('--dry-run')
  assert.equal(code, 0, text)
  const root = resolve(import.meta.dirname, '../..')
  const commands = text.split('\n').filter(line => /^ {2}(site|backend|smoke)\s/.test(line)).map(line => line.trim().split(/\s+/).slice(1))
  const guarded = []
  for (const [program, ...args] of commands) {
    if (program === 'bun' || program === 'npm') {
      const walk = walkNpm(args, { cwd: root })
      assert.equal(walk.status, 0, `${program} ${args.join(' ')}\n${walk.output}`)
      for (const step of walk.guarded) {
        assert.equal(step.status, 0, `${step.label} was refused: ${step.stderr}`)
        assert.ok(step.reason?.length >= 12, `${step.label} ran with no reason of its own`)
        assert.ok(Number(step.wait) > 0, `${step.label} would refuse instead of waiting for a slot`)
      }
      assert.deepEqual(walk.granted.map(run => run.reason), walk.guarded.map(step => step.reason))
      guarded.push(...walk.guarded.map(step => step.label))
    } else if (program === 'node') {
      assert.equal(isGuarded(join(root, args[0])), false, `node ${args[0]} is guarded but the deploy gives it no reason`)
    }
  }
  assert.deepEqual(guarded, ['check-browser.mjs'])
  const rollbackBuild = walkNpm(['run', '--cwd', 'site', 'build'], { cwd: root })
  assert.equal(rollbackBuild.status, 0, rollbackBuild.output)
  assert.ok(rollbackBuild.steps.some(step => step.args?.[0] === 'scripts/build.mjs'), 'the rollback ended well without building the site')
  assert.deepEqual(rollbackBuild.guarded, [])
})
