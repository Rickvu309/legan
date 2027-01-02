import { join } from 'node:path'
import { finishIssue, inspectBuild, losingAnswers, missingRecord, outsideAgent, press, reached, tryEveryTool } from './outsideAgent.mjs'
import assert from 'node:assert/strict'
import { alive } from '../../../runner/home.mjs'
import { request } from 'node:http'
import { connect } from 'node:net'
import { CHECKS, changeRemote, checkoutState, git, pullRequests } from './bench.mjs'
import { setMode } from './state.mjs'
import { createWorld, requestId, sleep, until } from './world.mjs'
import { FEEDBACK, HALF as HALF_PATH, LIST, fakeSecrets } from './work.mjs'
import { sharedBuilds } from './shared-builds.mjs'

const branches = w => git(w.bench.checkout, 'for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads').split('\n')
const statuses = attempt => attempt.evidence.checks.map(check => check.status)
const refused = (answer, status) => {
  assert.equal(answer.status, status, `${answer.code} ${answer.message}`)
  assert.ok(answer.message, 'a refusal says why')
  return answer
}

async function built(w, steps, name = 'build') {
  const target = await w.connect(name)
  const order = await w.order(steps)
  const { status, code, message } = await w.press(order, target)
  assert.equal(status, 200, `${code} ${message}`)
  return { target, order, attempt: await w.ended(order) }
}

const ending = attempt => ({ ...attempt, unfinished: undefined })
const keptCode = (w, order, n) => until(async () => (await w.attempt(order, n)).unfinished?.commit, 'its unfinished code to be kept', 60_000)

const dropKept = w => {
  const kept = git(w.bench.checkout, 'for-each-ref', '--format=%(refname)', 'refs/legan-unfinished/').split('\n').filter(Boolean)
  assert.ok(kept.length, 'the computer holds unfinished code')
  for (const ref of kept) git(w.bench.checkout, 'update-ref', '-d', ref)
  git(w.bench.checkout, 'worktree', 'prune')
  git(w.bench.checkout, 'reflog', 'expire', '--expire=now', '--all')
  git(w.bench.checkout, 'prune', '--expire=now')
}

async function agentStarted(w, name, ms = 20_000) {
  return until(async () => w.agentCalls(name).at(-1), `an agent on the ${name} computer`, ms)
}

async function accepted(w, steps = 'good') {
  const made = await built(w, steps)
  assert.equal(made.attempt.state, 'done', made.attempt.error)
  await w.accept(made.order)
  assert.equal(await w.stage(made.order), 'accepted')
  return made
}

const pulls = w => pullRequests(w.bench.computers.build.home)

const answers = (host, port) => new Promise(resolve => {
  const socket = connect({ host, port, timeout: 1500 })
  socket.once('connect', () => { socket.destroy(); resolve(true) })
  for (const event of ['error', 'timeout']) socket.once(event, () => { socket.destroy(); resolve(false) })
})

const knock = (address, { from, grant }) => new Promise((resolve, reject) => {
  const [host, port] = address.split(':')
  const req = request({ host, port, localAddress: from, agent: false, path: '/run', timeout: 20_000, headers: { connection: 'Upgrade', upgrade: 'legan-proxy', 'x-legan-proxy': '1', ...(grant && { authorization: `Bearer ${grant}` }) } })
  req.on('error', reject).on('timeout', () => req.destroy(new Error('the proxy did not answer')))
  req.on('response', res => { res.resume(); resolve({ status: res.statusCode }) })
  req.on('upgrade', (res, socket) => resolve({ status: 101, proof: res.headers['x-legan-proof'], close: () => socket.destroy() }))
  req.end()
})

async function lent(w) {
  const build = await w.connect('build')
  const account = await w.connect('account', { repository: false })
  const proxy = await w.lend('account')
  return { proxy, build, account, target: { machine: build.machine, account: account.account } }
}

const FAILED_DELIVERIES = {
  'push refused': { reason: 'push_refused', break: w => changeRemote(w.bench.dir, 'refuse-push'), mend: w => changeRemote(w.bench.dir, 'accept-push') },
  'remote gone': { break: w => changeRemote(w.bench.dir, 'lose'), mend: w => changeRemote(w.bench.dir, 'restore') },
  'gh missing': { reason: 'gh_missing', break: w => setMode(w.bench.computers.build.home, 'gh', 'missing') },
  'gh signed out': { reason: 'gh_signed_out', break: w => setMode(w.bench.computers.build.home, 'gh', 'signed_out') },
  'GitHub refuses': { reason: 'pull_request_refused', break: w => setMode(w.bench.computers.build.home, 'gh', 'refused') },
  'GitHub offline': { break: w => setMode(w.bench.computers.build.home, 'gh', 'offline') },
}

export const SCENARIOS = {
  'shared-computer': { what: 'two starters build on one shared computer, and the second delivers their build', checks: [], run: sharedBuilds },
  'review-then-second-attempt': {
    what: 'asking for changes sends the feedback to a second attempt, and accepting that one leaves the first and its review as they were',
    async run(w) {
      const { target, order, attempt } = await built(w, 'fix')
      assert.deepEqual(statuses(attempt), ['passed', 'failed'])
      refused(await w.press(order, target), 409)
      refused(await w.deliver(order), 409)
      const empty = refused(await w.review(order, 1, { decision: 'changes_requested' }), 422)
      assert.equal(empty.code, 'change_required')
      const asked = await w.review(order, 1, { decision: 'changes_requested', note: `An item that sits ${FEEDBACK} must be listed.`, criteria: [{ id: 'low', verdict: 'unmet' }] })
      assert.equal(asked.status, 200, asked.message)
      assert.equal(await w.stage(order), 'changes_requested')
      const first = await w.attempt(order)
      const said = await w.events(first.run)
      assert.equal((await w.press(order, target)).status, 200)
      const second = await w.ended(order, 2)
      assert.equal(second.state, 'done', second.error)
      assert.deepEqual(statuses(second), ['passed', 'passed'])
      assert.equal(await w.stage(order), 'review')
      await w.accept(order, 2)
      assert.equal(await w.stage(order), 'accepted')
      assert.deepEqual(await w.attempt(order), first)
      assert.deepEqual(await w.events(first.run), said)
      assert.deepEqual(await w.read('workReviews', asked.data.review.id), (({ ...rest }) => rest)(asked.data.review))
      assert.equal((await w.read('workOrders', order)).acceptedAttempt, second.id)
      assert.equal((await w.deliveries(order)).length, 0, 'accepting delivers nothing by itself')
      const late = refused(await w.review(order, 1, { decision: 'accepted', after: first.review, acceptUnproved: true }), 409)
      return `late review of attempt 1: "${late.message}"`
    },
  },
  'accept-says-what-is-unproved': {
    what: 'accepting over a failed check is refused until the person says so, and the review keeps what was not proved',
    async run(w) {
      const { order } = await built(w, 'bad')
      const answer = refused(await w.review(order, 1, { decision: 'accepted', criteria: [{ id: 'low', verdict: 'met' }] }), 422)
      assert.equal(answer.code, 'unproved')
      assert.equal(await w.stage(order), 'review')
      const { unproved } = await w.accept(order)
      assert.ok(unproved.some(gap => gap.kind === 'check' && gap.status === 'failed'), JSON.stringify(unproved))
    },
  },
  'accept-unseen-changes': {
    what: 'accepting changes the person was not shown is refused until they say so, though every check passed',
    async run(w) {
      const { order, attempt } = await built(w, 'good')
      assert.deepEqual(statuses(attempt), ['passed', 'passed'])
      const met = { decision: 'accepted', criteria: [{ id: 'low', verdict: 'met' }] }
      const unseen = refused(await w.review(order, 1, { ...met, changesShown: false }), 422)
      assert.equal(unseen.code, 'unproved')
      assert.equal(await w.stage(order), 'review')
      const seen = await w.review(order, 1, met)
      assert.equal(seen.status, 200, seen.message)
      assert.deepEqual(seen.data.review.unproved, [])
    },
  },
  'review-twice': {
    what: 'an accept and a request for changes at the same moment give one review, and the other is told',
    async run(w) {
      const { order } = await built(w, 'good')
      const both = await Promise.all([w.review(order, 1, { decision: 'accepted', acceptUnproved: true }), w.review(order, 1, { decision: 'changes_requested', note: 'Change it.' })])
      assert.deepEqual(both.map(answer => answer.status).sort(), [200, 409])
      const [won] = both.filter(answer => answer.status === 200)
      assert.equal(await w.stage(order), won.data.review.decision)
      assert.equal((await w.all('workReviews')).length, 1)
    },
  },
  deliver: {
    what: 'delivery pushes the accepted commit and opens one pull request that names every revision',
    async run(w) {
      const { order, attempt } = await accepted(w)
      const before = checkoutState(w.bench.checkout)
      const both = await Promise.all([w.deliver(order), w.deliver(order), w.deliver(order)])
      assert.deepEqual(both.map(answer => answer.status), [200, 200, 200])
      const done = await w.delivered(order)
      assert.equal(done.state, 'delivered', done.error)
      assert.equal(await w.stage(order), 'delivered')
      assert.equal(pulls(w).length, 1)
      const [pull] = pulls(w)
      assert.equal(git(w.bench.remote, 'rev-parse', attempt.evidence.branch), attempt.evidence.head)
      assert.equal(pull.headRefName, attempt.evidence.branch)
      assert.match(pull.title, /WO-1/)
      assert.deepEqual(pull.acts, [], 'nothing a person wrote notifies anyone or closes an issue on GitHub')
      for (const part of ['WO-1', 'BP-1', 'REQ-1', 'The low-stock check passes', attempt.evidence.head.slice(0, 7)]) assert.ok(pull.body.includes(part), `the pull request names ${part}`)
      assert.match(pull.body, /[Rr]evision 1/)
      assert.doesNotMatch(pull.body, /o•••|owner@|build-computer|Generated with|Co-Authored/)
      assert.deepEqual(done.pullRequest.url, pull.url)
      assert.deepEqual(checkoutState(w.bench.checkout), before)
      assert.equal((await w.deliveries(order)).length, 1)
      return pull.title
    },
  },
  'failed-deliveries': {
    what: 'each way a delivery fails says why, leaves the work accepted and undelivered, and works when tried again',
    async run(w) {
      const target = await w.connect('build')
      const said = []
      for (const [name, how] of Object.entries(FAILED_DELIVERIES)) {
        const order = await w.order('good')
        await w.press(order, target)
        assert.equal((await w.ended(order)).state, 'done')
        await w.accept(order)
        const opened = pulls(w).length
        how.break(w)
        assert.equal((await w.deliver(order)).status, 200)
        const failure = await w.delivered(order)
        assert.equal(failure.state, 'failed', name)
        if (how.reason) assert.equal(failure.reason, how.reason, name)
        assert.ok(failure.error, name)
        said.push(`\n     ${name}: ${failure.reason}, "${failure.error}"`)
        assert.equal(await w.stage(order), 'delivery_failed')
        assert.equal(pulls(w).length, opened, name)
        if (how.mend) how.mend(w)
        else setMode(w.bench.computers.build.home, 'gh', 'ready')
        assert.equal((await w.deliver(order)).status, 200)
        const retried = await w.delivered(order, 2)
        assert.equal(retried.state, 'delivered', `${name}, tried again: ${retried.error}`)
        assert.equal(pulls(w).length, opened + 1, name)
        assert.equal((await w.deliveries(order))[0].state, 'failed', 'the failure is kept')
      }
      return said.join('')
    },
  },
  'lost-answer': {
    what: 'GitHub opened the pull request but the answer was lost: trying again finds it and opens no second one',
    async run(w) {
      const { order } = await accepted(w)
      setMode(w.bench.computers.build.home, 'gh', 'lost-answer')
      await w.deliver(order)
      const first = await w.delivered(order)
      setMode(w.bench.computers.build.home, 'gh', 'ready')
      if (first.state === 'failed') {
        await w.deliver(order)
        const second = await w.delivered(order, 2)
        assert.equal(second.state, 'delivered', second.error)
      }
      assert.equal(pulls(w).length, 1)
      return `first delivery: ${first.state}`
    },
  },
  'branch-taken': {
    what: 'someone else\'s commits on the same branch are never overwritten',
    async run(w) {
      const { order, attempt } = await accepted(w)
      const theirs = changeRemote(w.bench.dir, 'occupy', attempt.evidence.branch)
      await w.deliver(order)
      const done = await w.delivered(order)
      assert.equal(git(w.bench.remote, 'rev-parse', attempt.evidence.branch), theirs, 'their commit is still there')
      assert.deepEqual([done.state, done.reason], ['failed', 'branch_moved'], done.error)
      assert.equal(await w.stage(order), 'delivery_failed')
      assert.equal(pulls(w).length, 0, 'no pull request opens on their work')
    },
  },
  'computer-lost-while-delivering': {
    what: 'a computer killed during delivery never leaves the work shown as delivered, and trying again ends in one pull request',
    async run(w) {
      const { order, attempt } = await accepted(w)
      await w.deliver(order)
      await w.lose('build')
      const now = await w.stage(order)
      assert.ok(['delivering', 'delivery_failed'].includes(now), now)
      await w.start('build')
      const first = await w.delivered(order, 1, 150_000)
      if (first.state === 'failed') {
        assert.ok(['machine_offline', 'runner_restarted'].includes(first.reason), `${first.reason}: ${first.error}`)
        assert.equal(await w.stage(order), 'delivery_failed')
        assert.equal((await w.deliver(order)).status, 200)
        const second = await w.delivered(order, 2)
        assert.equal(second.state, 'delivered', second.error)
      }
      assert.equal(await w.stage(order), 'delivered')
      assert.equal(pulls(w).length, 1)
      assert.equal(git(w.bench.remote, 'rev-parse', attempt.evidence.branch), attempt.evidence.head, 'GitHub holds the accepted commit')
    },
  },
  'proxy-build': {
    what: 'a build uses the account on the other computer: the agent runs there only, and the checks run here',
    async run(w) {
      const { target, proxy } = await lent(w)
      const before = checkoutState(w.bench.checkout)
      const order = await w.order('good')
      const pressed = await w.press(order, target)
      assert.equal(pressed.status, 200, pressed.message)
      const attempt = await w.ended(order)
      assert.equal(attempt.state, 'done', attempt.error)
      assert.deepEqual(statuses(attempt), ['passed', 'passed'])
      assert.deepEqual([w.agentCalls('account').length, w.agentCalls('build').length], [1, 0])
      assert.deepEqual([attempt.target.machineName, attempt.target.accountMachineName], ['build-computer', 'account-computer'])
      assert.deepEqual(checkoutState(w.bench.checkout), before)
      assert.doesNotMatch(JSON.stringify([attempt, await w.events(attempt.run)]), /127\.77|grant/i, 'no address or grant is kept')
      const [host, port] = proxy.address.split(':')
      assert.equal(host, w.bench.computers.account.address)
      assert.equal(await answers(host, Number(port)), true)
      if (process.platform === 'linux') for (const other of ['127.0.0.1', w.bench.computers.build.address]) assert.equal(await answers(other, Number(port)), false, `it also listens on ${other}`)
    },
  },
  'proxy-permission': {
    what: 'reaching the proxy gives nothing: only the right computer opens it, once, in time, with a permission it opened first',
    async run(w) {
      const { target, proxy, account } = await lent(w)
      for (const { machine } of [target, account]) await w.must('PUT', `/machines/${machine}/at-once`, { atOnce: 3 })
      const mine = w.bench.computers.build.address
      await w.lose('build')
      const held = []
      const grantFor = async () => {
        const order = await w.order('good')
        const pressed = await w.press(order, target)
        assert.equal(pressed.status, 200, pressed.message)
        const run = await w.claim('build', order, held)
        held.push(run.id)
        return run.work.proxy.grant
      }
      const open = grant => w.asComputer('build', '/grants/open', { grant, address: mine })
      const no = async (name, knocked) => assert.ok((await knocked).status >= 400, `${name} was let in`)
      assert.equal((await fetch(`http://${proxy.address}/`)).status, 404)
      await no('a request with no permission', knock(proxy.address, { from: mine }))
      const grant = await grantFor()
      await no('a made-up permission', knock(proxy.address, { from: mine, grant: `${grant.slice(0, -4)}AAAA` }))
      await no('a permission nobody opened', knock(proxy.address, { from: mine, grant }))
      const { status, data } = await open(grant)
      assert.equal(status, 200)
      if (process.platform === 'linux') await no('a stolen permission from another address', knock(proxy.address, { from: '127.0.0.9', grant }))
      assert.ok((await w.asComputer('build', '/grants/redeem', { grant, session: '00000000-0000-4000-8000-000000000000', address: mine, signedIn: [] })).status >= 400, 'the build computer redeemed its own permission')
      const right = await knock(proxy.address, { from: mine, grant })
      assert.deepEqual([right.status, right.proof], [101, data.proof])
      await no('a permission in use', knock(proxy.address, { from: mine, grant }))
      right.close()
      await sleep(1000)
      await no('a used permission', knock(proxy.address, { from: mine, grant }))
      const late = await grantFor()
      await open(late)
      const changed = await w.database("update machines_grants set opened_at = opened_at - interval '3 minutes' where redeemed_at is null and ended_at is null and run_id = $1 returning id", [held.at(-1)])
      assert.equal(changed.length, 1)
      await no('a permission older than two minutes', knock(proxy.address, { from: mine, grant: late }))
      const canceled = await grantFor()
      await open(canceled)
      await w.must('POST', `/runs/${held.at(-1)}/stop`, {})
      await no('a permission of a stopped run', knock(proxy.address, { from: mine, grant: canceled }))
      assert.equal(w.agentCalls('account').length, 0)
    },
  },
  'proxy-failures': {
    what: 'proxy off, account computer gone and account expired each fail with their own reason and never use another account',
    async run(w) {
      const { target } = await lent(w)
      const said = []
      const attempt = async (name, reasons) => {
        const order = await w.order('good')
        const pressed = await w.press(order, target)
        const end = pressed.status === 200 ? await w.ended(order, 1, 90_000) : { state: 'refused', reason: pressed.code, error: pressed.message }
        assert.ok(reasons.includes(end.reason), `${name}: ${end.state} ${end.reason} ${end.error}`)
        assert.ok(end.error)
        said.push(`\n     ${name}: ${end.state}, ${end.reason}, "${end.error}"`)
      }
      setMode(w.bench.computers.account.home, 'claude', 'expired')
      await attempt('expired', ['account_expired'])
      setMode(w.bench.computers.account.home, 'claude', 'ready')
      await w.legan('account', ['proxy', 'off'])
      await sleep(12_000)
      await attempt('proxy off', ['proxy_off'])
      await w.legan('account', ['proxy', 'on'])
      await until(async () => (await w.computer('account')).proxy, 'the proxy to come back')
      await w.lose('account')
      await attempt('gone', ['proxy_unreachable', 'machine_offline'])
      assert.equal(w.agentCalls('build').length, 0)
      return said.join('')
    },
  },
  'proxy-off-at-once': {
    what: 'once "legan proxy off" says the proxy is off, a run pressed right after it does not use the account',
    async run(w) {
      const { target } = await lent(w)
      const said = await w.legan('account', ['proxy', 'off'])
      assert.match(said, /The proxy is off/)
      const order = await w.order('good')
      const pressed = await w.press(order, target)
      if (pressed.status === 200) {
        const attempt = await w.ended(order)
        assert.deepEqual([attempt.state, attempt.reason], ['failed', 'proxy_off'], attempt.error)
      } else assert.equal(refused(pressed, 409).code, 'proxy_off')
      for (const name of ['account', 'build']) assert.equal(w.agentCalls(name).length, 0, name)
    },
  },
  'proxy-revoked-mid-run': {
    what: 'disconnecting the account, or removing its computer, mid-run ends the agent over there',
    async run(w) {
      const { target, account } = await lent(w)
      for (const [name, path] of [['disconnect', `/machines/${account.machine}/accounts/${account.account}`], ['remove', `/machines/${account.machine}`]]) {
        const order = await w.order('stall')
        const pressed = await w.press(order, target)
        assert.equal(pressed.status, 200, pressed.message)
        const started = w.agentCalls('account').length
        const call = await until(async () => w.agentCalls('account').length > started && w.agentCalls('account').at(-1), 'an agent on the account computer')
        await w.must('DELETE', path)
        const attempt = await w.ended(order, 1, 60_000)
        assert.equal(attempt.state, 'failed', name)
        assert.ok(['account_disconnected', 'machine_revoked'].includes(attempt.reason), `${name}: ${attempt.reason} ${attempt.error}`)
        await until(() => !alive(call.pid), `the agent to end after ${name}`, 30_000)
        if (name === 'disconnect') {
          await w.connectAccount('account', account.machine)
        }
      }
    },
  },
  'evidence-matches-git': {
    what: 'the evidence equals what Git says on the computer, the agent\'s list stands beside it, and the owner\'s files are untouched',
    async run(w) {
      const target = await w.connect('build')
      const before = checkoutState(w.bench.checkout)
      const order = await w.order('good')
      await w.press(order, target)
      const { state, evidence, review, error, said: list, summary, criteria } = await w.ended(order)
      assert.equal(state, 'done', error)
      assert.deepEqual(list.criteria, [{ id: criteria[0].id, claim: 'done', places: [{ path: 'src/stock.mjs', found: true }, { path: 'test/stock.mjs', found: true, words: 'test/stock.mjs: lists what to reorder' }, { path: 'src/reorder.mjs', found: false }] }])
      assert.deepEqual([list.decisions.length, list.alsoFound, summary.includes('```')], [1, LIST.alsoFound, false])
      assert.deepEqual(checkoutState(w.bench.checkout), before)
      assert.deepEqual(statuses({ evidence }), ['passed', 'passed'])
      assert.equal(evidence.base, git(w.bench.remote, 'rev-parse', 'main'))
      assert.equal(evidence.head, git(w.bench.checkout, 'rev-parse', evidence.branch))
      assert.match(evidence.branch, /^legan\/wo-1-attempt-1-[0-9a-f]{6}$/)
      const said = git(w.bench.checkout, 'diff', '--name-only', evidence.base, evidence.head).split('\n').sort()
      assert.deepEqual(evidence.files.map(file => file.path).sort(), said)
      const patch = await w.download(evidence.patch)
      assert.match(patch.text, /\+export const lowStock/)
      assert.equal(review, null)
      assert.equal(await w.stage(order), 'review')
      assert.equal(git(w.bench.remote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads'), 'main', 'nothing is pushed before it is accepted')
    },
  },
  'failed-check-stays-failed': {
    what: 'an agent that claims success over a failing check, and one that breaks a passing check, both show the failure',
    async run(w) {
      const { target, attempt } = await built(w, 'bad')
      assert.deepEqual(statuses(attempt), ['passed', 'failed'])
      assert.match((await w.download(attempt.evidence.checks[1].log)).text, /missing Ly giấy 12oz/)
      const order = await w.order('break')
      await w.press(order, target)
      assert.deepEqual(statuses(await w.ended(order)), ['failed', 'passed'])
    },
  },
  'missing-command': {
    what: 'a check whose command does not exist is not passed, and says so',
    checks: [CHECKS.absent],
    async run(w) {
      const { attempt } = await built(w, 'good')
      const [check] = attempt.evidence.checks
      assert.equal(check.status, 'failed')
      assert.match(check.reason ?? '', /not found/)
    },
  },
  'no-sandbox': {
    what: 'on a computer with no sandbox every check is not run, with the reason',
    async run(w) {
      setMode(w.bench.computers.build.home, 'bwrap', 'blocked')
      const { attempt } = await built(w, 'good')
      assert.equal(attempt.state, 'done', attempt.error)
      assert.deepEqual(statuses(attempt), ['not_run', 'not_run'])
      for (const check of attempt.evidence.checks) assert.ok(check.reason)
    },
  },
  'changed-check-is-named': {
    what: 'an agent that rewrites the check to pass is named beside the check',
    async run(w) {
      const { attempt } = await built(w, 'tamper')
      assert.equal(attempt.evidence.checks[1].status, 'passed')
      assert.match(attempt.evidence.checks[1].reason ?? '', /checks\/low-stock\.mjs/)
    },
  },
  'no-change': {
    what: 'an agent that changes nothing fails with its reason, though it claimed success',
    async run(w) {
      const { attempt } = await built(w, 'nothing')
      assert.deepEqual([attempt.state, attempt.reason], ['failed', 'no_changes'])
    },
  },
  'fail-then-retry': {
    what: 'a failed and a crashed attempt stay as they were when the third one succeeds',
    async run(w) {
      const { target, order, attempt } = await built(w, 'fail,crash,good')
      assert.equal(attempt.state, 'failed')
      const kept = await w.events(attempt.run)
      assert.equal((await w.press(order, target)).status, 200)
      const second = await w.ended(order, 2)
      assert.equal(second.state, 'failed')
      await w.press(order, target)
      const third = await w.ended(order, 3)
      assert.equal(third.state, 'done', third.error)
      assert.deepEqual(ending(await w.attempt(order, 1)), ending(attempt))
      assert.deepEqual(ending(await w.attempt(order, 2)), ending(second))
      assert.deepEqual(await w.events(attempt.run), kept)
      assert.equal(new Set([attempt.run, second.run, third.run]).size, 3)
      assert.equal(await w.stage(order), 'review')
    },
  },
  question: {
    what: 'a question pauses the attempt, and the answer goes on with the same attempt',
    async run(w) {
      const { order, attempt } = await built(w, 'ask,good')
      assert.equal(attempt.state, 'waiting_input')
      assert.equal(await w.stage(order), 'needs_input')
      await w.must('POST', `/runs/${attempt.run}/answer`, { requestId: requestId(), text: 'No, leave it out.' })
      const done = await w.reached(order, 1, ['done', 'failed'], 60_000)
      assert.equal(done.state, 'done', done.error)
      assert.equal(await w.attempt(order, 2), null)
      assert.match(w.agentCalls('build').at(-1).prompt, /No, leave it out/)
    },
  },
  'question-keeps-code': {
    what: 'what the agent wrote before its question is in the folder after the answer, and its prompt says so',
    async run(w) {
      const { order, attempt } = await built(w, 'askhalf,half')
      assert.equal(attempt.state, 'waiting_input')
      await keptCode(w, order, 1)
      await w.must('POST', `/runs/${attempt.run}/answer`, { requestId: requestId(), text: 'No, leave it out.' })
      const done = await w.reached(order, 1, ['done', 'failed'], 60_000)
      assert.equal(done.state, 'done', done.error)
      assert.equal(done.resumed, undefined)
      assert.ok(done.evidence.files.some(file => file.path === HALF_PATH), 'the file from before the question is part of the result')
      assert.match(w.agentCalls('build').at(-1).prompt, /already holds what you had changed by then[^]*No, leave it out/)
    },
  },
  'question-code-gone': {
    what: 'when the computer no longer has the code from before the question, the build starts again without it, once, and says so',
    async run(w) {
      const { order, attempt } = await built(w, 'askhalf,good')
      await keptCode(w, order, 1)
      dropKept(w)
      await w.must('POST', `/runs/${attempt.run}/answer`, { requestId: requestId(), text: 'No, leave it out.' })
      const done = await w.reached(order, 1, ['done', 'failed'], 60_000)
      assert.equal(done.state, 'done', done.error)
      assert.deepEqual(done.resumed, { why: 'commit_gone' })
      assert.ok(!done.evidence.files.some(file => file.path === HALF_PATH))
      assert.equal(w.agentCalls('build').length, 2, 'the agent starts once for the question and once for the answer')
      assert.match(w.agentCalls('build').at(-1).prompt, /Nothing you changed then was kept/)
    },
  },
  'question-on-pull-request': {
    what: 'a build that updates a pull request goes on from its code after an answer, on top of the pull request',
    async run(w) {
      const { target, order } = await accepted(w, 'good,askhalf,half')
      await w.deliver(order)
      assert.equal((await w.delivered(order)).state, 'delivered')
      const { review: after } = await w.attempt(order)
      const asked = await w.review(order, 1, { decision: 'changes_requested', after, note: 'Write a note about the threshold.' })
      assert.equal(asked.status, 200, asked.message)
      const pressed = await w.press(order, target)
      assert.equal(pressed.status, 200, pressed.message)
      const question = await w.ended(order, 2)
      assert.equal(question.state, 'waiting_input', question.error)
      await keptCode(w, order, 2)
      await w.must('POST', `/runs/${question.run}/answer`, { requestId: requestId(), text: 'No, leave it out.' })
      const done = await w.reached(order, 2, ['done', 'failed'], 60_000)
      assert.equal(done.state, 'done', done.error)
      assert.deepEqual([done.onto, done.resumed], [question.onto, undefined])
      assert.ok(done.onto.number)
      assert.ok(git(w.bench.checkout, 'ls-tree', '-r', '--name-only', done.evidence.head).split('\n').includes(HALF_PATH), 'the file from before the question is part of the result')
      assert.match(w.agentCalls('build').at(-1).prompt, /already holds what you had changed by then/)
    },
  },
  'press-twice': {
    what: 'five presses at once, with one request and with five, make one attempt, one run and one agent',
    async run(w) {
      const target = await w.connect('build')
      const order = await w.order('good')
      const request = requestId()
      const same = await Promise.all(Array.from({ length: 5 }, () => w.press(order, target, request)))
      assert.deepEqual(same.map(answer => answer.status), [200, 200, 200, 200, 200])
      assert.equal(new Set(same.map(answer => answer.data.attempt.run)).size, 1)
      await w.ended(order)
      const second = await w.order('good')
      const other = await Promise.all(Array.from({ length: 5 }, () => w.press(second, target)))
      assert.deepEqual(other.map(answer => answer.status).sort(), [200, 409, 409, 409, 409])
      for (const answer of other.filter(each => each.status === 409)) assert.ok(answer.message)
      await w.ended(second)
      assert.equal(w.agentCalls('build').length, 2)
      assert.equal(await w.attempt(second, 2), null)
    },
  },
  'stop-while-working': {
    what: 'stop ends a silent agent, leaves no process, and the attempt says stopped',
    async run(w) {
      const target = await w.connect('build')
      const order = await w.order('stall,good')
      await w.press(order, target)
      const call = await agentStarted(w, 'build')
      const { run } = await w.attempt(order)
      await w.must('POST', `/runs/${run}/stop`, {})
      const stopped = await w.ended(order)
      assert.equal(stopped.state, 'stopped')
      await until(() => !alive(call.pid), 'the agent process to end', 10_000)
      await keptCode(w, order, 1)
      assert.equal(branches(w).length, 1, 'a stopped attempt leaves no branch')
      assert.equal((await w.press(order, target)).status, 200)
      assert.equal((await w.ended(order, 2)).state, 'done')
      assert.deepEqual(ending(await w.attempt(order, 1)), ending(stopped))
    },
  },
  'stop-during-check': {
    what: 'stop during a check that never ends kills the check and never reports the work as done',
    checks: [CHECKS.endless],
    async run(w) {
      const target = await w.connect('build')
      const order = await w.order('good')
      await w.press(order, target)
      const { run } = await w.attempt(order)
      await until(async () => (await w.events(run)).some(event => event.type === 'step' && /^Running/.test(event.label)), 'the check to start')
      await w.must('POST', `/runs/${run}/stop`, {})
      assert.equal((await w.ended(order)).state, 'stopped')
    },
  },
  'stop-races-finish': {
    what: 'a stop that lands as the work ends gives one ending, and the order agrees with the attempt',
    async run(w) {
      const target = await w.connect('build')
      const seen = []
      for (const wait of [0, 200, 400, 600, 800, 1000, 1300, 1600, 2000, 2600]) {
        const order = await w.order('good')
        await w.press(order, target)
        const { run } = await w.attempt(order)
        await agentStarted(w, 'build')
        await sleep(wait)
        await w.ask('POST', `/runs/${run}/stop`, {})
        const attempt = await w.ended(order)
        assert.ok(['done', 'stopped'].includes(attempt.state), `${wait} ms ${attempt.state} ${attempt.reason}: ${attempt.error}`)
        await sleep(1500)
        const later = await w.attempt(order)
        assert.deepEqual(ending(later), ending(attempt), 'the ending does not change later')
        if (attempt.state === 'done') assert.equal(later.unfinished, undefined, 'finished work keeps no unfinished code')
        const ends = (await w.events(run)).filter(event => ['done', 'failed', 'stopped'].includes(event.type))
        assert.equal(ends.length, 1, `endings: ${ends.map(event => event.type).join(', ')}`)
        assert.equal(await w.stage(order), attempt.state === 'done' ? 'review' : 'failed')
        assert.equal(Boolean(attempt.evidence), attempt.state === 'done')
        assert.equal(ends[0].type, attempt.state)
        seen.push(attempt.state)
      }
      assert.equal(seen[0], 'stopped', 'a stop right after the agent starts ends the work')
    },
  },
  'lost-computer': {
    what: 'a computer killed mid-run ends the attempt as lost, never moves it, and the next attempt works after it returns',
    async run(w) {
      const target = await w.connect('build')
      const other = await w.connect('account')
      const order = await w.order('stall,good')
      await w.press(order, target)
      await agentStarted(w, 'build')
      await w.lose('build')
      const lost = await w.reached(order, 1, ['lost', 'failed'], 150_000)
      assert.equal(lost.state, 'lost')
      assert.equal(w.agentCalls('account').length, 0)
      refused(await w.press(order, target), 409)
      await w.start('build')
      const ended = await w.reached(order, 1, ['failed'], 30_000)
      assert.ok(ended.error, 'the attempt says what happened')
      const again = await w.press(order, target)
      assert.equal(again.status, 200, again.message)
      assert.equal((await w.ended(order, 2)).state, 'done')
      assert.equal(w.agentCalls('account').length, 0)
      assert.notEqual(other.machine, target.machine)
      return `attempt 1: ${ended.state}, ${ended.reason}, "${ended.error}"`
    },
  },
  'orphaned-agent': {
    what: 'when only the runner dies, its agent ends too once the runner is back, before the next attempt starts',
    async run(w) {
      const target = await w.connect('build')
      const order = await w.order('stall,good')
      await w.press(order, target)
      const call = await agentStarted(w, 'build')
      process.kill(w.runner('build').pid, 'SIGKILL')
      await w.start('build')
      await until(() => !alive(call.pid), 'the orphaned agent to end', 30_000)
      const attempt = await w.reached(order, 1, ['failed', 'lost'], 60_000)
      assert.ok(attempt.error)
      await until(async () => (await w.press(order, target)).status === 200, 'a new attempt to be allowed')
      assert.equal((await w.ended(order, 2)).state, 'done')
    },
  },
  'cancel-while-building': {
    what: 'canceling the order ends the agent, keeps the attempt, and reopening lets it build again',
    async run(w) {
      const target = await w.connect('build')
      const order = await w.order('stall,good')
      await w.press(order, target)
      const call = await agentStarted(w, 'build')
      await w.must('POST', `/factory/work-orders/${order}/cancel`, { requestId: requestId() })
      assert.equal(await w.stage(order), 'canceled')
      assert.equal((await w.ended(order)).state, 'stopped')
      await until(() => !alive(call.pid), 'the agent process to end', 10_000)
      refused(await w.press(order, target), 409)
      await w.must('POST', `/factory/work-orders/${order}/reopen`, { requestId: requestId() })
      assert.equal((await w.press(order, target)).status, 200)
      assert.equal((await w.ended(order, 2)).state, 'done')
      assert.equal((await w.attempt(order)).state, 'stopped')
    },
  },
  'paused-computer': {
    what: 'pausing lets the running attempt finish and refuses new work',
    async run(w) {
      const target = await w.connect('build')
      const order = await w.order('slow')
      await w.press(order, target)
      await agentStarted(w, 'build')
      await w.must('PUT', `/machines/${target.machine}/paused`, { paused: true })
      const second = await w.order('good')
      const answer = refused(await w.press(second, target), 409)
      assert.equal(answer.code, 'machine_paused')
      assert.equal((await w.ended(order)).state, 'done')
      await w.must('PUT', `/machines/${target.machine}/paused`, { paused: false })
      assert.equal((await w.press(second, target)).status, 200)
      assert.equal((await w.ended(second)).state, 'done')
    },
  },
  'switched-off': {
    what: 'turning the factory off refuses new work, a build that runs finishes and keeps its result, and accounts still work',
    async run(w) {
      const turn = enabled => w.write([{ collection: 'storeValues', id: 'settings', op: 'put', data: { value: { features: { factory: { enabled } } } } }])
      const target = await w.connect('build')
      const order = await w.order('slow')
      await w.press(order, target)
      await agentStarted(w, 'build')
      await turn(false)
      const done = await w.ended(order)
      assert.equal(done.state, 'done', done.error)
      assert.ok(done.evidence?.head)
      const { data: found } = (await w.all('agentAccounts')).find(row => row.id === target.account)
      const asks = [w.press(order, target), w.review(order, 1, { decision: 'accepted' }), w.ask('POST', '/factory/requirements', { requestId: 'off', project: await w.project(), title: 'New' })]
      for (const answer of await Promise.all(asks)) assert.deepEqual([answer.status, answer.code], [403, 'factory_off'])
      const account = `/machines/${target.machine}/accounts`
      await w.must('DELETE', `${account}/${target.account}`)
      const connected = await w.must('POST', account, { agent: found.agent, method: found.method, label: found.label, person: found.person })
      assert.equal(connected.account.state, 'ready', 'an account is disconnected and connected with the factory off')
      assert.equal(w.agentCalls('build').length, 1)
      await turn(true)
      await w.accept(order)
      assert.equal(await w.stage(order), 'accepted')
    },
  },
  'factory-access-ends': {
    what: 'a member’s running build stops when their Factory grant ends and leaves GitHub untouched',
    async run(w) {
      const order = await w.order('stall')
      await w.write([{ collection: 'projects', id: await w.project(), op: 'patch', data: { team: null } }])
      const member = await w.member()
      const target = await w.connect('build', { who: member.api })
      const pressed = await w.press(order, target, requestId(), member.api)
      assert.equal(pressed.status, 200, pressed.message)
      const call = await agentStarted(w, 'build')
      const remote = () => git(w.bench.remote, 'for-each-ref', '--format=%(refname)', 'refs/heads')
      const before = remote()
      await w.must('PATCH', `/members/${member.account}`, { factory: false })
      const stopped = await w.ended(order)
      assert.deepEqual([stopped.state, stopped.reason], ['stopped', 'factory_access_lost'])
      assert.match(stopped.error, /can’t use Factory in this project any more/)
      await until(() => !alive(call.pid), 'the member’s agent to end', 10_000)
      assert.equal(remote(), before)
      assert.equal(pulls(w).length, 0)
      await until(async () => (await w.read('workOrders', order))?.stage === 'failed', 'the order to show that the attempt has stopped')
      return stopped.error
    },
  },
  'not-on-the-list': {
    what: 'a person whose workspace may not build writes the whole plan, and is refused at Build',
    async run(w) {
      const other = await w.stranger({ builder: false })
      assert.deepEqual((await w.ask('GET', '/factory', undefined, other.api)).data, { enabled: true, mayUse: true, mayEnable: true, mayBuild: false, mayTest: false })
      const answer = await other.order({ machine: 'none', account: 'none' })
      assert.deepEqual([answer.status, answer.code, answer.message], [403, 'build_not_open', 'Building isn’t open for your account yet.'])
      assert.equal((await w.ask('GET', '/factory')).data.mayBuild, true)
    },
  },
  'server-restart': {
    what: 'a server that stops while the agent works loses no event and no evidence',
    async run(w) {
      const target = await w.connect('build')
      const order = await w.order('slow')
      await w.press(order, target)
      await agentStarted(w, 'build')
      const { run } = await w.attempt(order)
      await w.server('/server/restart', { downMs: 8000 })
      const done = await w.ended(order, 1, 90_000)
      assert.equal(done.state, 'done', done.error)
      const events = await w.events(run)
      assert.deepEqual(events.map(event => event.seq), events.map((_, i) => i + 1))
      assert.ok(events.filter(event => event.type === 'text').length >= 14)
      assert.equal(w.agentCalls('build').length, 1)
    },
  },
  'two-computers': {
    what: 'work goes only to the computer it names, with both online',
    async run(w) {
      const build = await w.connect('build')
      const account = await w.connect('account')
      const first = await w.order('good')
      const second = await w.order('good')
      await w.press(first, account)
      await w.press(second, build)
      assert.equal((await w.ended(first)).state, 'done')
      assert.equal((await w.ended(second)).state, 'done')
      assert.deepEqual([w.agentCalls('account').map(call => call.order), w.agentCalls('build').map(call => call.order)], [['WO-1'], ['WO-2']])
    },
  },
  'same-order-two-computers': {
    what: 'a second attempt can go to another computer, and says so',
    async run(w) {
      const build = await w.connect('build')
      const account = await w.connect('account')
      const order = await w.order('good')
      changeRemote(w.bench.dir, 'lose')
      await w.press(order, build)
      assert.equal((await w.ended(order)).state, 'failed')
      changeRemote(w.bench.dir, 'restore')
      await w.press(order, account)
      const second = await w.ended(order, 2)
      assert.equal(second.state, 'done', second.error)
      assert.equal(second.target.machine, account.machine)
    },
  },
  'revoked-computer': {
    what: 'removing the computer mid-run ends the agent and fails the attempt with its reason',
    async run(w) {
      const target = await w.connect('build')
      const order = await w.order('stall')
      await w.press(order, target)
      const call = await agentStarted(w, 'build')
      await w.must('DELETE', `/machines/${target.machine}`)
      const attempt = await w.ended(order)
      assert.deepEqual([attempt.state, attempt.reason], ['failed', 'machine_revoked'])
      assert.ok(attempt.error)
      await until(() => !alive(call.pid), 'the agent process to end', 30_000)
      refused(await w.press(order, target), 409)
    },
  },
  'disconnected-account': {
    what: 'disconnecting the account mid-run ends the agent, and new work is refused',
    async run(w) {
      const target = await w.connect('build')
      const order = await w.order('stall')
      await w.press(order, target)
      const call = await agentStarted(w, 'build')
      await w.must('DELETE', `/machines/${target.machine}/accounts/${target.account}`)
      const attempt = await w.ended(order, 1, 60_000)
      assert.deepEqual([attempt.state, attempt.reason], ['failed', 'account_disconnected'])
      await until(() => !alive(call.pid), 'the agent process to end', 30_000)
      const answer = refused(await w.press(order, target), 409)
      assert.equal(answer.code, 'account_disconnected')
    },
  },
  'expired-account': {
    what: 'an expired account fails with its reason and what to do, and no provider error text',
    async run(w) {
      const target = await w.connect('build')
      setMode(w.bench.computers.build.home, 'claude', 'expired')
      const order = await w.order('good')
      const pressed = await w.press(order, target)
      assert.equal(pressed.status, 200, `${pressed.code} ${pressed.message}`)
      const attempt = await w.ended(order)
      assert.deepEqual([attempt.state, attempt.reason], ['failed', 'account_expired'])
      assert.match(attempt.error, /sign in/i)
      assert.doesNotMatch(attempt.error, /\{|API Error|401/)
    },
  },
  'changed-account': {
    what: 'a different person signed in on the computer is not used until it is connected again',
    async run(w) {
      const target = await w.connect('build')
      setMode(w.bench.computers.build.home, 'claude', 'changed')
      const order = await w.order('good')
      const pressed = await w.press(order, target)
      if (pressed.status === 200) {
        const attempt = await w.ended(order)
        assert.deepEqual([attempt.state, attempt.reason], ['failed', 'account_changed'])
      } else assert.equal(pressed.code, 'account_changed')
      assert.equal(w.agentCalls('build').length, 0, 'no agent ran as the other person')
    },
  },
  'outdated-agent': {
    what: 'an agent too old to build with is refused with what to do',
    async run(w) {
      setMode(w.bench.computers.build.home, 'claude', 'outdated')
      const target = await w.connect('build')
      const { code, message } = refused(await w.press(await w.order('good'), target), 409)
      assert.equal(code, 'agent_outdated')
      assert.match(message, /too old to build/)
      assert.equal(w.agentCalls('build').length, 0, 'no agent ran')
      return `"${message}"`
    },
  },
  'no-secrets': {
    what: 'no made-up secret reaches an event, a log, the patch, the attempt or the database',
    async run(w) {
      const { attempt } = await built(w, 'leak')
      assert.equal(attempt.state, 'done', attempt.error)
      const { patch, checks } = attempt.evidence
      const places = { events: JSON.stringify(await w.events(attempt.run)), attempt: JSON.stringify(attempt), patch: (await w.download(patch)).text }
      for (const [i, check] of checks.entries()) places[`check ${i + 1}`] = (await w.download(check.log)).text
      places['runner log'] = w.log('build')
      const found = Object.entries(places).filter(([, text]) => fakeSecrets().some(secret => text.includes(secret.slice(-20)))).map(([name]) => name)
      assert.deepEqual(found, [])
      assert.match(places['check 1'], /lists what to reorder|pass/)
      const tables = await w.database("select table_schema || '.' || quote_ident(table_name) as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')")
      const holding = []
      for (const { name } of tables) {
        const [{ n }] = await w.database(`select count(*)::int as n from ${name} t where position($1 in t::text) > 0`, ['STANDINSECRET'])
        if (n) holding.push(`${name} (${n})`)
      }
      assert.deepEqual(holding, [], 'tables that hold a secret')
      return `${tables.length} tables searched`
    },
  },
  'wide-change': {
    what: 'a change of 128 files keeps every name, and a patch over 5 MB is cut at a line and says so',
    async run(w) {
      const { attempt } = await built(w, 'wide')
      assert.equal(attempt.state, 'done', attempt.error)
      const { files, patchTruncated, patch } = attempt.evidence
      const paths = files.map(file => file.path)
      assert.equal(files.length, 128, paths.join(' | '))
      assert.ok(paths.includes('dữ liệu/kiểm kê cuối ngày – "ca sáng".csv'), paths.filter(path => /li/.test(path)).join(' | '))
      assert.ok(files.some(file => file.change === 'renamed' && file.from === 'README.md'))
      assert.ok(files.some(file => file.path === 'data/scan.bin' && file.added === null))
      assert.ok(files.some(file => file.path === 'package.json' && file.change === 'deleted'))
      const { text } = await w.download(patch)
      assert.equal(patchTruncated, true, 'it says that the patch is cut')
      assert.ok(text.length > 1024 * 1024 && text.length <= 5 * 1024 * 1024, `${text.length} characters`)
      assert.ok(text.endsWith('that repeats\n') && !text.includes('+++ b/src/stock.mjs'), 'the patch ends at a whole line, before the last files')
    },
  },
  'agent-commits': {
    what: 'an agent that commits by itself still gives one commit by the owner with all of its work',
    async run(w) {
      const { attempt } = await built(w, 'commit')
      assert.equal(attempt.state, 'done', attempt.error)
      const { base, head } = attempt.evidence
      assert.equal(git(w.bench.checkout, 'rev-list', '--count', `${base}..${head}`), '1')
      assert.equal(git(w.bench.checkout, 'log', '-1', '--format=%an', head), 'Stock Room Owner')
      assert.deepEqual(attempt.evidence.files.map(file => file.path).sort(), ['README.md', 'src/stock.mjs'])
    },
  },
  'remote-gone': {
    what: 'a build whose remote does not answer says so, and works once it is back',
    async run(w) {
      const target = await w.connect('build')
      changeRemote(w.bench.dir, 'lose')
      const order = await w.order('good')
      await w.press(order, target)
      const attempt = await w.ended(order)
      assert.deepEqual([attempt.state, attempt.reason], ['failed', 'fetch_failed'])
      changeRemote(w.bench.dir, 'restore')
      await w.press(order, target)
      assert.equal((await w.ended(order, 2)).state, 'done')
      assert.doesNotMatch(attempt.error, /: and the repository exists/, 'the reason is a whole sentence')
      return `"${attempt.error}"`
    },
  },
  'repository-removed': {
    what: 'a repository taken away on the computer is not built in',
    async run(w) {
      const target = await w.connect('build')
      const order = await w.order('good')
      await w.legan('build', ['repo', 'remove', w.bench.checkout])
      const pressed = await w.press(order, target)
      if (pressed.status === 200) {
        const attempt = await w.ended(order)
        assert.deepEqual([attempt.state, attempt.reason], ['failed', 'repo_missing'])
      } else assert.equal(pressed.code, 'repo_missing')
      assert.equal(w.agentCalls('build').length, 0)
    },
  },
  'inputs-stay': {
    what: 'editing the order, the blueprint and the requirement while it builds changes neither the attempt nor the prompt',
    async run(w) {
      const target = await w.connect('build')
      const order = await w.order('stall,good')
      const { requirement, blueprint } = await w.plan()
      const pins = (await w.read('workOrders', order)).pins
      await w.press(order, target)
      const before = await w.attempt(order)
      const call = await agentStarted(w, 'build')
      const edited = pins.requirements[0].id
      await w.write([
        { collection: 'workOrders', id: order, op: 'patch', data: { title: 'Changed later' } },
        { collection: 'blueprints', id: pins.blueprint.id, op: 'patch', data: { title: 'Changed later' } },
        { collection: 'requirements', id: edited, op: 'patch', data: { title: 'Changed later' } },
      ])
      const { run } = before
      await w.must('POST', `/runs/${run}/stop`, {})
      const after = await w.ended(order)
      for (const field of ['title', 'body', 'criteria', 'outOfScope', 'pins', 'target', 'repository']) assert.deepEqual(after[field], before[field], field)
      assert.deepEqual((await w.read('workOrders', order)).pins, pins)
      const { revision } = await w.must('GET', `/factory/revisions/${edited}/1`)
      assert.equal(revision.title, 'Show what to reorder')
      assert.match(call.prompt, /Show what to reorder/)
      await w.press(order, target)
      await w.ended(order, 2)
      const next = w.agentCalls('build').at(-1).prompt
      assert.match(next, /Show what to reorder/)
      assert.match(next, /Changed later/)
      assert.ok(requirement && blueprint)
    },
  },
  'no-access': {
    what: 'a second person can read, start and change nothing, and gets the same answer as for something that does not exist',
    async run(w) {
      const { target, order, attempt } = await built(w, 'good')
      const other = await w.stranger()
      const { patch, checks } = attempt.evidence
      const asked = [
        ['GET', `/factory/attempts/${encodeURIComponent(attempt.id)}`, undefined, '/factory/attempts/none%3A1'],
        ['GET', `/factory/revisions/${attempt.pins.blueprint.id}/1`, undefined, '/factory/revisions/none/1'],
        ['GET', `/runs/${attempt.run}`, undefined, `/runs/${attempt.run.slice(0, -4)}ZZZZ`],
        ['GET', `/runs/${attempt.run}/events?after=0`, undefined, `/runs/${attempt.run.slice(0, -4)}ZZZZ/events?after=0`],
        ['POST', `/runs/${attempt.run}/stop`, {}, `/runs/${attempt.run.slice(0, -4)}ZZZZ/stop`],
        ['POST', `/factory/work-orders/${order}/attempts`, { requestId: requestId(), ...target }, '/factory/work-orders/none/attempts'],
        ['POST', `/factory/work-orders/${order}/ready`, { requestId: requestId() }, '/factory/work-orders/none/ready'],
        ['POST', `/factory/work-orders/${order}/cancel`, { requestId: requestId() }, '/factory/work-orders/none/cancel'],
        ['POST', `/factory/blueprints/${attempt.pins.blueprint.id}/approve`, { requestId: requestId(), marks: {} }, '/factory/blueprints/none/approve'],
        ['DELETE', `/machines/${target.machine}/accounts/${target.account}`, undefined, `/machines/${target.machine}/accounts/none`],
        ['DELETE', `/machines/${target.machine}`, undefined, '/machines/none'],
      ]
      for (const [method, path, body, none] of asked) {
        const answer = await w.ask(method, path, body, other.api)
        const missing = await w.ask(method, none, body, other.api)
        assert.equal(answer.status, 404, `${method} ${path} answered ${answer.status} ${answer.code}`)
        assert.deepEqual([answer.status, answer.code, answer.message], [missing.status, missing.code, missing.message], `${method} ${path}`)
      }
      for (const file of [patch, ...checks.map(check => check.log)]) assert.equal((await w.download(file, other.api)).status, 404)
      const own = await other.all()
      assert.ok(!JSON.stringify(own).includes(order))
      const mine = await other.order(target)
      assert.equal(mine.status, 409, 'their own order cannot use this computer')
      assert.equal((await w.attempt(order)).state, 'done')
      return mine.message
    },
  },
}


const settings = (page, w) => page.go(`${w.state.site}/${w.person.slug}/settings/connected-agents`)

async function disconnect(page, agent) {
  await press(page, `~Disconnect ${agent.name}.`)
  const at = performance.now()
  await press(page, 'Disconnect')
  await until(async () => {
    const words = await page.text()
    assert.doesNotMatch(words, /Couldn’t disconnect it/, 'Settings could not disconnect the agent')
    return words.includes('Disconnected')
  }, 'the connection to end', 8000)
  return at
}

const buildWith = ids => ({ kind: 'work_order', ids, agent: 'claude', model: 'haiku' })

async function startedBy(agent, order) {
  const result = await agent.use('start_work', buildWith([order]))
  assert.deepEqual(result.started, [order + ':1'])
  return result.started[0]
}

async function changeAccess(page, w, agent, choice) {
  await settings(page, w)
  await press(page, `~Change ${agent.name}.`)
  await press(page, choice, 'radio')
  if (choice === 'Only chosen projects') await press(page, 'Other shelf', 'checkbox')
  await press(page, 'Save changes')
  await until(async () => !(await page.find('button', 'Save changes', 0)), 'the new access to be saved')
}

async function pendingWaits(agent, id) {
  const { cursor } = await agent.use('wait', { id })
  const calls = Array.from({ length: 5 }, (_, index) => agent.call('wait', { id, cursor }).then(result => ({
    index, at: performance.now(), result,
  })))
  const full = await Promise.race(calls)
  assert.equal(full.result.isError, true)
  assert.match(full.result.content[0].text, /^Four waits of this connection/)
  const pending = calls.filter((_, index) => index !== full.index)
  return async (message, since) => {
    for (const { at, result } of await Promise.all(pending)) {
      assert.equal(result.isError, true)
      assert.equal(result.content[0].text, message)
      if (since !== undefined) assert.ok(at >= since && at - since < 2000, `Wait answered after ${Math.round(at - since)} ms`)
    }
  }
}

async function oneBuildAtOnce(w) {
  const { id: machine } = await w.computer('build')
  await w.must('PUT', `/machines/${machine}/at-once`, { atOnce: 1 })
  await w.legan('build', ['repo', 'add', w.bench.checkout, '--online-check', CHECKS.failing])
}

async function heldBuild(agent, order) {
  const batch = [await order('limit'), await order('good'), await order('good')]
  const { started } = await agent.use('start_work', buildWith(batch))
  assert.deepEqual(started, batch.map(order => order + ':1'))
  const third = started[2]
  let cursor
  for (;;) {
    const { status, waits, cursor: next } = await agent.use('wait', { id: third, cursor })
    assert.equal(status, 'queued', 'The third build must still be in line')
    if ((waits?.text ?? waits)?.includes('Select Go on to start.')) return third
    cursor = next
  }
}

const OUTSIDE = {
  async repeat({ w, agent: client }) {
    const agent = losingAnswers(client)
    const { id: project } = await agent.use('save_project', { name: 'Inventory' })
    const { id: issue } = await agent.use('save_issue', { project, title: 'Show low stock' })
    const document = await agent.use('save_document', { project, title: 'Stock report', text: 'Check the stock every morning.' })
    const target = requestId()
    await agent.use('delete', { kind: 'document', id: document.id, revision: document.rev, request_id: target })
    await agent.use('undo', { target })
    assert.equal((await agent.read(document.id)).title, document.title)
    const why = 'Keep shelves full.'
    const suggestion = await agent.use('suggest_record', { kind: 'requirement', project, title: 'Reorder', text: 'Order more stock.', why })
    await agent.use('take_back', { id: suggestion.id })
    await finishIssue(agent, issue, w.bench.key)
    assert.equal(pulls(w).length, 1)
    const { items: [requirement] } = await agent.use('find', { project, kind: 'requirement' })
    const { id, mark } = await agent.read(requirement.id)
    await agent.use('suggest_text', { id, mark, title: 'Restock each morning', why })
    const stop = await startedBy(agent, await w.order('stall'))
    await reached(agent, stop, 'running')
    await agent.use('stop_work', { id: stop, kind: 'work_order' })
    await reached(agent, stop, 'stopped')
    await oneBuildAtOnce(w)
    const third = await heldBuild(agent, w.order)
    await agent.use('go_on', { id: third })
    await reached(agent, third, 'done')
    const checks = await startedBy(agent, await w.order('good'))
    await reached(agent, checks, 'done')
    await agent.use('run_checks', { id: checks })
    await until(async () => (await agent.read(checks)).parts.some(part => part.part === 'check' && part.status === 'passed'), 'the check to pass')
    agent.covered()
  },
  async scope({ agent, page, w }) {
    await tryEveryTool(agent, w.bench.key, {
      async prepare(order) {
        await oneBuildAtOnce(w)
        const checks = await startedBy(agent, await order('good'))
        await reached(agent, checks, 'done')
        return { checks, held: await heldBuild(agent, order) }
      },
      narrow: () => changeAccess(page, w, agent, 'Only chosen projects'),
    })
  },
  async race({ agent, connect, issue }) {
    const other = await connect('Osprey')
    const agents = [agent, other]
    const before = await Promise.all(agents.map(one => one.read(issue)))
    assert.deepEqual(before[0], before[1])
    const edits = await Promise.all(agents.map((one, i) => one.call('save_issue', { id: issue, expected: before[i].rev, title: one.name })))
    assert.equal(edits.filter(edit => edit.isError).length, 1)
    assert.match(edits.find(edit => edit.isError).content[0].text, /Since revision .*changed: title/)
    const after = await agent.read(issue)
    assert.equal(after.rev, before[0].rev + 1)
    assert.equal(after.title, agents[edits.findIndex(edit => !edit.isError)].name)
  },
  async offline({ w, agent }) {
    const order = await w.order('stall,good')
    const id = await startedBy(agent, order)
    await agentStarted(w, 'build')
    await w.lose('build')
    await reached(agent, id, 'lost', 150000)
    const refused = await agent.call('start_work', buildWith([order]))
    assert.equal(refused.isError, true)
    assert.match(refused.content[0].text, /offline|not online/i)
    await w.start('build')
    await reached(agent, id, 'failed')
    const again = await agent.use('start_work', buildWith([order]))
    assert.deepEqual(again.started, [order + ':2'])
    await reached(agent, again.started[0], 'done')
  },
  async level({ page, w, agent, issue }) {
    const before = await agent.read(issue)
    await changeAccess(page, w, agent, 'Read')
    assert.equal((await agent.use('status')).level, 'read')
    const refused = await agent.call('comment', { issue, text: 'Waiting on stock' })
    assert.equal(refused.isError, true)
    assert.equal(refused.content[0].text, 'There is no such tool.')
    assert.deepEqual(await agent.read(issue), before)
  },
  async project({ page, w, agent }) {
    const order = await w.order('good')
    await agent.use('save_project', { name: 'Other shelf' })
    assert.equal((await agent.read(order)).status, 'ready')
    await changeAccess(page, w, agent, 'Only chosen projects')
    assert.deepEqual((await agent.use('read', { ids: [order] })).records, [{ id: order, missing: true }])
    const refused = await agent.call('start_work', buildWith([order]))
    assert.equal(refused.isError, true)
    assert.equal(refused.content[0].text, missingRecord)
    assert.equal(await w.stage(order), 'ready')
  },
  async repository({ page, w, agent }) {
    const order = await w.order('good')
    assert.equal((await agent.read(order)).status, 'ready')
    await changeAccess(page, w, agent, 'Only chosen repositories')
    const refused = await agent.call('start_work', buildWith([order]))
    assert.ok(refused.isError)
    assert.match(refused.content[0].text, /may not use this repository/i)
    assert.equal(await w.stage(order), 'ready')
  },
  async restart({ w, agent, page }) {
    const question = await startedBy(agent, await w.order('ask,fail,bad'))
    await reached(agent, question, 'waiting_input')
    const { id: project } = await agent.use('save_project', { name: 'Shelf' })
    await agent.use('save_document', { project, title: 'Stock notes', text: 'Shelf', request_id: 'notes' })
    const first = await w.order('slow')
    const second = await w.order('good')
    const order = await agent.read(second)
    await agent.use('set_order', { id: second, revision: order.rev, action: 'link', blocked_by: [first] })
    const result = await agent.use('start_work', buildWith([first, second]))
    assert.deepEqual(result.waiting, [second])
    await reached(agent, result.started[0], 'running')
    await until(async () => w.agentCalls('build').length === 2, 'the second agent to start', 20000)
    const expectWaits = await pendingWaits(agent, question)
    for (const [index, mode] of ['off', 'list', 'on', 'off', 'on'].entries()) {
      const restarted = await w.server('/server/restart', { downMs: 100, mode })
      assert.equal(restarted.exitCode, 0)
      if (!index) await expectWaits('Legan is restarting. Call again in a minute.')
      await page.go(`${w.state.site}/${w.person.slug}/settings/account`)
      await until(async () => (await page.text()).includes('Appearance'), 'settings to appear', 8000)
      if (mode === 'off') assert.doesNotMatch(await page.text(), /Connected agents/)
      else {
        await settings(page, w)
        await until(async () => (await page.text()).includes(agent.name), 'the connection to reappear', 8000)
      }
      const active = await w.attempt(first)
      assert.ok(['running','done'].includes(active.state), JSON.stringify([index, mode, active.state, active.reason, active.error]))
      assert.equal(await w.attempt(second), null)
      if (mode !== 'off') assert.equal((await agent.use('wait', { id: question })).status, 'waiting_input')
    }
    assert.equal((await agent.use('undo', { target: 'notes' })).changed, 1)
    const done = await w.ended(first, 1, 90000)
    assert.equal(done.state, 'done', done.error)
    await agent.use('answer_question', { kind: 'work_order', id: question, text: 'Leave it out.' })
  },
  async failed({ w, agent, page }) {
    const order = await w.order('ask,fail,bad')
    const { key } = await w.read('workOrders', order)
    const first = await startedBy(agent, order)
    await reached(agent, first, 'waiting_input')
    await agent.use('answer_question', { kind: 'work_order', id: first, text: 'Leave it out.' })
    await reached(agent, first, 'failed')
    const { started: [id] } = await agent.use('start_work', buildWith([order]))
    assert.equal(id, order + ':2')
    await reached(agent, id, 'done')
    const refused = await agent.call('review_work', await inspectBuild(agent, id, 'failed'))
    assert.ok(refused.isError)
    const message = refused.content[0].text
    const [, address] = message.match(/^Ask the person to review at (\S+)\nNot proved: The check on this attempt failed\./) ?? []
    assert.equal(address, `${w.state.site}/${w.person.slug}/work-order/${key}/review?attempt=2`, message)
    assert.equal(await w.stage(order), 'review')
    assert.deepEqual(pulls(w), [])
    await page.go(`${w.state.site}/${w.person.slug}/work-order/${key}`)
    await press(page, 'See what it was given')
    await until(async () => (await page.text()).includes('Kestrel answered for you'), 'the answer and its author', 8000)
    await page.go(address)
    await press(page, 'Met', 'radio')
    await press(page, '~Accept')
    await press(page, '~Accept anyway')
    await until(async () => (await w.stage(order)) === 'accepted', 'the person to accept attempt 2')
  },
  async line({ w, page, agent }) {
    const first = await w.order('stall')
    const second = await w.order('good')
    const order = await agent.read(second)
    await agent.use('set_order', { id: second, revision: order.rev, action: 'link', blocked_by: [first] })
    const result = await agent.use('start_work', buildWith([first, second]))
    assert.deepEqual(result.waiting, [second])
    await agentStarted(w, 'build')
    await settings(page, w)
    const expectWaits = await pendingWaits(agent, result.started[0])
    const at = await disconnect(page, agent)
    await expectWaits('This connection has ended.', at)
    await agent.disconnected()
    await until(async () => (await w.read('workOrders', second)).lineEnded?.reason === "connection_ended", 'the blocked order to leave the line', 90000)
    assert.equal(await w.attempt(second), null)
    assert.equal((await w.attempt(first)).state, 'running')
  },
  async finish({ w, page, agent, issue, shot }) {
    const main = git(w.bench.remote, 'rev-parse', 'main')
    const { requirement, blueprint, order, delivered, url, commit } = await finishIssue(agent, issue, w.bench.key)
    const [pull, ...others] = pulls(w)
    assert.deepEqual(others, [])
    assert.deepEqual([pull.state, pull.url, pull.headRefOid], ['OPEN', url, delivered.commit])
    assert.equal(pull.headRefOid, commit)
    assert.equal(git(w.bench.remote, 'rev-parse', 'main'), main)
    const open = path => page.go(`${w.state.site}/${w.person.slug}/${path}`)
    const words = async () => (await page.text()).replace(/\s+/g, ' ')
    await open('work-order/' + order.key)
    const account = await until(async () => (await page.nodesNamed('button', '~Account:'))[0], 'the signed-in person', 8000)
    const by = account.name.value.slice('Account: '.length)
    assert.ok(by)
    const signature = `${agent.name} for ${by}`
    const missing = []
    const checkHistory = async (label, actions) => {
      await page.quiet()
      const text = await words()
      for (const action of actions) if (!text.includes(`${signature} ${action}`)) missing.push(`${label}: ${signature} ${action}`)
      if (label !== 'order') {
        const author = `${agent.name} for you`
        if (!text.includes('Text by ' + author)) missing.push(label + ': Text by ' + author)
        if (label === 'blueprint' && !text.includes('Approved by ' + author)) missing.push(label + ': Approved by ' + author)
      }
      await shot(label)
    }
    await checkHistory('order', ['created the work order', 'made the work order ready', 'started attempt 1', 'accepted attempt 1', 'delivered attempt 1'])
    for (const name of [agent.name, by, w.person.email]) assert.ok(!`${pull.title} ${pull.body}`.includes(name))
    for (const [kind, record] of [['requirement', requirement], ['blueprint', blueprint]]) {
      await open(kind + '/' + record.key)
      await press(page, 'History')
      await checkHistory(kind, kind === 'requirement' ? ['created the requirement'] : ['created the blueprint', 'approved revision 1'])
    }
    await open('issue/' + issue)
    await shot('completed-issue')
    if (!(await page.find('article', 'Comment by ' + signature, 1000))) missing.push('comment by ' + signature)
    const comment = await page.js(`document.querySelector('article[aria-label="Comment by ${signature}"]')?.innerText`)
    assert.ok(comment?.replace(/\s+/g, ' ').includes(signature), comment)
    if (!(await words()).split(signature).slice(1).some(line => /^ [^.!?]{0,100}Done/.test(line))) missing.push('Done by ' + signature)
    await settings(page, w)
    await press(page, `~Actions by ${agent.name}.`)
    await until(async () => (await page.text()).includes('Recent actions'), 'the recent actions')
    const history = await page.text()
    for (const action of ['Approved a blueprint', 'Changed a work order', 'Started work', 'Answered a question', 'Reviewed a build', 'Delivered a pull request', 'Added a comment', 'Changed an issue']) assert.ok(history.includes(action), action)
    await disconnect(page, agent)
    await agent.disconnected()
    assert.deepEqual(missing, [], 'Missing entries in the history')
  },
}

export async function outsideScenario(name, state, page, account, shot) {
  const signedIn = { email: account.email, slug: account.slug, token: account.session }
  const w = await createWorld({ state, dir: join(state.scratch, requestId()), checks: [CHECKS.failing], factory: false, signedIn })
  const clients = []
  const connect = async name => {
    const agent = await outsideAgent(page, state, name)
    clients.push(agent)
    return agent
  }
  try {
    const issue = (await w.all('issues')).find(row => row.data.title === 'Show what to reorder')?.id
    await w.connect('build')
    const agent = await connect('Kestrel')
    assert.equal((await agent.use('status')).level, 'full')
    await OUTSIDE[name]({ w, page, issue, agent, connect, shot })
  } finally {
    await Promise.all([w.close(), ...clients.map(agent => agent.close())])
  }
}
