import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { actsOn } from './github-reads.mjs'
import { logCall, readTool, writeTool } from './state.mjs'

const home = process.env.STAND_IN_HOME
const remotes = process.env.STAND_IN_REMOTES
const args = process.argv.slice(2)
logCall(home, 'gh', args)
const { mode } = readTool(home, 'gh')

const KNOWN = new Set(['repo view', 'pr create', 'pr view', 'pr list', 'api graphql'])

const quit = (code, line) => {
  if (line) console.error(line)
  process.exit(code)
}
const git = (cwd, ...rest) => spawnSync('git', rest, { cwd, encoding: 'utf8' })

if (args[0] === '--version' || args[0] === 'version') {
  console.log('gh version 2.45.0 (2025-07-18)')
  process.exit(0)
}
const [topic, action] = args
if (topic === 'auth' && action === 'status') {
  if (mode === 'signed_out') quit(1, 'You are not logged into any GitHub hosts. To log in, run: gh auth login')
  console.log('github.com\n  ✓ Logged in to github.com account stock-room-owner (keyring)\n  - Active account: true\n  - Git operations protocol: ssh')
  process.exit(0)
}
if (topic === 'auth' && action === 'git-credential') process.exit(0)
if (!KNOWN.has(`${topic} ${action}`)) quit(1, `stand-in gh: no "${args.join(' ')}"; it knows --version, auth status, ${[...KNOWN].join(', ')}`)
if (mode === 'signed_out') quit(4, 'To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.')
if (mode === 'offline') quit(1, 'error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com')

const tip = (remote, branch) => git(remote, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`).stdout.trim()
const idOf = name => `R_${Buffer.from(name).toString('base64url')}`
const branchOf = remote => git(remote, 'symbolic-ref', '--short', 'HEAD').stdout.trim()
const shown = (remote, pull) => ({ ...pull, headRefOid: tip(remote, pull.headRefName) || pull.headRefOid })

const fields = topic !== 'api' ? {} : Object.fromEntries(args.flatMap((arg, i) => (['-f', '-F'].includes(args[i - 1]) && arg.includes('=') ? [[arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]] : [])))
const creates = fields.query?.includes('createPullRequest(')
const onBranch = fields.query?.includes('pullRequests(headRefName:')
if (onBranch) {
  const named = `${fields.owner}/${fields.name}`
  const remote = join(remotes, `${named}.git`)
  if (git(home, 'ls-remote', remote).status !== 0) quit(1, `gh: Could not resolve to a Repository with the name '${named}'.`)
  const oid = git(remote, 'rev-parse', '--verify', '--quiet', fields.ref).stdout.trim()
  const nodes = (readTool(home, 'gh').pulls ?? []).filter(pull => pull.repository === named && pull.headRefName === fields.head).map(pull => shown(remote, pull))
  console.log(JSON.stringify({ data: { repository: { id: idOf(named), nameWithOwner: named, defaultBranchRef: { name: branchOf(remote) }, ref: oid ? { target: { oid } } : null, pullRequests: { nodes } } } }))
  process.exit(0)
}
if (topic === 'api' && !creates) {
  if (!fields.query?.includes('mergeable reviewDecision statusCheckRollup{state contexts(first:100)')) quit(1, 'stand-in gh: of api graphql it knows only the reads of a pull request and of a branch, and the opening of a pull request')
  const named = `${fields.owner}/${fields.name}`
  const pull = (readTool(home, 'gh').pulls ?? []).find(each => each.repository.toLowerCase() === named.toLowerCase() && String(each.number) === fields.number)
  if (!pull) quit(1, `gh: Could not resolve to a PullRequest with the number of ${fields.number}.`)
  const remote = join(remotes, `${pull.repository}.git`)
  console.log(JSON.stringify({ data: { repository: { nameWithOwner: pull.repository, defaultBranchRef: { name: branchOf(remote) }, pullRequest: { mergeable: 'MERGEABLE', reviewDecision: null, statusCheckRollup: null, ...shown(remote, pull) } } } }))
  process.exit(0)
}

const text = { type: 'string' }
let values = { head: fields.head, base: fields.base, title: fields.title, draft: fields.draft === 'true', 'body-file': '-' }
let positionals = []
try {
  if (!creates) ({ values, positionals } = parseArgs({
    args: args.slice(2), allowPositionals: true,
    options: {
      repo: { ...text, short: 'R' }, title: { ...text, short: 't' }, body: { ...text, short: 'b' }, 'body-file': { ...text, short: 'F' }, head: { ...text, short: 'H' }, base: { ...text, short: 'B' },
      draft: { type: 'boolean', short: 'd' }, json: text, state: { ...text, short: 's' }, limit: { ...text, short: 'L' },
    },
  }))
} catch (error) {
  quit(1, `stand-in gh: ${error.message}`)
}

const asked = creates ? Buffer.from(fields.repositoryId.slice(2), 'base64url').toString() : topic === 'repo' ? positionals[0] : values.repo
const named = (asked ?? git(process.cwd(), 'config', '--get', 'remote.origin.url').stdout.trim()).replace(/\.git$/, '').replace(/^.*github\.com[:/]/, '')
if (!named) quit(1, 'no git remotes found')
const remote = join(remotes, `${named}.git`)
if (git(home, 'ls-remote', remote).status !== 0) quit(1, `GraphQL: Could not resolve to a Repository with the name '${named}'. (repository)`)
if (topic === 'repo') {
  const branch = git(remote, 'symbolic-ref', '--short', 'HEAD').stdout.trim()
  const facts = { nameWithOwner: named, defaultBranchRef: { name: branch }, isPrivate: true, url: `https://github.com/${named}` }
  console.log(values.json ? JSON.stringify(Object.fromEntries(values.json.split(',').map(field => [field, facts[field] ?? null]))) : named)
  process.exit(0)
}
const pulls = () => (readTool(home, 'gh').pulls ?? []).filter(pull => pull.repository === named)
const pick = pull => {
  const known = shown(remote, pull)
  return Object.fromEntries(values.json.split(',').map(field => {
    if (!Object.hasOwn(known, field)) quit(1, `Unknown JSON field: "${field}"`)
    return [field, known[field]]
  }))
}

if (action === 'list') {
  const state = (values.state ?? 'open').toUpperCase()
  const found = pulls().filter(pull => (state === 'ALL' || pull.state === state) && (!values.head || pull.headRefName === values.head) && (!values.base || pull.baseRefName === values.base)).slice(0, Number(values.limit ?? 30))
  if (values.json) console.log(JSON.stringify(found.map(pick)))
  else for (const pull of found) console.log([pull.number, pull.title, pull.headRefName, pull.state, pull.createdAt].join('\t'))
  process.exit(0)
}

if (action === 'view') {
  const wanted = positionals[0] ?? git(process.cwd(), 'branch', '--show-current').stdout.trim()
  const pull = pulls().find(each => [String(each.number), each.url, each.headRefName].includes(wanted))
  if (!pull) quit(1, `no pull requests found for branch "${wanted}"`)
  console.log(values.json ? JSON.stringify(pick(pull)) : `title:\t${pull.title}\nstate:\t${pull.state}\nurl:\t${pull.url}\n--\n${pull.body}`)
  process.exit(0)
}

const head = (values.head ?? git(process.cwd(), 'branch', '--show-current').stdout.trim()).replace(/^[^:]+:/, '')
const base = values.base ?? 'main'
const body = values['body-file'] ? readFileSync(values['body-file'] === '-' ? 0 : values['body-file'], 'utf8') : values.body
if (!values.title || body === undefined) quit(1, 'must provide `--title` and `--body` (or `--fill` or `fill-first` or `--fillverbose`) when not running interactively')
if (mode === 'refused') quit(1, 'pull request create failed: GraphQL: Resource not accessible by personal access token (createPullRequest)')
if (!tip(remote, head)) quit(1, `pull request create failed: GraphQL: Head sha can't be blank, Base sha can't be blank, No commits between ${base} and ${head}, Head ref must be a branch (createPullRequest)`)
if (!tip(remote, base)) quit(1, 'pull request create failed: GraphQL: Base ref must be a branch (createPullRequest)')
if (git(remote, 'rev-list', '--count', `${tip(remote, base)}..${tip(remote, head)}`).stdout.trim() === '0') quit(1, `pull request create failed: GraphQL: No commits between ${base} and ${head} (createPullRequest)`)
const open = pulls().find(pull => pull.headRefName === head && pull.baseRefName === base && pull.state === 'OPEN')
if (open) quit(1, `a pull request for branch "${head}" into branch "${base}" already exists:\n${open.url}`)
const acts = [...actsOn(values.title), ...actsOn(body, { markdown: true }), ...actsOn(git(remote, 'log', '--format=%B', `${tip(remote, base)}..${tip(remote, head)}`).stdout)]
const all = readTool(home, 'gh').pulls ?? []
const number = 41 + all.length
const url = `https://github.com/${named}/pull/${number}`
writeTool(home, 'gh', { pulls: [...all, { repository: named, number, url, title: values.title, body, headRefName: head, headRefOid: tip(remote, head), baseRefName: base, state: 'OPEN', isCrossRepository: false, isDraft: Boolean(values.draft), acts, createdAt: new Date().toISOString() }] })
git(remote, 'update-ref', `refs/pull/${number}/head`, tip(remote, head))
if (mode === 'lost-answer') quit(1, 'Post "https://api.github.com/graphql": net/http: TLS handshake timeout')
console.log(creates ? JSON.stringify({ data: { createPullRequest: { pullRequest: shown(remote, readTool(home, 'gh').pulls.at(-1)) } } }) : url)
