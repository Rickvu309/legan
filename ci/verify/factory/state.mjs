import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readCalls } from '../core/call-log.mjs'

export const TOOLS = {
  claude: { ready: 'signed in', signed_out: 'no sign-in', expired: 'says it is signed in, and every run fails with a 401', changed: 'a different person is signed in', outdated: 'signed in, on a version too old to build with' },
  bwrap: { ready: 'runs a command with no sandbox around it, for the stand-in agent only', blocked: 'the sandbox cannot start on this computer', missing: 'exits 127, as a shell does for a missing command' },
  gh: {
    ready: 'signed in', signed_out: 'no sign-in', missing: 'the command is not there', refused: 'GitHub refuses the pull request', offline: 'GitHub cannot be reached',
    'lost-answer': 'GitHub opens the pull request and the answer never arrives',
  },
  tailscale: { ready: 'connected', stopped: 'Tailscale is off', signed_out: 'no sign-in', missing: 'the command is not there' },
}

const FAILED_CHECK = { state: 'FAILURE', contexts: { checkRunCountsByState: [{ state: 'FAILURE', count: 1 }], statusContextCountsByState: [], nodes: [{ __typename: 'CheckRun', name: 'check', conclusion: 'FAILURE', detailsUrl: 'https://github.com/acme/stock-room/actions/runs/1' }] } }

export const ON_GITHUB = {
  approved: { reviewDecision: 'APPROVED' },
  'changes-requested': { reviewDecision: 'CHANGES_REQUESTED' },
  'check-failed': { statusCheckRollup: FAILED_CHECK },
  conflicts: { mergeable: 'CONFLICTING' },
  merged: { state: 'MERGED' },
}

export function changeOnGitHub(home, change) {
  const pulls = readTool(home, 'gh').pulls ?? []
  if (!pulls.length) throw new Error('the stand-in GitHub holds no pull request yet')
  writeTool(home, 'gh', { pulls: [...pulls.slice(0, -1), { ...pulls.at(-1), ...ON_GITHUB[change] }] })
  return pulls.at(-1).number
}

const GOES_AWAY = new Set(['gh', 'tailscale'])

const file = (home, tool) => join(home, `${tool}.json`)

export const readTool = (home, tool) => ({ mode: 'ready', ...(existsSync(file(home, tool)) ? JSON.parse(readFileSync(file(home, tool), 'utf8')) : {}) })

export function writeTool(home, tool, change) {
  const next = { ...readTool(home, tool), ...change }
  const draft = `${file(home, tool)}.${process.pid}`
  writeFileSync(draft, JSON.stringify(next, null, 2) + '\n')
  renameSync(draft, file(home, tool))
  return next
}

export function setMode(home, tool, mode) {
  if (!Object.hasOwn(TOOLS, tool)) throw new Error(`no stand-in ${tool}; there are ${Object.keys(TOOLS).join(', ')}`)
  if (!Object.hasOwn(TOOLS[tool], mode)) throw new Error(`${tool} has no mode ${mode}; it has ${Object.keys(TOOLS[tool]).join(', ')}`)
  const [here, away] = [join(home, 'bin', tool), join(home, 'bin', `${tool}.away`)]
  if (GOES_AWAY.has(tool)) {
    if (mode === 'missing' && existsSync(here)) renameSync(here, away)
    if (mode !== 'missing' && existsSync(away)) renameSync(away, here)
  }
  return writeTool(home, tool, { mode })
}

export const logCall = (home, tool, args) => appendFileSync(join(home, 'tool-calls.jsonl'), JSON.stringify({ at: new Date().toISOString(), tool, args }) + '\n')

export const toolCalls = home => readCalls(join(home, 'tool-calls.jsonl'))
