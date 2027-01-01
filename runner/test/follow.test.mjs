import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { deliver } from '../deliver.mjs'
import { invalidJob } from '../work.mjs'
import { FIX, SLOW_BUILD, UNIX, builder, plainly } from './builder.mjs'
import { fakeGitHub } from './fake-github.mjs'
import { commit, run } from './git-fixture.mjs'
import { eventually, setup } from './harness.mjs'

const only = { skip: process.platform === 'win32' }
const send = (hub, work = {}, options = {}) => deliver({ ...hub.work, ...work }, { repo: hub.repo, commands: { gh: hub.gh }, ...options })
const refused = async (hub, reason, work = {}, options = {}) => {
  const event = await send(hub, work, options)
  assert.equal(event.type, 'failed', JSON.stringify(event))
  assert.equal(event.reason, reason, event.error)
  return event.error
}
const changedIn = patch => patch.split('\n').filter(line => line.startsWith('diff --git ')).map(line => line.split(' b/')[1])
const ADD = "if (fs.readFileSync('team.txt','utf8') !== 'from the team\\n') throw new Error('team'); fs.writeFileSync('agent.txt','new\\n'); done('Added.')"

function treeOf(hub, files) {
  hub.git('read-tree', '--empty')
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(hub.path, name), content)
    hub.git('add', '--', name)
  }
  const tree = hub.git('write-tree')
  hub.git('read-tree', '--empty')
  return tree
}

function fileCommit(hub, files, message, parents) {
  return hub.git('commit-tree', treeOf(hub, files), ...parents.flatMap(parent => ['-p', parent]), '-m', message)
}

function keep(hub, commitId, branch) {
  hub.git('update-ref', `refs/heads/${branch}`, commitId)
  return commitId
}

function opened(hub, { number = 1, branch, head, state = 'OPEN', fork = false }) {
  hub.git('push', '-q', 'origin', `${head}:refs/heads/${branch}`)
  hub.set(() => ({ prs: [{ number, url: `https://github.com/Acme/app/pull/${number}`, title: 'Work', state, headRefName: branch, headRefOid: head, isCrossRepository: fork }] }))
}

async function pulled(t, { merge = false, release = false, ...options } = {}) {
  const b = await builder(t, options)
  run(b.folder, 'checkout', '-q', '-b', 'legan/wo-1-attempt-0')
  if (release) {
    const tip = commit(b.folder, { 'release.txt': 'From release' }, 'Release')
    run(b.folder, 'push', '-q', 'origin', `${tip}:refs/heads/release`)
  }
  const team = commit(b.folder, { 'team.txt': 'from the team\n' }, 'Teammate')
  let head = team
  let base = b.first
  if (merge) {
    run(b.folder, 'checkout', '-q', 'main')
    base = commit(b.folder, { 'later.txt': 'from main\n' }, 'Main moved')
    run(b.folder, 'push', '-q', 'origin', 'main')
    run(b.folder, 'checkout', '-q', 'legan/wo-1-attempt-0')
    run(b.folder, 'merge', '-q', '--no-ff', 'main', '-m', 'Merge main')
    head = run(b.folder, 'rev-parse', 'HEAD')
  }
  run(b.folder, 'push', '-q', 'origin', 'legan/wo-1-attempt-0')
  run(b.bare, 'update-ref', 'refs/pull/1/head', head)
  run(b.folder, 'checkout', '-q', 'main')
  return { b, team, head, base }
}

function saw(evidence, b) {
  assert.equal(run(b.folder, 'rev-parse', `${evidence.head}^`), evidence.base)
  assert.equal(run(b.folder, 'rev-list', '--parents', '-n1', evidence.head), `${evidence.head} ${evidence.base}`)
  assert.deepEqual(evidence.files.map(file => file.path).toSorted(), ['agent.txt', 'team.txt'])
  assert.deepEqual(changedIn(b.fileOf(evidence.since.patch)), ['agent.txt'])
  assert.equal(evidence.since.files, 1)
  assert.equal(run(b.folder, 'show', `${evidence.head}:team.txt`), 'from the team')
}

test('onto names a pull request and the commit that was seen', () => {
  const head = 'a'.repeat(40)
  const deliverJob = { action: 'deliver', order: 'wo_1', key: 'WO-1', attempt: 1, repository: 'github.com/acme/app', branch: 'legan/wo-1-attempt-1', base: head, head, title: 'T', body: '', pullRequest: null }
  const buildJob = { action: 'build', order: 'wo_1', key: 'WO-1', attempt: 1, title: 'T', repository: 'git.example.com/acme/app', from: null, account: 'acc_1', proxy: null }
  assert.equal(invalidJob(deliverJob), null)
  assert.equal(invalidJob(buildJob), null)
  assert.equal(invalidJob({ ...deliverJob, onto: { number: 1, head } }), null)
  assert.equal(invalidJob({ ...buildJob, onto: { number: 1, head } }), null)
  for (const onto of [null, {}, { number: 1, head, target: '--help' }, { number: 0, head }, { number: 1.5, head }, { number: 1, head: 'A'.repeat(40) }, { number: 1, head: 'a'.repeat(64) }, { number: 1, head: 'abc' }]) {
    assert.match(invalidJob({ ...deliverJob, onto }), /cannot use/, JSON.stringify(onto))
    assert.match(invalidJob({ ...buildJob, onto }), /cannot use/, JSON.stringify(onto))
  }
})

test('a head other than the one the person saw is refused before an agent starts', UNIX, async t => {
  const b = await builder(t)
  run(b.bare, 'update-ref', 'refs/pull/1/head', b.first)
  const task = b.order(`fs.appendFileSync('../../../agent-runs', 'x'); ${FIX}`, { onto: { number: 1, head: 'ab'.repeat(20) } })
  const done = await b.last(task, SLOW_BUILD)
  assert.equal(done.reason, 'pull_request_moved', JSON.stringify(done))
  assert.match(done.error, /got new commits/)
  assert.match(done.error, /Check GitHub and build again/)
  assert.equal(existsSync(join(b.home.home, 'agent-runs')), false)
  assert.equal(run(b.folder, 'for-each-ref', 'refs/heads/legan'), '')
})

test('a follow-up build starts from the pull request files, and what is new is only the new work', UNIX, async t => {
  const { b, head, base } = await pulled(t, { install: 'true', checks: ['grep -q "from the team" team.txt', 'grep -q new agent.txt'] })
  const done = await b.last(b.order(ADD, { onto: { number: 1, head } }), SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.equal(done.evidence.base, base)
  saw(done.evidence, b)
  assert.deepEqual(done.evidence.checks.map(check => check.status), ['passed', 'passed'])
})

test('a follow-up build keeps a teammate merge of the default branch and starts from that tip', UNIX, async t => {
  const { b, head, base } = await pulled(t, { merge: true })
  const prompt = `if (fs.readFileSync('later.txt','utf8') !== 'from main\\n') throw new Error('main'); ${ADD}`
  const done = await b.last(b.order(prompt, { onto: { number: 1, head } }), SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.equal(done.evidence.base, base)
  assert.notEqual(base, b.first)
  saw(done.evidence, b)
  assert.equal(run(b.folder, 'show', `${done.evidence.head}:later.txt`), 'from main')
})

test('a follow-up that changes nothing compared with the pull request is an attempt without changes', UNIX, async t => {
  const { b, head } = await pulled(t)
  const done = await b.last(b.order("if (fs.readFileSync('team.txt','utf8') !== 'from the team\\n') throw new Error('team'); done('Nothing.')", { onto: { number: 1, head } }), SLOW_BUILD)
  assert.equal(done.reason, 'no_changes', JSON.stringify(done))
  assert.match(done.error, /without changing a file/)
})

for (const dropped of [false, true]) test(`a restart ${dropped ? 'after the start was let go' : 'in the middle'} of a follow-up build goes on as other builds do`, UNIX, async t => {
  const b = await builder(t, { checks: ['test -e "$GO" || { touch ../checking; sleep 60; }'], sandbox: { ...plainly, contained: (command, place) => plainly.contained(command, { ...place, env: { ...place.env, GO: join(b.dir, 'go') } }) } })
  run(b.folder, 'checkout', '-q', '-b', 'legan/wo-1-attempt-0')
  const head = commit(b.folder, { 'team.txt': 'from the team\n' }, 'Teammate')
  run(b.folder, 'push', '-q', 'origin', 'legan/wo-1-attempt-0')
  run(b.bare, 'update-ref', 'refs/pull/1/head', head)
  run(b.folder, 'checkout', '-q', 'main')
  const task = b.order(`fs.appendFileSync('../../../agent-runs', 'x'); ${ADD}`, { onto: { number: 1, head } })
  await eventually(() => existsSync(join(b.home.work, task.id, 'checking')), 'the check')
  assert.match(run(b.folder, 'for-each-ref', 'refs/legan-unfinished'), /wo-1-onto-1/)
  await b.runner.close()
  if (dropped) run(b.folder, 'update-ref', '-d', run(b.folder, 'for-each-ref', '--format=%(refname)', 'refs/legan-unfinished'))
  writeFileSync(join(b.dir, 'go'), '')
  b.start()
  const done = await b.last(task, SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  saw(done.evidence, b)
  assert.equal(readFileSync(join(b.home.home, 'agent-runs'), 'utf8'), 'x')
  assert.equal(run(b.folder, 'for-each-ref', 'refs/legan-unfinished'), '')
})

test('a second attempt updates the same pull request and the push is a fast-forward', only, async t => {
  const hub = fakeGitHub(t)
  const first = await send(hub)
  const branch = 'legan/wo-1-attempt-3'
  const head = keep(hub, fileCommit(hub, { 'agent.txt': 'new\n' }, 'Second', [hub.base]), branch)
  const event = await send(hub, { attempt: 3, branch, head, onto: { number: 1, head: first.pullRequest.head } })
  assert.equal(event.type, 'done', JSON.stringify(event))
  const follow = event.pullRequest.pushed
  assert.equal(event.pullRequest.number, 1)
  assert.equal(event.pullRequest.head, follow)
  assert.equal(event.pullRequest.branch, hub.branch)
  assert.equal(hub.git('rev-parse', `${follow}^`), first.pullRequest.head)
  assert.equal(hub.git('rev-parse', `${follow}^{tree}`), hub.git('rev-parse', `${head}^{tree}`))
  assert.equal(hub.git('log', '-1', '--format=%an <%ae>%n%cn <%ce>%n%at%n%B', follow), hub.git('log', '-1', '--format=%an <%ae>%n%cn <%ce>%n%at%n%B', head))
  hub.git('merge-base', '--is-ancestor', first.pullRequest.head, follow)
  assert.equal(hub.remote(`refs/heads/${hub.branch}`), follow)
  assert.equal(hub.read().prs.length, 1)
  assert.equal(hub.read().created.length, 1)
})

test('a follow-up names the commit it pushed while GitHub still lists the one before', only, async t => {
  const hub = fakeGitHub(t)
  const first = await send(hub)
  const branch = 'legan/wo-1-attempt-3'
  const head = keep(hub, fileCommit(hub, { 'agent.txt': 'new\n' }, 'Second', [hub.base]), branch)
  hub.git('push', '-q', 'origin', `${first.pullRequest.head}:refs/pull/1/head`)
  hub.set(() => ({ stale: true }))
  const event = await send(hub, { attempt: 3, branch, head, onto: { number: 1, head: first.pullRequest.head } })
  assert.equal(event.type, 'done', JSON.stringify(event))
  assert.equal(hub.remote(`refs/heads/${hub.branch}`), event.pullRequest.pushed)
  assert.equal(event.pullRequest.head, event.pullRequest.pushed)
})

test('a teammate commit stays on the pull request, including a merge of the default branch', only, async t => {
  for (const merge of [false, true]) {
    const hub = fakeGitHub(t)
    const team = fileCommit(hub, { 'team.txt': 'from the team\n' }, 'Teammate', [hub.base])
    let prHead = team
    let mainTip = hub.base
    const files = { 'team.txt': 'from the team\n', 'agent.txt': 'new\n' }
    if (merge) {
      mainTip = fileCommit(hub, { 'later.txt': 'from main\n' }, 'Main moved', [hub.base])
      hub.git('update-ref', 'refs/heads/main', mainTip)
      hub.git('push', '-q', 'origin', 'main')
      prHead = hub.git('commit-tree', treeOf(hub, { 'team.txt': 'from the team\n', 'later.txt': 'from main\n' }), '-p', team, '-p', mainTip, '-m', 'Merge main')
      files['later.txt'] = 'from main\n'
    }
    const branch = 'legan/wo-1-attempt-1'
    opened(hub, { branch, head: prHead })
    const accepted = keep(hub, hub.git('commit-tree', treeOf(hub, files), '-p', mainTip, '-m', 'Second'), 'legan/wo-1-attempt-2')
    const event = await send(hub, { branch: 'legan/wo-1-attempt-2', head: accepted, base: mainTip, onto: { number: 1, head: prHead } })
    assert.equal(event.type, 'done', JSON.stringify(event))
    const follow = event.pullRequest.pushed
    assert.equal(event.pullRequest.head, follow)
    assert.equal(hub.git('rev-parse', `${follow}^`), prHead)
    assert.equal(hub.git('show', `${follow}:team.txt`), 'from the team')
    hub.git('merge-base', '--is-ancestor', team, follow)
    if (merge) {
      assert.equal(hub.git('show', `${follow}:later.txt`), 'from main')
      hub.git('merge-base', '--is-ancestor', mainTip, follow)
    }
    assert.equal(hub.remote(`refs/heads/${branch}`), follow)
    assert.equal(hub.read().created.length, 0)
    assert.equal(hub.read().prs.length, 1)
  }
})

test('a push by a teammate between the build and the delivery is refused and stays the head', only, async t => {
  const hub = fakeGitHub(t)
  const team = fileCommit(hub, { 'team.txt': 'from the team\n' }, 'Teammate', [hub.base])
  const branch = 'legan/wo-1-attempt-1'
  opened(hub, { branch, head: team })
  const accepted = keep(hub, fileCommit(hub, { 'team.txt': 'from the team\n', 'agent.txt': 'new\n' }, 'Second', [hub.base]), 'legan/wo-1-attempt-2')
  const extra = fileCommit(hub, { 'other.txt': 'meanwhile\n' }, 'Meanwhile', [team])
  hub.git('push', '-q', 'origin', `${extra}:refs/heads/${branch}`)
  const error = await refused(hub, 'pull_request_moved', { branch: 'legan/wo-1-attempt-2', head: accepted, onto: { number: 1, head: team } })
  assert.match(error, /new commits/)
  assert.match(error, /build again/)
  assert.equal(/Remove that branch/.test(error), false)
  assert.equal(hub.remote(`refs/heads/${branch}`), extra)
  assert.equal(hub.read().created.length, 0)
})

test('a follow-up cut off after the push finishes on the next try without a second commit', only, async t => {
  const hub = fakeGitHub(t)
  const first = await send(hub)
  const branch = 'legan/wo-1-attempt-3'
  const head = keep(hub, fileCommit(hub, { 'agent.txt': 'new\n' }, 'Second', [hub.base]), branch)
  const work = { attempt: 3, branch, head, onto: { number: 1, head: first.pullRequest.head } }
  const stop = new AbortController()
  let pushing = false
  const event = await send(hub, work, { signal: stop.signal, onStep: step => {
    if (step.startsWith('Pushing')) pushing = true
    else if (pushing) stop.abort()
  } })
  assert.equal(event.type, 'stopped')
  const follow = hub.remote(`refs/heads/${hub.branch}`)
  assert.notEqual(follow, first.pullRequest.head)
  const count = hub.git('rev-list', '--count', follow)
  const again = await send(hub, work)
  assert.equal(again.type, 'done', JSON.stringify(again))
  assert.equal(again.pullRequest.pushed, follow)
  assert.equal(again.pullRequest.head, follow)
  assert.equal(hub.remote(`refs/heads/${hub.branch}`), follow)
  assert.equal(hub.git('rev-list', '--count', follow), count)
  assert.equal(hub.read().created.length, 1)
})

test('a closed or merged pull request, one from a fork, and a branch that is not Legan are refused before any push', only, async t => {
  const hub = fakeGitHub(t)
  const accepted = keep(hub, fileCommit(hub, { 'agent.txt': 'new\n' }, 'Second', [hub.base]), hub.branch)
  const cases = [
    ['CLOSED', false, 'legan/wo-1-attempt-1', 'pull_request_closed', /is closed/],
    ['MERGED', false, 'legan/wo-1-attempt-1', 'pull_request_closed', /is merged/],
    ['OPEN', true, 'legan/wo-1-attempt-1', 'pull_request_refused', /fork/],
    ['OPEN', false, 'feature', 'push_refused', /not a Legan branch/],
  ]
  for (const [state, fork, branch, reason, says] of cases) {
    opened(hub, { branch, head: hub.head, state, fork })
    const before = hub.remote(`refs/heads/${branch}`)
    assert.match(await refused(hub, reason, { head: accepted, onto: { number: 1, head: hub.head } }), says)
    assert.equal(hub.remote(`refs/heads/${branch}`), before)
    assert.equal(hub.remote(`refs/heads/${hub.branch}`), '')
    assert.equal(hub.read().created.length, 0)
  }
})

test('a follow-up that changes nothing on the pull request is not pushed', only, async t => {
  const hub = fakeGitHub(t)
  opened(hub, { branch: hub.branch, head: hub.head })
  const before = hub.remote(`refs/heads/${hub.branch}`)
  assert.match(await refused(hub, 'no_changes', { onto: { number: 1, head: hub.head } }), /nothing to push/)
  assert.equal(hub.remote(`refs/heads/${hub.branch}`), before)
  assert.equal(hub.read().created.length, 0)
})

async function computer(t) {
  const ctx = await setup(t)
  const hub = fakeGitHub(t)
  Object.assign(ctx.commands, { claude: join(ctx.dir, 'nothing'), codex: join(ctx.dir, 'nothing'), gh: hub.gh })
  ctx.home.writeRepos([hub.repo])
  const order = (work = {}) => ctx.backend.queueRun({ folder: 'wo-1', prompt: '', work: { ...hub.work, ...work } })
  const last = async runId => {
    await ctx.backend.settled(runId.id)
    return ctx.backend.events(runId.id).at(-1)
  }
  return { ...ctx, hub, order, last }
}

test('a follow-up that names a bad pull request is refused before GitHub is asked', only, async t => {
  const c = await computer(t)
  c.start()
  const done = await c.last(c.order({ onto: { number: 0, head: 'ab' } }))
  assert.equal(done.type, 'failed', JSON.stringify(done))
  assert.match(done.error, /cannot use/)
  assert.deepEqual(c.hub.read().calls, [['auth', 'token', '--hostname', 'github.com']])
  assert.equal(c.hub.remote(`refs/heads/${c.hub.branch}`), '')
})

test('a carried follow-up uses the earlier files even when the pull request is also named', UNIX, async t => {
  const { b, head } = await pulled(t)
  const onto = { number: 1, head }
  const first = await b.last(b.order(ADD, { onto }), SLOW_BUILD)
  const { head: from, branch } = first.evidence
  const code = { attempt: 1, commit: from, branch, prompt: 'throw Error("missing")' }
  const done = await b.last(b.order("if (!fs.existsSync('agent.txt')) throw Error('earlier'); fs.writeFileSync('later.txt','more'); done('More.')", { attempt: 2, from, code, onto }), SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.equal(run(b.folder, 'show', `${done.evidence.head}:team.txt`), 'from the team')
})

for (const here of [true, false]) test(`a missing ${here ? 'local' : 'remote'} commit keeps the teammate file through delivery`, UNIX, async t => {
  const { b, head, base } = await pulled(t)
  const onto = { number: 1, head }
  const missing = 'e'.repeat(40)
  const wrong = 'throw Error("wrong start")'
  const code = { attempt: 1, commit: missing, branch: 'legan/wo-1-attempt-1', prompt: here ? ADD : wrong }
  const done = await b.last(b.order(here ? wrong : ADD, { attempt: 2, from: here ? missing : null, code, onto }), SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  saw(done.evidence, b)
  const hub = fakeGitHub(t)
  const branch = done.evidence.branch
  hub.git('fetch', b.folder, head, `+${branch}:refs/heads/${branch}`)
  opened(hub, { branch: 'legan/wo-1-attempt-0', head })
  const result = await send(hub, { branch, base, head: done.evidence.head, onto })
  assert.equal(result.type, 'done', JSON.stringify(result))
  assert.equal(hub.git('show', `${result.pullRequest.pushed}:team.txt`), 'from the team')
  assert.equal(hub.git('show', `${result.pullRequest.pushed}:agent.txt`), 'new')
  run(b.bare, 'update-ref', 'refs/pull/1/head', base)
  const retry = await b.last(b.order(wrong, { attempt: 3, code, onto }), SLOW_BUILD)
  assert.equal(retry.reason, 'pull_request_moved')
})

test('when unfinished files cannot arrive, a follow-up never starts the agent', UNIX, async t => {
  const { b, head } = await pulled(t)
  const code = { attempt: 1, commit: 'e'.repeat(40), branch: 'legan/wo-1-attempt-1', prompt: ADD, unfinished: true }
  const done = await b.last(b.order(ADD, { attempt: 2, code, onto: { number: 1, head } }), SLOW_BUILD)
  assert.equal(done.reason, 'unfinished_not_here')
})

test('a follow-up measures changes from the target branch', UNIX, async t => {
  const { b, head } = await pulled(t, { release: true })
  const release = run(b.bare, 'rev-parse', 'refs/heads/release')
  const onto = { number: 1, head, target: 'release' }
  const first = await b.last(b.order(ADD, { onto }), SLOW_BUILD)
  assert.equal(first.type, 'done', first.error)
  assert.equal(first.evidence.base, release)
  assert.deepEqual(first.evidence.files.map(file => file.path).sort(), ['agent.txt', 'team.txt'])
  const from = first.evidence.head
  assert.equal(run(b.folder, 'rev-parse', `${from}^`), release)
  const code = { attempt: 1, commit: from, branch: first.evidence.branch, prompt: 'throw Error("missing")' }
  const done = await b.last(b.order("if (!fs.existsSync('agent.txt')) throw Error('earlier'); fs.writeFileSync('later.txt','more'); done('More.')", { attempt: 2, from, code, onto }), SLOW_BUILD)
  assert.equal(done.type, 'done', done.error)
  const { branch, base, head: saved, files } = done.evidence
  assert.equal(base, release)
  assert.equal(run(b.folder, 'rev-parse', `${saved}^`), release)
  assert.deepEqual(files.map(file => file.path).sort(), ['agent.txt', 'later.txt', 'team.txt'])
  const hub = fakeGitHub(t)
  hub.git('fetch', b.folder, head, `+${branch}:refs/heads/${branch}`)
  opened(hub, { branch: 'legan/wo-1-attempt-0', head })
  hub.git('push', '-q', 'origin', `${release}:refs/heads/release`)
  hub.set(({ prs }) => ({ prs: [{ ...prs[0], baseRefName: 'release' }] }))
  const result = await send(hub, { branch, base, head: saved, onto })
  assert.equal(result.type, 'done', result.error)
  assert.equal(result.pullRequest.target, 'release')
  assert.equal(hub.git('rev-parse', `${result.pullRequest.pushed}^`), head)
  assert.equal(hub.git('rev-parse', `${result.pullRequest.pushed}^{tree}`), hub.git('rev-parse', `${saved}^{tree}`))
})

test('a retargeted pull request stops a follow-up before the push', only, async t => {
  const hub = fakeGitHub(t)
  await send(hub)
  const onto = { number: 1, head: hub.head, target: 'release' }
  assert.match(await refused(hub, 'pull_request_moved', { onto }), /another branch/)
  assert.equal(hub.remote(`refs/heads/${hub.branch}`), hub.head)
})
