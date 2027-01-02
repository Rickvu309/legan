import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkResolution, conflictTree } from '../conflicts.mjs'
import { commit, repository, run } from './git-fixture.mjs'
import { deliver, detailOf, gitHubSignIn } from '../deliver.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { fakeGitHub } from './fake-github.mjs'
import { eventually, killsMiss, setup, withEnv } from './harness.mjs'

const only = { skip: process.platform === 'win32' }
const send = (hub, work = {}, options = {}) => deliver({ ...hub.work, ...work }, { repo: hub.repo, commands: { gh: hub.gh }, ...options })
const refused = async (hub, reason, ...rest) => {
  const event = await send(hub, ...rest)
  assert.equal(event.type, 'failed', JSON.stringify(event))
  assert.equal(event.reason, reason, event.error)
  return event.error
}
const untouched = hub => {
  assert.equal(hub.remote(`refs/heads/${hub.branch}`), '')
  assert.equal(hub.read().prs.length, 0)
}

test('the accepted commit goes to its own branch and one pull request opens against the default branch', only, async t => {
  const hub = fakeGitHub(t)
  const steps = []
  const event = await send(hub, {}, { onStep: step => steps.push(step) })
  assert.equal(event.type, 'done', event.error)
  const { seenAt, ...pullRequest } = event.pullRequest
  assert.ok(Date.parse(seenAt))
  assert.deepEqual(pullRequest, { target: 'main', url: 'https://github.com/Acme/app/pull/1', number: 1, title: hub.work.title, branch: hub.branch, head: hub.head, state: 'open' })
  assert.equal(hub.remote(`refs/heads/${hub.branch}`), hub.head)
  assert.equal(hub.remote('refs/heads/main'), hub.base)
  assert.deepEqual(hub.read().created, [{ base: 'main', body: hub.work.body }])
  assert.deepEqual(steps, ['Checking the repository', `Pushing ${hub.branch}`, 'Opening the pull request'])
  assert.equal(hub.git('status', '--porcelain'), '')
})

test('any name a branch or a remote may have on GitHub works when a change is delivered or its conflict is resolved', only, async t => {
  for (const [base, mode, remote = 'origin'] of [['release#2', 'shared'], ['sửa-lỗi', 'shared', 'up\u2028stream'], ['v1+fix', 'resolve'], ['a'.repeat(201), 'resolve', 'nguồn'], ['sửa-lỗi', 'personal', 'team/a+#']]) {
    const hub = fakeGitHub(t)
    hub.git('push', '-q', 'origin', `${hub.base}:refs/heads/${base}`)
    hub.set(() => ({ base }))
    hub.repo.defaultBranch = base
    if (mode === 'resolve') {
      assert.equal((await deliver(hub.work, { repo: hub.repo, commands: { gh: hub.gh } })).type, 'done')
      hub.work.onto = { number: 1, head: hub.head, resolve: true }
      hub.work.head = hub.commit('Resolved', hub.base)
      hub.git('update-ref', `refs/heads/${hub.branch}`, hub.work.head)
    }
    if (mode === 'shared') Object.assign(hub.work, { shared: { starter: 'a'.repeat(64) }, requestedBy: 'Member' })
    if (remote !== 'origin') hub.git('remote', 'rename', 'origin', remote)
    hub.repo.remote = remote
    const delivered = await deliver(hub.work, { repo: hub.repo, commands: { gh: hub.gh } })
    assert.equal(delivered.type, 'done', `${mode} ${base}: ${delivered.error}`)
    assert.equal(hub.read().created[0].base, base)
  }
})

test('a delivery whose person loses Factory access before the push leaves GitHub untouched', only, async t => {
  const hub = fakeGitHub(t)
  let asked = false
  assert.deepEqual(await send(hub, {}, {
    async checkAccess() {
      asked = true
      throw Object.assign(new Error('Factory access ended.'), { code: 'factory_access_lost' })
    },
  }), { type: 'stopped' })
  assert.ok(asked)
  untouched(hub)
})

for (const change of ['rename in', 'rename out', 'symlink', 'submodule']) test(`a shared delivery keeps GitHub untouched for a workflow ${change}`, only, async t => {
  const hub = fakeGitHub(t)
  const protectedPath = '.github/workflows/build.yml'
  const ordinaryPath = 'build.yml'
  const before = change === 'rename out' ? protectedPath : ordinaryPath
  if (change !== 'symlink') mkdirSync(join(hub.path, '.github', 'workflows'), { recursive: true })
  writeFileSync(join(hub.path, before), 'name: Build\n')
  hub.git('add', before)
  const base = hub.commit('Keep a file', hub.base)
  if (change === 'rename in') hub.git('mv', ordinaryPath, protectedPath)
  if (change === 'rename out') hub.git('mv', protectedPath, ordinaryPath)
  if (change === 'symlink') {
    symlinkSync('build.yml', join(hub.path, '.github'))
    hub.git('add', '.github')
  }
  if (change === 'submodule') hub.git('update-index', '--add', '--cacheinfo', `160000,${base},.github/tool`)
  const head = hub.commit('Change a file', base)
  hub.git('update-ref', `refs/heads/${hub.branch}`, head)
  assert.equal(await refused(hub, 'shared_workflows', { base, head, shared: { starter: 'a'.repeat(64) }, requestedBy: 'Member' }), 'This change edits the repository’s GitHub workflows. Deliver it from your own computer.')
  untouched(hub)
})

test('a shared delivery checks the target branch before publishing a workflow change', only, async t => {
  const hub = fakeGitHub(t)
  mkdirSync(join(hub.path, '.github'), { recursive: true })
  writeFileSync(join(hub.path, '.github', 'settings.yml'), 'name: Repo\n')
  hub.git('add', '.github/settings.yml')
  const givenBase = hub.commit('Add settings', hub.base)
  const head = hub.commit('Build result', givenBase)
  hub.git('update-ref', `refs/heads/${hub.branch}`, head)
  await refused(hub, 'shared_workflows', { base: givenBase, head, shared: { starter: 'a'.repeat(64) }, requestedBy: 'Member' })
  untouched(hub)
})

test('a delivery that loses Factory access after opening the pull request leaves its reviewers alone', only, async t => {
  const hub = fakeGitHub(t)
  const result = await send(hub, { options: { reviewers: ['sam'] } }, {
    async checkAccess() {
      if (hub.read().created.length) throw Object.assign(new Error('Factory access ended.'), { code: 'factory_access_lost' })
    },
  })
  assert.deepEqual(result, { type: 'stopped' })
  assert.equal(hub.read().prs.length, 1)
  assert.ok(!hub.read().calls.some(call => call[1].endsWith('/requested_reviewers')))
})

test('delivering again links the same pull request', only, async t => {
  const hub = fakeGitHub(t)
  const first = await send(hub)
  const second = await send(hub)
  assert.equal(second.pullRequest.url, first.pullRequest.url)
  assert.equal(hub.read().created.length, 1)
})

test('a delivery stopped after the push opens the pull request on the next try', only, async t => {
  const hub = fakeGitHub(t)
  const stop = new AbortController()
  const event = await send(hub, {}, { signal: stop.signal, onStep: step => { if (step.startsWith('Opening')) stop.abort() } })
  assert.deepEqual(event, { type: 'stopped' })
  assert.equal(hub.remote(`refs/heads/${hub.branch}`), hub.head)
  assert.equal(hub.read().prs.length, 0)
  assert.equal((await send(hub)).pullRequest.number, 1)
  assert.equal(hub.read().created.length, 1)
})

for (const at of ['Checking the repository', 'Pushing']) {
  test(`a delivery stopped at "${at}" starts nothing more, leaves GitHub as it was, and the next one works`, only, async t => {
    const hub = fakeGitHub(t)
    const ran = join(hub.dir, 'ran')
    const noted = (name, command) => fakeAgent(hub.dir, `noted-${name}`, `require('node:fs').appendFileSync(${JSON.stringify(ran)}, ${JSON.stringify(name)} + ' ' + process.argv.slice(2).join(' ') + '\\n')
const { status } = require('node:child_process').spawnSync(${JSON.stringify(command)}, process.argv.slice(2), { stdio: 'inherit' })
process.exitCode = status ?? 1`)
    const commands = { git: noted('git', 'git'), gh: noted('gh', hub.gh) }
    const started = () => existsSync(ran) ? readFileSync(ran, 'utf8').trim().split('\n') : []
    const stop = new AbortController()
    let before = null
    const event = await send(hub, {}, { commands, signal: stop.signal, onStep: step => {
      if (!step.startsWith(at)) return
      before = started()
      stop.abort()
    } })
    assert.deepEqual(event, { type: 'stopped' })
    assert.deepEqual(started(), before, 'no command started after the stop')
    untouched(hub)
    assert.deepEqual(hub.read().created, [])
    assert.equal((await send(hub, {}, { commands })).pullRequest.number, 1)
    assert.equal(hub.remote(`refs/heads/${hub.branch}`), hub.head)
    assert.ok(started().some(line => /^git .* push /.test(line)), 'a push would be seen')
  })
}

test('a pull request that opened while the connection dropped is found, not made twice', only, async t => {
  const hub = fakeGitHub(t)
  hub.set(() => ({ trouble: { create: { when: 'after', fail: [1, 'read: connection reset by peer'] } } }))
  assert.equal((await send(hub)).pullRequest.number, 1)
  assert.equal((await send(hub)).pullRequest.number, 1)
  assert.equal(hub.read().created.length, 1)
})

test('a branch with other commits is left alone and no pull request opens', only, async t => {
  const hub = fakeGitHub(t)
  for (const other of [hub.commit('Someone else', hub.base), hub.commit('On top', hub.head)]) {
    hub.git('push', '-qf', 'origin', `${other}:refs/heads/${hub.branch}`)
    assert.match(await refused(hub, 'branch_moved'), /left it alone/)
    assert.equal(hub.remote(`refs/heads/${hub.branch}`), other)
  }
  assert.equal(hub.read().prs.length, 0)
})

test('an open pull request that a person added commits to is linked with its real head', only, async t => {
  const hub = fakeGitHub(t)
  await send(hub)
  const extra = hub.commit('Fix a typo', hub.head)
  hub.git('push', '-q', 'origin', `${extra}:refs/heads/${hub.branch}`)
  assert.equal((await send(hub)).pullRequest.head, extra)
  hub.git('push', '-qf', 'origin', `${hub.commit('Replaced', hub.base)}:refs/heads/${hub.branch}`)
  await refused(hub, 'branch_moved')
  assert.equal(hub.read().created.length, 1)
})

test('a closed pull request is not replaced, and a fork with the same branch name does not count', only, async t => {
  const hub = fakeGitHub(t)
  hub.set(() => ({ prs: [{ number: 1, url: 'https://github.com/Acme/app/pull/1', title: 'Fork', state: 'OPEN', headRefName: hub.branch, headRefOid: hub.head, isCrossRepository: true }] }))
  assert.equal((await send(hub)).pullRequest.number, 2)
  hub.set(({ prs }) => ({ prs: prs.map(pr => ({ ...pr, state: 'CLOSED' })) }))
  assert.match(await refused(hub, 'pull_request_closed'), /#2 .*Reopen it/)
  assert.equal(hub.read().created.length, 1)
})

test('a merged or closed pull request of other work under the same branch name doesn’t stand in the way', only, async t => {
  const hub = fakeGitHub(t)
  const other = hub.commit('Another workspace', hub.base)
  hub.git('push', '-q', 'origin', `${other}:refs/heads/${hub.branch}`, `${other}:refs/pull/1/head`)
  const old = state => ({ prs: [{ number: 1, url: 'https://github.com/Acme/app/pull/1', title: 'Theirs', state, headRefName: hub.branch, headRefOid: other, isCrossRepository: false }] })
  hub.set(() => old('OPEN'))
  await refused(hub, 'branch_moved')
  hub.set(() => old('MERGED'))
  await refused(hub, 'branch_moved')
  assert.equal(hub.remote(`refs/heads/${hub.branch}`), other)
  hub.git('push', '-q', 'origin', `:refs/heads/${hub.branch}`)
  for (const [i, state] of ['MERGED', 'CLOSED'].entries()) {
    hub.set(() => old(state))
    const event = await send(hub)
    assert.deepEqual([event.type, event.pullRequest?.number], ['done', 2], `${i} ${event.error}`)
    hub.git('push', '-q', 'origin', `:refs/heads/${hub.branch}`)
  }
})

test('reading a pull request reports what GitHub says and changes nothing', only, async t => {
  const hub = fakeGitHub(t)
  await send(hub)
  hub.set(({ prs }) => ({ prs: prs.map(pr => ({ ...pr, state: 'MERGED' })), calls: [] }))
  const event = await send(hub, { pullRequest: 1 })
  assert.equal(event.pullRequest.state, 'merged')
  assert.equal(event.text, 'Pull request #1 is merged.')
  assert.equal(event.pullRequest.otherBranch, undefined)
  assert.deepEqual(hub.read().calls.map(call => call.slice(0, 2)), [['api', 'graphql']])
})

test('reading a pull request says when the accepted commit is gone from it, in every state', only, async t => {
  const hub = fakeGitHub(t)
  await send(hub)
  const look = async (state, head) => {
    hub.git('push', '-qf', 'origin', `${head}:refs/heads/${hub.branch}`, `${head}:refs/pull/1/head`)
    hub.set(({ prs }) => ({ prs: prs.map(pr => ({ ...pr, state, headRefOid: head })) }))
    const { pullRequest } = await send(hub, { pullRequest: 1 })
    assert.equal(pullRequest.head, head)
    return pullRequest.lost
  }
  const onTop = hub.commit('Added by a person', hub.head)
  const replaced = hub.commit('Replaced', hub.base)
  for (const state of ['OPEN', 'MERGED', 'CLOSED']) {
    assert.equal(await look(state, hub.head), undefined, `${state}, untouched`)
    assert.equal(await look(state, onTop), undefined, `${state}, commits on top`)
    assert.equal(await look(state, replaced), true, `${state}, replaced`)
  }
})

test('a computer that can’t find out whether the accepted commit is still there doesn’t call it gone', only, async t => {
  const hub = fakeGitHub(t)
  await send(hub)
  const replaced = hub.commit('Replaced', hub.base)
  hub.git('push', '-qf', 'origin', `${replaced}:refs/heads/${hub.branch}`)
  const look = async (work = {}) => {
    const event = await send(hub, { pullRequest: 1, ...work })
    assert.equal(event.type, 'done', event.error)
    return event.pullRequest.lost
  }
  assert.equal(await look(), true)
  assert.equal(await look({ head: 'f'.repeat(40) }), undefined, 'the commit is not on this computer')
  writeFileSync(join(hub.path, '.git', 'shallow'), `${replaced}\n`)
  assert.equal(await look(), undefined, 'the history here is cut off')
  rmSync(join(hub.path, '.git', 'shallow'))
  hub.git('remote', 'set-url', 'origin', 'https://github.com/acme/other.git')
  assert.equal(await look(), undefined, 'the folder is another repository now')
  hub.git('remote', 'set-url', 'origin', `https://${hub.repo.key}.git`)
  hub.set(({ prs }) => ({ prs: prs.map(pr => ({ ...pr, state: 'CLOSED', headRefOid: replaced })) }))
  rmSync(hub.bare, { recursive: true, force: true })
  assert.equal(await look(), undefined, 'GitHub can’t be read')
})

test('a repository that is not added on this computer is never asked about', only, async t => {
  const hub = fakeGitHub(t)
  await send(hub)
  hub.set(() => ({ calls: [] }))
  for (const repo of [null, { ...hub.repo, key: 'github.com/acme/other' }]) await refused(hub, 'repo_missing', { pullRequest: 1 }, { repo })
  assert.deepEqual(hub.read().calls, [])
})

test('only a commit that a build left on its own branch is pushed', only, async t => {
  const hub = fakeGitHub(t)
  const other = hub.commit('Not from a build', hub.base)
  for (const ref of ['refs/heads/idea', 'refs/tags/legan/idea', 'refs/remotes/origin/legan/idea']) hub.git('update-ref', ref, other)
  await refused(hub, 'commit_missing', { head: other })
  await refused(hub, 'commit_missing', { head: hub.git('rev-parse', `${hub.head}^{tree}`) })
  untouched(hub)
  hub.git('update-ref', '-d', `refs/heads/${hub.branch}`)
  await refused(hub, 'commit_missing')
})

test('a person’s commit on top of the attempt’s branch does not stop delivery, and is not delivered with it', only, async t => {
  const hub = fakeGitHub(t)
  hub.git('update-ref', `refs/${hub.branch}`, hub.head)
  hub.git('update-ref', `refs/heads/${hub.branch}`, hub.commit('My own fix', hub.head))
  const event = await send(hub)
  assert.equal(event.type, 'done', JSON.stringify(event))
  assert.equal(hub.remote(`refs/heads/${hub.branch}`), hub.head)
})

test('each gh problem stops before anything is pushed and names its own fix', only, async t => {
  const hub = fakeGitHub(t)
  const cases = [
    ['gh_signed_out', 4, 'To get started with GitHub CLI, please run:  gh auth login', /signed out/],
    ['gh_signed_out', 1, 'HTTP 401: Bad credentials (https://api.github.com/graphql)', /signed out/],
    ['github_unreachable', 1, 'Post "https://api.github.com/graphql": dial tcp: lookup api.github.com: no such host', /connection/],
    ['pull_request_refused', 1, "GraphQL: Could not resolve to a Repository with the name 'acme/app'. (repository)", /can't see acme\/app/],
  ]
  for (const [reason, code, stderr, says] of cases) {
    hub.set(() => ({ trouble: { all: [code, stderr] } }))
    assert.match(await refused(hub, reason), says)
  }
  assert.match(await refused(hub, 'gh_missing', {}, { commands: { gh: join(hub.dir, 'nothing') } }), /not installed/)
  untouched(hub)
})

test('a gh that never answers is ended and reported as unreachable', only, async t => {
  const hub = fakeGitHub(t)
  const gh = fakeAgent(hub.dir, 'slow', 'setInterval(() => {}, 1000)')
  await refused(hub, 'github_unreachable', {}, { commands: { gh }, timeoutMs: 1500 })
  untouched(hub)
})

for (const always of [false, true]) {
  test(always ? 'a delivery ends without a command that can not be stopped, and the log says so' : 'the time limit of a delivery also ends a command that starts at the same moment', only, async t => {
    const hub = fakeGitHub(t)
    const kills = killsMiss(t, { always })
    const gh = fakeAgent(hub.dir, 'starts', "require('node:child_process').spawn('sleep', ['40'], { stdio: 'inherit' }); setInterval(() => {}, 1000)")
    const lines = []
    const began = performance.now()
    await refused(hub, 'github_unreachable', {}, { commands: { gh }, timeoutMs: 1500, log: line => lines.push(line) })
    assert.ok(performance.now() - began < 15000, 'the delivery ends soon')
    assert.deepEqual(lines, always ? ['a command could not be stopped in 5 seconds, so the work goes on without waiting for it.'] : [])
    if (!always) await eventually(() => !kills.left().length, 'every command to end')
    assert.equal(kills.late(), false, 'nothing is ended after its group was gone')
    untouched(hub)
  })
}

test('work for another repository, host, commit or branch is refused before anything is pushed', only, async t => {
  const hub = fakeGitHub(t)
  await refused(hub, 'not_github', { repository: 'gitlab.com/acme/app' })
  await refused(hub, 'repo_missing', {}, { repo: null })
  await refused(hub, 'repo_missing', {}, { repo: { ...hub.repo, path: join(hub.dir, 'gone') } })
  await refused(hub, 'commit_missing', { head: 'a'.repeat(40) })
  await refused(hub, 'commit_missing', { head: '--force' })
  await refused(hub, 'no_changes', { head: hub.base })
  for (const branch of ['main', 'legan/../main', 'legan/x:refs/heads/main', '+legan/x', 'legan/x.lock']) await refused(hub, 'commit_missing', { branch })
  hub.set(() => ({ base: hub.branch }))
  await refused(hub, 'push_refused')
  hub.set(() => ({ base: 'main' }))
  hub.git('config', 'remote.origin.pushurl', 'https://github.com/someone/else.git')
  assert.match(await refused(hub, 'repo_missing'), /another repository/)
  untouched(hub)
})

test('after a rename on GitHub, a delivered pull request is still checked and keeps the address the work order knows', only, async t => {
  const hub = fakeGitHub(t)
  await send(hub)
  hub.rename('Acme/renamed')
  for (const address of [`https://${hub.repo.key}.git`, 'https://github.com/acme/renamed.git']) {
    hub.git('remote', 'set-url', 'origin', address)
    const event = await send(hub, { pullRequest: 1 })
    assert.equal(event.type, 'done', `${address}: ${event.error}`)
    assert.equal(event.pullRequest.url, 'https://github.com/acme/app/pull/1')
    assert.equal(event.pullRequest.state, 'open')
    assert.equal(event.pullRequest.lost, undefined)
  }
})

test('after a rename on GitHub, accepted work is delivered whether the git remote has the old address or the new one', only, async t => {
  for (const address of ['https://github.com/acme/app.git', 'git@github.com:Acme/renamed.git', 'https://github.com/acme/renamed.git']) {
    const hub = fakeGitHub(t)
    hub.rename('Acme/renamed')
    hub.git('config', '--add', `url.${hub.bare}.insteadOf`, 'git@github.com:Acme/renamed.git')
    hub.git('remote', 'set-url', 'origin', address)
    const event = await send(hub, {}, { commands: { gh: hub.gh } })
    assert.equal(event.type, 'done', `${address}: ${event.error}`)
    assert.equal(event.pullRequest.url, 'https://github.com/acme/app/pull/1')
    assert.equal(hub.remote(`refs/heads/${hub.branch}`), hub.head)
    assert.equal((await send(hub)).pullRequest.number, 1)
    assert.equal(hub.read().created.length, 1)
    const asked = hub.read().calls.filter(call => call[0] === 'pr' && ['create', 'list'].includes(call[1]))
    assert.deepEqual([...new Set(asked.map(call => call[call.indexOf('-R') + 1]))], ['github.com/Acme/renamed'])
  }
})

test('after a rename, reviewers are asked for under the new name', only, async t => {
  const hub = fakeGitHub(t)
  hub.rename('Acme/renamed')
  const event = await send(hub, { options: { reviewers: ['sue'] } })
  assert.equal(event.type, 'done', event.error)
  assert.deepEqual(hub.read().calls.filter(call => call[0] === 'api' && call[1].endsWith('/requested_reviewers')).map(call => call[1]), ['repos/Acme/renamed/pulls/1/requested_reviewers'])
})

test('a git remote that is neither the repository nor the name GitHub gives it now is left alone', only, async t => {
  for (const [now, address] of [['Acme/renamed', 'https://github.com/someone/else.git'], ['Acme/app', 'https://github.com/acme/renamed.git']]) {
    const hub = fakeGitHub(t)
    hub.rename(now)
    hub.git('remote', 'set-url', 'origin', address)
    assert.match(await refused(hub, 'repo_missing'), /now points at another repository, so nothing was pushed\. Point origin back at acme\/app/)
    assert.equal(hub.read().created.length, 0)
  }
})

test('a push GitHub refuses says why, and the reason keeps no secret', only, async t => {
  const hub = fakeGitHub(t)
  const hook = join(hub.bare, 'hooks', 'pre-receive')
  writeFileSync(hook, '#!/bin/sh\necho "Changes must be signed"\nexit 1\n')
  chmodSync(hook, 0o755)
  assert.match(await refused(hub, 'push_refused'), /GitHub refused the push\. Changes must be signed/)
  untouched(hub)
  assert.equal(detailOf("fatal: unable to access 'https://me:secret@github.com/a/b.git': ghp_" + 'a'.repeat(36)), "fatal: unable to access 'https://[redacted]@github.com/a/b.git': [redacted]")
})

test('a pull request GitHub refuses says why and leaves the pushed branch for the next try', only, async t => {
  const hub = fakeGitHub(t)
  hub.set(() => ({ trouble: { create: { fail: [1, 'pull request create failed: GraphQL: Resource not accessible by personal access token (createPullRequest)'] } } }))
  assert.match(await refused(hub, 'pull_request_refused'), /GitHub refused the pull request\. .*Resource not accessible/)
  assert.equal(hub.remote(`refs/heads/${hub.branch}`), hub.head)
  hub.set(() => ({ trouble: {} }))
  assert.equal((await send(hub)).pullRequest.number, 1)
})

test('a push hook the change brought along does not run', only, async t => {
  const hub = fakeGitHub(t)
  const hooks = join(hub.path, '.husky')
  mkdirSync(hooks)
  writeFileSync(join(hooks, 'pre-push'), `#!/bin/sh\ntouch '${join(hub.path, 'ran')}'\nexit 1\n`)
  chmodSync(join(hooks, 'pre-push'), 0o755)
  hub.git('config', 'core.hooksPath', '.husky')
  assert.equal((await send(hub)).type, 'done')
  assert.equal(existsSync(join(hub.path, 'ran')), false)
})

async function computer(t) {
  const ctx = await setup(t)
  const hub = fakeGitHub(t)
  Object.assign(ctx.commands, { claude: join(ctx.dir, 'nothing'), codex: join(ctx.dir, 'nothing'), gh: hub.gh })
  ctx.home.writeRepos([hub.repo])
  const order = (work = {}) => ctx.backend.queueRun({ folder: 'wo-1', prompt: '', work: { ...hub.work, ...work } })
  const last = async run => {
    await ctx.backend.settled(run.id)
    return ctx.backend.events(run.id).at(-1)
  }
  return { ...ctx, hub, order, last }
}

test('the runner delivers with no agent installed, shows each step, and reads the pull request again', only, async t => {
  const c = await computer(t)
  c.start()
  const run = c.order()
  const done = await c.last(run)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.equal(done.pullRequest.url, 'https://github.com/Acme/app/pull/1')
  assert.deepEqual(c.backend.events(run.id).map(e => [e.type, e.label, e.ok].filter(v => v !== undefined)), [
    ['step', 'Checking the repository'], ['stepDone', 'Checking the repository', true], ['step', `Pushing ${c.hub.branch}`], ['stepDone', `Pushing ${c.hub.branch}`, true],
    ['step', 'Opening the pull request'], ['stepDone', 'Opening the pull request', true], ['done'],
  ])
  assert.equal((await c.last(c.order({ pullRequest: 1 }))).pullRequest.state, 'open')
  assert.equal(c.hub.read().created.length, 1)
})

test('the runner reports a repository that is not added, and why', only, async t => {
  const c = await computer(t)
  c.home.writeRepos([])
  c.start()
  const { type, reason } = await c.last(c.order())
  assert.deepEqual([type, reason], ['failed', 'repo_missing'])
  untouched(c.hub)
})

test('a delivery cut off by a restart or a stop is finished by the next one, with one pull request', only, async t => {
  const c = await computer(t)
  const slow = fakeAgent(c.hub.dir, 'slow-gh', `if (process.argv.includes('create')) setInterval(() => {}, 1000)\nelse process.stdout.write(require('node:child_process').execFileSync(${JSON.stringify(c.hub.gh)}, process.argv.slice(2)))`)
  c.commands.gh = slow
  const first = c.start()
  const opening = run => eventually(() => c.backend.events(run.id).some(e => e.label === 'Opening the pull request'), 'the delivery reaches the pull request')
  const cut = c.order()
  await opening(cut)
  await first.runner.close()
  c.start()
  assert.equal((await c.last(cut)).reason, 'runner_restarted')
  const stopped = c.order()
  await opening(stopped)
  c.backend.askStop(stopped.id)
  assert.equal((await c.last(stopped)).type, 'stopped')
  assert.equal(c.hub.remote(`refs/heads/${c.hub.branch}`), c.hub.head)
  c.commands.gh = c.hub.gh
  assert.equal((await c.last(c.order())).pullRequest.number, 1)
  assert.equal(c.hub.read().created.length, 1)
})

test('the GitHub sign-in is reported only when it is sure, and the token never reaches the runner', only, async t => {
  const hub = fakeGitHub(t)
  const asked = join(hub.dir, 'asked.json')
  const gh = (name, code, stderr = '') => fakeAgent(hub.dir, name, `const { fstatSync, writeFileSync } = require('node:fs')
writeFileSync(${JSON.stringify(asked)}, JSON.stringify({ args: process.argv.slice(2), kept: fstatSync(1).isFIFO() || fstatSync(1).isSocket(), prompts: process.env.GH_PROMPT_DISABLED, repo: process.env.GH_REPO ?? null }))
process.stdout.write('gho_secret')
process.stderr.write(${JSON.stringify(stderr)})
process.exitCode = ${code}`)
  const says = async (path, options = {}) => (await gitHubSignIn({ commands: { gh: path }, ...options }))?.state ?? null
  withEnv(t, { GH_REPO: 'someone/else' })
  const found = await gitHubSignIn({ commands: { gh: gh('in', 0) } })
  assert.deepEqual(found, { host: 'github.com', state: 'signed_in' })
  assert.deepEqual(JSON.parse(readFileSync(asked, 'utf8')), { args: ['auth', 'token', '--hostname', 'github.com'], kept: false, prompts: '1', repo: null }, 'asked as a delivery asks, with nothing listening for the token')
  assert.equal(await says(gh('out', 1, 'no oauth token found for github.com')), 'signed_out')
  assert.equal(await says(join(hub.dir, 'nothing')), 'no_cli')
  assert.equal(await says(gh('old', 1, 'unknown command "token" for "gh auth"')), null)
  assert.equal(await says(gh('odd', 1)), null)
  assert.equal(await says(fakeAgent(hub.dir, 'slow-token', 'setInterval(() => {}, 1000)'), { timeoutMs: 1000 }), null)
})

test('an open pull request reports its draft, merge, review and checks, and a failed read still delivers', only, async t => {
  const hub = fakeGitHub(t)
  const token = 'ghp_' + 'a'.repeat(36)
  const asGraph = (pullRequest, more = {}) => ({ data: { repository: { pullRequest } }, ...more })
  const put = answer => hub.set(() => ({ trouble: {}, graphql: { 1: answer }, calls: [] }))
  const read = async () => {
    const event = await send(hub, { pullRequest: 1 })
    assert.equal(event.type, 'done', JSON.stringify(event))
    const { seenAt, ...pullRequest } = event.pullRequest
    assert.ok(Date.parse(seenAt))
    return pullRequest
  }
  hub.set(() => ({ trouble: { graphql: { fail: [1, 'nope'] } } }))
  const opened = await send(hub)
  assert.equal(opened.type, 'done', opened.error)
  assert.equal(opened.pullRequest.state, 'open')
  assert.equal(opened.pullRequest.checks, undefined)
  assert.ok(hub.read().calls.some(call => call[0] === 'api' && call[1] === 'graphql'))
  put(asGraph({
    isDraft: false,
    mergeable: 'CONFLICTING',
    reviewDecision: 'CHANGES_REQUESTED',
    statusCheckRollup: {
      state: 'FAILURE',
      contexts: {
        checkRunCountsByState: [
          { state: 'SUCCESS', count: 12 }, { state: 'FAILURE', count: 1 }, { state: 'SKIPPED', count: 4 }, { state: 'NEUTRAL', count: 2 }, { state: 'COMPLETED', count: 9 },
        ],
        statusContextCountsByState: [{ state: 'ERROR', count: 1 }, { state: 'PENDING', count: 0 }, { state: 'SUCCESS', count: 1 }],
        nodes: [
          { __typename: 'CheckRun', name: 'Lint\u0000', conclusion: 'FAILURE', detailsUrl: 'https://github.com/Acme/app/runs/1' },
          { __typename: 'CheckRun', name: 'Tests', conclusion: 'SUCCESS', detailsUrl: 'https://github.com/Acme/app/runs/2' },
          { __typename: 'CheckRun', name: 'Skipped', conclusion: 'SKIPPED', detailsUrl: 'https://github.com/Acme/app/runs/4' },
          { __typename: 'StatusContext', context: 'ci/circleci', state: 'ERROR', targetUrl: 'http://example.com/ci' },
          { __typename: 'CheckRun', name: token, conclusion: 'FAILURE', detailsUrl: `https://user:${token}@github.com/Acme/app/runs/3` },
          { __typename: 'StatusContext', context: 'ci/neutral', state: 'SUCCESS', targetUrl: 'https://github.com/Acme/app/status/1' },
        ],
      },
    },
  }))
  const failed = await read()
  const asked = hub.read().calls.find(call => call[0] === 'api' && call[1] === 'graphql')
  assert.equal(asked[asked.indexOf('--hostname') + 1], 'github.com')
  assert.ok(asked.includes('owner=acme') && asked.includes('name=app') && asked.includes('-F') && asked.includes('number=1'))
  assert.match(asked.find(part => part.startsWith('query=')), /statusCheckRollup/)
  assert.equal(failed.draft, undefined)
  assert.equal(failed.merge, 'conflicts')
  assert.equal(failed.review, 'changes_requested')
  assert.deepEqual(failed.checks, {
    state: 'failed', passed: 13, failed: 2, waiting: 0,
    failing: [{ name: 'Lint', url: 'https://github.com/Acme/app/runs/1' }, { name: '[redacted]' }, { name: 'ci/circleci' }],
  })
  put(asGraph({
    isDraft: false, mergeable: 'MERGEABLE', reviewDecision: null,
    statusCheckRollup: {
      state: 'FAILURE',
      contexts: {
        checkRunCountsByState: [{ state: 'SUCCESS', count: 150 }, { state: 'FAILURE', count: 2 }],
        statusContextCountsByState: [],
        nodes: Array.from({ length: 100 }, (_, i) => ({ __typename: 'CheckRun', name: `ok ${i}`, conclusion: 'SUCCESS', detailsUrl: `https://github.com/Acme/app/runs/${i}` })),
      },
    },
  }))
  const crowded = await read()
  assert.equal(crowded.merge, 'clean')
  assert.equal(crowded.review, 'none')
  assert.deepEqual(crowded.checks, { state: 'failed', passed: 150, failed: 2, waiting: 0, failing: [] })
  put(asGraph({ isDraft: true, mergeable: 'UNKNOWN', reviewDecision: 'REVIEW_REQUIRED', statusCheckRollup: null }))
  const quiet = await read()
  assert.equal(quiet.draft, true)
  assert.equal(quiet.merge, 'unknown')
  assert.equal(quiet.review, 'required')
  assert.deepEqual(quiet.checks, { state: 'none' })
  put(asGraph(
    { isDraft: true, mergeable: 'MERGEABLE', reviewDecision: 'APPROVED', statusCheckRollup: null },
    { exit: 1, errors: [{ path: ['repository', 'pullRequest', 'statusCheckRollup'], message: 'Resource not accessible by integration' }] },
  ))
  const hidden = await read()
  assert.equal(hidden.draft, true)
  assert.equal(hidden.merge, 'clean')
  assert.equal(hidden.review, 'approved')
  assert.deepEqual(hidden.checks, { state: 'unreadable' })
  const undecided = { isDraft: false, mergeable: 'UNKNOWN', reviewDecision: null, statusCheckRollup: null }
  put([asGraph(undecided), asGraph({ ...undecided, mergeable: 'CONFLICTING' })])
  assert.equal((await read()).merge, 'unknown', 'GitHub is asked once, and a later look asks again')
  assert.equal(hub.read().calls.length, 1)
  put('not-json')
  assert.equal((await send(hub, { pullRequest: 1 })).reason, 'pull_request_refused')
  hub.set(({ prs }) => ({ prs: prs.map(pr => ({ ...pr, state: 'MERGED' })), calls: [], graphql: { 1: asGraph({ isDraft: true, mergeable: 'CONFLICTING', reviewDecision: 'APPROVED', statusCheckRollup: { state: 'SUCCESS' } }) } }))
  const merged = await read()
  assert.deepEqual([merged.state, merged.merge, merged.checks], ['merged', undefined, undefined])
  assert.deepEqual(hub.read().calls.map(call => call.slice(0, 2)), [['api', 'graphql']])
})

test('a look counts the comments a person could hand on, by their times only', only, async t => {
  const hub = fakeGitHub(t)
  await send(hub)
  const at = minute => `2027-01-05T10:0${minute}:00.000Z`
  const review = (minute, state, body, login = 'ada') => ({ state, submittedAt: at(minute), body, author: { login } })
  const thread = (isResolved, ...minutes) => ({ isResolved, comments: { nodes: minutes.map(minute => ({ createdAt: at(minute), body: 'outside words' })) } })
  hub.set(() => ({ graphql: { 1: { data: { repository: { pullRequest: {
    reviewThreads: { nodes: [thread(false, 1), thread(true, 2)] },
    reviews: { nodes: [review(3, 'COMMENTED', 'Old note, decided again later'), review(4, 'APPROVED', ''), review(5, 'COMMENTED', '', 'bob'), review(6, 'COMMENTED', 'Please rename it', 'bob'), review(7, 'PENDING', 'not sent yet', 'eve')] },
    comments: { nodes: [{ createdAt: at(8) }] },
  } } } } } }))
  const { pullRequest } = await send(hub, { pullRequest: 1 })
  assert.deepEqual(pullRequest.comments, [at(8), at(6), at(1)])
  assert.doesNotMatch(JSON.stringify(pullRequest), /outside words|rename/)
  hub.set(() => ({ graphql: {} }))
  assert.equal((await send(hub, { pullRequest: 1 })).pullRequest.comments, undefined)
})

test('a stop while an open pull request’s state is being read stops the delivery', only, async t => {
  const hub = fakeGitHub(t)
  assert.equal((await send(hub)).type, 'done')
  hub.set(() => ({ graphql: { 1: 'hang' }, calls: [] }))
  const stop = new AbortController()
  const pending = send(hub, { pullRequest: 1 }, { signal: stop.signal })
  await eventually(() => hub.read().calls.some(call => call[0] === 'api' && call[1] === 'graphql'), 'the state is asked for')
  stop.abort()
  assert.deepEqual(await pending, { type: 'stopped' })
})

test('the runner tells Legan the state with its other facts, and says nothing when it is unsure', only, async t => {
  const ctx = await setup(t)
  ctx.commands.gh = fakeAgent(ctx.dir, 'gh', "process.stdout.write('gho_secret')")
  const { runner, lines } = ctx.start()
  const machine = () => [...ctx.backend.machines.values()][0]
  await eventually(() => machine().github, 'the state')
  assert.deepEqual(machine().github, { host: 'github.com', state: 'signed_in' })
  assert.ok(!lines.join('\n').includes('gho_secret'))
  await runner.close()
  ctx.commands.gh = fakeAgent(ctx.dir, 'gh-odd', 'process.exitCode = 1')
  const polls = machine().polls
  ctx.start()
  await eventually(() => machine().polls > polls + 1, 'more polls')
  assert.equal(machine().github, undefined)
})

test('a draft uses the named branch, asks reviewers separately and leaves an existing pull alone', only, async t => {
  const hub = fakeGitHub(t)
  hub.git('push', '-q', 'origin', `${hub.commit('Release', hub.base)}:refs/heads/release/next`)
  hub.set(() => ({ refuse: ['missing'] }))
  const options = { target: 'release/next', draft: true, reviewers: ['missing', 'sue'] }
  const first = await send(hub, { options })
  assert.equal(first.type, 'done', first.error)
  assert.equal(first.pullRequest.draft, true)
  assert.equal(first.pullRequest.target, options.target)
  assert.equal(first.pullRequest.otherBranch, true)
  assert.deepEqual(first.pullRequest.unasked, ['missing'])
  const retry = await send(hub, { options: { target: 'other', reviewers: ['another'] } })
  assert.equal(retry.pullRequest.draft, true)
  assert.equal(retry.pullRequest.target, options.target)
  assert.equal(hub.read().created.length, 1)
  assert.deepEqual(hub.read().calls.filter(call => call[1].endsWith('/requested_reviewers')).map(call => call.at(-1)), ['reviewers[]=missing', 'reviewers[]=sue'])
  hub.set(({ prs }) => ({ prs: [{ ...prs[0], state: 'MERGED' }] }))
  assert.equal((await send(hub, { pullRequest: 1 })).pullRequest.otherBranch, true)
  hub.set(({ prs }) => ({ prs: [{ ...prs[0], baseRefName: 'main' }] }))
  assert.equal((await send(hub, { pullRequest: 1 })).pullRequest.otherBranch, undefined)
})

test('bad options, a missing target, extra commits and an empty range all stop before push', only, async t => {
  const hub = fakeGitHub(t)
  for (const options of [{ draft: false }, { target: '-f' }, { target: 'foo..bar' }, { target: 'a:b' }, { reviewers: ['--help'] }, { reviewers: ['a,b'] }, { reviewers: ['a', 'A'] }]) {
    await refused(hub, 'pull_request_refused', { options })
  }
  assert.deepEqual(hub.read().calls, [])
  const options = { target: 'release' }
  assert.match(await refused(hub, 'pull_request_refused', { options }), /existing target/)
  for (const commit of [hub.commit('Unrelated'), hub.head]) {
    hub.git('push', '-q', 'origin', `${commit}:refs/heads/release`)
    assert.match(await refused(hub, 'pull_request_refused', { options }), /only the accepted commit/)
    hub.git('push', '-q', 'origin', ':refs/heads/release')
  }
  untouched(hub)
})

test('a refused draft never falls back to a ready pull request', only, async t => {
  const hub = fakeGitHub(t)
  hub.set(() => ({ trouble: { create: { fail: [1, 'Draft pull requests are not supported'] } } }))
  assert.match(await refused(hub, 'pull_request_refused', { options: { draft: true } }), /supports drafts/)
  assert.equal(hub.read().prs.length, 0)
  assert.equal(hub.read().calls.filter(call => call[1] === 'create').length, 1)
})

test('a lost creation answer links the draft without another review request', only, async t => {
  const hub = fakeGitHub(t)
  hub.set(() => ({ trouble: { create: { when: 'after', fail: [1, 'connection reset'] } } }))
  const options = { draft: true, reviewers: ['sam'] }
  const first = await send(hub, { options })
  assert.deepEqual(first.pullRequest.unasked, ['sam'])
  assert.equal((await send(hub, { options })).pullRequest.draft, true)
  assert.equal(hub.read().created.length, 1)
  assert.ok(!hub.read().calls.some(call => call[1].endsWith('/requested_reviewers')))
})

test('a target replaced during push leaves the branch pushed without opening a pull request', only, async t => {
  const hub = fakeGitHub(t)
  hub.git('push', '-q', 'origin', hub.base + ':refs/heads/release')
  const replacement = hub.commit('Unrelated')
  hub.git('push', '-q', 'origin', replacement + ':refs/heads/other')
  const error = await refused(hub, 'pull_request_refused', { options: { target: 'release' } }, { onStep(step) {
    if (step.startsWith('Pushing')) hub.git('--git-dir', hub.bare, 'update-ref', 'refs/heads/release', replacement)
  } })
  assert.match(error, /pushed.*no pull request.*release/i)
  assert.equal(hub.remote('refs/heads/' + hub.branch), hub.head)
  assert.equal(hub.read().created.length, 0)
})

test('a target replaced during creation leaves a delivered pull request with a warning', only, async t => {
  const hub = fakeGitHub(t)
  hub.git('push', '-q', 'origin', hub.base + ':refs/heads/release')
  hub.set(() => ({ moveTarget: hub.head }))
  const result = await send(hub, { options: { target: 'release' } })
  assert.equal(result.type, 'done')
  assert.equal(result.pullRequest.targetChanged, true)
  const retry = await send(hub, { options: { target: 'release' } })
  assert.equal(retry.pullRequest.targetChanged, true)
  assert.equal(hub.read().created.length, 1)
})

test('a retry checks requested and completed reviews without requesting anyone again', only, async t => {
  const hub = fakeGitHub(t)
  const options = { reviewers: ['sam', 'pat', 'missing'] }
  hub.set(() => ({ refuse: ['missing'] }))
  await send(hub, { options })
  hub.set(() => ({ reviewers: { reviewRequests: [{ login: 'Sam' }], reviews: [{ author: { login: 'pat' } }] } }))
  assert.deepEqual((await send(hub, { options })).pullRequest.unasked, ['missing'])
  hub.set(() => ({ reviewers: { reviews: [] } }))
  const retry = await send(hub, { options })
  assert.equal(retry.type, 'done')
  assert.deepEqual(retry.pullRequest.unconfirmed, options.reviewers)
  assert.equal(hub.read().created.length, 1)
  assert.equal(hub.read().calls.filter(call => call.includes('POST')).length, 3)
})

for (const [system, settings] of Object.entries({
  macOS: { ignoreCase: 'true', precomposeUnicode: 'true' },
  Windows: { ignoreCase: 'true', symlinks: 'false', fileMode: 'false', autocrlf: 'true' },
})) test(`a real resolution with ${system} clone settings produces the same merge`, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-resolution-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { folder } = repository(dir, 'project', { '.gitattributes': '* text=auto\n', a: 'before\n' })
  run(folder, 'checkout', '-qb', 'pull')
  const pull = commit(folder, { a: 'team\n' })
  run(folder, 'checkout', '-q', 'main')
  const target = commit(folder, { a: 'main\n' })
  const merge = () => conflictTree(folder, pull, target, new AbortController().signal)
  const expected = await merge()
  for (const [key, value] of Object.entries(settings)) run(folder, 'config', 'core.' + key, value)
  const resolution = await merge()
  assert.deepEqual(resolution, expected)
  assert.deepEqual([...resolution.files.keys()], ['a'])
  run(folder, 'read-tree', resolution.tree)
  writeFileSync(join(folder, 'a'), 'team and main\n')
  run(folder, 'add', 'a')
  const tree = run(folder, 'write-tree')
  await checkResolution(resolution, tree, args => run(folder, ...args))
  const head = run(folder, 'commit-tree', tree, '-p', pull, '-p', target, '-m', 'Resolved')
  assert.equal(run(folder, 'merge-tree', '--write-tree', head, target), tree)
  assert.equal(run(folder, 'show', head + ':a'), 'team and main')
})

test('the runner reads issues without an agent, a checkout or a push', only, async t => {
  const c = await computer(t)
  const item = { number: 7, title: 'Do not run this', state: 'OPEN', url: 'https://github.com/acme/app/issues/7' }
  c.hub.set(() => ({ graphql: { undefined: { data: { repository: { nameWithOwner: 'Acme/app', hasIssuesEnabled: true }, search: { issueCount: 1, nodes: [item] } } } } }))
  c.start()
  const result = await c.last(c.order({ action: 'issues', order: null, key: null, attempt: null, query: 'run' }))
  assert.deepEqual(result.issueRead, { choices: [{ number: 7, title: item.title, cut: false }], omitted: 0 })
  assert.deepEqual(c.hub.read().calls.filter(args => args[0] !== 'auth').map(args => args.slice(0, 2)), [['api', 'graphql']])
  untouched(c.hub)
})
