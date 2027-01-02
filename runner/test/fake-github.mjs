import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeAgent } from './fake-agents.mjs'

export const REPOSITORY = 'github.com/acme/app'

const GH = `const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const [statePath, bare] = STATE
const args = process.argv.slice(2)
const lock = statePath + '.lock'
const holderGone = () => {
  try { process.kill(Number(fs.readFileSync(lock, 'utf8')), 0); return false } catch (error) { return error.code === 'ESRCH' }
}
const taken = () => {
  try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); return true } catch { return false }
}
while (!taken()) {
  if (holderGone()) fs.rmSync(lock, { force: true })
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
}
const letGo = () => {
  try { if (fs.readFileSync(lock, 'utf8') === String(process.pid)) fs.rmSync(lock) } catch {}
}
process.on('exit', letGo)
const state = JSON.parse(fs.readFileSync(statePath, 'utf8'))
const save = () => {
  const next = statePath + '.' + process.pid
  fs.writeFileSync(next, JSON.stringify(state))
  fs.renameSync(next, statePath)
}
const flag = name => args[args.indexOf(name) + 1]
const git = (...a) => execFileSync('git', ['--git-dir', bare, ...a], { encoding: 'utf8' }).trim()
const fail = (code, text) => { process.stderr.write(text + '\\n'); process.exit(code) }
const show = pr => {
  pr.baseRefName ??= state.base
  if (pr.state === 'OPEN' && !state.stale) try { pr.headRefOid = git('rev-parse', 'refs/heads/' + pr.headRefName); git('update-ref', 'refs/pull/' + pr.number + '/head', pr.headRefOid) } catch {}
  return pr
}
state.calls.push(args)
save()
const fields = {}
for (let i = 0; i < args.length; i++) {
  if (args[i] !== '-f' && args[i] !== '-F') continue
  const raw = String(args[i + 1] ?? '')
  const cut = raw.indexOf('=')
  if (cut > 0) fields[raw.slice(0, cut)] = raw.slice(cut + 1)
}
const query = String(fields.query ?? '')
const verb = query.includes('createPullRequest(') ? 'create' : query.includes('pullRequests(headRefName:') ? 'list' : args[1]
const trouble = state.trouble[verb]
if (state.trouble.all) fail(...state.trouble.all)
if (trouble && trouble.when !== 'after') fail(...trouble.fail)
if (verb === 'view' && args[0] === 'repo') console.log(JSON.stringify({ nameWithOwner: state.name, defaultBranchRef: { name: state.base } }))
else if (verb === 'list') {
  let oid = ''
  try { oid = git('rev-parse', '--verify', '--quiet', fields.ref) } catch {}
  const nodes = state.prs.filter(pr => pr.headRefName === fields.head).map(show)
  console.log(JSON.stringify({ data: { repository: { id: 'R_app', nameWithOwner: state.name, defaultBranchRef: { name: state.base }, ref: oid ? { target: { oid } } : null, pullRequests: { nodes } } } }))
}
else if (verb === 'view' && flag('--json') === 'reviewRequests,reviews') console.log(JSON.stringify(state.reviewers ?? { reviewRequests: [], reviews: [] }))
else if (verb === 'view') {
  const pr = state.prs.find(p => p.number === Number(args[2]))
  if (!pr) fail(1, 'GraphQL: Could not resolve to a PullRequest with the number of ' + args[2])
  console.log(JSON.stringify(show(pr)))
}
else if (verb === 'create') {
  const head = fields.head
  if (state.prs.some(pr => pr.headRefName === head && pr.state === 'OPEN' && !pr.isCrossRepository)) fail(1, 'GraphQL: A pull request already exists for Acme:' + head + '. (createPullRequest)')
  const number = state.prs.length + 1
  const pr = { number, baseRefName: fields.base, isDraft: fields.draft === 'true', url: 'https://github.com/' + state.name + '/pull/' + number, title: fields.title, state: 'OPEN', headRefName: head, headRefOid: git('rev-parse', 'refs/heads/' + head), isCrossRepository: false }
  state.prs.push(show(pr))
  if (state.moveTarget) git('update-ref', 'refs/heads/' + pr.baseRefName, state.moveTarget)
  state.created.push({ base: fields.base, body: fs.readFileSync(0, 'utf8') })
  save()
  if (trouble) fail(...trouble.fail)
  console.log(JSON.stringify({ data: { createPullRequest: { pullRequest: pr } } }))
}
else if (args[0] === 'api' && verb.endsWith('/requested_reviewers')) {
  if (state.refuse?.includes(flag('-f').split('=')[1])) fail(1, 'Unknown reviewer')
  console.log('{}')
}
else if (args[0] === 'api' && verb === 'graphql') {
  const kept = state.graphql && state.graphql[fields.number]
  let answer = Array.isArray(kept) ? kept.shift() : kept
  if (Array.isArray(kept)) save()
  if (answer === 'hang') { letGo(); setInterval(() => {}, 1000); return }
  const pr = String(fields.query).includes('defaultBranchRef{name} pullRequest(') && state.prs.find(p => p.number === Number(fields.number))
  if (pr && (!answer || answer.data)) answer = { ...answer, data: { repository: { nameWithOwner: state.name, defaultBranchRef: { name: state.base }, pullRequest: { ...show(pr), ...answer?.data.repository.pullRequest } } } }
  if (!answer) return
  if (typeof answer.raw === 'string') {
    process.stdout.write(answer.raw)
    if (answer.exit) process.exit(answer.exit)
    return
  }
  process.stdout.write((typeof answer === 'string' ? answer : JSON.stringify(answer)) + '\\n')
  if (answer.exit) process.exitCode = answer.exit
}
else if (args[0] === 'api') {
  const path = args.find((arg, i) => i > 0 && !arg.startsWith('-') && args[i - 1] !== '--hostname')
  const bare = String(path ?? '').split('?')[0]
  const kept = state.rest && (state.rest[path] ?? state.rest[bare])
  const answer = Array.isArray(kept) ? kept.shift() : kept
  if (Array.isArray(kept)) save()
  if (answer === 'hang') { letGo(); setInterval(() => {}, 1000); return }
  if (!answer) return
  if (typeof answer.raw === 'string') {
    process.stdout.write(answer.raw)
    if (answer.exit) process.exit(answer.exit)
    return
  }
  if (answer.status) {
    const body = typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? {})
    process.stdout.write('HTTP/2.0 ' + answer.status + '\\r\\n' + (answer.headers ?? '') + '\\r\\n\\r\\n' + body)
    if (answer.exit) process.exit(answer.exit)
    return
  }
  process.stdout.write((typeof answer === 'string' ? answer : JSON.stringify(answer)) + '\\n')
  if (answer.exit) process.exitCode = answer.exit
}
`

export function fakeGitHub(t) {
  const dir = mkdtempSync(join(tmpdir(), "legan deliver's test "))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }))
  const bare = join(dir, 'remote.git')
  const path = join(dir, 'checkout')
  const statePath = join(dir, 'github.json')
  const clean = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }
  const git = (...args) => execFileSync('git', ['-C', path, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8', env: clean, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  mkdirSync(path)
  git('init', '-q', '-b', 'main')
  git('remote', 'add', 'origin', `https://${REPOSITORY}.git`)
  git('config', `url.${bare}.insteadOf`, `https://${REPOSITORY}.git`)
  const commit = (message, parent) => git('commit-tree', git('write-tree'), ...(parent ? ['-p', parent] : []), '-m', message)
  const base = commit('Start')
  git('update-ref', 'refs/heads/main', base)
  git('push', '-q', 'origin', 'main')
  const branch = 'legan/wo-1-attempt-2'
  const head = commit('Add a greeting', base)
  git('update-ref', `refs/heads/${branch}`, head)
  writeFileSync(statePath, JSON.stringify({ name: 'Acme/app', base: 'main', prs: [], calls: [], created: [], trouble: {} }))
  const read = () => JSON.parse(readFileSync(statePath, 'utf8'))
  const own = (...args) => execFileSync('git', ['--git-dir', bare, ...args], { stdio: 'ignore' })
  const set = change => {
    const next = { ...read(), ...change(read()) }
    writeFileSync(statePath, JSON.stringify(next))
    for (const pr of next.stale ? [] : next.prs) {
      if (pr.state === 'OPEN') try { own('update-ref', `refs/pull/${pr.number}/head`, `refs/heads/${pr.headRefName}`) } catch {}
    }
  }
  const rename = name => {
    git('config', '--add', `url.${bare}.insteadOf`, `https://github.com/${name.toLowerCase()}.git`)
    set(({ prs }) => ({ name, prs: prs.map(pr => ({ ...pr, url: `https://github.com/${name}/pull/${pr.number}` })) }))
  }
  return {
    dir, bare, path, git, commit, base, head, branch, read, set, rename,
    remote: ref => existsSync(bare) ? execFileSync('git', ['--git-dir', bare, 'for-each-ref', '--format=%(objectname)', ref], { encoding: 'utf8' }).trim() : '',
    repo: { key: REPOSITORY, path, name: 'app', remote: 'origin', defaultBranch: 'main', checks: [] },
    gh: fakeAgent(dir, 'gh', GH.replace('STATE', JSON.stringify([statePath, bare]))),
    work: { action: 'deliver', order: 'wo_1', key: 'WO-1', attempt: 2, repository: REPOSITORY, branch, base, head, title: '--Say "hello"', body: 'What was asked\n\n`$(echo no)`', pullRequest: null },
  }
}
