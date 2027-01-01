import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { openGrokDoor } from './grok-door.mjs'
import { everyBuildReads, grokFile, grokHomes, holds, landing, real } from './reach.mjs'
import * as sandbox from './sandbox.mjs'

const SHOWN_ON_MAC = false
const [NOT_ON_MAC, NO_SANDBOX] = ['not_on_mac', 'sandbox']
export const WALL_PROBLEMS = [NOT_ON_MAC, NO_SANDBOX]
const MAC = process.platform === 'darwin'
export const WALL_PATH = '/usr/bin:/bin:/usr/sbin:/sbin'
const MADE = ['config.toml', 'limits.json', 'hooks']
const WRITABLE = ['home', 'tmp', 'sessions']
const LOCK = 'managed_config.lock'
const INNER = 18080
const INNER_TOOLS = 18081
const TRIES = 200
const PROXIES = /^(?:https?|all|no)_proxy$/i
const NOT_STARTED = 'Legan works with Grok Build only inside the safety sandbox of this computer, so the work didn’t start.'

const problem = (error, reason) => Object.assign(new Error(error), { reason })
const PLACES = ['HOME', 'TMPDIR', 'GROK_HOME', 'GROK_AUTH_PATH']

const COMPANY = '/etc/grok'
const entries = folder => { try { return readdirSync(folder).map(name => join(folder, name)) } catch { return [] } }
const outOfReach = folder => [folder, ...entries(folder)].map(path => landing(path)).some(path => !everyBuildReads(real(path) ?? path))

export const CHECK_FOLDER = 'legan-proof-'

function madeUp(signIn) {
  const [home, root] = [landing(homedir()), dirname(landing(homedir()))]
  const at = landing(resolve(signIn))
  return basename(root).startsWith(CHECK_FOLDER) && home !== landing(userInfo().homedir) && holds(root, at) && !grokHomes().some(place => holds(landing(place), at))
}

export async function grokWallProblem({ sandboxState = sandbox.sandboxState, mac = MAC, shownOnMac = SHOWN_ON_MAC } = {}) {
  if (mac && !shownOnMac) return { error: 'Legan doesn’t work with Grok Build on a Mac. Choose another agent on this computer.', reason: 'sandbox_unavailable', problem: NOT_ON_MAC }
  const state = await sandboxState({ path: WALL_PATH })
  return state && { error: `${NOT_STARTED} ${sandbox.told(state)}`, reason: 'sandbox_unavailable', problem: NO_SANDBOX }
}

export async function grokWallLines({ sandboxState = sandbox.sandboxState } = {}) {
  const state = await sandboxState({ path: WALL_PATH })
  if (!state) return []
  return [`Grok Build: ${state.problem}${state.fix.length ? ' To fix that, run:' : ''}`, ...state.fix.map(line => `  ${line}`)]
}

const inner = (port, name) => `(trap '' INT; exec socat TCP-LISTEN:${port},bind=127.0.0.1,fork,reuseaddr UNIX-CONNECT:/tmp/${name}) </dev/null >/dev/null 2>&1 &
n=0; until socat -u OPEN:/dev/null TCP:127.0.0.1:${port} 2>/dev/null; do n=$((n+1)); [ $n -lt ${TRIES} ] || exit 1; sleep 0.02; done
`

export function nameTools(file, { url, secret }) {
  writeFileSync(file, readFileSync(file, 'utf8').replace('${LEGAN_TOOLS_URL}', url).replace('${LEGAN_TOOLS_TOKEN}', secret))
}

export async function openGrokWall({ file, args, env, folder, reads = [], home, temp, ports: own = [], standIn, onSignInEnded, onAsked, reach, tools }, { contained = sandbox.contained, state, company = COMPANY } = {}) {
  const missing = await grokWallProblem(state)
  if (missing) throw problem(missing.error, missing.reason)
  if (outOfReach(company)) throw problem('The company settings for Grok Build on this computer are in a place that Legan keeps closed during its work, so the work didn’t start. Choose another agent, or ask whoever looks after this computer.', 'sandbox_unavailable')
  if (standIn !== undefined && (own.length || !env.GROK_AUTH_PATH || !madeUp(env.GROK_AUTH_PATH))) throw new Error('A stand-in is only for a check with a made-up sign-in in a temporary home.')
  if (standIn === undefined && env.XAI_API_KEY) throw problem('Legan uses Grok Build only with a grok.com account, so the work didn’t start. Choose an account that is signed in with grok.com, or another agent.', 'sandbox_unavailable')
  const ports = standIn === undefined ? own : [standIn]
  const program = grokFile(file)
  if (!program) throw new Error('Couldn’t start Grok Build: it isn’t installed on this computer in a way Legan can start.')
  if (!MADE.every(name => existsSync(join(home, name)))) throw problem(`${NOT_STARTED} The settings that Legan made for this work are missing. Start the work again.`, 'sandbox_unavailable')
  if (ports.some(port => !Number.isInteger(port) || port < 1024 || port > 65535 || [INNER, INNER_TOOLS].includes(port))) throw new Error('A port of this run is not one that Legan can open to it.')
  const writes = [...WRITABLE, LOCK].map(name => join(landing(home), name))
  for (const path of writes) {
    if (!path.endsWith(LOCK)) mkdirSync(path, { recursive: true, mode: 0o700 })
    else if (!lstatSync(path, { throwIfNoEntry: false })) writeFileSync(path, '', { mode: 0o600, flag: 'wx' })
    if (landing(path) !== path) throw problem(`${NOT_STARTED} ${path} is a link. Remove it and start the work again.`, 'computer_folder')
  }
  const others = Object.fromEntries(Object.entries(env).filter(([name]) => !PROXIES.test(name)).map(([name, value]) => [name, PLACES.includes(name) && value ? landing(value) : value]))
  const door = await openGrokDoor({ folder: MAC ? undefined : temp, ports, tools: tools?.server, serves: standIn === undefined, env, onSignInEnded, onAsked, reach })
  try {
    const at = MAC ? door.port : INNER
    const toolsAt = MAC ? door.toolsPort : INNER_TOOLS
    const ways = MAC ? '' : [[INNER, 'door'], ...(tools ? [[INNER_TOOLS, 'tools']] : []), ...ports.map(port => [port, `port-${port}`])].map(([port, name]) => inner(port, name)).join('')
    const start = contained(`${ways}exec "$@"`, {
      words: [program, ...args],
      folder, temp, ownHome: join(home, 'home'), writes, online: false, ports: [at, ...(tools ? [toolsAt] : []), ...ports],
      reads: [landing(home), program, dirname(process.execPath), import.meta.dirname, others.GROK_AUTH_PATH, ...reads.map(path => landing(path))].filter(Boolean),
    })
    const address = `http://127.0.0.1:${at}`
    if (tools) nameTools(join(home, 'config.toml'), tools.at(toolsAt))
    return {
      start: { ...start, env: { ...others, PATH: WALL_PATH, HTTPS_PROXY: address, HTTP_PROXY: address, NO_PROXY: '127.0.0.1', GROK_AUTH_EARLY_INVALIDATION_SECS: '0' } },
      trouble: door.trouble, close: door.close,
    }
  } catch (error) {
    door.close()
    throw error
  }
}
