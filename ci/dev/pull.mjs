import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { changedBetween, mergeBase } from '../diff.mjs'
import { branchCommits, commitFaults, faults, missing, proofLinks, repositoryOf } from '../pr-body.mjs'
import { checkTitle } from '../title.mjs'
import { Stop, tools } from './land.mjs'
import { againAfter } from './poll.mjs'

export const summary = 'Find, open or change a pull request through the REST API, for any pushed branch; it never pushes, merges or waits for ci'

const DRAFT = 'Taking a pull request out of draft is not in the REST API: gh pr ready <n>.'
const USAGE = `Usage: node ci/dev.mjs pull find <n|branch> [--json]
       node ci/dev.mjs pull open --head <branch> --title "type(scope): subject" --body-file <file> [--draft]
       node ci/dev.mjs pull edit <n> [--title "type(scope): subject"] [--body-file <file>]

open and edit check the title and the text as ci does, against the files of the branch. ${DRAFT}`

const OPTIONS = {
  head: { type: 'string' },
  title: { type: 'string' },
  'body-file': { type: 'string' },
  draft: { type: 'boolean' },
  json: { type: 'boolean' },
  help: { type: 'boolean' },
}
const TAKES = { find: ['json'], open: ['head', 'title', 'body-file', 'draft'], edit: ['title', 'body-file'] }
const first = text => text.trim().split('\n').find(Boolean) ?? 'no answer'
const line = pull => `#${pull.number}  ${pull.state.toLowerCase()}${pull.draft ? ' draft' : ''}  ${pull.headRefName} at ${pull.headRefOid.slice(0, 9)}  ${pull.title}\n${pull.url}`

function readBody(io, file) {
  const path = resolve(io.cwd, file)
  const text = existsSync(path) ? readFileSync(path, 'utf8') : ''
  if (!text.trim()) throw new Stop(1, `The body file ${file} is missing or empty.`)
  return text
}

async function check({ root, git }, branch, { title, body }) {
  const found = title === undefined ? [] : checkTitle(title)
  if (body !== undefined) {
    const fetched = git('fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main', `+refs/heads/${branch}:refs/remotes/origin/${branch}`)
    if (!fetched.ok) throw new Stop(1, `Could not fetch ${branch} from origin: ${first(fetched.stderr)}`)
    const head = `refs/remotes/origin/${branch}`
    const base = mergeBase(root, 'refs/remotes/origin/main', head)
    const repository = repositoryOf(git('config', '--get', 'remote.origin.url').stdout)
    const paths = changedBetween(root, base, head).map(change => change.path)
    found.push(...faults({ body, paths, repository }), ...commitFaults(branchCommits(root, base, head)), ...await missing(proofLinks(body, repository)))
  }
  if (found.length) throw new Stop(1, `${found.map(fault => `- ${fault}`).join('\n')}\nNothing was sent to GitHub.`)
}

const answered = (r, what) => {
  if (r.limited) throw new Stop(2, `${what} met GitHub's API limit, so whether it applied is unknown. Look with pull find before you try again. ${againAfter(r.until)}`)
  if (!r.ok) throw new Stop(1, `${what} did not work: ${first(r.stderr)}`)
}

const actions = {
  async find({ hub }, io, [target], values) {
    const pull = await hub.find(target)
    if (!pull) throw new Stop(1, `No pull request for ${target}.`)
    io.out(values.json ? JSON.stringify(pull) : line(pull))
  },
  async open({ root, git, hub }, io, _, values) {
    const { head, title, draft } = values
    const body = readBody(io, values['body-file'])
    await check({ root, git }, head, { title, body })
    const known = await hub.open(head)
    if (known) throw new Stop(1, `${head} already has an open pull request:\n${line(known)}`)
    const made = await hub.create({ branch: head, title, bodyFile: resolve(io.cwd, values['body-file']), draft })
    answered(made, `Opening a pull request for ${head}`)
    io.out(`opened #${made.pull.number}${draft ? ` as a draft\n${DRAFT}` : ''}\n${made.pull.url}`)
  },
  async edit({ root, git, hub }, io, [target], values) {
    const pull = await hub.pull(Number(target))
    if (!pull) throw new Stop(1, `There is no pull request #${target}.`)
    const file = values['body-file']
    await check({ root, git }, pull.headRefName, { title: values.title, body: file && readBody(io, file) })
    answered(await hub.change(pull.number, { title: values.title, bodyFile: file && resolve(io.cwd, file) }), `Changing #${pull.number}`)
    io.out(`changed the ${[values.title && 'title', file && 'text'].filter(Boolean).join(' and ')} of #${pull.number}\n${pull.url}`)
  },
}

function wrong(action, rest, values) {
  if (!Object.hasOwn(actions, action ?? '')) return 'Say find, open or edit.'
  const other = Object.keys(values).find(name => !TAKES[action].includes(name))
  if (other) return `pull ${action} takes no --${other}.`
  if (rest.length !== (action === 'open' ? 0 : 1)) return action === 'open' ? 'pull open names its branch with --head.' : `pull ${action} takes one pull request.`
  if (action === 'open') {
    const lacks = ['head', 'title', 'body-file'].find(name => !values[name])
    return lacks ? `pull open needs --${lacks}.` : null
  }
  if (action === 'edit' && !/^\d+$/.test(rest[0])) return 'pull edit takes the number of the pull request.'
  return action === 'edit' && !values.title && !values['body-file'] ? 'pull edit needs --title or --body-file.' : null
}

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true })
  } catch (e) {
    io.err(`${e.message}\n${USAGE}`)
    return 2
  }
  const { values, positionals: [action, ...rest] } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  const problem = wrong(action, rest, values)
  if (problem) {
    io.err(`${problem}\n${USAGE}`)
    return 2
  }
  try {
    await actions[action](tools(io), io, rest, values)
    return 0
  } catch (e) {
    if (!(e instanceof Stop)) throw e
    io.err(e.message)
    return e.code
  }
}
