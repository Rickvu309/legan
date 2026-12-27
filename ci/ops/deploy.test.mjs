import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { isGuarded, walkNpm } from '../../app/scripts/npm-walk.mjs'
import { run } from './deploy.mjs'
import { collect, fakeTools, listed, makeRepo, startPlatform } from './release/harness.mjs'

const MUTATING = c => (c.name === 'railway' && c.args[0] !== 'whoami' && c.args[0] !== 'deployment') || (c.name === 'bun' && c.args[0] !== '--version') || c.name === 'npm' || (c.name === 'npx' && c.args.at(-1) !== 'whoami' && !c.args.includes('auth'))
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
  const fakes = fakeTools(platform, { token: 'stand-in-token', ...tools })
  t.after(async () => { await platform.close(); repo.remove(); fakes.remove() })
  const deploy = async (...args) => {
    repo.git('pull', '--quiet', '--ff-only', 'origin', 'main')
    const out = collect(repo.work, fakes.env)
    const code = await run(['--site-url', platform.site, '--poll', '0.02', '--wait', '5', '--settle-answers', '3', '--settle-gap', '0.02', ...args], out.io, { now: () => NOW, settleClock, cloudflare: platform.cloudflare })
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
    'site bun install', 'site bun install', 'site bun install', 'site bun run', 'site wait until', 'site wait until',
    'backend railway variable', 'backend railway up', 'backend wait until',
    'smoke node ci/smoke.mjs',
  ])
  assert.match(text, /^Dry run: nothing was changed\.$/m)
  assert.deepEqual(fakes.calls().filter(MUTATING), [])
  assert.deepEqual(fakes.calls().map(c => `${c.name} ${c.args.at(-1)}`).sort(), ['bun --version', 'gh headSha,status,conclusion', 'gh status,conclusion', 'npx --json', 'npx whoami', 'railway --json', 'railway whoami'])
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
    'bun install --frozen-lockfile --cwd app', 'bun install --frozen-lockfile --cwd site', 'bun install --frozen-lockfile --cwd server', 'bun run --cwd site deploy',
  ])
  assert.match(text, new RegExp(`^ok {6}the backend answers ${sha.slice(0, 7)} after \\d+s$`, 'm'))
  assert.match(text, new RegExp(`^ok {6}the site settled on ${sha.slice(0, 7)} after \\d+s: 3 answers in a row over \\d+s, 1 of them from 1 new hashed file; first new answer after \\d+s; saw 0 old answers, 0 after the first new one, 0 missing file answers$`, 'm'))
  assert.equal(platform.state.fileRequests.length, 1)
  assert.ok([`/assets/app/App-${sha.slice(0, 8)}.js`, `/assets/app/App-${sha.slice(8, 16)}.css`].includes(platform.state.fileRequests[0]), 'the file is one only the new release has')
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
  assert.equal(fakes.calls().some(c => c.name === 'bun' || c.name === 'npm' || (c.name === 'npx' && !c.args.includes('auth'))), false)
  assert.equal(platform.state.backend, sha)
  assert.deepEqual(platform.state.site, { commit: repo.first, dirty: false })
  assert.match(text, /^All 8 checks passed\.$/m)
})

test('--site and --backend limit what is deployed', async t => {
  const { repo, fakes, deploy } = await setup(t)
  repo.commit({ 'app/src/App.jsx': 'export const a = 4\n', 'server/src/main.ts': 'export const s = 4\n' })
  const { code, text } = await deploy('--site')
  assert.equal(code, 0, text)
  assert.deepEqual(fakes.calls().filter(MUTATING).map(c => c.name), ['bun', 'bun', 'bun', 'bun'])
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
    const code = await run(['--site-url', world.platform.site, '--poll', '0.02', '--wait', '5', '--settle-answers', '3', '--settle-gap', '0.02', ...args], out.io, { now: () => NOW, settleClock, cloudflare: world.platform.cloudflare })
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

test('a stopped backend starts again at a commit asked for by name, with the backup it restored from, as the restore steps say', async t => {
  const { platform, fakes, green, at } = await greenBehindTip(t)
  Object.assign(platform.state, { site: { commit: green, dirty: false }, backend: null })
  let { code, text } = await at(green, '--commit', green)
  assert.equal(code, 1, text)
  assert.match(text, /^refuse {2}.*pass --backup-taken <the dump name it printed>$/m)
  assert.deepEqual(fakes.calls().filter(MUTATING), [])
  ;({ code, text } = await at(green, '--commit', green, '--backup-taken', 'legan-20261218T090000Z.dump'))
  assert.equal(code, 0, text)
  assert.match(text, new RegExp(`^Deployed backend at ${green.slice(0, 7)}\\.$`, 'm'))
  assert.equal(platform.state.backend, green)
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
  assert.match(text, new RegExp(`^failed {2}the site did not settle on ${sha.slice(0, 7)} within 1s: longest run 2 of 3 answers$`, 'm'))
  assert.match(text, new RegExp(`^ {2}old answers {5}${repo.first.slice(0, 7)} x\\d+, \\d+ after the first new one at 0s$`, 'm'))
  assert.match(text, /^Deploy failed at the site\./m)
  assert.doesNotMatch(text, /checks (passed|failed)/)
})

async function twoApps(t, options) {
  const world = await setup(t, options)
  const { platform, repo } = world
  const first = repo.commit(listed(platform, { open: ['task', 'factory'], before: false }))
  Object.assign(platform.state, { site: { commit: first, dirty: false }, backend: first, move: 'split', runner: '0.2.2' })
  const sha = repo.commit({ 'app/src/App.jsx': 'export const a = 60\n', 'server/src/main.ts': 'export const s = 60\n' })
  return { ...world, sha }
}

test('a whole deploy with three addresses sends under 75 requests, says how many, and counts what the carry sent', async t => {
  const { platform, deploy } = await twoApps(t)
  const { code, text } = await deploy('--settle-answers', '6')
  assert.equal(code, 0, text)
  assert.ok(platform.state.asked < 75, `${platform.state.asked} requests`)
  const [, all] = text.match(/^sent {4}(\d+) requests to public addresses: 127\.0\.0\.1:\d+ \d+, 127\.0\.0\.1:\d+ \d+, 127\.0\.0\.1:\d+ \d+$/m)
  assert.equal(Number(all), platform.state.asked + 1, 'the request the carry sent is counted too')
  assert.match(text, /^All 12 checks passed\.$/m)
  assert.match(text, /^kept {4}0 files, 0\.0 MB, in .*legan-releases for the next deploy$/m)
})

test('an address opens only after the live site answers there and the backend knows it, and until it opens it is only noted', async t => {
  const { platform, repo, deploy } = await setup(t)
  const { host } = new URL(platform.room)
  const two = { open: ['task', 'factory'] }
  const before = repo.commit(listed(platform, two))
  Object.assign(platform.state, { site: { commit: before, dirty: false }, backend: before, move: 'split', runner: '0.2.2' })
  const early = repo.commit(listed(platform))
  const tooEarly = await deploy('--dry-run')
  assert.equal(tooEarly.code, 1, tooEarly.text)
  assert.match(tooEarly.text, new RegExp(`^refuse .*${early.slice(0, 7)} opens ${host}, the address of Room, and the live site ${before.slice(0, 7)} does not answer there yet: .*Deploy a commit first whose list has it as not open$`, 'm'))
  const ready = repo.commit(listed(platform, { ...two, ready: ['room'] }))
  const making = await deploy('--dry-run')
  assert.equal(making.code, 0, making.text)
  assert.match(making.text, new RegExp(`for ${platform.room}/version\\.json, ${platform.room}/, for at most .*nobody is sent there yet, so the deploy goes on without it$`, 'm'))
  assert.match(making.text, new RegExp(`^ {2}smoke .* --ready room=${platform.room} `, 'm'))
  Object.assign(platform.state, { site: { commit: ready, dirty: false }, ready: ['room'] })
  repo.commit(listed(platform))
  const forgotten = await deploy('--site', '--dry-run')
  assert.match(forgotten.text, new RegExp(`^refuse .*opens ${host}.*the live backend ${before.slice(0, 7)} does not know that address: .*Deploy the backend first: node ci/ops\\.mjs deploy --backend$`, 'm'))
  platform.state.backend = ready
  const opening = await deploy('--site', '--dry-run')
  assert.equal(opening.code, 0, opening.text)
  platform.state.roomUp = false
  assert.match((await deploy('--site', '--dry-run')).text, new RegExp(`^refuse .*opens ${host}.*does not answer as it should yet: .*Wait until node ci/ops\\.mjs status calls it right`, 'm'))
})

test('LEGAN_RELEASES moves the folder with the kept files, and the help names it', async t => {
  const { platform, repo, fakes, deploy } = await setup(t)
  repo.commit({ 'app/src/App.jsx': 'export const a = 66\n' })
  platform.state.used = 99_500
  fakes.env.LEGAN_RELEASES = join(fakes.env.HOME, 'big-disk')
  const { code, text } = await deploy('--past-budget')
  assert.equal(code, 0, text)
  assert.match(text, /^kept {4}.* in .*big-disk for the next deploy$/m)
  assert.ok(existsSync(join(fakes.env.HOME, 'big-disk/past-budget.jsonl')))
  assert.equal(existsSync(join(fakes.env.HOME, 'legan-releases')), false)
  assert.match((await deploy('--nonsense')).text, /^LEGAN_RELEASES names the folder/m)
})

test('the daily limit stops a deploy at once, wherever it is reached, in one line and with nothing asked again', async t => {
  for (const [name, limitAfter, at] of [
    ['before anything changed', 0, null], ['while the backend is checked', 10, 'backend'], ['while the site settles', 25, 'site'], ['in the smoke check', 50, null],
  ]) await t.test(name, async t => {
    const { platform, fakes, deploy } = await twoApps(t)
    platform.state.limitAfter = limitAfter
    const { code, text } = await deploy('--settle-answers', '6')
    assert.equal(code, 1, text)
    assert.equal(text.match(/Error 1027/g).length, 1, text)
    assert.match(text, /^stopped 127\.0\.0\.1:\d+ answered 429 with Cloudflare's Error 1027: the daily limit of 100,000 requests is used up\. Nothing is asked again\. It starts over at 00:00 UTC/m)
    if (at) assert.match(text, new RegExp(`The deploy stopped at the ${at}`))
    if (!limitAfter) assert.deepEqual(fakes.calls().filter(MUTATING), [])
    assert.ok(platform.state.asked - limitAfter <= 24, `${platform.state.asked - limitAfter} answers were refused: only those already under way`)
  })
})

test('a carry that stops fails the deploy before the upload and says why, and the daily limit there ends it without another request', async t => {
  await t.test('an answer 503', async t => {
    const { platform, repo, deploy } = await setup(t, { tools: { carryStops: '503' } })
    repo.commit({ 'app/src/App.jsx': 'export const a = 61\n' })
    const { code, text } = await deploy()
    assert.equal(code, 1)
    assert.match(text, /^failed {2}Not carried from .*: \/version\.json answered 503\. Nothing was uploaded$/m)
    assert.equal(platform.state.site.commit, repo.first)
  })
  await t.test('the daily limit', async t => {
    const { platform, repo, deploy } = await setup(t, { tools: { carryStops: "429, Cloudflare's Error 1027: the daily limit is used up" } })
    repo.commit({ 'app/src/App.jsx': 'export const a = 62\n' })
    const { code, text } = await deploy()
    assert.equal(code, 1)
    assert.match(text, /^stopped .*Error 1027.*The deploy stopped at the site/m)
    assert.equal(platform.state.asked, 2, 'the look before the deploy, and nothing after the carry stopped')
  })
})

test("a deploy refuses when the day's count leaves too little for it and its way back, and prints no token", async t => {
  const { platform, repo, fakes, deploy } = await setup(t)
  const sha = repo.commit({ 'app/src/App.jsx': 'export const a = 63\n' })
  platform.state.used = 99_500
  const log = join(fakes.env.HOME, 'legan-releases/past-budget.jsonl')
  const refused = await deploy()
  assert.equal(refused.code, 1)
  assert.match(refused.text, /^requests {5}99,500 of 100,000 used today, 200 of them by other projects; a deploy with its way back can need 1,000$/m)
  assert.match(refused.text, /^refuse {2}Cloudflare counts 99,500 requests today, 200 of them by other projects of the account, and a deploy with its way back can need 1,000: together more than the 100,000 a day\..* pass --past-budget, which is logged$/m)
  assert.deepEqual(fakes.calls().filter(MUTATING), [])
  assert.deepEqual(platform.state.counted, [{ account: 'one', day: '2026-12-18' }])
  assert.equal((await deploy('--dry-run', '--past-budget')).code, 0)
  assert.equal(existsSync(log), false, 'a dry run spends nothing and logs nothing')
  const anyway = await deploy('--past-budget')
  assert.equal(anyway.code, 0, anyway.text)
  assert.equal(platform.state.site.commit, sha)
  assert.match(anyway.text, /^note {4}this goes on past the day's budget because of --past-budget, logged in /m)
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)), [{ at: '2026-12-18T12:00:00.000Z', commit: sha, used: 99_500, others: 200, need: 1000 }])
  for (const { text } of [refused, anyway]) assert.doesNotMatch(text, /stand-in-token/)
})

test("a deploy goes on when the day's count leaves exactly what it can need", async t => {
  const { platform, repo, deploy } = await setup(t)
  repo.commit({ 'app/src/App.jsx': 'export const a = 65\n' })
  platform.state.used = 99_000
  assert.equal((await deploy('--dry-run')).code, 0)
  platform.state.used = 99_001
  assert.equal((await deploy('--dry-run')).code, 1)
})

test('a count that cannot be read is said and does not stop a deploy', async t => {
  const { platform, repo, deploy } = await setup(t)
  repo.commit({ 'app/src/App.jsx': 'export const a = 64\n' })
  platform.state.used = null
  const { code, text } = await deploy('--dry-run')
  assert.equal(code, 0, text)
  assert.match(text, /^requests {5}the day's count is unknown, so this goes on without it: Cloudflare's analytics did not answer$/m)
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

test('the site deploy installs app, site and server before the upload, and a failed server install stops before it', async t => {
  const { repo, fakes, deploy } = await setup(t, { tools: { serverInstallFails: true } })
  repo.commit({ 'app/src/App.jsx': 'export const a = 40\n' })
  const { code, text } = await deploy()
  assert.equal(code, 1, text)
  const bun = fakes.calls().filter(c => c.name === 'bun' && c.args[0] !== '--version')
  assert.deepEqual(bun.map(c => c.args.join(' ')), [
    'install --frozen-lockfile --cwd app',
    'install --frozen-lockfile --cwd site',
    'install --frozen-lockfile --cwd server',
  ])
  assert.match(text, /^failed {2}bun install exited 1, its output is in .*server-install\.log$/m)
  assert.match(text, /^Deploy failed at the site\./m)
})

test('the folders ci installs for the site job are the ones the deploy installs for the site', () => {
  const root = resolve(import.meta.dirname, '../..')
  const deployMjs = readFileSync(join(root, 'ci/ops/deploy.mjs'), 'utf8')
  const siteBlock = deployMjs.slice(deployMjs.indexOf('site: async () =>'))
  const deployFolders = [...siteBlock.matchAll(/step\('[\w-]+-install', 'bun', \['install'[^\]]*'--cwd', '(\w+)'/g)].map(m => m[1])

  const action = readFileSync(join(root, '.github/actions/setup-app/action.yml'), 'utf8')
  const setupFolders = scope => action.split(/\n {4}- /).flatMap(stepText => {
    const cwd = stepText.match(/bun install --frozen-lockfile --cwd (\w+)/)
    if (!cwd) return []
    const guard = stepText.match(/\bif:\s*(.+)/)
    if (!guard) return [cwd[1]]
    return [...guard[1].matchAll(/'([\w-]+)'/g)].map(m => m[1]).includes(scope) ? [cwd[1]] : []
  })

  const ciYml = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')
  const rest = ciYml.slice(ciYml.indexOf('\n  site:\n') + 1)
  const next = rest.search(/\n {2}[\w-]+:\n/)
  const siteJob = next === -1 ? rest : rest.slice(0, next)
  const scope = siteJob.match(/cache-scope:\s*([\w-]+)/)[1]
  const explicit = [...siteJob.matchAll(/bun install --frozen-lockfile --cwd (\w+)/g)].map(m => m[1])
  const ciFolders = [...setupFolders(scope), ...explicit]

  assert.deepEqual([...new Set(deployFolders)].sort(), ciFolders.sort())
})
