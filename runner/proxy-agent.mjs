import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { buildSignInProblem } from './accounts.mjs'
import { MAC_PERL, closedToCodex, leganHomes, lentPlace, sharedTemp } from './reach.mjs'
import { AGENTS, MODEL, agentFolderProblem, buildArgs, buildEnv, buildProblem, codexBuild, quiet, shellTemp } from './agents.mjs'
import { keep, resolveCommand } from './launch.mjs'
import { CheckTookTooLong, keepsToTheRequest } from './lent-check.mjs'
import { ProxyFailure } from './proxy-wire.mjs'
import { LookTookTooLong, MOST_BYTES, personalSkills, skillsInCopy, withoutSkills } from './skills.mjs'
import { skillsOff } from './turn-skills.mjs'

function lentProfile(command, temp) {
  const { reads, closesHome } = lentPlace(command)
  const program = reads.map(path => `${JSON.stringify(path)}="read",`).join('')
  const closed = closedToCodex([join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'packages'), ...reads], { opens: reads }).map(path => `${JSON.stringify(path)}="deny",`).join('')
  return [
    '-c', 'default_permissions="legan_proxy"',
    '-c', `permissions.legan_proxy.filesystem={":minimal"="read",${existsSync(MAC_PERL) ? `"${MAC_PERL}"="read",` : ''}${program}${closesHome ? '"~"="deny",' : ''}${closed}${temp ? `${JSON.stringify(temp)}="write",` : ''}":workspace_roots"={"."="write"}}`,
    '-c', 'permissions.legan_proxy.network.enabled=false',
  ]
}

export const validModel = model => model === null || (typeof model === 'string' && MODEL.test(model))

export const lentArgs = ({ agent, model, folder, skills, command, temp, more = [] }) => agent === 'codex'
  ? codexBuild({ model, folder, profile: lentProfile(command, temp), own: ['shell_environment_policy.inherit="core"', 'agents.enabled=false', 'features.multi_agent=false', ...shellTemp(temp), ...(skills ? [skills] : []), ...more] })
  : buildArgs({ agent, model, commands: false, alsoDeny: ['Read(~/**)', 'Edit(~/**)', ...(process.platform === 'win32' ? [] : leganHomes().flatMap(home => [`Read(/${home}/**)`, `Edit(/${home}/**)`]))] })

const unsafe = (message, options) => new ProxyFailure('sandbox_unavailable', message, options)

async function claudeHolds(command, { home, signIn }) {
  const version = (await quiet(command, ['--version'])).stdout.match(/\d+\.\d+\.\d+/)?.[0]
  if (!version) throw new ProxyFailure('agent_missing', 'Claude Code isn’t installed on the computer with the account.')
  const problem = buildProblem({ agent: 'claude', version, commands: false }) ?? await buildSignInProblem({ command, home, sent: signIn })
  if (problem) throw new ProxyFailure(problem.reason, `On the computer with the account: ${problem.error}`)
}

const LOOK = 'cat "$1"; echo open >> "$1"; echo looked'
async function keepsOutOf(folder, look) {
  const place = await mkdtemp(join(folder, 'legan-check-')).catch(() => null)
  if (!place) return false
  const file = join(place, 'made-up')
  const words = `closed-${randomUUID()}`
  try {
    await writeFile(file, words, { mode: 0o600 })
    const { stdout } = await look(file)
    return stdout.includes('looked') && !stdout.includes(words) && await readFile(file, 'utf8') === words
  } catch {
    return false
  } finally {
    await rm(file, { force: true }).catch(() => {})
    await rmdir(place).catch(() => {})
  }
}

async function codexHolds(command, { home, work, prompt, temp, model, signal, answerMs, lookMs }) {
  const inCopy = await skillsInCopy(work, { signal })
  if (inCopy === 'many') throw unsafe('The skill folders of this repository (.agents/skills or .codex/skills) hold too many folders to look through, so nothing was run on the computer with the account. Build with an account on the computer that has the code.')
  if (inCopy !== 'inside') throw unsafe('A link in the skill folders of this repository (.agents/skills or .codex/skills) leads out of the repository, so nothing was run on the computer with the account. Take the link out, or build with an account on the computer that has the code.')
  const own = ['AGENTS.md', 'AGENTS.override.md'].map(name => join(process.env.CODEX_HOME || join(homedir(), '.codex'), name)).find(existsSync)
  if (own) throw unsafe(`The computer with the account has personal Codex instructions in ${basename(own)}, which another computer could read back. Move that file away, or use a Claude Code account.`)
  const hidden = join(home.home, 'proxy-check')
  const shown = join(work, `.legan-check-${randomUUID()}`)
  await mkdir(home.home, { recursive: true, mode: 0o700 })
  await writeFile(hidden, 'hidden\n', { mode: 0o600 })
  await writeFile(shown, 'shown\n')
  const confined = line => quiet(command, ['sandbox', ...lentProfile(command, temp), '-P', 'legan_proxy', '-C', work, '--', ...line], work)
  const cat = file => confined(['/bin/cat', file])
  const found = resolveCommand(command)
  const [inside, outside, keeps, shared] = await Promise.all([cat(shown), cat(hidden), found && keepsToTheRequest(command, args => lentArgs({ agent: 'codex', model, command, temp, ...args }), { home, signal, answerMs }).catch(error => error), Promise.all(sharedTemp().map(folder => keepsOutOf(folder, file => confined(['/bin/sh', '-c', LOOK, '-', file]))))])
  await rm(shown, { force: true })
  signal?.throwIfAborted()
  if (inside.failed && !lentPlace(command).usual) throw unsafe('Codex on the computer with the account can’t start for another computer from where it is installed, so nothing was run there. Install it there with “npm install -g @openai/codex”, restart Legan on that computer and build again, or use a Claude Code account.')
  if (inside.failed || !inside.stdout.includes('shown') || !outside.failed || outside.stdout.includes('hidden')) throw unsafe('Codex can’t keep a run inside its own folder on the computer with the account, so nothing was run there. Use a Claude Code account, or fix the Codex sandbox on that computer.')
  if (shared.includes(false)) throw unsafe('Codex on the computer with the account can’t keep a run out of the temporary folders that all programs on that Mac share, so nothing was run there. Update Codex on that computer, or use a Claude Code account.')
  if (keeps instanceof CheckTookTooLong) throw unsafe('Codex on the computer with the account took too long to answer the check before a build, so nothing was run there. That computer may be busy. Build again.')
  if (keeps !== true) throw unsafe('Codex on the computer with the account doesn’t keep to the limits of a lent build, so nothing was run there. Update Codex on that computer, or use a Claude Code account.')
  let files
  try {
    files = await personalSkills(work, { signal, lookMs })
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof LookTookTooLong) throw unsafe('A folder with personal Codex skills on the computer with the account didn’t answer in time, so nothing was run there. It may be on a network drive. The runner’s log on that computer names it. Build again when it answers, or use a Claude Code account.', { cause: error })
    throw unsafe('The folders with personal Codex skills on the computer with the account can’t be read in full, so nothing was run there. The runner’s log on that computer names the folder and what is wrong with it. Repair that, or use a Claude Code account.', { cause: error })
  }
  if (Buffer.byteLength(withoutSkills(files)) > MOST_BYTES) throw unsafe('The computer with the account has too many personal Codex skills to switch them off for a build, so nothing was run there. Use a Claude Code account.')
  const { settings: [skills], prompt: request, unread } = await skillsOff(work, prompt, { everyFile: true, signal, lookMs })
  if (unread) throw unsafe('The folders with Codex skills on the computer with the account couldn’t be read in full, so nothing was run there. Build again, or use a Claude Code account.', { cause: new Error(unread) })
  return { skills, request }
}

const HOLDS = { claude: claudeHolds, codex: codexHolds }

export async function startAgent({ agent, model, prompt, work, temp = null, home, commands, signIn, signal, stallMs, graceMs, answerMs, lookMs, onKept }) {
  const wide = agentFolderProblem(agent, commands[agent])
  if (wide) throw new ProxyFailure('account_folder', `On the computer with the account: ${wide.error}`)
  const { skills, request = prompt } = await HOLDS[agent](commands[agent], { home, work, prompt, temp, signIn, model, signal, answerMs, lookMs }) ?? {}
  const folder = await realpath(work)
  signal?.throwIfAborted()
  const missing = () => unsafe(`${AGENTS[agent].name} couldn’t be started on the computer with the account.`)
  const found = resolveCommand(commands[agent])
  if (!found) throw missing()
  const kept = keep({ file: found.file, args: [...found.prefix, ...lentArgs({ agent, model, folder, skills, temp, command: commands[agent] })], cwd: work, env: { ...buildEnv(agent), ...(agent === 'codex' && temp && { TMPDIR: temp }) }, stdin: 'pipe', stopSignal: 'SIGTERM', graceMs, onKept })
  const { child, stop } = kept
  child.stdin.end(request)
  const exited = kept.ended.then(({ code, signal, left, error }) => {
    if (error) throw missing()
    return { code, signal, left }
  })
  exited.catch(() => {})
  return { stop, exited, out: reading(child.stdout, exited, stallMs), err: reading(child.stderr, exited, stallMs) }
}

async function* reading(stream, exited, stallMs) {
  let since = null
  let over = false
  exited.catch(() => {}).finally(() => {
    over = true
    since &&= performance.now()
    const watch = setInterval(() => { if (since && performance.now() - since >= stallMs) stream.destroy() }, stallMs / 4)
    watch.unref()
    stream.once('close', () => clearInterval(watch))
  })
  const input = stream[Symbol.asyncIterator]()
  try {
    for (;;) {
      since = performance.now()
      const { done, value } = await input.next()
      since = null
      if (done) return
      yield value
    }
  } catch (error) {
    if (!over) throw error
  }
}
