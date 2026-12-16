import { execFile } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { SANDBOX_OUTPUT, createCodexParser } from './codex-json.mjs'
import { createStreamParser } from './stream-json.mjs'

const TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'TodoWrite']

export function claudeArgs({ model = 'sonnet', sessionId } = {}) {
  return [
    '-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits',
    '--tools', TOOLS.join(','), '--strict-mcp-config', '--allowedTools', TOOLS.join(' '),
    '--model', model, ...(sessionId ? ['--resume', sessionId] : []),
  ]
}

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

const MODEL = /^[a-z0-9][a-z0-9._:-]{0,63}$/i
const SESSION_ID = /^[a-z0-9][a-z0-9-]{7,63}$/i

export function invalidRun(run) {
  if (!Object.hasOwn(AGENTS, run.agent)) return 'Legan runs work with Claude Code or Codex.'
  if (run.model != null && !(typeof run.model === 'string' && MODEL.test(run.model))) return `"${String(run.model).slice(0, 40)}" is not a model name.`
  if (run.resumeSessionId != null && !(typeof run.resumeSessionId === 'string' && SESSION_ID.test(run.resumeSessionId))) return 'The session to resume has an id that is not valid.'
  if (typeof run.prompt !== 'string' || !run.prompt.trim()) return 'The run has no request.'
  return null
}

export const QUESTION = 'LEGAN_QUESTION:'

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

export function questionOf(text = '') {
  const line = text.split('\n').map(l => l.trim()).findLast(l => l.startsWith(QUESTION))
  const question = line?.slice(QUESTION.length).trim()
  return question || null
}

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

async function sandboxBlocked(command, scratch) {
  if (process.platform !== 'linux') return false
  await mkdir(scratch, { recursive: true })
  const { failed, stdout, stderr } = await quiet(command, ['sandbox', '--', 'true'], scratch)
  return failed && SANDBOX_OUTPUT.test(stdout + stderr)
}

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
