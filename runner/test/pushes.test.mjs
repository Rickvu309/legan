import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { start } from '../deliver.mjs'
import { git } from '../git.mjs'
import { git as startInTree, run as runInTree } from '../proxy-tree.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { repository, run } from './git-fixture.mjs'
import { REMOVE } from './remove.mjs'

const RUNNER = join(import.meta.dirname, '..')
const COMMIT = 'a'.repeat(40)
const BRANCH = 'legan/wo-1-attempt-2'
const PUSH = ['push', '--porcelain', '--no-verify', '--no-follow-tags', '--recurse-submodules=no', 'origin']
const VIEW = ['pr', 'view', '7', '-R', 'github.com/acme/app', '--json', 'number,url,title,state,headRefName,headRefOid,isCrossRepository,baseRefName,isDraft']
const FETCH = ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-auto-maintenance', '--no-recurse-submodules', 'origin']
const COPY = ['commit-tree', COMMIT, '-p', COMMIT, '-F', '-']
const LEASES = [`--force-with-lease=refs/heads/${BRANCH}:${COMMIT}`, `--force-with-lease=refs/heads/${BRANCH}`, '--force-with-lease', '--force-with-lease=refs/heads/main:', `--force-with-lease=refs/heads/${BRANCH}-2:`]
const ASK = ['api', 'graphql', '--hostname', 'github.com', '-f', 'query=query{viewer{login}}', '-f', 'owner=acme', '-f', 'name=app', '-F', 'number=7']

const REFUSED = {
  gh: [
    ['pr', 'merge', '7', '--auto'], ['pr', 'merge', '7', '-R', 'github.com/acme/app'], ['api', 'repos/acme/app/pulls/7/merge', '-X', 'PUT'], ['auth', 'token'], [], ASK, ASK.with(5, 'query=mutation{x}'),
    [...VIEW, '--web'], ['-R', 'github.com/acme/app', ...VIEW], VIEW.with(2, '--web'), VIEW.with(4, 'example.com/acme/app'), ['pr', 'create', '--fill'], ['pr', 'list'],
  ],
  git: [
    [...PUSH, `${COMMIT}:refs/heads/main`], [...PUSH, `+${COMMIT}:refs/heads/${BRANCH}`], [...PUSH, `:refs/heads/${BRANCH}`], [...PUSH, `HEAD:refs/heads/${BRANCH}`], [...PUSH, `${COMMIT}:${BRANCH}`], [...PUSH, `${COMMIT}:refs/tags/${BRANCH}`],
    PUSH, [...PUSH, `${COMMIT}:refs/heads/${BRANCH}`, `${COMMIT}:refs/heads/main`], ...LEASES.map(lease => PUSH.toSpliced(5, 0, lease).concat(`${COMMIT}:refs/heads/${BRANCH}`)), [...PUSH.with(1, '--force'), `${COMMIT}:refs/heads/${BRANCH}`], [...PUSH.with(5, '--mirror'), `${COMMIT}:refs/heads/${BRANCH}`],
    ['-C', '/tmp', ...PUSH, `${COMMIT}:refs/heads/${BRANCH}`], ['-c', 'core.hooksPath=x', ...PUSH, `${COMMIT}:refs/heads/${BRANCH}`], ['send-pack', 'origin', 'main'], ['commit', '-m', 'x'], ['config', 'remote.origin.url', 'x'], ['rev-parse', 'HEAD'],
    [...FETCH, '+refs/pull/7/head:refs/heads/main'], [...FETCH, '+refs/pull/7/head:refs/legan-pull/8'], [...FETCH, 'refs/heads/main:refs/legan-pull/7'], [...FETCH, 'refs/heads/main:refs/heads/next'], [...FETCH, 'refs/heads/*'], [...FETCH, 'refs/heads/main\n'], ['update-ref', '-d', `refs/heads/${BRANCH}`], ['update-ref', 'refs/legan-pull/7', COMMIT], ['cat-file', 'blob', COMMIT], COPY.with(4, '-m'),
  ],
}

function noting(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-pushes-'))
  t.after(() => rmSync(dir, REMOVE))
  const ran = join(dir, 'ran')
  const tool = fakeAgent(dir, 'tool', `require('node:fs').appendFileSync(${JSON.stringify(ran)}, JSON.stringify(process.argv.slice(2)) + '\\n')`)
  const ask = (name, args, base = 'main', person = {}) => start(name, { git: tool, gh: tool }, args, { cwd: dir, timeoutMs: 30_000, base, person })
  return { ask, started: () => existsSync(ran) ? readFileSync(ran, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [] }
}

test('a delivery starts its own commands only, and refuses every other before anything starts', async t => {
  const { ask, started } = noting(t)
  for (const [tool, all] of Object.entries(REFUSED)) for (const args of all) await assert.rejects(ask(tool, args), /a delivery does not run this/, `${tool} ${args.join(' ')}`)
  assert.deepEqual(started(), [])
  assert.equal((await ask('gh', VIEW)).code, 0)
  assert.deepEqual(started(), [VIEW])
})

test('a delivery pushes one commit to one branch of a build, and never to the default branch or before it knows which that is', async t => {
  const { ask, started } = noting(t)
  const push = [...PUSH, `${COMMIT}:refs/heads/${BRANCH}`]
  for (const base of [BRANCH, null]) await assert.rejects(ask('git', push, base), /a delivery does not run this/, String(base))
  assert.deepEqual(started(), [])
  assert.equal((await ask('git', push)).code, 0)
  const [args, ...rest] = started()
  assert.deepEqual([args.slice(-push.length), rest], [push, []])
  const onlyIfNew = push.toSpliced(5, 0, `--force-with-lease=refs/heads/${BRANCH}:`)
  assert.equal((await ask('git', onlyIfNew)).code, 0)
  assert.deepEqual(started().at(-1).slice(-onlyIfNew.length), onlyIfNew)
})

test('a delivery copies a commit under the name of its author, and sets nothing else for git', async t => {
  const { ask, started } = noting(t)
  for (const name of ['GIT_SSH_COMMAND', 'GIT_DIR', 'GIT_AUTHOR_NAME_2']) await assert.rejects(ask('git', COPY, 'main', { GIT_AUTHOR_NAME: 'Ana Lee', [name]: 'x' }), /a delivery does not run this/, name)
  assert.deepEqual(started(), [])
  assert.equal((await ask('git', COPY, 'main', { GIT_AUTHOR_NAME: 'Ana Lee', GIT_COMMITTER_DATE: '1 +0000' })).code, 0)
  assert.deepEqual(started().map(args => args.slice(-COPY.length)), [COPY])
})

test('the other two places that start git send nothing to a remote, and read and write here as before', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-pushes-'))
  t.after(() => rmSync(dir, REMOVE))
  const { folder } = repository(dir)
  const remote = join(dir, 'remote.git')
  execFileSync('git', ['init', '-q', '--bare', remote])
  const sent = ['HEAD:refs/heads/main']
  const pushes = [['push', remote, ...sent], ['-C', folder, 'push', remote, ...sent], ['-c', 'push.default=current', 'push', remote, ...sent], ['--git-dir', join(folder, '.git'), '--no-pager', 'push', remote, ...sent], [`--git-dir=${join(folder, '.git')}`, 'send-pack', remote, ...sent]]
  const ways = { git: args => git(args, { cwd: folder }), run: args => runInTree(args, { cwd: folder }), start: async args => void startInTree(args, { cwd: folder }) }
  for (const [name, way] of Object.entries(ways)) for (const args of pushes) await assert.rejects(way(args), /sends nothing to a remote here/, `${name} ${args.join(' ')}`)
  assert.equal(run(remote, 'for-each-ref'), '')
  assert.equal((await git(['update-ref', 'refs/heads/push', 'HEAD'], { cwd: folder })).ok, true)
  for (const args of [['rev-parse', 'push'], ['-C', folder, 'rev-parse', 'push']]) assert.equal((await runInTree(args, { cwd: folder })).trim(), run(folder, 'rev-parse', 'HEAD'))
})

const STARTS_GIT_OR_GH = /\b(?:spawn|spawnSync|execFile|execFileSync|exec|execSync|fork|start|capture|resolveCommand)\(\s*(?:(['"`])(?:git|gh)\b|commands\.(?:git|gh)\b)|=\s*commands\.(?:git|gh)\b/
const RUNS_GIT_IN_A_SHELL = /(?:^|[&;{|'"`]|GIT_WORK_TREE="[^"]*")\s*git (?!on |ended )[a-z-]/m

const listed = ['.', 'install'].flatMap(folder => readdirSync(join(RUNNER, folder)).filter(name => /\.(?:mjs|sh|ps1)$/.test(name)).map(name => folder === '.' ? name : `${folder}/${name}`)).sort()
const having = pattern => listed.filter(name => pattern.test(readFileSync(join(RUNNER, name), 'utf8')))

test('git and gh start in a known list of files: the delivery, the reading of feedback, the work on this computer, shell scripts in the folder of a build and the checks of the installer', () => {
  assert.deepEqual(having(STARTS_GIT_OR_GH), ['deliver.mjs', 'feedback.mjs', 'git.mjs', 'install/build-check.mjs', 'install/codex-check.mjs', 'install/release-check.mjs', 'proxy-tree.mjs'])
  assert.deepEqual(having(RUNS_GIT_IN_A_SHELL), ['install/build-check.mjs', 'place.mjs', 'unfinished.mjs', 'work.mjs'])
})
