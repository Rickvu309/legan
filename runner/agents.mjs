import { execFile } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { SANDBOX_OUTPUT, createCodexParser } from './codex-json.mjs'
import { createStreamParser } from './stream-json.mjs'

// How the runner starts each agent. The arguments are the local worker's (app/worker/legan-worker.mjs), unchanged:
// Claude Code gets file and web tools and never a shell, and Codex runs in its own workspace-write sandbox.
// TodoWrite only keeps Legan's plan, which the session shows.
const TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'TodoWrite']

export function claudeArgs({ model = 'sonnet', sessionId } = {}) {
  return [
    '-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits',
    '--tools', TOOLS.join(','), '--strict-mcp-config', '--allowedTools', TOOLS.join(' '),
    '--model', model, ...(sessionId ? ['--resume', sessionId] : []),
  ]
}

// The prompt arrives on stdin ("-"). `exec resume` has no --sandbox flag, so the same policy goes through config.
// Never danger-full-access or --dangerously-bypass-approvals-and-sandbox: the sandbox is what keeps Codex in the folder.
export function codexArgs({ model, sessionId } = {}) {
  const shared = ['--json', '--skip-git-repo-check', '-c', 'approval_policy="never"', ...(model ? ['-m', model] : [])]
  return sessionId
    ? ['exec', 'resume', ...shared, '-c', 'sandbox_mode="workspace-write"', sessionId, '-']
    : ['exec', ...shared, '--sandbox', 'workspace-write', '-']
}

export const AGENTS = {
  claude: { name: 'Claude Code', args: claudeArgs, parser: createStreamParser, defaultModel: 'sonnet' },
  codex: { name: 'Codex', args: codexArgs, parser: createCodexParser, defaultModel: null },
}

// A model and a session id become command-line values, so they must look like one: no spaces and no leading dash.
const MODEL = /^[a-z0-9][a-z0-9._:-]{0,63}$/i
const SESSION_ID = /^[a-z0-9][a-z0-9-]{7,63}$/i

// Why a run command can't be started as given, or null.
export function invalidRun(run) {
  if (!Object.hasOwn(AGENTS, run.agent)) return 'Legan runs work with Claude Code or Codex.'
  if (run.model != null && !(typeof run.model === 'string' && MODEL.test(run.model))) return `"${String(run.model).slice(0, 40)}" is not a model name.`
  if (run.resumeSessionId != null && !(typeof run.resumeSessionId === 'string' && SESSION_ID.test(run.resumeSessionId))) return 'The session to resume has an id that is not valid.'
  if (typeof run.prompt !== 'string' || !run.prompt.trim()) return 'The run has no request.'
  return null
}

// The marker an agent ends its turn with when it needs something from the person.
export const QUESTION = 'LEGAN_QUESTION:'

// The server builds the request. The runner adds what only the computer knows: where the files are,
// and how to ask a question instead of guessing.
export function wrapPrompt(run) {
  const inputs = run.inputs?.length
    ? `The files the person gave you are in the inputs/ folder: ${run.inputs.map(i => `inputs/${i.path}`).join(', ')}.`
    : 'The person gave you no files for this request.'
  return [
    'You are Legan, working in this folder on the person’s computer. Save every file you produce in this folder; Legan sends what you change back to the person.',
    inputs,
    `If you need information you cannot find in these files or on the web, do not guess. End your turn with one line that starts with ${QUESTION} followed by your question, and stop. The person’s answer comes back in this conversation.`,
    '',
    '---',
    '',
    run.prompt,
  ].join('\n')
}

// The question in an agent's final reply, or null. The last line that starts with the marker wins.
export function questionOf(text = '') {
  const line = text.split('\n').map(l => l.trim()).findLast(l => l.startsWith(QUESTION))
  const question = line?.slice(QUESTION.length).trim()
  return question || null
}

// Which agents this computer can run: [{ id, name, version, model, problem? }], only the installed ones.
// "2.1.347 (Claude Code)" and "codex-cli 0.177.3". A Codex whose sandbox can't start has problem 'sandbox'.
export async function probeAgents(commands, scratch) {
  const agents = await Promise.all(Object.entries(AGENTS).map(async ([id, { name, defaultModel }]) => {
    if (!commands[id]) return null
    const version = (await quiet(commands[id], ['--version'])).stdout.match(/\d+\.\d+\.\d+/)?.[0]
    if (!version) return null
    const blocked = id === 'codex' && await sandboxBlocked(commands[id], scratch)
    return { id, name, version, model: defaultModel, ...(blocked && { problem: 'sandbox' }) }
  }))
  return agents.filter(Boolean)
}

// Codex on Linux writes through a bubblewrap sandbox, which AppArmor can stop from starting. Starting it once tells.
async function sandboxBlocked(command, scratch) {
  if (process.platform !== 'linux') return false
  await mkdir(scratch, { recursive: true })
  const { failed, stdout, stderr } = await quiet(command, ['sandbox', '--', 'true'], scratch)
  return failed && SANDBOX_OUTPUT.test(stdout + stderr)
}

// Runs a short command with no input and settles with its output, never throwing.
export function quiet(command, args, cwd) {
  return new Promise(ok => {
    const child = execFile(command, args, { cwd, timeout: 10000 }, (error, stdout, stderr) => ok({ failed: !!error, stdout: String(stdout), stderr: String(stderr) }))
    child.stdin?.end()
  })
}

export async function systemName() {
  if (process.platform === 'linux') {
    const release = await readFile('/etc/os-release', 'utf8').catch(() => '')
    return /^PRETTY_NAME="?([^"\n]+)"?$/m.exec(release)?.[1] ?? 'Linux'
  }
  if (process.platform === 'darwin') return ('macOS ' + (await quiet('sw_vers', ['-productVersion'])).stdout).trim()
  return process.platform === 'win32' ? 'Windows' : process.platform
}
