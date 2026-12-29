import { randomUUID } from 'node:crypto'
import { fence } from './grok-fence.mjs'
import { openGrokHome } from './grok-home.mjs'
import { isSigned } from './grok-prompt.mjs'

const RULES = 'You are Legan and answer one person in a chat. Follow the rules at the start of the message. Answer from the message itself and from the tools you are offered, if any.'
const UNUSED = 'todo_write'
const LEGANS = ['search_tool', 'use_tool']
const NO_FILE = fence({ read: [], write: [] }).flatMap(rule => ['--deny', rule])
const given = tools => tools?.allow ?? []

export const grokChatArgs = ({ newSession, model, tools }) => [
  '-p', '--output-format', 'streaming-json', '--verbatim', '--permission-mode', 'dontAsk', '--no-memory', '--no-subagents', '--no-plan', '--disable-web-search',
  '--tools', UNUSED, '--disallowed-tools', [UNUSED, ...(given(tools).length ? [] : LEGANS)].join(','), ...NO_FILE, ...given(tools).flatMap(name => ['--allow', `MCPTool(${name})`]),
  '--system-prompt-override', RULES, '-s', newSession, ...(model ? ['--model', model] : []),
]

export async function grokChatReach({ command, cwd, prompt, model, tools, signal }) {
  const { env, close, clears, args: _fence, ...place } = await openGrokHome({ command, cwd, model, closed: true, tools: given(tools), signed: isSigned(prompt), signal })
  return { newSession: randomUUID(), env, close, clears, place }
}
