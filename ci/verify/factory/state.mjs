import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const TOOLS = {
  claude: { ready: 'signed in', signed_out: 'no sign-in', expired: 'says it is signed in, and every run fails with a 401', changed: 'a different person is signed in' },
  gh: {
    ready: 'signed in', signed_out: 'no sign-in', missing: 'exits 127, as a shell does for a missing command', refused: 'GitHub refuses the pull request', offline: 'GitHub cannot be reached',
    'lost-answer': 'GitHub opens the pull request and the answer never arrives',
  },
  tailscale: { ready: 'connected', stopped: 'Tailscale is off', signed_out: 'no sign-in', missing: 'exits 127, as a shell does for a missing command' },
}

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
  return writeTool(home, tool, { mode })
}

export const logCall = (home, tool, args) => appendFileSync(join(home, 'tool-calls.jsonl'), JSON.stringify({ at: new Date().toISOString(), tool, args }) + '\n')

export const toolCalls = home => {
  const log = join(home, 'tool-calls.jsonl')
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
}
