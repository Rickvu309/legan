import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { buildSignInProblem } from './accounts.mjs'
import { AGENTS, MODEL, buildArgs, buildEnv, buildProblem, codexBuild, quiet } from './agents.mjs'
import { keep, resolveCommand } from './launch.mjs'
import { ProxyFailure } from './proxy-wire.mjs'
import { namesOwnSkill } from './skills.mjs'

const PROFILE = [
  '-c', 'default_permissions="legan_proxy"',
  '-c', 'permissions.legan_proxy.filesystem={":minimal"="read","~"="deny",":workspace_roots"={"."="write"}}',
  '-c', 'permissions.legan_proxy.network.enabled=false',
]

export const validModel = model => model === null || (typeof model === 'string' && MODEL.test(model))

export const lentArgs = ({ agent, model, folder }) => agent === 'codex'
  ? codexBuild({ model, folder, profile: PROFILE, own: ['shell_environment_policy.inherit="core"'] })
  : buildArgs({ agent, model, commands: false, alsoDeny: ['Read(~/**)', 'Edit(~/**)'] })

const unsafe = message => new ProxyFailure('sandbox_unavailable', message)

async function claudeHolds(command, { home, signIn }) {
  const version = (await quiet(command, ['--version'])).stdout.match(/\d+\.\d+\.\d+/)?.[0]
  if (!version) throw new ProxyFailure('agent_missing', 'Claude Code isn’t installed on the computer with the account.')
  const problem = buildProblem({ agent: 'claude', version, commands: false }) ?? await buildSignInProblem({ command, home, sent: signIn })
  if (problem) throw new ProxyFailure(problem.reason, `On the computer with the account: ${problem.error}`)
}

async function codexHolds(command, { home, work, request }) {
  const own = ['AGENTS.md', 'AGENTS.override.md'].map(name => join(process.env.CODEX_HOME || join(homedir(), '.codex'), name)).find(existsSync)
  if (own) throw unsafe(`The computer with the account has personal Codex instructions in ${basename(own)}, which another computer could read back. Move that file away, or use a Claude Code account.`)
  const named = await namesOwnSkill(request).catch(() => null)
  if (named === null) throw unsafe('The folder with the personal Codex skills of the computer with the account can’t be read, so nothing was run there. Make it readable, or use a Claude Code account.')
  if (named) throw unsafe('The request names a skill with a $ sign, and a build on another account uses no personal skills of that computer. Take the $ sign or the link to the skill out of the request, or use a Claude Code account.')
  const hidden = join(home.home, 'proxy-check')
  const shown = join(work, `.legan-check-${randomUUID()}`)
  await mkdir(home.home, { recursive: true, mode: 0o700 })
  await writeFile(hidden, 'hidden\n', { mode: 0o600 })
  await writeFile(shown, 'shown\n')
  const cat = file => quiet(command, ['sandbox', ...PROFILE, '-P', 'legan_proxy', '-C', work, '--', '/bin/cat', file], work)
  const [inside, outside] = [await cat(shown), await cat(hidden)]
  await rm(shown, { force: true })
  if (inside.failed || !inside.stdout.includes('shown') || !outside.failed || outside.stdout.includes('hidden')) throw unsafe('Codex can’t keep a run inside its own folder on the computer with the account, so nothing was run there. Use a Claude Code account, or fix the Codex sandbox on that computer.')
}

const HOLDS = { claude: claudeHolds, codex: codexHolds }

export async function startAgent({ agent, model, prompt, work, home, commands, signIn, signal, stallMs, graceMs, onKept }) {
  const request = String(prompt)
  await HOLDS[agent](commands[agent], { home, work, signIn, request })
  const folder = await realpath(work)
  signal?.throwIfAborted()
  const missing = () => unsafe(`${AGENTS[agent].name} couldn’t be started on the computer with the account.`)
  const found = resolveCommand(commands[agent])
  if (!found) throw missing()
  const kept = keep({ file: found.file, args: [...found.prefix, ...lentArgs({ agent, model, folder })], cwd: work, env: buildEnv(agent), stdin: 'pipe', stopSignal: 'SIGTERM', graceMs, onKept })
  const { child, stop } = kept
  child.stdin.end(request)
  const exited = kept.ended.then(({ code, signal, error }) => {
    if (error) throw missing()
    return { code, signal }
  })
  exited.catch(() => {})
  return { stop, exited, out: reading(child.stdout, exited, stallMs), err: reading(child.stderr, exited, stallMs) }
}

async function* reading(stream, exited, stallMs) {
  let since = null
  let over = false
  exited.catch(() => {}).finally(() => {
    over = true
    since &&= Date.now()
    const watch = setInterval(() => { if (since && Date.now() - since >= stallMs) stream.destroy() }, stallMs / 4)
    watch.unref()
    stream.once('close', () => clearInterval(watch))
  })
  const input = stream[Symbol.asyncIterator]()
  try {
    for (;;) {
      since = Date.now()
      const { done, value } = await input.next()
      since = null
      if (done) return
      yield value
    }
  } catch (error) {
    if (!over) throw error
  }
}
