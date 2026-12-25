import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, openSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { baseEnv } from '../runner/install/check.mjs'
import { sandboxState } from '../runner/sandbox.mjs'

const [part, out] = process.argv.slice(2)
const LIMIT = { read: 12, install: 22 }[part] * 60_000
const log = openSync(join(out, 'said.txt'), 'w')
const answer = { part, system: process.platform }
const save = () => writeFileSync(join(out, 'answer.json'), JSON.stringify(answer))
save()
const { GITHUB_STEP_SUMMARY: _, ...given } = process.env
let command = ['runner/install/check.mjs']
let env = { ...given, LEGAN_CHECK_SUDO: '1' }
if (part === 'read') {
  const tools = join(out, 'tools')
  mkdirSync(tools)
  const { fix = [] } = await sandboxState() ?? {}
  const setup = spawnSync('bash', ['-ec', [...(fix.length ? ['sudo apt-get update -q', ...fix] : []), 'npm install --silent --no-audit --no-fund --prefix "$1" @anthropic-ai/claude-code@2.1.347 @openai/codex@0.177.3'].join('\n'), '-', tools], { stdio: ['ignore', log, log], timeout: 300_000 })
  answer.setup = setup.status
  const own = baseEnv(process.env.HOME)
  command = ['runner/install/read-check.mjs']
  env = { ...own, PATH: `${join(process.execPath, '..')}:${own.PATH}`, LEGAN_CLAUDE: join(tools, 'node_modules/.bin/claude'), LEGAN_CODEX: join(tools, 'node_modules/.bin/codex') }
}
const from = Date.now()
const child = spawn(process.execPath, command, { env, stdio: ['ignore', log, log], detached: true })
const limit = setTimeout(() => {
  answer.stopped = true
  try { process.kill(-child.pid, 'SIGKILL') } catch {}
}, LIMIT)
child.on('exit', (code, signal) => {
  clearTimeout(limit)
  Object.assign(answer, { code, signal, seconds: Math.round((Date.now() - from) / 1000) })
  save()
  process.exit(0)
})
