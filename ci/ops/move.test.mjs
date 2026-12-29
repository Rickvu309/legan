import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { run as deployRun } from './deploy.mjs'
import { run } from './move.mjs'
import { smoke } from '../smoke.mjs'
import { MOVED, collect, fakeTools, listed, makeRepo, startPlatform, wranglerAt } from './release/harness.mjs'
import { run as rollbackRun } from './rollback.mjs'
import { run as statusRun } from './status.mjs'

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0)
const BACKEND_TIME = Date.UTC(2026, 11, 23, 11, 59, 7)
const DAY = 86_400_000
const FAST = ['--wait', '60', '--settle-answers', '3', '--settle-gap', '0.02']
const LONG_LOOK = { samples: 4, gapMs: 1 }
const settleClock = () => {
  let at = 0
  return { now: () => at, pause: async () => { at += 1000 } }
}
const CHANGES = c => (c.name === 'npx' && c.args.at(-1) !== 'whoami' && !c.args.includes('auth') && !c.args.includes('list')) || (c.name === 'bun' && c.args[0] !== '--version') || (c.name === 'railway' && ['up', 'variable'].includes(c.args[0])) || (c.name === 'railway' && c.args[0] === 'api' && c.args[1].includes('deploymentRollback'))

async function setup(t, { tools = {}, platform: options = {}, live = true } = {}) {
  const platform = await startPlatform(options)
  const repo = makeRepo({ backendOrigin: platform.backend })
  const before = repo.first
  const moved = repo.commit(MOVED(platform), 'two addresses')
  const at = live ? moved : before
  platform.seed(live ? [before, moved] : [before])
  platform.state.site = { commit: at, dirty: false }
  platform.state.date = BACKEND_TIME
  platform.state.siteHistory = live ? [{ commit: before, replaced: '2026-12-22T09:00:00.000Z' }] : []
  const fakes = fakeTools(platform, tools)
  t.after(async () => { await platform.close(); repo.remove(); fakes.remove() })
  const call = async (command, ...args) => {
    const out = collect(repo.work, fakes.env)
    const code = await command(['--site-url', platform.site, ...args], out.io, { now: () => NOW, settleClock, longLook: LONG_LOOK, settleGapMs: 1 })
    return { code, text: out.text() }
  }
  const changes = () => fakes.calls().filter(CHANGES).map(c => [c.name, ...c.args].join(' '))
  return { platform, repo, fakes, before, moved, call, changes, move: (...args) => call(run, ...(args.length ? FAST : []), ...args), host: new URL(platform.task).host }
}

describe('ops move', { concurrency: 4 }, () => {
  test('on sets the secret on the Worker, waits until every answer agrees, checks both addresses and says how long it took; off goes back', async t => {
    const { platform, move, changes, host } = await setup(t)
    const on = await move('on')
    assert.equal(on.code, 0, on.text)
    assert.deepEqual(changes(), ['npx --yes wrangler@4.173.1 secret put TASK_MOVE'])
    assert.equal(platform.state.move, 'on')
    assert.match(on.text, /^ok {6}every answer from 127\.0\.0\.1:\d+ says on, 3 looks in a row, \d+s after the change; the first after \d+s; other states: (never|changing|back) x\d+/m)
    assert.match(on.text, /^The move is on\. It took \d+s\.$/m)
    const state = await move()
    assert.equal(state.code, 0, state.text)
    assert.match(state.text, /^the move is on$/m)
    assert.match(state.text, new RegExp(`^pass  Task {14}${host} opens, serves \\w{7}, saves, and never redirects /api$`, 'm'))
    const off = await move('off')
    assert.equal(off.code, 0, off.text)
    assert.equal(platform.state.move, 'back')
    assert.match((await move()).text, /^the move is off again \(back\): it was on before$/m)
    assert.match(off.text, /^The move is off\. It took \d+s\.$/m)
  })

  test('unless told otherwise, move waits for 24 looks that agree, 5 seconds apart, about two minutes', async t => {
    const { call } = await setup(t)
    const { code, text } = await call(run, 'on', '--dry-run')
    assert.equal(code, 0, text)
    assert.match(text, /Then wait for 24 answers in a row 5s apart and run the smoke check\.$/m)
  })

  test('an address that takes a change from elsewhere is named, although the others refuse it', async t => {
    const { platform, move } = await setup(t)
    platform.state.move = 'on'
    platform.state.careless = 'task'
    const { code, text } = await move()
    assert.equal(code, 1, text)
    assert.match(text, /^fail {2}Task .*whether it can save is unknown: a change from .* got 404, one from elsewhere 404/m)
  })

  test('a mixed state is called changing, never on or off', async t => {
    const { platform, move, call } = await setup(t)
    platform.state.mixed = true
    const { code, text } = await move()
    assert.equal(code, 1)
    assert.match(text, /^the move is changing: the answers disagree \(.+\)$/m)
    assert.doesNotMatch(text, /^the move (is (on|off)|was)/m)
    const status = await call(statusRun)
    assert.equal(status.code, 1)
    assert.match(status.text, /^move {9}the move is changing/m)
  })

  test('on refuses while the new address does not answer, cannot save, redirects the api, or the live site is too old', async t => {
    const { platform, move, changes, before } = await setup(t)
    platform.state.taskUp = false
    assert.match((await move('on')).text, /^refuse {2}Task: .*no answer/m)
    platform.state.taskUp = true
    platform.state.accepts = [platform.site]
    const refused = await move('on')
    assert.equal(refused.code, 1)
    assert.match(refused.text, new RegExp(`^refuse {2}Task: .*nobody can save there\\. Deploy a backend whose product list has ${platform.task}, or set TASK_ORIGIN=${platform.task} on one older than the list$`, 'm'))
    platform.state.accepts = null
    platform.state.redirects = ['/api']
    assert.match((await move('on')).text, /^refuse {2}site redirects: .*\/api answered 302/m)
    platform.state.redirects = []
    platform.state.site = { commit: before, dirty: false }
    assert.match((await move('on')).text, /^refuse {2}the live site \w{7} has no address for an app: deploy the site first$/m)
    assert.deepEqual(changes(), [])
  })

  test('on refuses a live Worker that does not know TASK_MOVE', async t => {
    const { platform, repo, move, changes } = await setup(t)
    platform.state.site = { commit: repo.commit({ 'site/worker/addresses.js': 'export {}\n' }), dirty: false }
    assert.match((await move('on')).text, /^refuse {2}the Worker at the live commit \w{7} does not know TASK_MOVE: deploy the site first$/m)
    assert.deepEqual(changes(), [])
  })

  test('split follows on, says so, and on goes back from it even when the smoke check fails', async t => {
    const { platform, repo, move, changes } = await setup(t)
    for (const state of ['never', 'back']) {
      platform.state.move = state
      assert.match((await move('split')).text, /^refuse {2}the split comes after the move, and the move .*: run node ci\/ops\.mjs move on first$/m)
    }
    platform.state.move = 'on'
    const live = platform.state.site
    platform.state.site = { commit: repo.commit({ 'site/worker/addresses.js': 'export const on = env => env.TASK_MOVE\n' }), dirty: false }
    assert.match((await move('split')).text, /^refuse {2}the Worker at the live commit \w{7} does not know the split: deploy the site first$/m)
    assert.deepEqual(changes(), [])
    platform.state.site = live
    platform.state.accepts = [platform.site, platform.task]
    assert.match((await move('split')).text, new RegExp(`^refuse {2}Factory: .*nobody can save there\\. Deploy a backend .*, or set FACTORY_ORIGIN=${platform.factory} on one older than the list$`, 'm'))
    platform.state.accepts = null
    platform.state.factoryUp = false
    assert.match((await move('split')).text, /^refuse {2}Factory: .*no answer/m)
    platform.state.factoryUp = true
    assert.deepEqual(changes(), [])
    const split = await move('split')
    assert.equal(split.code, 0, split.text)
    assert.equal(platform.state.move, 'split')
    assert.match(split.text, /^The move is split\. It took \d+s\.$/m)
    assert.deepEqual(changes(), ['npx --yes wrangler@4.173.1 secret put SPLIT_SINCE', 'npx --yes wrangler@4.173.1 secret put TASK_MOVE'])
    assert.equal(platform.state.secrets.SPLIT_SINCE, String(BACKEND_TIME))
    const shown = await move()
    assert.equal(shown.code, 0, shown.text)
    assert.match(shown.text, /^the split is on: each app has its own address, and legan\.app offers them all$/m)
    platform.state.factoryUp = false
    platform.state.taskUp = false
    const back = await move('on')
    assert.equal(platform.state.move, 'on')
    assert.doesNotMatch(back.text, /^refuse/m)
    assert.match(back.text, /^The move is on after \d+s, but the smoke check failed\./m)
  })

  test('the split starts at the time of the backend, whatever this computer says, and doing it again keeps that time until the move is on in between', async t => {
    const { platform, move } = await setup(t)
    platform.state.move = 'on'
    const first = await move('split')
    assert.equal(first.code, 0, first.text)
    assert.match(first.text, /^Plan: first SPLIT_SINCE=\d+, 2026-12-23T11:59:07\.000Z by the backend's clock\. .* so everyone signs in once more\.$/m)
    platform.state.date = BACKEND_TIME + 60_000
    const again = await move('split')
    assert.equal(again.code, 0, again.text)
    assert.match(again.text, /^note {4}the split is already on, so it keeps its time/m)
    assert.equal(platform.state.secrets.SPLIT_SINCE, String(BACKEND_TIME))
    await move('on')
    assert.equal(platform.state.secrets.SPLIT_SINCE, String(BACKEND_TIME))
    await move('split')
    assert.equal(platform.state.secrets.SPLIT_SINCE, String(BACKEND_TIME + 60_000))
    platform.state.mixed = true
    const unsettled = await move('split')
    assert.equal(unsettled.code, 1)
    assert.match(unsettled.text, /^refuse {2}the move is changing: .* Wait until node ci\/ops\.mjs move names one state/m)
    platform.state.mixed = false
    delete platform.state.secrets.SPLIT_SINCE
    await move('split')
    assert.equal(platform.state.secrets.SPLIT_SINCE, String(BACKEND_TIME + 60_000), 'a split without a time gets one')
  })

  test('the time of the split is the one the backend answers with, also when this computer is a day ahead or a day behind', async t => {
    const { platform, move } = await setup(t)
    for (const apart of [-DAY, DAY]) {
      platform.state.move = 'on'
      platform.state.date = Math.floor((Date.now() + apart) / 1000) * 1000
      const { code, text } = await move('split')
      assert.equal(code, 0, text)
      assert.equal(platform.state.secrets.SPLIT_SINCE, String(platform.state.date))
    }
  })

  test('when only the time of the split could be stored, it says that nothing started and can be run again', async t => {
    const { platform, move, changes } = await setup(t, { tools: { secretFailsFor: 'TASK_MOVE' } })
    platform.state.move = 'on'
    const { code, text } = await move('split')
    assert.equal(code, 1)
    assert.deepEqual(changes(), ['npx --yes wrangler@4.173.1 secret put SPLIT_SINCE', 'npx --yes wrangler@4.173.1 secret put TASK_MOVE'])
    assert.match(text, /^The split did not start: only its time was stored, which does nothing by itself\. Nobody has to sign in again\. Run node ci\/ops\.mjs move split again; it stores a new time$/m)
    assert.equal(platform.state.move, 'on')
    assert.equal(platform.state.secrets.SPLIT_SINCE, String(BACKEND_TIME))
  })

  test('split is refused while the live backend or Worker does not know who counts, or the backend does not say its time', async t => {
    const { platform, repo, move, changes } = await setup(t)
    platform.state.move = 'on'
    const live = { ...platform.state.site }
    const backend = platform.state.backend
    const older = repo.commit({ 'server/src/modules/identity/signInRule.ts': 'export {}\n' })
    platform.state.backend = older
    assert.match((await move('split')).text, /^refuse {2}the backend at \w{7} does not know that only a sign-in at .* counts in the split: deploy the backend first$/m)
    platform.state.backend = backend
    platform.state.site = { commit: repo.commit({ 'site/worker/addresses.js': "export const split = env => env.TASK_MOVE && env.FACTORY_ORIGIN\n" }), dirty: false }
    assert.match((await move('split')).text, /^refuse {2}the Worker at the live commit \w{7} does not tell the server when the split began, .*: deploy the site first$/m)
    platform.state.site = live
    platform.state.date = null
    assert.match((await move('split')).text, /^refuse {2}the backend did not say what time it is/m)
    assert.deepEqual(changes(), [])
  })

  test('off goes through when the new address and saving are broken, and is refused only without a Wrangler sign-in', async t => {
    const { platform, fakes, move, changes } = await setup(t, { tools: { wrangler: false } })
    Object.assign(platform.state, { move: 'on', taskUp: false, accepts: [platform.site] })
    const signedOut = await move('off')
    assert.equal(signedOut.code, 2)
    assert.match(signedOut.text, /^refuse {2}wrangler is not signed in/m)
    assert.deepEqual(changes(), [])
    fakes.set({ wrangler: true })
    const { code, text } = await move('off')
    assert.equal(code, 1)
    assert.match(text, /^The move is off after \d+s, but the smoke check failed\.$/m)
    assert.equal(platform.state.move, 'back')
  })

  test('a change that never settles fails and says how to go back, and a dry run changes nothing', async t => {
    const { move, changes } = await setup(t, { platform: { mixedAnswers: Infinity } })
    const dry = await move('on', '--dry-run')
    assert.equal(dry.code, 0, dry.text)
    assert.deepEqual(changes(), [])
    const { code, text } = await move('on', '--wait', '0.3')
    assert.equal(code, 1)
    assert.match(text, /^failed .*did not agree on "on" within 0s/m)
    assert.match(text, /Go back with node ci\/ops\.mjs move off$/m)
  })
})

describe('releases with two addresses', { concurrency: 4 }, () => {
  const DEPLOY = ['--poll', '0.02', ...FAST]
  const ROLLBACK = ['--poll', '0.02', '--wait', '60']

  test('the first deploy waits for the new address with a limit, then goes on without it', async t => {
    const { platform, call, host } = await setup(t, { live: false })
    platform.state.taskUp = false
    const { code, text } = await call(deployRun, ...DEPLOY)
    assert.equal(code, 0, text)
    assert.match(text, new RegExp(`^note {4}${host} did not settle on \\w{7} within 60s`, 'm'))
    assert.match(text, /^note {4}smoke Task: .*Nobody is sent to .* before the move$/m)
    assert.match(text, /^Deployed backend and site at/m)
  })

  test('a deploy settles both addresses, and an old commit or a dead page at the new one is named', async t => {
    const { platform, repo, call, host } = await setup(t)
    for (const [i, state] of ['split', 'on'].entries()) {
      platform.state.move = state
      repo.commit({ 'app/src/App.jsx': `export const b = ${i}\n` })
      const { code, text } = await call(deployRun, ...DEPLOY)
      assert.equal(code, 0, text)
    }
    repo.commit({ 'app/src/App.jsx': 'export const a = 2\n' })
    const good = await call(deployRun, ...DEPLOY)
    assert.equal(good.code, 0, good.text)
    assert.match(good.text, new RegExp(`^ok {6}${host} settled on \\w{7}`, 'm'))
    repo.commit({ 'app/src/App.jsx': 'export const a = 3\n' })
    platform.state.taskUp = false
    const bad = await call(deployRun, ...DEPLOY)
    assert.equal(bad.code, 1)
    assert.match(bad.text, new RegExp(`^failed {2}${host} did not settle`, 'm'))
    assert.match(bad.text, /^Next, unless you can fix the cause at once: node ci\/ops\.mjs rollback --previous --site$/m)
    const status = await call(statusRun)
    assert.match(status.text, /^Factory {6}127\.0\.0\.1:\d+ goes to .*, serves \w{7}, saves, and never redirects \/api\. Nobody is sent to .* before the split$/m)
    assert.equal(status.code, 1)
    assert.match(status.text, new RegExp(`^Task {9}${host} is wrong: / answered no answer`, 'm'))
  })

  test('a backend that refuses every save from the real site fails the deploy before the site goes out, and names the rollback', async t => {
    const { platform, repo, call, changes } = await setup(t)
    repo.commit({ 'server/src/main.ts': 'export const s = 2\n', 'app/src/App.jsx': 'export const a = 2\n' })
    platform.state.accepts = []
    const { code, text } = await call(deployRun, ...DEPLOY)
    assert.equal(code, 1)
    assert.match(text, /^failed {2}the backend refuses every change from 127\.0\.0\.1:\d+, so nobody can save there$/m)
    assert.match(text, /^Next, unless you can fix the cause at once: node ci\/ops\.mjs rollback --previous --backend$/m)
    assert.equal(changes().some(line => line.startsWith('bun')), false)
  })

  test('a site rollback that would remove the new address is refused while the move is on, needs a flag once it was on, and is only noted before the move', async t => {
    const { platform, call, changes, before } = await setup(t)
    platform.state.move = 'on'
    const { code, text } = await call(rollbackRun, '--to', before, ...ROLLBACK)
    assert.equal(code, 1)
    assert.match(text, /^refuse {2}the product list and site\/wrangler\.jsonc at \w{7} lack 127\.0\.0\.1:\d+, .*Run node ci\/ops\.mjs move off first, then this again$/m)
    assert.match(text, /^refuse {2}the backend at \w{7} does not know TASK_ORIGIN, .*\. Pass --lose-new-address if you accept that$/m)
    assert.deepEqual(changes(), [])
    platform.state.move = 'back'
    const back = await call(rollbackRun, '--to', before, ...ROLLBACK)
    assert.equal(back.code, 1)
    assert.match(back.text, /^refuse {2}the product list and site\/wrangler\.jsonc at .*unsent text people have there\. Pass --lose-new-address/m)
    assert.equal((await call(rollbackRun, '--to', before, '--lose-new-address', '--dry-run', ...ROLLBACK)).code, 0)
    platform.state.move = 'never'
    const off = await call(rollbackRun, '--to', before, ...ROLLBACK)
    assert.equal(off.code, 0, off.text)
    assert.match(off.text, /^note {4}the product list and site\/wrangler\.jsonc at \w{7} lack/m)
  })

  test('a site rollback to a Worker that does not know the split is refused until the move is on again, and one that knows it goes through', async t => {
    const { platform, repo, call } = await setup(t)
    const old = repo.commit({ 'site/worker/addresses.js': 'export const on = env => env.TASK_MOVE\n' })
    const knows = repo.commit({ 'site/worker/addresses.js': 'export const split = env => env.FACTORY_ORIGIN\n' })
    const reads = repo.commit({ 'site/worker/addresses.js': "import { PRODUCTS } from '../products.js'\n" })
    const live = repo.commit({ 'app/src/App.jsx': 'export const a = 2\n' })
    platform.state.site = { commit: live, dirty: false }
    const refusal = /^refuse {2}the Worker at \w{7} does not know the split, .*Run node ci\/ops\.mjs move on first, then this again$/m
    for (const [state, to, refused] of [['split', old, true], ['split', knows, false], ['split', reads, false], ['on', old, false], ['back', old, false]]) {
      platform.state.move = state
      const { code, text } = await call(rollbackRun, '--to', to, '--site', '--dry-run', ...ROLLBACK)
      assert.equal(code, refused ? 1 : 0, text)
      assert.equal(refusal.test(text), refused, text)
    }
  })

  test('a site rollback that would remove the Factory’s address is refused while Factory is served there, and only noted otherwise', async t => {
    const { platform, repo, call } = await setup(t)
    const old = repo.commit({ 'site/wrangler.jsonc': wranglerAt({ backend: platform.backend, task: platform.task }) })
    repo.commit(MOVED(platform))
    platform.state.site = { commit: repo.commit({ 'app/src/App.jsx': 'export const a = 2\n' }), dirty: false }
    platform.state.move = 'split'
    const refused = await call(rollbackRun, '--to', old, '--site', '--dry-run', ...ROLLBACK)
    assert.equal(refused.code, 1)
    assert.match(refused.text, /^refuse {2}the product list and site\/wrangler\.jsonc at \w{7} lack 127\.0\.0\.1:\d+, .*while Factory is served there\. Run node ci\/ops\.mjs move on first, then this again$/m)
    platform.state.move = 'on'
    const noted = await call(rollbackRun, '--to', old, '--site', '--dry-run', ...ROLLBACK)
    assert.equal(noted.code, 0, noted.text)
    assert.match(noted.text, /^note {4}the product list and site\/wrangler\.jsonc at \w{7} lack .*Nobody is sent there now/m)
  })

  test('a backend rollback in the split keeps both address variables, and one that does not know the third is refused', async t => {
    const { platform, repo, moved, call, changes } = await setup(t)
    const bad = repo.commit({ 'server/src/main.ts': 'export const s = 9\n' })
    platform.seed([moved, bad])
    Object.assign(platform.state, { move: 'split', accepts: [platform.site] })
    const done = await call(rollbackRun, '--to', moved, '--backend', ...ROLLBACK)
    assert.equal(done.code, 0, done.text)
    for (const variable of [`TASK_ORIGIN=${platform.task}`, `FACTORY_ORIGIN=${platform.factory}`]) assert.ok(changes().some(line => line.startsWith(`railway variable set ${variable} `)), variable)
    const old = repo.commit({ 'server/src/platform/config.ts': 'export const names = ["TASK_ORIGIN"]\n' })
    const newer = repo.commit({ 'server/src/platform/config.ts': 'export const names = ["TASK_ORIGIN", "FACTORY_ORIGIN"]\n' })
    platform.seed([old, newer])
    assert.match((await call(rollbackRun, '--to', old, '--backend', '--dry-run', ...ROLLBACK)).text, /^refuse {2}the backend at \w{7} does not know FACTORY_ORIGIN, .*move on first/m)
  })

  test('the split is refused until the backend and the Worker both know whose browser it is, and neither is rolled back past that while it is on', async t => {
    const { platform, repo, move, call, changes } = await setup(t)
    platform.state.move = 'on'
    const live = platform.state.backend
    const before = repo.commit({ 'server/src/modules/identity/signInRule.ts': "export const HEADER = 'x-legan-sign-in'\n", 'site/worker/index.js': 'export const none = 0\n' })
    platform.state.backend = before
    assert.match((await move('split')).text, /^refuse {2}the backend at \w{7} does not know whose browser it is in the split, .*: deploy the backend first$/m)
    platform.state.backend = live
    const site = platform.state.site
    platform.state.site = { commit: before, dirty: false }
    assert.match((await move('split')).text, /^refuse {2}the Worker at the live commit \w{7} does not pass on at a logout whose browser it is: deploy the site first$/m)
    platform.state.site = site
    assert.deepEqual(changes(), [])
    const newer = repo.commit(MOVED(platform))
    platform.state.site = { commit: newer, dirty: false }
    platform.seed([before, newer])
    for (const part of ['backend', 'site']) {
      const back = () => call(rollbackRun, '--to', before, `--${part}`, '--dry-run', ...ROLLBACK)
      const refusal = new RegExp(`^refuse {2}the ${part} at \\w{7} does not know whose browser it is in the split, .*Run node ci/ops\\.mjs move on first, then this again$`, 'm')
      platform.state.move = 'split'
      const refused = await back()
      assert.equal(refused.code, 1, refused.text)
      assert.match(refused.text, refusal)
      platform.state.move = 'on'
      assert.doesNotMatch((await back()).text, refusal)
    }
  })

  test('with the product list, a rollback is refused for each open address the older commit lacks, in the site and in the backend, and names each one', async t => {
    const { platform, repo, call, changes } = await setup(t)
    const host = place => new URL(platform[place]).host
    const olds = {
      room: repo.commit(listed(platform, { open: ['task', 'factory'] })),
      factory: repo.commit(listed(platform, { open: ['task', 'room'] })),
      before: repo.commit(listed(platform, { before: false })),
      'factory and room': repo.commit(MOVED(platform)),
    }
    const all = repo.commit(listed(platform))
    const newest = repo.commit({ 'app/src/App.jsx': 'export const a = 2\n', 'server/src/main.ts': 'export const s = 2\n' })
    platform.state.site = { commit: newest, dirty: false }
    const back = async (to, part) => {
      platform.seed([to, newest])
      return call(rollbackRun, '--to', to, `--${part}`, '--dry-run', ...ROLLBACK)
    }
    platform.state.move = 'split'
    for (const part of ['site', 'backend']) {
      const refusedAt = text => text.split('\n').filter(line => line.startsWith('refuse') && / (lack|does not know) /.test(line))
      for (const missing of ['room', 'factory', 'before']) {
        const { code, text } = await back(olds[missing], part)
        assert.equal(code, 1, text)
        assert.equal(refusedAt(text).length, 1, text)
        assert.ok(refusedAt(text)[0].includes(host(missing)), text)
      }
      const older = await back(olds['factory and room'], part)
      const lines = refusedAt(older.text)
      assert.deepEqual(['room', 'before'].map(place => lines.filter(line => line.includes(host(place))).length), [1, 1], older.text)
      const fine = await back(all, part)
      assert.equal(fine.code, 0, fine.text)
      assert.deepEqual(refusedAt(fine.text), [])
    }
    platform.state.move = 'on'
    for (const part of ['site', 'backend']) {
      const noted = await back(olds.room, part)
      assert.equal(noted.code, 0, noted.text)
      assert.match(noted.text, new RegExp(`^note .*${host('room')}.*Nobody is sent there`, 'm'))
    }
    assert.deepEqual(changes(), [])
  })

  test('while the split is on and the pages are broken, a rollback past the address of another product goes through with the flag, and a split that can be read still refuses it', async t => {
    const { platform, repo, call, changes } = await setup(t)
    const old = repo.commit(listed(platform, { open: ['task', 'factory'] }))
    const opens = repo.commit(listed(platform))
    const room = new URL(platform.room).host
    platform.seed([old, opens])
    Object.assign(platform.state, { site: { commit: opens, dirty: false }, move: 'split' })
    for (const part of ['site', 'backend']) {
      const back = (...flags) => call(rollbackRun, '--to', old, `--${part}`, '--dry-run', ...ROLLBACK, ...flags)
      platform.state.broken = null
      for (const flags of [[], ['--lose-new-address']]) {
        const read = await back(...flags)
        assert.equal(read.code, 1, read.text)
        assert.match(read.text, new RegExp(`^refuse .*${room}.*Run node ci/ops\\.mjs move on first, then this again$`, 'm'))
      }
      platform.state.broken = opens
      const refused = await back()
      assert.equal(refused.code, 1, refused.text)
      assert.match(refused.text, new RegExp(`^refuse .*${room}.*, with any sign-ins and unsent text people have there\\. .*Pass --lose-new-address if you accept that$`, 'm'))
      const taken = await back('--lose-new-address')
      assert.equal(taken.code, 0, taken.text)
      assert.match(taken.text, new RegExp(`^note .*${room}.*, with any sign-ins and unsent text people have there$`, 'm'))
    }
    assert.deepEqual(changes(), [])
  })

  const ROOM = { open: ['task', 'factory'] }
  const steps = ({ platform, repo }) => ({
    before: repo.commit(listed(platform, ROOM)),
    ready: repo.commit(listed(platform, { ...ROOM, ready: ['room'] })),
    opens: repo.commit(listed(platform)),
  })

  test('an address opens only after the live server knows it and it leads to the main app, also when the runner changed and the site goes first', async t => {
    const all = await setup(t)
    const { platform, repo, call, changes } = all
    const { before, ready, opens } = steps(all)
    const room = new URL(platform.room).host
    const tip = repo.commit({ 'runner/cli.mjs': 'export const r = 2\n', 'server/src/main.ts': 'export const s = 2\n' })
    const deploy = async ({ site = ready, backend = ready, waits = true, up = true }) => {
      platform.seed([backend])
      Object.assign(platform.state, { site: { commit: site, dirty: false }, move: 'split', roomWaits: waits, roomUp: up })
      return call(deployRun, '--dry-run', '--past-budget', '--backup-taken', 'legan-20261223T110000Z.dump')
    }
    const says = (why, first) => new RegExp(`^refuse {2}the product list at ${tip.slice(0, 7)} opens ${room} for Room, and ${why}.*deploy --commit ${first}$`, 'm')
    const fine = await deploy({})
    assert.equal(fine.code, 0, fine.text)
    assert.match(fine.text, /^Plan: site, then backend/m)
    const deaf = await deploy({ backend: before })
    assert.equal(deaf.code, 1, deaf.text)
    assert.match(deaf.text, says(`the live backend ${before.slice(0, 7)} does not know that address: nobody could sign in or save there`, '<that commit>'))
    const missing = await deploy({ site: before, backend: before, up: false })
    assert.equal(missing.code, 1, missing.text)
    assert.match(missing.text, says(`${room}/ answered no answer .*its domain or its certificate may not be there`, ready))
    assert.equal((await deploy({ site: opens, backend: opens, waits: false })).code, 0)
    const unread = 'f'.repeat(40)
    const asked = await deploy({ backend: unread })
    assert.equal(asked.code, 0, asked.text)
    platform.state.accepts = [platform.site, platform.task, platform.factory]
    const refused = await deploy({ backend: unread })
    assert.equal(refused.code, 1, refused.text)
    assert.match(refused.text, says(`the live backend's commit cannot be read, and it did not accept a change from that address: nobody could sign in or save there`, '<that commit>'))
    assert.deepEqual(changes(), [])
  })

  test('going back from an open address to a commit where it is ready needs no flag; past that commit the refusal names it, and once there the loss is said', async t => {
    const all = await setup(t)
    const { platform, repo, call, changes } = all
    const { before, ready, opens } = steps(all)
    const room = new URL(platform.room).host
    const back = (to, part, live) => {
      platform.seed([to, live])
      Object.assign(platform.state, { site: { commit: live, dirty: false }, move: 'split', roomWaits: live !== opens })
      return call(rollbackRun, '--to', to, `--${part}`, '--dry-run', ...ROLLBACK)
    }
    for (const part of ['site', 'backend']) {
      const fine = await back(ready, part, opens)
      assert.equal(fine.code, 0, fine.text)
      assert.doesNotMatch(fine.text, /^refuse/m)
      const far = await back(before, part, opens)
      assert.equal(far.code, 1, far.text)
      assert.match(far.text, new RegExp(`^refuse .*${room}.*Go back first to ${ready.slice(0, 7)}, where ${room} leads to .*rollback --to ${ready}, then this again$`, 'm'))
    }
    const lost = await back(before, 'site', ready)
    assert.equal(lost.code, 1, lost.text)
    assert.match(lost.text, new RegExp(`^refuse .*${room} would disappear\\. It was open in a commit after that one, so people may have unsent text there\\. Pass --lose-new-address`, 'm'))
    assert.equal((await call(rollbackRun, '--to', before, '--site', '--dry-run', '--lose-new-address', ...ROLLBACK)).code, 0)
    const server = await back(before, 'backend', ready)
    assert.equal(server.code, 0, server.text)
    assert.match(server.text, new RegExp(`^note .*could save at ${room}\\. It is not open, and nobody is sent there$`, 'm'))
    assert.deepEqual(changes(), [])
    assert.ok(repo.first)
  })

  test('an address that is ready and was never open can be taken away with a note', async t => {
    const { platform, repo, call } = await setup(t)
    const before = repo.commit(listed(platform, ROOM))
    const ready = repo.commit(listed(platform, { ...ROOM, ready: ['room'] }))
    platform.seed([before, ready])
    Object.assign(platform.state, { site: { commit: ready, dirty: false }, move: 'split', roomWaits: true })
    const { code, text } = await call(rollbackRun, '--to', before, '--site', '--dry-run', ...ROLLBACK)
    assert.equal(code, 0, text)
    assert.match(text, new RegExp(`^note .*${new URL(platform.room).host} would disappear\\. It is not open, and nobody is sent there$`, 'm'))
  })

  test('a rollback of the site to a commit that opens an address the backend does not know is refused in the split, and only noted while nobody is sent there', async t => {
    const { platform, repo, call } = await setup(t)
    const opens = repo.commit(listed(platform))
    const closed = repo.commit(listed(platform, { open: ['task', 'factory'] }))
    const room = new URL(platform.room).host
    platform.seed([opens, closed])
    Object.assign(platform.state, { site: { commit: closed, dirty: false }, move: 'split' })
    const back = (...flags) => call(rollbackRun, '--to', opens, '--dry-run', ...ROLLBACK, ...flags)
    const refused = await back('--site')
    assert.equal(refused.code, 1, refused.text)
    assert.match(refused.text, new RegExp(`^refuse .*opens ${room}, which the backend at \\w{7} does not know.*Roll the backend back to the same commit too`, 'm'))
    assert.match((await back('--site', '--lose-new-address')).text, new RegExp(`^note .*opens ${room}, which the backend`, 'm'))
    const both = await back()
    assert.equal(both.code, 0, both.text)
    assert.doesNotMatch(both.text, /which the backend at/)
    platform.state.move = 'on'
    const noted = await back('--site')
    assert.equal(noted.code, 0, noted.text)
    assert.match(noted.text, new RegExp(`^note .*opens ${room}, .*Nobody is sent there$`, 'm'))
  })

  test('a backend that reads the list needs no address variable, so Railway puts its image back, and with three apps the way back from the split works', async t => {
    const { platform, repo, call, move, changes } = await setup(t)
    const good = repo.commit(listed(platform))
    const bad = repo.commit({ 'server/src/main.ts': 'export const s = 2\n' })
    platform.state.site = { commit: bad, dirty: false }
    platform.seed([good, bad])
    platform.state.move = 'split'
    const { code, text } = await call(rollbackRun, '--to', good, '--backend', '--dry-run', ...ROLLBACK)
    assert.equal(code, 0, text)
    assert.doesNotMatch(text, /_ORIGIN/)
    assert.match(text, /railway api deploymentRollback/)
    assert.match(text, /^note {4}Railway puts back the variables .* set by hand is undone\. Look at each of them afterwards$/m)
    const status = await call(statusRun)
    for (const name of ['Task', 'Task, before', 'Factory', 'Room']) assert.match(status.text, new RegExp(`^${name.padEnd(12)} 127\\.0\\.0\\.1:\\d+ (opens|goes to \\S+), serves \\w{7}, saves, and never redirects /api$`, 'm'))
    for (const state of ['split', 'on', 'back']) {
      platform.state.move = state
      platform.state.secrets.SPLIT_SINCE = String(BACKEND_TIME)
      const on = await move('on')
      assert.equal(on.code, 0, `${state}: ${on.text}`)
      assert.equal(platform.state.move, 'on')
    }
    assert.deepEqual(changes(), Array(3).fill('npx --yes wrangler@4.173.1 secret put TASK_MOVE'))
  })

  describe('while the live site does not say which commit it serves', () => {
    const unread = [['no answer', null], ['a commit this checkout does not know', 'f'.repeat(40)]]
    const older = {
      rule: { 'site/worker/addresses.js': 'export const split = env => env.TASK_MOVE && env.FACTORY_ORIGIN\n', 'site/worker/index.js': 'export const none = 0\n', 'server/src/modules/identity/signInRule.ts': 'export {}\n' },
      family: { 'site/worker/index.js': 'export const none = 0\n', 'server/src/modules/identity/signInRule.ts': "export const HEADER = 'x-legan-sign-in'\n" },
    }
    const NOBODY = /^refuse {2}a split has been on, .* count nobody as signed in until a newer Worker is live\. Pass --sign-everyone-out if you accept that$/m
    const FAMILY = part => new RegExp(`^refuse {2}the ${part} at \\w{7} does not know whose browser it is in the split`, 'm')
    async function past(t, files) {
      const stage = await setup(t)
      const old = stage.repo.commit(files)
      const newer = stage.repo.commit({ ...MOVED(stage.platform), 'app/src/App.jsx': 'export const a = 8\n' })
      stage.platform.seed([old, newer])
      stage.platform.state.move = 'split'
      stage.platform.state.secrets.SPLIT_SINCE = String(BACKEND_TIME)
      const back = (part, ...flags) => stage.call(rollbackRun, '--to', old, `--${part}`, '--dry-run', ...flags, ...ROLLBACK)
      return { ...stage, old, newer, back }
    }

    test('a site rollback past the rule of who counts is refused without its flag', async t => {
      const { platform, newer, back } = await past(t, older.rule)
      for (const [what, commit] of [['the newest one', newer], ...unread]) {
        platform.state.site = { commit, dirty: false }
        const { code, text } = await back('site')
        assert.equal(code, 1, `${what}: ${text}`)
        assert.match(text, NOBODY, what)
      }
    })

    test('a rollback of either part past whose browser it is, is refused in the split', async t => {
      const { platform, newer, back } = await past(t, older.family)
      for (const [what, commit] of [['the newest one', newer], ...unread]) {
        platform.state.site = { commit, dirty: false }
        for (const part of ['site', 'backend']) {
          const { code, text } = await back(part, '--sign-everyone-out')
          assert.equal(code, 1, `${what}, ${part}: ${text}`)
          assert.match(text, FAMILY(part), `${what}, ${part}`)
        }
      }
    })

    test('when no address answers, so the state cannot be read either, a split that ever began refuses, and one that never did lets an old commit back', async t => {
      const { platform, back } = await past(t, older.family)
      Object.assign(platform.state, { siteUp: false, taskUp: false, factoryUp: false })
      const refused = await back('site')
      assert.equal(refused.code, 1, refused.text)
      assert.match(refused.text, FAMILY('site'))
      platform.state.secrets = {}
      const free = await back('site')
      assert.equal(free.code, 0, free.text)
    })

    test('a backend rollback still keeps the variables of both addresses', async t => {
      const { platform, repo, call } = await setup(t)
      const first = repo.commit({ 'server/src/main.ts': 'export const s = 8\n' })
      const bad = repo.commit({ 'server/src/main.ts': 'export const s = 9\n' })
      platform.seed([first, bad])
      platform.state.move = 'split'
      for (const [what, commit] of [['the newest one', bad], ...unread]) {
        platform.state.site = { commit, dirty: false }
        const { text } = await call(rollbackRun, '--to', first, '--backend', '--dry-run', ...ROLLBACK)
        for (const name of ['TASK_ORIGIN', 'FACTORY_ORIGIN']) assert.match(text, new RegExp(`railway variable set ${name}=`), `${what}: ${text}`)
      }
    })

    test('before any split, and to a commit that knows both rules, it goes through as with a commit that can be read', async t => {
      for (const [files, move, secrets] of [[older.rule, 'on', {}], [older.family, 'on', {}], [{ 'app/src/App.jsx': 'export const a = 7\n' }, 'split', { SPLIT_SINCE: '1' }]]) {
        const { platform, newer, back } = await past(t, files)
        Object.assign(platform.state, { move, secrets })
        for (const [what, commit] of [['the newest one', newer], ...unread]) {
          platform.state.site = { commit, dirty: false }
          const { code, text } = await back('site')
          assert.equal(code, 0, `${what}, ${move}: ${text}`)
        }
      }
    })
  })

  describe('the way back from a split', () => {
    const unread = [['no answer', null], ['a commit this checkout does not know', 'f'.repeat(40)]]
    const PUT = 'npx --yes wrangler@4.173.1 secret put TASK_MOVE'
    async function begun(t, options) {
      const stage = await setup(t, options)
      stage.platform.state.move = 'split'
      stage.platform.state.secrets.SPLIT_SINCE = String(BACKEND_TIME)
      return stage
    }

    test('move on goes back whatever commit the site says, also when it says none', async t => {
      const { platform, moved, move } = await begun(t)
      for (const [what, commit] of [['the live one', moved], ...unread]) {
        Object.assign(platform.state, { move: 'split', site: commit && { commit, dirty: false } })
        const { text } = await move('on')
        assert.equal(platform.state.move, 'on', `${what}: ${text}`)
        assert.doesNotMatch(text, /^refuse/m, what)
        assert.match(text, /^ok {6}every answer from .* says on/m, what)
        assert.equal(/^note {4}the live site's commit is /m.test(text), commit !== moved, `${what}: ${text}`)
      }
    })

    test('move on goes back when the state cannot be read, as long as a split has begun', async t => {
      const { platform, move } = await begun(t)
      platform.state.mixed = true
      platform.state.taskUp = false
      const { text } = await move('on')
      assert.equal(platform.state.move, 'on', text)
      assert.match(text, /^note {4}a split has begun, /m)
    })

    test('with no commit, no backend and one address down it still goes back, and names what it could not read', async t => {
      for (const down of ['taskUp', 'factoryUp']) {
        const { platform, move, changes } = await begun(t)
        Object.assign(platform.state, { site: null, downUntil: Infinity, [down]: false })
        const { code, text } = await move('on')
        assert.equal(platform.state.move, 'on', text)
        assert.deepEqual(changes(), [PUT])
        assert.equal(code, 1)
        assert.match(text, /^note {4}the live site's commit is unknown: \/version\.json answered 404/m)
        assert.match(text, /^fail {4}smoke backend health: .*503/m)
        assert.match(text, new RegExp(`^(fail|note) {4}smoke ${down === 'taskUp' ? 'Task' : 'Factory'}: .*no answer`, 'm'))
        assert.match(text, /^The move is on after \d+s, but the smoke check failed\.$/m)
      }
    })

    test('when legan.app itself does not answer, the secret is put and it never says that the move is on', async t => {
      const { platform, move, changes } = await begun(t)
      Object.assign(platform.state, { siteUp: false, downUntil: Infinity })
      const { code, text } = await move('on', '--wait', '0.3')
      assert.equal(code, 1)
      assert.deepEqual(changes(), [PUT])
      assert.equal(platform.state.secrets.TASK_MOVE, 'on')
      assert.match(text, /^Cloudflare took TASK_MOVE=on, but whether the move is on is not confirmed: /m)
      assert.doesNotMatch(text, /^The move (is|was)/m)
    })

    test('twice in a row it goes through both times, also with an address down', async t => {
      const { platform, move, changes } = await begun(t)
      platform.state.factoryUp = false
      platform.state.taskUp = false
      for (const site of [platform.state.site, null]) {
        Object.assign(platform.state, { move: 'split', site })
        for (const time of ['first', 'second']) {
          const { text } = await move('on')
          assert.doesNotMatch(text, /^refuse/m, `${time}: ${text}`)
          assert.equal(platform.state.move, 'on')
        }
      }
      assert.deepEqual(changes(), Array(4).fill(PUT))
      assert.equal(platform.state.secrets.SPLIT_SINCE, String(BACKEND_TIME))
    })

    test('from a checkout older than the live site it goes through, also when that checkout cannot fetch', async t => {
      const { platform, repo, before, moved, move, changes } = await begun(t, { tools: { railwayListFails: true } })
      const newer = repo.commit({ 'app/src/App.jsx': 'export const a = 5\n' })
      platform.state.site = { commit: newer, dirty: false }
      repo.git('switch', '--quiet', '--detach', before)
      repo.git('update-ref', 'refs/remotes/origin/main', before)
      const fetched = await move('on')
      assert.equal(fetched.code, 0, fetched.text)
      assert.equal(platform.state.move, 'on')
      platform.state.site = { commit: 'e'.repeat(40), dirty: false }
      for (const [main, backend, confirmed] of [[moved, null, true], [before, moved, true], [before, null, false]]) {
        Object.assign(platform.state, { move: 'split', backend })
        repo.git('update-ref', 'refs/remotes/origin/main', main)
        repo.git('remote', 'set-url', 'origin', '/nowhere')
        const { text } = await move('on')
        assert.equal(platform.state.secrets.TASK_MOVE, 'on')
        assert.doesNotMatch(text, /^refuse/m, text)
        assert.equal(/^The move is on/m.test(text), confirmed, text)
        assert.equal(/^Cloudflare took TASK_MOVE=on, but whether the move is on is not confirmed: /m.test(text), !confirmed, text)
      }
      assert.deepEqual(changes(), Array(4).fill(PUT))
    })

    describe('in a checkout without origin/main', () => {
      const STANDS_IN = /^note {4}.*this checkout has no origin\/main, so \w{7}, which is checked out here, stands in for the newest commit on main/m
      const forget = repo => {
        repo.git('config', '--replace-all', 'remote.origin.fetch', '+refs/heads/none*:refs/remotes/origin/none*')
        repo.git('update-ref', '-d', 'refs/remotes/origin/main')
      }

      test('move on goes back with the addresses of the commit that is checked out, and says so', async t => {
        const { platform, repo, move } = await begun(t, { tools: { railwayListFails: true } })
        for (const missing of [false, true]) {
          if (missing) forget(repo)
          Object.assign(platform.state, { move: 'split', site: null, backend: null })
          const { text } = await move('on')
          assert.equal(platform.state.move, 'on')
          assert.match(text, /^The move is on after /m)
          assert.equal(STANDS_IN.test(text), missing, text)
        }
      })

      test('rollback keeps its checks, and goes by the live backend when only the site cannot be read', async t => {
        const { platform, repo, moved, call } = await begun(t)
        for (const missing of [false, true]) {
          if (missing) forget(repo)
          for (const site of [{ commit: moved, dirty: false }, null]) {
            platform.state.site = site
            const { code, text } = await call(rollbackRun, '--previous', '--backend', '--dry-run', '--poll', '0.02', '--wait', '60')
            assert.equal(code, 1, text)
            assert.match(text, /^refuse {2}the backend at \w{7} does not know whose browser it is in the split/m)
            assert.equal(STANDS_IN.test(text), missing, text)
            assert.equal(/This goes by \w{7}, which the live backend runs$/m.test(text), !site, text)
          }
        }
      })
    })

    test('a dry run during a split says what it would do and changes nothing', async t => {
      const { platform, moved, move, changes } = await begun(t)
      for (const [what, commit] of [['the live one', moved], ...unread]) {
        platform.state.site = commit && { commit, dirty: false }
        const { code, text } = await move('on', '--dry-run')
        assert.equal(code, 0, `${what}: ${text}`)
        assert.match(text, /^note {4}the split is on/m)
        assert.match(text, /^Plan: printf on \| npx --yes wrangler@4\.173\.1 secret put TASK_MOVE, in site\/\./m)
        assert.match(text, /^Dry run: nothing was changed\.$/m)
      }
      assert.deepEqual(changes(), [])
      assert.equal(platform.state.move, 'split')
    })

    test('without a split that began, move on still needs a commit it can read, and move split always does', async t => {
      const { platform, move, changes } = await begun(t)
      for (const [what, commit] of unread) {
        platform.state.site = commit && { commit, dirty: false }
        for (const [state, want, secrets] of [['never', 'on', {}], ['on', 'split', {}], ['split', 'split', { SPLIT_SINCE: '1' }]]) {
          Object.assign(platform.state, { move: state, secrets })
          const { code, text } = await move(want)
          assert.equal(code, 1, text)
          assert.match(text, /^refuse {2}the live site's commit is (unknown: \/version\.json answered 404|ffffffffffff, which this checkout does not know)$/m, `${what}, ${want}`)
          assert.match(text, /^Not changed\.$/m)
        }
      }
      assert.deepEqual(changes(), [])
    })

    test('when neither the state nor the secrets can be read, nothing is changed and it says why', async t => {
      const { platform, move, changes } = await begun(t, { tools: { secretListFails: true } })
      Object.assign(platform.state, { siteUp: false })
      const { code, text } = await move('on')
      assert.equal(code, 1)
      assert.match(text, /^refuse {2}Wrangler did not list the secrets, so whether a split has begun is unknown/m)
      assert.match(text, /^Not changed\.$/m)
      assert.deepEqual(changes(), [])
    })

    test('deploy, status and move say that the other addresses were not checked when the commit cannot be read', async t => {
      const { platform, call, move } = await begun(t)
      for (const [what, commit] of unread) {
        platform.state.site = commit && { commit, dirty: false }
        for (const [command, ...args] of [[statusRun], [deployRun, '--dry-run']]) {
          const { text } = await call(command, ...args)
          for (const name of ['Task       ', 'Factory    ']) assert.match(text, new RegExp(`^${name}  127\\.0\\.0\\.1:\\d+ was not checked: the live site's commit is `, 'm'), `${what}: ${text}`)
        }
        const shown = await move()
        assert.equal(shown.code, 1)
        assert.match(shown.text, /^note {4}the live site's commit is /m)
        assert.match(shown.text, /^the split is on/m)
      }
    })
  })

  test('a split that is on is not touched while Wrangler does not list the secrets', async t => {
    const { platform, call } = await setup(t, { tools: { secretListFails: true } })
    platform.state.move = 'split'
    platform.state.secrets.SPLIT_SINCE = '1'
    const refused = await call(run, ...FAST, 'split')
    assert.equal(refused.code, 1)
    assert.match(refused.text, /^refuse {2}Wrangler did not list the secrets/m)
    assert.equal(platform.state.secrets.SPLIT_SINCE, '1')
  })

  test('once a split has been on, a rollback to a Worker that does not tell the server where people sign in needs its own flag, and a backend rollback waits for the move', async t => {
    const { platform, repo, call } = await setup(t)
    const old = repo.commit({ 'site/worker/addresses.js': "export const split = env => env.TASK_MOVE === 'split'\n", 'server/src/modules/identity/signInRule.ts': 'export {}\n' })
    const live = repo.commit(MOVED(platform))
    platform.state.site = { commit: live, dirty: false }
    platform.seed([old, live])
    platform.state.move = 'on'
    const back = (...flags) => call(rollbackRun, '--to', old, '--site', '--dry-run', ...flags, ...ROLLBACK)
    assert.equal((await back()).code, 0)
    platform.state.secrets.SPLIT_SINCE = String(BACKEND_TIME)
    const refused = await back()
    assert.equal(refused.code, 1)
    assert.match(refused.text, /^refuse {2}a split has been on, or was begun and did not start, and .* count nobody as signed in until a newer Worker is live\. Pass --sign-everyone-out if you accept that$/m)
    assert.equal((await back('--sign-everyone-out')).code, 0)
    const backend = () => call(rollbackRun, '--to', old, '--backend', '--dry-run', ...ROLLBACK)
    assert.doesNotMatch((await backend()).text, /old sign-ins would count again/)
    platform.state.move = 'split'
    assert.match((await backend()).text, /^refuse {2}the backend at \w{7} does not know .*, so old sign-ins would count again\. Run node ci\/ops\.mjs move on first, then this again$/m)
    platform.state.factoryUp = false
    assert.match((await backend()).text, /so old sign-ins would count again/, 'also while the state cannot be read')
  })

  test('a backend rollback while the new address is used redeploys with TASK_ORIGIN in the same step; with the flag Railway restores the old variables and the loss is named', async t => {
    for (const state of ['on', 'back']) {
      const { platform, repo, moved, call, changes } = await setup(t)
      const bad = repo.commit({ 'server/src/main.ts': 'export const s = 9\n' })
      platform.seed([moved, bad])
      Object.assign(platform.state, { move: state, accepts: [platform.site] })
      const kept = await call(rollbackRun, '--to', moved, '--backend', ...ROLLBACK)
      assert.equal(kept.code, 0, kept.text)
      assert.ok(changes().some(line => line.startsWith(`railway variable set TASK_ORIGIN=${platform.task} `) && line.endsWith('--skip-deploys')))
      assert.equal(changes().some(line => line.includes('deploymentRollback')), false)
      platform.seed([moved, bad])
      platform.state.accepts = [platform.site]
      const lost = await call(rollbackRun, '--to', moved, '--backend', '--lose-new-address', ...ROLLBACK)
      assert.equal(lost.code, 1)
      assert.match(lost.text, new RegExp(`^failed {2}.*nobody can save there\\. .*set TASK_ORIGIN=${platform.task} on one older than the list$`, 'm'))
    }
  })

  test('status before the first deploy never looks up the new address', async t => {
    const { platform, call } = await setup(t, { live: false })
    platform.state.taskUp = false
    const { text } = await call(statusRun)
    assert.doesNotMatch(text, /^(Task|move) /m)
  })

  describe('the next address of the main app', { concurrency: 4 }, () => {
    async function known(t, { next = 'known', ...options } = {}) {
      const stage = await setup(t, options)
      const { platform, repo } = stage
      const without = repo.commit(listed(platform))
      const commit = repo.commit(listed(platform, { next }))
      platform.seed([without, commit])
      platform.state.site = { commit, dirty: false }
      platform.state.move = 'split'
      const host = name => new URL(platform[name]).host
      return { ...stage, without, commit, host }
    }

    test('next ready lets pages know the address, next on leads the old one there and next back undoes it, each in one secret, and the state is always named', async t => {
      const { platform, move, call, changes, host } = await known(t)
      assert.match((await move()).text, new RegExp(`^next address: nobody was ever sent to ${host('next')}$`, 'm'))
      const dry = await move('next', 'on', '--dry-run')
      assert.equal(dry.code, 0, dry.text)
      assert.match(dry.text, /^Plan: printf on \| npx --yes wrangler@4\.173\.1 secret put NEXT_ADDRESS, in site\/\. .* Go back with node ci\/ops\.mjs move next back\.$/m)
      assert.deepEqual(changes(), [])
      assert.match(dry.text, /^note .*Run node ci\/ops\.mjs move next ready at least twelve hours before this$/m)
      const ready = await move('next', 'ready')
      assert.equal(ready.code, 0, ready.text)
      assert.equal(platform.state.switch, 'back')
      const on = await move('next', 'on')
      assert.equal(on.code, 0, on.text)
      assert.doesNotMatch(on.text, /twelve hours before/)
      assert.match((await move('next', 'ready')).text, /^refuse {2}next address: .* To go back, run node ci\/ops\.mjs move next back$/m)
      assert.match(on.text, new RegExp(`^next address: ${host('task')} leads to ${host('next')}\\. It took \\d+s\\.$`, 'm'))
      assert.equal(platform.state.switch, 'on')
      const status = await call(statusRun)
      assert.match(status.text, new RegExp(`^next address: ${host('task')} leads to ${host('next')}$`, 'm'))
      assert.match(status.text, new RegExp(`^Task {9}${host('next')} opens, `, 'm'))
      assert.match(status.text, new RegExp(`^Task, before ${host('task')} goes to ${host('next')}, `, 'm'))
      const again = await move()
      assert.equal(again.code, 0, again.text)
      const back = await move('next', 'back')
      assert.equal(back.code, 0, back.text)
      assert.match((await move()).text, new RegExp(`^next address: ${host('next')} leads to ${host('task')}, whose pages ask it for text left there$`, 'm'))
      assert.deepEqual(changes(), Array(3).fill('npx --yes wrangler@4.173.1 secret put NEXT_ADDRESS'))
      assert.equal(platform.state.secrets.NEXT_ADDRESS, 'back')
    })

    test('next ready and next on are refused, also in a dry run, while the next address does not answer, cannot save, may be framed by anyone or the split is off', async t => {
      const { platform, move, changes, host, without, moved } = await known(t)
      const refused = async (change, expected, flags = ['--dry-run']) => {
        const before = Object.fromEntries(Object.keys(change).map(key => [key, platform.state[key]]))
        Object.assign(platform.state, change)
        for (const want of ['ready', 'on']) {
          const { code, text } = await move('next', want, ...flags)
          assert.equal(code, 1, text)
          for (const one of expected) assert.match(text, one)
        }
        Object.assign(platform.state, before)
      }
      await refused({ nextUp: false }, [new RegExp(`^refuse {2}${host('next')}: / answered no answer`, 'm'), new RegExp(`^refuse {2}${host('next')}: /kept answered no answer`, 'm')], [])
      await refused({ accepts: ['site', 'task', 'factory', 'room', 'before'].map(name => platform[name]) }, [new RegExp(`^refuse {2}${host('next')}: .*nobody can save there`, 'm')])
      await refused({ framedBy: '*' }, [new RegExp(`^refuse {2}${host('next')}: /kept may be framed by \\*`, 'm')])
      await refused({ move: 'on' }, [/^refuse {2}the next address is for the split, and the move is on: run node ci\/ops\.mjs move split first$/m])
      await refused({ backend: without }, [/^refuse {2}the product list of the backend at \w{7} lacks .*deploy the backend first$/m])
      await refused({ backend: moved }, [/^refuse {2}the product list of the backend at \w{7} lacks .*deploy the backend first$/m])
      await refused({ site: { commit: without, dirty: false } }, [/^refuse {2}the live site \w{7} has no next address, .*: deploy the site first if it is older than the switch$/m])
      assert.deepEqual(changes(), [])
    })

    test('next on is refused while the switch is half done, the live Worker does not know it, its commit is unknown, or another address is broken', async t => {
      const { platform, repo, move, changes, commit } = await known(t)
      const deaf = repo.commit({ 'site/worker/addresses.js': "import { PRODUCTS } from '../products.js'\nexport const split = env => env.TASK_MOVE && env.SPLIT_SINCE\n" })
      const refused = async (change, expected) => {
        Object.assign(platform.state, { site: { commit, dirty: false }, switching: null, factoryUp: true, ...change })
        const { code, text } = await move('next', 'on', '--dry-run')
        assert.equal(code, 1, text)
        assert.match(text, expected)
      }
      await refused({ switching: { to: 'on', answers: -1e6 } }, /^refuse {2}next address: the switch is changing: .*Wait until node ci\/ops\.mjs move names one state$/m)
      await refused({ site: { commit: deaf, dirty: false } }, /^refuse {2}the Worker at the live commit \w{7} does not know NEXT_ADDRESS: deploy the site first$/m)
      await refused({ site: { commit: 'f'.repeat(40), dirty: false } }, /^refuse {2}the live site's commit is f{12}, which this checkout does not know$/m)
      await refused({ factoryUp: false }, /^refuse {2}Factory: /m)
      assert.deepEqual(changes(), [])
    })

    test('a rollback to a Worker that lists the next address and does not know the switch is refused while people are sent there', async t => {
      const { platform, repo, call, without } = await known(t)
      const deaf = repo.commit({ ...listed(platform, { next: 'known' }), 'site/worker/addresses.js': "import { PRODUCTS } from '../products.js'\nexport const split = env => env.TASK_MOVE && env.SPLIT_SINCE\n" })
      const newer = repo.commit(listed(platform, { next: 'known' }))
      platform.seed([without, newer])
      Object.assign(platform.state, { site: { commit: newer, dirty: false }, switch: 'on', secrets: { NEXT_ADDRESS: 'x' } })
      const { code, text } = await call(rollbackRun, '--to', deaf, '--site', '--dry-run', '--lose-new-address', ...ROLLBACK)
      assert.equal(code, 1, text)
      assert.match(text, /^refuse {2}the Worker at \w{7} does not know the switch to the next address, and people are sent there\. Run node ci\/ops\.mjs move next back first/m)
    })

    test('an error at the next address is only a note of the smoke check while nobody was ever sent there, and fails it from next ready on', async t => {
      const { platform } = await known(t)
      const apps = [{ key: 'task', name: 'Task', main: true, link: '/previous-release/issues?from=old-link', address: platform.task, old: [platform.before], next: platform.next }]
      const look = async change => {
        Object.assign(platform.state, { nextSays: null, taskUp: true, switch: 'never', switching: null, ...change })
        return (await smoke({ site: platform.site, apps })).find(result => result.name === 'next address')
      }
      const failed = async () => (await smoke({ site: platform.site, apps })).filter(result => !result.ok).map(result => result.name)
      for (const state of ['never', 'back', 'on']) for (const wrong of [{ nextSays: 500 }, { nextUp: false }]) {
        Object.assign(platform.state, { nextSays: null, nextUp: true, switch: state })
        const healthy = await failed()
        Object.assign(platform.state, wrong)
        const what = `${state}, ${JSON.stringify(wrong)}`
        if (state === 'never') assert.deepEqual(await failed(), healthy, what)
        else assert.ok((await failed()).includes('kept page') && !healthy.includes('kept page'), what)
      }
      platform.state.nextUp = true
      const never = await look({ nextSays: 500 })
      assert.deepEqual([never.ok, never.note], [true, true], never.detail)
      assert.match(never.detail, /Nobody was ever sent there/)
      for (const keptSays of [403, 404, 302]) {
        const unread = await look({ nextSays: 500, keptSays })
        assert.equal(unread.ok, false, `/kept answers ${keptSays}: ${unread.detail}`)
        assert.doesNotMatch(unread.detail, /Nobody was ever sent there/)
      }
      platform.state.keptSays = null
      const back = await look({ switch: 'back', nextSays: 500 })
      assert.equal(back.ok, false, back.detail)
      for (const change of [{ switching: { to: 'on', answers: -1e6 } }, { taskUp: false }, { nextSays: 403 }]) assert.equal((await look(change)).ok, false, JSON.stringify(change))
      const on = await smoke({ site: platform.site, apps: (Object.assign(platform.state, { nextSays: 500, taskUp: true, switch: 'on', switching: null }), apps) })
      assert.ok(on.some(result => !result.ok), 'the smoke check fails')
    })

    test('once the live list names the next address as the address, next back is refused and says which release goes back first', async t => {
      const { platform, repo, move, changes, commit } = await known(t)
      platform.state.switch = 'on'
      const links = repo.commit(listed(platform, { next: 'main' }))
      const back = async (site, backend) => {
        platform.state.site = { commit: site, dirty: false }
        platform.state.backend = backend
        const { code, text } = await move('next', 'back')
        assert.equal(code, 1, text)
        assert.match(text, /^refuse {2}the product list of the (live site|backend) \w{7} names .* as the address of Task, .*Roll that release back first, then this again$/m)
      }
      await back(links, links)
      await back(commit, links)
      assert.deepEqual(changes(), [])
    })

    test('a rollback of the site or the backend to a commit without the next address is refused while it is on, only noted before, and needs its flag after going back', async t => {
      const { platform, repo, call, without, commit, host } = await known(t)
      const newer = repo.commit({ 'app/src/App.jsx': 'export const a = 9\n', 'server/src/main.ts': 'export const s = 9\n' })
      platform.state.site = { commit: newer, dirty: false }
      const back = async (to, part, ...flags) => {
        platform.seed([to, newer])
        return call(rollbackRun, '--to', to, `--${part}`, '--dry-run', ...ROLLBACK, ...flags)
      }
      for (const part of ['site', 'backend']) {
        Object.assign(platform.state, { switch: 'never', secrets: {} })
        const early = await back(without, part)
        assert.equal(early.code, 0, early.text)
        assert.match(early.text, new RegExp(`^note .*${host('next')}.*NEXT_ADDRESS was never set, so nobody was ever sent there$`, 'm'))
        Object.assign(platform.state, { switch: 'on', secrets: { NEXT_ADDRESS: 'x' } })
        for (const flags of [[], ['--lose-new-address']]) {
          const on = await back(without, part, ...flags)
          assert.equal(on.code, 1, on.text)
          assert.match(on.text, new RegExp(`^refuse .*${host('next')}.*Run node ci/ops\\.mjs move next back first, then this again$`, 'm'))
        }
        assert.equal((await back(commit, part)).code, 0)
        platform.state.switch = 'back'
        assert.match((await back(without, part)).text, new RegExp(`^refuse .*${host('next')}.*Pass --lose-new-address if you accept that$`, 'm'))
        assert.equal((await back(without, part, '--lose-new-address')).code, 0)
      }
    })

    test('a release that brings the next address and breaks every page is rolled back at once, because nobody was ever sent there', async t => {
      const { platform, call, without, commit, host } = await known(t)
      platform.state.broken = commit
      platform.state.siteHistory = [{ commit: without, replaced: '2026-12-23T09:00:00.000Z' }]
      for (const broken of ['everything', commit]) {
        platform.state.broken = broken
        const plan = await call(rollbackRun, '--to', without, '--dry-run', ...ROLLBACK)
        assert.equal(plan.code, 0, plan.text)
      }
      const { code, text } = await call(rollbackRun, '--previous', ...ROLLBACK)
      assert.equal(code, 0, text)
      assert.match(text, new RegExp(`^note .*${host('next')} would disappear\\. .*NEXT_ADDRESS was never set, so nobody was ever sent there$`, 'm'))
      assert.equal(platform.state.site.commit, without)
      assert.equal(platform.state.backend, without)
    })

    describe('a rollback past the next address asks Cloudflare too', { concurrency: 4 }, () => {
      const SET = { NEXT_ADDRESS: 'x' }
      const LOSE = ['--lose-new-address']
      const PARTS = { site: ['--site'], backend: ['--backend'], both: [] }
      const stage = async (t, change, options) => {
        const at = await known(t, options)
        Object.assign(at.platform.state, typeof change === 'function' ? change(at) : change)
        const plan = (part, ...flags) => at.call(rollbackRun, '--to', at.without, '--dry-run', ...PARTS[part], ...flags, ...ROLLBACK)
        return { ...at, plan }
      }
      const refuses = async (plan, part, flags, line) => {
        const { code, text } = await plan(part, ...flags)
        assert.equal(code, 1, `${part} ${flags}: ${text}`)
        assert.match(text, line)
        assert.doesNotMatch(text, /nobody (is|was ever) sent/i)
      }
      const goes = async (plan, part, flags, line) => {
        const { code, text } = await plan(part, ...flags)
        assert.equal(code, 0, `${part} ${flags}: ${text}`)
        assert.match(text, line)
        return text
      }

      for (const [name, change] of [
        ['nothing is wrong', {}], ['it answers 403', { nextSays: 403 }], ['it answers 404', { nextSays: 404 }], ['it answers 429', { nextSays: 429 }], ['it opens the app itself', { nextSays: 200 }], ['it is silent', { nextUp: false }], ['every page is broken', { broken: 'everything' }],
      ]) {
        test(`the switch was never set, so it goes on without a flag: ${name}`, async t => {
          const { plan } = await stage(t, change)
          for (const part of Object.keys(PARTS)) await goes(plan, part, [], /^note .*NEXT_ADDRESS was never set, so nobody was ever sent there$/m)
        })
      }

      for (const [name, change] of [
        ['the switch is on', { switch: 'on', secrets: SET }],
        ['the switch is on and Cloudflare says that it was never set', { switch: 'on', secrets: {} }],
        ['the switch is on and some looks fail', { switch: 'on', secrets: SET, flaky: 1 }],
        ['the switch is on and the next address answers 403', { switch: 'on', secrets: SET, nextSays: 403 }],
        ['on was just stored, and only the later looks see it', { secrets: SET, onceAsked: { switch: 'on' } }],
        ['on was just stored after back, and only the later looks see it', { switch: 'back', secrets: SET, onceAsked: { switch: 'on' } }],
      ]) {
        test(`one look that leads people there refuses, with the flag too: ${name}`, async t => {
          for (const part of Object.keys(PARTS)) {
            const { plan } = await stage(t, change)
            await refuses(plan, part, LOSE, /^refuse .*Run node ci\/ops\.mjs move next back first, then this again$/m)
          }
        })
      }

      for (const [name, change, options] of [
        ['on is stored and every answer is still an old one', { secrets: SET }],
        ['on is stored and every page is broken', { switch: 'on', secrets: SET, broken: 'everything' }],
        ['back is stored and /kept answers 404', { switch: 'back', secrets: SET, keptGone: true }],
        ['back is stored and the next address answers 403', { switch: 'back', secrets: SET, nextSays: 403 }],
        ['Cloudflare does not say, and nobody seems to be sent there', {}, { tools: { secretListFails: true } }],
        ['Cloudflare does not say, and every page is broken', { switch: 'on', broken: 'everything' }, { tools: { secretListFails: true } }],
      ]) {
        test(`what cannot be confirmed needs the flag, and the backend never goes alone: ${name}`, async t => {
          const { plan, platform, commit, call, without } = await stage(t, change, options)
          for (const flags of [[], LOSE]) await refuses(plan, 'backend', flags, /^refuse .*If people are sent there, nobody could sign in\. .*take the site and the backend back together/m)
          for (const part of ['site', 'both']) {
            await refuses(plan, part, [], /^refuse .*Pass --lose-new-address if you accept that$/m)
            const text = await goes(plan, part, LOSE, /^note {4}looking at .* for about \d+s more, up to 4 minutes when nothing answers, because .*Let it finish/m)
            if (part === 'both') assert.match(text, /^Plan: site, then backend \(the site goes first: NEXT_ADDRESS may still send people/m)
          }
          platform.state.siteHistory = [{ commit: without, replaced: '2026-12-23T09:00:00.000Z' }]
          platform.seed([without, commit])
          assert.equal((await call(rollbackRun, '--previous', '--backend', '--dry-run', ...LOSE, ...ROLLBACK)).code, 1)
        })
      }

      test('back that only the later looks see stays unconfirmed, so the backend does not go alone', async t => {
        const { plan, platform } = await stage(t, { secrets: SET })
        const plans = async (part, ...flags) => {
          Object.assign(platform.state, { switch: 'never', onceAsked: { switch: 'back' } })
          return plan(part, ...flags)
        }
        for (const flags of [[], LOSE]) await refuses(plans, 'backend', flags, /^refuse .*If people are sent there, nobody could sign in\. .*take the site and the backend back together/m)
      })

      test('a confirmed back needs the flag, for each part alone too', async t => {
        const { plan } = await stage(t, { switch: 'back', secrets: SET })
        for (const part of Object.keys(PARTS)) {
          await refuses(plan, part, [], /^refuse .*If that is from move next ready alone, nobody was led there\. After a switch that went back, people lose .*Pass --lose-new-address if you accept that$/m)
          await goes(plan, part, LOSE, /^note .* for about \d+s more/m)
        }
      })

      test('a site that knows the switch does not cover for a backend that does not know the address', async t => {
        const { platform, repo, call, without, commit } = await stage(t, { secrets: SET })
        const newer = repo.commit({ 'app/src/App.jsx': 'export const a = 9\n', 'server/src/main.ts': 'export const s = 9\n' })
        platform.state.site = { commit: newer, dirty: false }
        platform.state.siteHistory = [{ commit, replaced: '2026-12-23T09:00:00.000Z' }]
        platform.seed([without, newer])
        const { code, text } = await call(rollbackRun, '--previous', '--dry-run', ...LOSE, ...ROLLBACK)
        assert.equal(code, 1, text)
        assert.match(text, /^refuse .*the backend at .*If people are sent there, nobody could sign in\./m)
      })

      test('while the switch is on, a backend from before the product list does not count as one that knows the address', async t => {
        const { platform, repo, call, moved } = await stage(t, { switch: 'on', secrets: SET })
        const two = repo.commit(listed(platform, { open: ['task', 'factory'], next: 'known' }))
        platform.state.site = { commit: two, dirty: false }
        platform.seed([moved, two])
        const { code, text } = await call(rollbackRun, '--to', moved, '--backend', '--dry-run', ...LOSE, ...ROLLBACK)
        assert.equal(code, 1, text)
        assert.match(text, /^refuse .*the backend at .*Run node ci\/ops\.mjs move next back first, then this again$/m)
      })

      const broken = async t => {
        const at = await stage(t, ({ commit }) => ({ switch: 'on', secrets: SET, broken: commit }))
        const { repo, platform } = at
        const runner = repo.commit({ 'runner/package.json': JSON.stringify({ version: '0.2.3' }), 'app/src/App.jsx': 'export const a = 9\n', 'server/src/main.ts': 'export const s = 9\n' })
        platform.seed([at.without, runner])
        Object.assign(platform.state, { site: { commit: runner, dirty: false }, broken: runner, withoutSwitch: at.without, runner: '0.2.3', controls: [] })
        return at
      }
      const back = (at, wait) => at.call(rollbackRun, '--to', at.without, ...LOSE, '--poll', '0.02', '--wait', wait)

      test('move next and rollback wait for 24 answers in a row, 5s apart, unless told otherwise', async t => {
        const { platform, repo, fakes, call, without } = await stage(t, { secrets: SET })
        for (const value of ['ready', 'on', 'back']) assert.match((await call(run, 'next', value, '--dry-run')).text, /^Plan: .* wait for 24 answers in a row 5s apart /m, value)
        const out = collect(repo.work, fakes.env)
        await rollbackRun(['--site-url', platform.site, '--to', without, '--dry-run', ...LOSE, ...ROLLBACK], out.io, { longLook: LONG_LOOK })
        assert.match(out.text(), /^Plan: site, then backend .*The backend waits until 24 answers in a row, 5s apart, lead nobody there/m)
      })

      test('a second run does not touch the backend while old answers still lead people away, although the site already names the older commit', async t => {
        const at = await stage(t, { switch: 'on', secrets: SET })
        const { platform, call, without } = at
        platform.state.site = { commit: without, dirty: false }
        for (const flags of [[], ['--backend']]) {
          const { code, text } = await call(rollbackRun, '--to', without, ...flags, ...LOSE, ...ROLLBACK)
          assert.equal(code, 1, text)
          assert.match(text, /^refuse {2}the live site does not know .* still leads there .*so nobody could sign in\. An old answer goes away within minutes: wait, then this again$/m)
        }
        assert.deepEqual(platform.state.controls, [])
        Object.assign(platform.state, { switch: 'never', broken: without })
        const silent = await call(rollbackRun, '--to', without, '--backend', ...LOSE, '--poll', '0.02', '--wait', '1')
        assert.equal(silent.code, 1, silent.text)
        assert.match(silent.text, /did not agree on "nobody is led to .*other states: .* 500/m)
        assert.deepEqual(platform.state.controls, [], 'an error page does not say that nobody is led away')
        Object.assign(platform.state, { switch: 'on', broken: null })
        Object.assign(platform.state, { withoutSwitch: without, lapseAt: 12 })
        const { code, text } = await call(rollbackRun, '--to', without, ...LOSE, ...ROLLBACK)
        const { controls } = platform.state
        assert.ok(controls.includes('lapse') && controls.indexOf('lapse') < controls.indexOf('rollback'), `one old answer starts the count again: ${controls} ${text}`)
        assert.match(text, /^ok {6}every answer from .* says nobody is led to .*, 24 looks in a row/m)
        assert.deepEqual([platform.state.backend, code], [without, 0], text)
      })

      test('the daily limit during the wait before the backend leaves the backend alone', async t => {
        for (const more of [12, 40]) {
          const { platform, call, commit, without } = await stage(t, { secrets: SET })
          let site = platform.state.site
          Object.defineProperty(platform.state, 'site', { get: () => site, set: next => {
            site = next
            platform.state.limitAfter = platform.state.asked + more
          } })
          const { code, text } = await call(rollbackRun, '--to', without, ...LOSE, ...ROLLBACK)
          assert.equal(code, 1, text)
          assert.match(text, /^stopped .*Error 1027/m)
          assert.deepEqual([platform.state.site.commit, platform.state.backend], [without, commit], text)
          assert.equal(platform.state.controls.includes('rollback'), false)
        }
      })

      test('a second run to an older commit than the live site waits the same way, and the site goes first', async t => {
        for (const files of [{}, { 'runner/package.json': JSON.stringify({ version: '0.2.3' }) }]) {
          const { platform, repo, call, without } = await stage(t, { switch: 'on', secrets: SET })
          const live = repo.commit({ ...listed(platform), 'app/src/App.jsx': 'export const a = 5\n', ...files })
          const both = repo.commit({ ...listed(platform, { next: 'known' }), 'server/src/main.ts': 'export const s = 5\n' })
          platform.seed([without, both])
          Object.assign(platform.state, { site: { commit: live, dirty: false }, runner: files['runner/package.json'] ? '0.2.3' : null })
          const leading = await call(rollbackRun, '--to', without, ...LOSE, ...ROLLBACK)
          assert.equal(leading.code, 1, leading.text)
          assert.match(leading.text, /^refuse {2}the live site does not know .* still leads there .*wait, then this again$/m)
          assert.deepEqual(platform.state.controls, [])
          platform.state.switch = 'never'
          const { code, text } = await call(rollbackRun, '--to', without, ...LOSE, ...ROLLBACK)
          assert.match(text, /^Plan: site, then backend \(the site goes first.*: the backend waits for clean answers, and the live site may not give them/m)
          assert.match(text, /^note {4}the backend waits until 24 answers in a row/m)
          assert.ok(text.indexOf('24 looks in a row') > 0 && text.indexOf('24 looks in a row') < text.indexOf('the backend answers'), text)
          assert.deepEqual([platform.state.site.commit, platform.state.backend, code], [without, without, 0], text)
        }
      })

      for (const [how, flags] of [['both parts', []], ['the backend alone', ['--backend']]]) {
        test(`a rollback gets out of a site that answers with an error although it is already older, with a changed runner: ${how}`, async t => {
          const { platform, repo, call, without } = await stage(t, { secrets: SET })
          const live = repo.commit({ ...listed(platform), 'app/src/App.jsx': 'export const a = 5\n', 'runner/package.json': JSON.stringify({ version: '0.2.3' }) })
          const both = repo.commit({ ...listed(platform, { next: 'known' }), 'server/src/main.ts': 'export const s = 5\n' })
          platform.seed([without, both])
          Object.assign(platform.state, { site: { commit: live, dirty: false }, broken: live, runner: '0.2.3' })
          const back = (...more) => call(rollbackRun, '--to', without, ...flags, ...LOSE, '--poll', '0.02', ...more)
          if (flags.length) {
            const stuck = await back('--wait', '1')
            assert.equal(stuck.code, 1, stuck.text)
            assert.match(stuck.text, new RegExp(`answers with an error, .*take the site back first: node ci/ops\\.mjs rollback --to ${without} --site, then this again$`, 'm'))
            assert.equal(platform.state.backend, both)
            await call(rollbackRun, '--to', without, '--site', ...ROLLBACK)
            assert.equal(platform.state.site.commit, without)
          }
          const { code, text } = await back('--wait', '60')
          assert.deepEqual([platform.state.site.commit, platform.state.backend, code], [without, without, 0], text)
          assert.ok(platform.state.controls.indexOf('site') < platform.state.controls.indexOf('rollback'), text)
        })
      }

      test('a rollback of the site alone never brings the switch over a backend that does not know the address', async t => {
        for (const [options, why] of [[{}, 'which is stored'], [{ tools: { secretListFails: true } }, 'and Cloudflare did not say whether it is stored']]) {
          const { platform, repo, call, without, commit } = await stage(t, { secrets: SET, site: { commit: 'f'.repeat(40), dirty: false } }, options)
          platform.seed([without])
          const { code, text } = await call(rollbackRun, '--to', commit, '--site', ...ROLLBACK)
          assert.equal(code, 1, text)
          assert.match(text, new RegExp(`^refuse {2}the site at \\w{7} follows NEXT_ADDRESS, ${why}, .*Deploy the backend first: node ci/ops\\.mjs deploy --backend --commit ${commit}$`, 'm'))
          assert.doesNotMatch(text, /Nobody is sent there/)
          assert.deepEqual(platform.state.controls, [])
          repo.git('switch', '--quiet', '--detach', commit)
          const out = await call(deployRun, '--backend', '--commit', commit, '--dry-run')
          assert.equal(out.code, 0, out.text)
          assert.match(out.text, /^Plan: backend\.$/m)
          platform.seed([commit])
          assert.equal((await call(rollbackRun, '--to', commit, '--site', '--dry-run', ...ROLLBACK)).code, 0)
        }
      })

      test('a rollback of the site alone says when it could not check whether the live backend knows the address, and is silent when nobody was ever sent there', async t => {
        const line = /^note {4}not checked: whether the live backend knows .*, because its commit (cannot be read|\w{12} is unknown to this checkout)\. The site at \w{7} follows NEXT_ADDRESS, .*: if that backend does not know the address, nobody could sign in there/m
        for (const [backend, options, secrets, isNoted] of [
          [null, { tools: { railwayListFails: true } }, SET, true],
          ['e'.repeat(40), {}, SET, true],
          [null, { tools: { railwayListFails: true, secretListFails: true } }, {}, true],
          [null, { tools: { railwayListFails: true } }, {}, false],
        ]) {
          const { platform, call, commit } = await stage(t, { secrets, site: { commit: 'f'.repeat(40), dirty: false } }, options)
          platform.state.backend = backend
          const { code, text } = await call(rollbackRun, '--to', commit, '--site', '--dry-run', ...ROLLBACK)
          assert.equal(code, 0, text)
          assert.equal(line.test(text), isNoted, text)
        }
      })

      test('a rollback of the site alone checks a backend that does not answer by its newest deployment, and says so when that cannot be read either', async t => {
        const { platform, repo, call } = await setup(t)
        const opens = repo.commit(listed(platform))
        const closed = repo.commit(listed(platform, { open: ['task', 'factory'] }))
        const room = new URL(platform.room).host
        platform.seed([opens, closed])
        Object.assign(platform.state, { site: { commit: closed, dirty: false }, backend: null, move: 'split' })
        const back = () => call(rollbackRun, '--to', opens, '--site', '--dry-run', ...ROLLBACK)
        const refused = await back()
        assert.equal(refused.code, 1, refused.text)
        assert.match(refused.text, new RegExp(`^refuse .*opens ${room}, which the backend at \\w{7} does not know`, 'm'))
        const line = new RegExp(`^note {4}not checked: whether the live backend knows ${room}, because its commit cannot be read\\. The site at \\w{7} sends people there`, 'm')
        assert.doesNotMatch(refused.text, line)
        platform.state.deployments = []
        const unread = await back()
        assert.equal(unread.code, 0, unread.text)
        assert.match(unread.text, line)
        platform.state.move = 'on'
        assert.doesNotMatch((await back()).text, line)
      })

      test('a rollback of the site alone says that the commit came from Railway when the backend does not answer and that commit knows the address', async t => {
        const line = host => new RegExp(`^note {4}the live backend did not say its commit, so whether it knows ${host} was checked with \\w{7}, which Railway deployed last$`, 'm')
        const { platform, repo, call } = await setup(t)
        const opens = repo.commit(listed(platform))
        const closed = repo.commit(listed(platform, { open: ['task', 'factory'] }))
        const room = new URL(platform.room).host
        platform.seed([closed, opens])
        Object.assign(platform.state, { site: { commit: closed, dirty: false }, backend: null, move: 'split' })
        const back = () => call(rollbackRun, '--to', opens, '--site', '--dry-run', ...ROLLBACK)
        const silent = await back()
        assert.equal(silent.code, 0, silent.text)
        assert.match(silent.text, line(room))
        platform.state.backend = opens
        assert.doesNotMatch((await back()).text, /which Railway deployed last/)
        for (const [secrets, isNoted] of [[SET, true], [{}, false]]) {
          const at = await stage(t, { secrets, site: { commit: 'f'.repeat(40), dirty: false } })
          at.platform.seed([at.commit])
          at.platform.state.backend = null
          const { code, text } = await at.call(rollbackRun, '--to', at.commit, '--site', '--dry-run', ...ROLLBACK)
          assert.equal(code, 0, text)
          assert.equal(line(new URL(at.platform.next).host).test(text), isNoted, text)
        }
      })

      test('on the first run of both parts one old answer, or one from the newer site, starts the 24 looks again', async t => {
        for (const [change, sign, state] of [[{ lapseAt: 12 }, 'lapse', / 302 to /], [{ staleAt: 14 }, 'stale', /the site serves \w{7} x1/]]) {
          const at = await broken(t)
          Object.assign(at.platform.state, change)
          const { code, text } = await back(at, '60')
          const { controls } = at.platform.state
          assert.ok(controls.indexOf('site') < controls.indexOf(sign) && controls.indexOf(sign) < controls.indexOf('rollback'), `${sign}: ${controls} ${text}`)
          const settled = text.split('\n').find(line => line.includes('24 looks in a row'))
          assert.match(settled ?? '', state, text)
          assert.equal(code, 0, text)
        }
      })

      test('a computer that cannot reach the old address stops before the backend and says to try another network', async t => {
        const first = await broken(t)
        const second = await stage(t, { secrets: SET })
        second.platform.state.site = { commit: second.without, dirty: false }
        for (const at of [first, second]) {
          const { backend } = at.platform.state
          at.platform.state.taskUp = false
          const { code, text } = await back(at, '1')
          assert.equal(code, 1, text)
          assert.match(text, /^note {4}127\.0\.0\.1:\d+ does not answer this computer at all, .*Try from another network$/m)
          assert.equal(at.platform.state.backend, backend)
        }
        assert.doesNotMatch((await back(await broken(t).then(at => { at.platform.state.broken = 'everything'; return at }), '1')).text, /another network/)
      })

      test('a site that cannot be read beside a backend older than it is asked by the pair on main, so the switch can be turned back', async t => {
        const { platform, repo, call, move, without } = await stage(t, { switch: 'on', secrets: SET })
        const older = repo.commit({ ...listed(platform, { before: false }), 'server/src/main.ts': 'export const s = 7\n' })
        repo.commit({ ...listed(platform, { next: 'known', before: false }), 'server/src/main.ts': 'export const s = 8\n' })
        platform.seed([without, older])
        platform.state.site = { commit: 'f'.repeat(40), dirty: false }
        for (const flags of [[], LOSE]) {
          const { code, text } = await call(rollbackRun, '--to', without, '--dry-run', ...flags, ...ROLLBACK)
          assert.equal(code, 1, text)
          assert.match(text, /^refuse .*Run node ci\/ops\.mjs move next back first, then this again$/m)
        }
        repo.commit(listed(platform, { next: 'main', before: false }))
        const past = await call(rollbackRun, '--to', without, '--dry-run', ...LOSE, ...ROLLBACK)
        assert.match(past.text, /^refuse .*rollback --to <the newest commit whose list has it as the next address> first, then node ci\/ops\.mjs move next back, then this again$/m)
        assert.ok(!past.text.includes(`--to ${older}`), past.text)
        await move('next', 'back')
        assert.equal(platform.state.switch, 'back')
      })

      test('while part 3 may be live and cannot be read, a rollback past part 2 names part 2 first, and that goes through', async t => {
        const { platform, repo, call, without, commit } = await stage(t, { switch: 'on', secrets: SET })
        repo.commit(listed(platform, { next: 'main' }))
        platform.state.site = { commit: 'f'.repeat(40), dirty: false }
        const { code, text } = await call(rollbackRun, '--to', without, '--dry-run', ...LOSE, ...ROLLBACK)
        assert.equal(code, 1, text)
        assert.match(text, new RegExp(`^refuse .*Run node ci/ops\\.mjs rollback --to ${commit} first, then node ci/ops\\.mjs move next back, then this again$`, 'm'))
        assert.doesNotMatch(text, /move next back first/)
        const out = await call(rollbackRun, '--to', commit, '--dry-run', ...ROLLBACK)
        assert.equal(out.code, 0, out.text)
        assert.match(out.text, /^Plan: site\./m)
      })

      test('while part 3 is on main and not live, what cannot be read goes by the live backend, then by Railway, and only last by main', async t => {
        const deaf = { broken: 'everything' }
        const silent = { ...deaf, downUntil: Infinity }
        for (const [change, tools, says] of [
          [deaf, {}, /This goes by \w{7}, which the live backend runs$/m],
          [silent, {}, /This goes by \w{7}, which Railway deployed last$/m],
        ]) {
          const { platform, repo, plan, move } = await stage(t, {}, { tools })
          repo.commit(listed(platform, { next: 'main' }))
          Object.assign(platform.state, change)
          await goes(plan, 'both', [], says)
          Object.assign(platform.state, { secrets: SET })
          await refuses(plan, 'both', [], /^refuse .*Pass --lose-new-address if you accept that$/m)
          await goes(plan, 'both', LOSE, /the site goes first/)
          const { text } = await move('next', 'back', '--dry-run')
          assert.match(text, says)
          assert.doesNotMatch(text, /^refuse/m)
        }
        const { platform, repo, move } = await stage(t, {}, { tools: { railwayListFails: true } })
        repo.commit(listed(platform, { next: 'main' }))
        Object.assign(platform.state, silent)
        const { text } = await move('next', 'back', '--dry-run')
        assert.match(text, /so this guesses with \w{7}, the newest commit on main$/m)
        assert.doesNotMatch(text, /^refuse/m)
      })

      test('both parts go back when nothing can be confirmed: the site first, although the runner changed', async t => {
        const at = await broken(t)
        const { code, text } = await back(at, '60')
        assert.match(text, /^Plan: site, then backend \(the site goes first, although the runner changed: /m)
        assert.match(text, /^Plan: .* for two minutes or more, computers look for the newer runner and do not find it\)\.$/m)
        assert.equal(at.platform.state.site.commit, at.without, text)
        assert.equal(at.platform.state.backend, at.without, text)
        assert.ok(at.platform.state.controls.indexOf('site') < at.platform.state.controls.indexOf('rollback'), text)
        assert.equal(code, 0, text)
      })

      test('the backend is not touched while the site is not confirmed, and the same command then finishes', async t => {
        const at = await broken(t)
        const { platform } = at
        const { broken: was, backend } = platform.state
        platform.state.broken = 'everything'
        const { code, text } = await back(at, '1')
        assert.equal(code, 1, text)
        assert.match(text, /^Rollback stopped at the site: /m)
        assert.equal(platform.state.backend, backend)
        assert.ok(!platform.state.controls.includes('rollback') && !platform.state.controls.includes('up'), text)
        platform.state.broken = was
        const again = await back(at, '60')
        assert.equal(platform.state.backend, at.without, again.text)
      })
    })

    describe('when the daily limit is used up', { concurrency: 4 }, () => {
      const SPLIT = { TASK_MOVE: 'split', SPLIT_SINCE: '1', NEXT_ADDRESS: 'on' }
      const PUT = 'npx --yes wrangler@4.173.1 secret put '
      const limitWhen = (state, key) => {
        let value = state[key]
        Object.defineProperty(state, key, { get: () => value, set: next => {
          value = next
          state.limitAfter = state.asked
        } })
      }

      for (const [args, stored, claim] of [[['next', 'back'], 'NEXT_ADDRESS', 'NEXT_ADDRESS=back. Whether .* leads to .* is'], [['on'], 'TASK_MOVE', 'TASK_MOVE=on. Whether the move is on is']]) {
        test(`move ${args.join(' ')} still stores its value, asks nothing again and says when to look`, async t => {
          const { platform, move, changes } = await known(t)
          Object.assign(platform.state, { switch: 'on', secrets: { ...SPLIT }, limitAfter: 0 })
          const { code, text } = await move(...args)
          assert.deepEqual([code, changes()], [1, [PUT + stored]], text)
          assert.ok(platform.state.asked <= 2, `${platform.state.asked} requests`)
          assert.match(text, new RegExp(`^stopped .*Error 1027.*\\nCloudflare took ${claim} not confirmed\\. The daily limit starts over at 00:00 UTC: look then with node ci/ops\\.mjs move\\.$`, 'm'))
          assert.doesNotMatch(text, /checks passed|checks failed|did not agree/)
        })
      }

      test('move next back keeps the refusal that comes from the product list of the backend', async t => {
        const { platform, repo, move, changes, commit } = await known(t)
        const links = repo.commit(listed(platform, { next: 'main' }))
        platform.seed([commit, links])
        Object.assign(platform.state, { switch: 'on', secrets: { ...SPLIT }, limitAfter: 0 })
        const { code, text } = await move('next', 'back')
        assert.deepEqual([code, changes()], [1, []], text)
        assert.match(text, /Roll that release back first, then this again$/m)
      })

      test('everything that is not a way back stops before it stores anything', async t => {
        for (const [args, secrets] of [[['next', 'ready'], SPLIT], [['next', 'on'], SPLIT], [['split'], SPLIT], [['off'], SPLIT], [['on'], {}]]) {
          const { platform, move, changes } = await known(t)
          Object.assign(platform.state, { switch: 'back', secrets: { ...secrets }, limitAfter: 0 })
          const { code, text } = await move(...args)
          assert.deepEqual([code, changes()], [1, []], `${args} ${text}`)
          assert.match(text, /^stopped .*Error 1027/m)
        }
      })

      test('move on stops without storing when the limit comes in its check of the addresses', async t => {
        const { platform, move, changes } = await setup(t)
        platform.state.limitAfter = 40
        const { code, text } = await move('on')
        assert.deepEqual([code, changes()], [1, []], text)
        assert.match(text, /^stopped .*Error 1027/m)
      })

      test('a limit right after a value was stored names the value, that it is not confirmed, and the way back', async t => {
        for (const [args, key, at, end] of [
          [['next', 'on'], 'switching', { switch: 'back' }, /^Cloudflare took NEXT_ADDRESS=on\. Whether .* leads to .* is not confirmed\. .* look then with node ci\/ops\.mjs move\. Go back with node ci\/ops\.mjs move next back\.$/m],
          [['next', 'back'], 'switching', { switch: 'on' }, /^Cloudflare took NEXT_ADDRESS=back\. Whether .* is not confirmed\. .* look then with node ci\/ops\.mjs move\.$/m],
          [['split'], 'next', { move: 'on' }, /^Cloudflare took SPLIT_SINCE=\d+ and TASK_MOVE=split\. Whether the move is split is not confirmed\. .* Go back with node ci\/ops\.mjs move on$/m],
          [['on'], 'next', { move: 'split' }, /^Cloudflare took TASK_MOVE=on\. Whether the move is on is not confirmed\. .* look then with node ci\/ops\.mjs move\.$/m],
        ]) {
          const { platform, move } = await known(t)
          Object.assign(platform.state, at)
          limitWhen(platform.state, key)
          const { code, text } = await move(...args)
          assert.equal(code, 1, text)
          assert.match(text, end)
          assert.equal(text.match(/Error 1027/g).length, 1)
        }
      })

      test('a limit in the smoke check says that every answer agreed', async t => {
        const { platform, call } = await known(t)
        platform.state.switch = 'on'
        const out = []
        const watched = (argv, io, options) => run(argv, { ...io, out: line => {
          out.push(line)
          if (line.startsWith('ok      every answer')) platform.state.limitAfter = platform.state.asked
        } }, options)
        const { code } = await call(watched, ...FAST, 'next', 'back')
        assert.equal(code, 1, out.join('\n'))
        assert.match(out.join('\n'), /^Cloudflare took NEXT_ADDRESS=back\. Every answer said so: .*\. The smoke check did not finish\. The daily limit starts over/m)
      })
    })

    test('a deploy looks at the next address three times, although it looks at the rest once', async t => {
      const { platform, repo, call } = await known(t)
      const sha = repo.commit({ 'app/src/App.jsx': 'export const a = 3\n' })
      const { code, text } = await call(deployRun, '--dry-run', '--commit', sha)
      assert.equal(code, 0, text)
      const asked = origin => Number(text.match(new RegExp(`^sent .*${new URL(origin).host} (\\d+)`, 'm'))[1])
      assert.equal(asked(platform.next), 3, text)
      platform.state.switching = { to: 'on', answers: -1000 }
      assert.match((await call(deployRun, '--dry-run', '--commit', sha)).text, /^next address: the switch is changing: /m)
    })

    test('an address that answers with an error does not say whether the switch is changing, and two that answer differently still do', async t => {
      const { platform, move, commit, host } = await known(t)
      platform.state.broken = commit
      assert.match((await move()).text, new RegExp(`^next address: the state of ${host('next')} is unknown: `, 'm'))
      platform.state.broken = null
      platform.state.flaky = 1
      assert.match((await move()).text, new RegExp(`^next address: the state of ${host('next')} is unknown: `, 'm'))
      platform.state.flaky = 0
      platform.state.switching = { to: 'on', answers: -1000 }
      assert.match((await move()).text, /^next address: the switch is changing: /m)
    })

    test('from a list that names the next address itself, a rollback goes to one that has both, and past it only in two steps', async t => {
      const { platform, repo, call, without, commit, host } = await known(t)
      const links = repo.commit(listed(platform, { next: 'main' }))
      platform.state.site = { commit: links, dirty: false }
      platform.state.switch = 'on'
      for (const part of ['site', 'backend']) {
        platform.seed([commit, links])
        const one = await call(rollbackRun, '--to', commit, `--${part}`, '--dry-run', ...ROLLBACK)
        assert.equal(one.code, 0, one.text)
        platform.seed([without, links])
        const both = await call(rollbackRun, '--to', without, `--${part}`, '--dry-run', ...ROLLBACK)
        assert.equal(both.code, 1, both.text)
        assert.match(both.text, new RegExp(`^refuse .*${host('next')}.*whose list has both addresses, run node ci/ops\\.mjs move next back, then this again$`, 'm'))
      }
    })

    test('a deploy of a list that names the next address itself is refused until the switch is on', async t => {
      const { platform, repo, call } = await known(t)
      repo.commit(listed(platform, { next: 'main' }))
      const early = await call(deployRun, '--dry-run')
      assert.match(early.text, /^refuse {2}the product list at \w{7} names .* as the address of Task, .*Run node ci\/ops\.mjs move next on first, then this again$/m)
      platform.state.switch = 'on'
      const later = await call(deployRun, '--dry-run')
      assert.equal(later.code, 0, later.text)
    })

    describe('a deploy that brings a new address of the main app', { concurrency: 4 }, () => {
      const UNREAD = 'f'.repeat(40)
      const RUNNER = { 'runner/package.json': JSON.stringify({ version: '0.2.3' }) }
      const ALONE = { files: {}, flags: ['--site'] }
      const RUNNER_FIRST = { files: RUNNER, flags: [] }
      const live = (platform, { site, backend, next }) => {
        platform.seed([backend])
        platform.state.backend = backend
        platform.state.site = { commit: site, dirty: false }
        platform.state.switch = next
      }

      for (const [name, at, expected] of [
        ['neither part knows the address yet', s => ({ site: s.without, backend: s.without, next: 'never' }), [/^refuse {2}the product list at \w{7} names .* and the live site \w{7} does not know that address yet\. Put one commit live on the site and the backend first/m, /^refuse {2}the live backend \w{7} does not know /m]],
        ['the switch is on and the backend was taken back by hand', s => ({ site: s.commit, backend: s.without, next: 'on' }), [/^refuse {2}the live backend \w{7} does not know .*, and nobody can sign in while the site alone names it\. Put one commit live on the site and the backend first/m]],
        ['the commit of the site cannot be read and the backend is older', s => ({ site: UNREAD, backend: s.without, next: 'on' }), [/^refuse {2}the product list at \w{7} names .* and the live site's commit cannot be read/m, /^refuse {2}the live backend \w{7} does not know /m]],
        ['the commit of the site cannot be read and the backend knows the address', s => ({ site: UNREAD, backend: s.commit, next: 'back' }), [/^refuse {2}the product list at \w{7} names .* and the live site's commit cannot be read, so whether people are sent there is unknown/m]],
        ['the commit of the backend cannot be read', s => ({ site: s.commit, backend: UNREAD, next: 'on' }), [/^refuse {2}the live backend's commit cannot be read, so whether it knows /m]],
        ['neither commit can be read', () => ({ site: UNREAD, backend: UNREAD, next: 'on' }), [/^refuse {2}the live backend's commit cannot be read, so whether it knows .*Deploy the backend first: node ci\/ops\.mjs deploy --backend$/m]],
      ]) {
        for (const [how, { files, flags }] of [['the site alone', ALONE], ['both parts, the site first because the runner changed', RUNNER_FIRST]]) {
          test(`is refused when ${name}: ${how}`, async t => {
            const stage = await known(t)
            const { platform, repo, call, changes } = stage
            repo.commit({ ...listed(platform, { next: 'main' }), ...files })
            live(platform, at(stage))
            for (const dry of [['--dry-run'], []]) {
              const { code, text } = await call(deployRun, ...flags, ...dry)
              assert.equal(code, 1, text)
              for (const one of expected) assert.match(text, one)
            }
            assert.deepEqual(changes(), [])
          })
        }
      }

      test('goes through once both parts know the address and the switch is on, whichever part goes first', async t => {
        const stage = await known(t)
        const { platform, repo, call, commit } = stage
        live(platform, { site: commit, backend: commit, next: 'on' })
        repo.commit(listed(platform, { next: 'main' }))
        for (const flags of [['--site'], []]) {
          const { code, text } = await call(deployRun, '--dry-run', ...flags)
          assert.equal(code, 0, text)
        }
        repo.commit(RUNNER)
        const { code, text } = await call(deployRun, '--dry-run')
        assert.equal(code, 0, text)
        assert.match(text, /^Plan: site, then backend/m)
      })

      test('the way out it names works: one commit that has both addresses goes live on both parts', async t => {
        const stage = await known(t)
        const { platform, repo, call, commit, without } = stage
        live(platform, { site: commit, backend: without, next: 'on' })
        repo.commit({ ...listed(platform, { next: 'main' }), ...RUNNER })
        repo.git('switch', '--quiet', '--detach', commit)
        const { code, text } = await call(deployRun, '--dry-run', '--commit', commit)
        assert.equal(code, 0, text)
        assert.match(text, /^Plan: backend\.$/m)
      })

      const flat = platform => next => listed(platform, { next, before: false, open: ['task', 'factory'] })
      const SETTLE = ['--wait', '60', '--poll', '0.02', '--settle-answers', '3', '--settle-gap', '0.02']

      test('after the switch, neither commit can be read: the backend goes first as it says, and then the site alone', async t => {
        const { platform, repo, call } = await known(t)
        repo.commit(flat(platform)('main'))
        const newer = repo.commit({ 'app/src/App.jsx': 'export const a = 2\n', 'server/src/main.ts': 'export const s = 2\n' })
        live(platform, { site: UNREAD, backend: UNREAD, next: 'on' })
        const BACKUP = ['--backup-taken', 'legan-20261223T110000Z.dump']
        const refused = await call(deployRun, '--site', '--dry-run')
        assert.equal(refused.code, 1, refused.text)
        assert.match(refused.text, /Deploy the backend first: node ci\/ops\.mjs deploy --backend$/m)
        const first = await call(deployRun, '--backend', ...BACKUP, ...SETTLE)
        assert.equal(platform.state.backend, newer, first.text)
        const then = await call(deployRun, '--site', ...SETTLE)
        assert.equal(platform.state.site.commit, newer, then.text)
        assert.equal(then.code, 0, then.text)
      })

      test('after the switch, a site that cannot be read is repaired by the site alone', async t => {
        const { platform, repo, call } = await known(t)
        const links = repo.commit(flat(platform)('main'))
        const newer = repo.commit({ 'app/src/App.jsx': 'export const a = 2\n' })
        live(platform, { site: UNREAD, backend: links, next: 'on' })
        const { code, text } = await call(deployRun, '--site', ...SETTLE)
        assert.equal(platform.state.site.commit, newer, text)
        assert.equal(code, 0, text)
      })

      test('says nothing about a deploy that keeps the address, also when a commit cannot be read', async t => {
        const stage = await known(t)
        const { platform, repo, call, commit } = stage
        const plain = repo.commit(listed(platform, { next: 'known', before: false }))
        const change = n => ({ 'app/src/App.jsx': `export const a = ${n}\n`, 'server/src/main.ts': `export const s = ${n}\n` })
        const goes = async at => {
          live(platform, at)
          for (const flags of [['--site'], ['--backup-taken', 'legan-20261223T110000Z.dump']]) {
            const { code, text } = await call(deployRun, '--dry-run', ...flags)
            assert.equal(code, 0, text)
          }
        }
        repo.commit(change(1))
        for (const at of [{ site: commit, backend: commit }, { site: UNREAD, backend: commit }, { site: commit, backend: UNREAD }, { site: UNREAD, backend: UNREAD }, { site: plain, backend: plain }]) await goes({ ...at, next: 'never' })
        const links = repo.commit(listed(platform, { next: 'main' }))
        repo.commit(change(2))
        for (const at of [{ site: links, backend: links }, { site: UNREAD, backend: links }, { site: links, backend: UNREAD }]) await goes({ ...at, next: 'on' })
      })
    })

    describe('a value of the switch from before', { concurrency: 4 }, () => {
      const SET = { NEXT_ADDRESS: 'x' }
      const SETTLE = ['--wait', '60', '--poll', '0.02', '--settle-answers', '3', '--settle-gap', '0.02']
      const BACKUP = ['--backup-taken', 'legan-20261223T110000Z.dump']
      const puts = changes => changes().filter(line => line.includes('secret put'))
      const older = async (t, change = {}, options) => {
        const stage = await known(t, options)
        const { platform, without } = stage
        platform.seed([without])
        Object.assign(platform.state, { site: { commit: without, dirty: false }, withoutSwitch: without, switch: 'on', secrets: SET, ...change })
        return stage
      }

      test('a site that brings the switch stores back first, so nobody is sent away by it', async t => {
        const { platform, call, changes, commit } = await older(t)
        const plan = await call(deployRun, '--site', '--dry-run')
        assert.equal(plan.code, 0, plan.text)
        assert.match(plan.text, /^ {2}before {3}printf back \| .* secret put NEXT_ADDRESS, in site\/: a value from before is still stored/m)
        assert.deepEqual(changes(), [])
        const { code, text } = await call(deployRun, '--site', ...SETTLE)
        assert.match(changes()[0], /secret put NEXT_ADDRESS$/)
        assert.equal(platform.state.site.commit, commit, text)
        assert.equal(platform.state.switch, 'back')
        assert.equal(code, 0, text)
      })

      for (const [how, files] of [['the runner did not change', {}], ['the runner changed', { 'runner/package.json': JSON.stringify({ version: '0.2.3' }) }]]) {
        test(`after both parts went back with on still stored, a deploy stores back before anything goes out: ${how}`, async t => {
          const { platform, repo, call } = await older(t)
          const newer = repo.commit({ 'app/src/App.jsx': 'export const a = 2\n', 'server/src/main.ts': 'export const s = 2\n', ...files })
          const { code, text } = await call(deployRun, ...SETTLE)
          assert.equal(platform.state.controls[0], 'move', text)
          assert.ok(platform.state.controls.includes('up') && platform.state.controls.includes('site'), text)
          assert.equal(platform.state.switch, 'back')
          assert.deepEqual([platform.state.site.commit, platform.state.backend, code], [newer, newer, 0], text)
        })
      }

      for (const [how, flags, files] of [['the site alone', ['--site'], {}], ['the runner changed', [], { 'runner/package.json': JSON.stringify({ version: '0.2.3' }) }]]) {
        test(`a site that cannot be read, a stored value and an older backend: the backend goes first, and that way works: ${how}`, async t => {
          for (const [options, why] of [[{}, 'NEXT_ADDRESS is stored'], [{ tools: { secretListFails: true } }, 'Cloudflare did not say whether NEXT_ADDRESS is stored']]) {
            const { platform, repo, call, changes, without } = await older(t, { site: { commit: 'f'.repeat(40), dirty: false }, withoutSwitch: null }, options)
            const newer = repo.commit({ 'app/src/App.jsx': 'export const a = 2\n', 'server/src/main.ts': 'export const s = 2\n', ...files })
            for (const backend of [without, 'f'.repeat(40)]) {
              platform.state.backend = backend
              const { code, text } = await call(deployRun, ...flags, ...BACKUP)
              assert.equal(code, 1, text)
              assert.match(text, new RegExp(`^refuse {2}the live site's commit cannot be read, and ${why}, so this site may send people to .*Deploy the backend first: node ci/ops\\.mjs deploy --backend$`, 'm'))
            }
            assert.deepEqual(changes(), [])
            platform.state.backend = without
            const first = await call(deployRun, '--backend', ...BACKUP, ...SETTLE)
            assert.doesNotMatch(first.text, /^refuse/m)
            assert.equal(platform.state.backend, newer, first.text)
            const then = await call(deployRun, '--site', ...SETTLE)
            assert.equal(platform.state.site.commit, newer, then.text)
          }
        })
      }

      for (const [how, flags, files] of [['the site alone', ['--site'], {}], ['the runner changed', [], { 'runner/package.json': JSON.stringify({ version: '0.2.3' }) }]]) {
        test(`a site that says it knows the switch over an older backend is not deployed first, and the way out works: ${how}`, async t => {
          for (const [options, why] of [[{}, 'NEXT_ADDRESS is stored'], [{ tools: { secretListFails: true } }, 'Cloudflare did not say whether NEXT_ADDRESS is stored']]) {
            const { platform, repo, call, changes, commit, without } = await older(t, { withoutSwitch: null }, options)
            platform.state.site = { commit, dirty: false }
            const newer = repo.commit({ 'app/src/App.jsx': 'export const a = 2\n', 'server/src/main.ts': 'export const s = 2\n', ...files })
            const { code, text } = await call(deployRun, ...flags)
            assert.equal(code, 1, text)
            assert.match(text, new RegExp(`^refuse {2}the live site ${commit.slice(0, 7)} follows NEXT_ADDRESS, and ${why}, so this site may send people to .*the live backend ${without.slice(0, 7)} does not know that address.*Deploy the backend first: node ci/ops\\.mjs deploy --backend$`, 'm'))
            assert.doesNotMatch(text, /printf back/)
            assert.deepEqual(changes(), [])
            const first = await call(deployRun, '--backend', ...SETTLE)
            assert.equal(platform.state.backend, newer, first.text)
            const then = await call(deployRun, ...flags, ...SETTLE)
            assert.equal(platform.state.site.commit, newer, then.text)
            assert.doesNotMatch(then.text, /^refuse|printf back/m)
          }
        })
      }

      test('the runner rule still sends the backend back to the site when no value is stored', async t => {
        const { repo, call } = await older(t, { site: { commit: 'f'.repeat(40), dirty: false }, switch: 'never', secrets: {} })
        repo.commit({ 'server/src/main.ts': 'export const s = 2\n', 'runner/package.json': JSON.stringify({ version: '0.2.3' }) })
        const { code, text } = await call(deployRun, '--backend', '--dry-run')
        assert.equal(code, 1, text)
        assert.match(text, /^refuse {2}the runner changed and the Worker does not serve origin\/main yet/m)
        assert.equal((await call(deployRun, '--dry-run', ...BACKUP)).code, 0)
      })

      test('nothing goes out when back cannot be stored, or when Cloudflare does not say whether a value is stored', async t => {
        const failing = await older(t, {}, { tools: { secretFails: true } })
        const failed = await failing.call(deployRun, '--site', ...SETTLE)
        assert.equal(failed.code, 1, failed.text)
        assert.equal(failing.platform.state.site.commit, failing.without)
        const silent = await older(t, {}, { tools: { secretListFails: true } })
        const { code, text } = await silent.call(deployRun, '--site')
        assert.equal(code, 1, text)
        assert.match(text, /^refuse {2}Cloudflare did not say whether NEXT_ADDRESS is stored/m)
        assert.deepEqual(silent.changes(), [])
      })

      test('nothing is stored when no value is there, when the live site knows the switch, or when its commit cannot be read', async t => {
        const never = await older(t, { switch: 'never', secrets: {} })
        const first = await never.call(deployRun, '--site', ...SETTLE)
        assert.equal(first.code, 0, first.text)
        assert.deepEqual(puts(never.changes), [])
        for (const [site, note] of [[null, false], ['f'.repeat(40), true]]) {
          const { platform, repo, call, changes, commit } = await known(t)
          Object.assign(platform.state, { switch: 'on', secrets: SET, site: { commit: site ?? commit, dirty: false } })
          repo.commit({ 'app/src/App.jsx': 'export const a = 2\n' })
          const { code, text } = await call(deployRun, '--site', ...SETTLE)
          assert.equal(code, 0, text)
          assert.equal(/^note {4}NEXT_ADDRESS is stored, and its value goes on applying after this deploy$/m.test(text), note, text)
          assert.deepEqual(puts(changes), [])
          assert.equal(platform.state.switch, 'on')
        }
      })

      test('next back works while the commit of the live site cannot be read and main already names the next address', async t => {
        const { platform, repo, move } = await known(t)
        repo.commit(listed(platform, { next: 'main' }))
        Object.assign(platform.state, { switch: 'on', secrets: SET, site: { commit: 'f'.repeat(40), dirty: false } })
        const { text } = await move('next', 'back')
        assert.equal(platform.state.switch, 'back', text)
        assert.match(text, /leads to .*, whose pages ask it for text left there/)
      })
    })
  })
})
