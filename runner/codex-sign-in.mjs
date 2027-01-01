import { createHmac, randomBytes } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { settingsFiles } from './codex-address.mjs'
import { programFile } from './reach.mjs'

const KEPT_MS = 5 * 60_000
const MOST_BYTES = 1024 * 1024
const FROM_ELSEWHERE = ['CODEX_API_KEY', 'CODEX_ACCESS_TOKEN']
const secret = randomBytes(32)

const seal = value => createHmac('sha256', secret).update(value).digest('hex')
const text = value => typeof value === 'string' && value !== ''
const placeOf = (path, { dev, ino, size, mtimeNs, ctimeNs }) => [path, ...[dev, ino, size, mtimeNs, ctimeNs].map(String)]

function fileNow(path) {
  const at = realpathSync(path)
  const open = openSync(at, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  try {
    const stat = fstatSync(open, { bigint: true })
    if (!stat.isFile() || stat.size > MOST_BYTES) throw Object.assign(new Error('Not a plain file.'), { code: 'NOT_PLAIN' })
    const content = readFileSync(open)
    return { content, mark: [...placeOf(at, stat), seal(content)] }
  } finally {
    closeSync(open)
  }
}

function settingNow(path) {
  try {
    return fileNow(path).mark
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  }
}

function methodIn(content) {
  const { tokens, OPENAI_API_KEY: key } = JSON.parse(content)
  return text(tokens?.access_token) ? 'chatgpt' : text(key) ? 'api_key' : null
}

function programNow(command) {
  const file = programFile(command)
  return file ? placeOf(file, statSync(file, { bigint: true })) : null
}

export function codexSignInNow({ command, version, about = [], env = process.env }) {
  if (!version || FROM_ELSEWHERE.some(name => env[name])) return null
  try {
    const folder = resolve(env.CODEX_HOME || join(homedir(), '.codex'))
    const { content, mark } = fileNow(join(folder, 'auth.json'))
    const method = methodIn(content)
    const program = programNow(command)
    if (!method || !program) return null
    return { method, mark: seal(JSON.stringify([mark, settingsFiles({ own: folder }).map(settingNow), program, version, Object.entries(env).toSorted(([a], [b]) => (a < b ? -1 : 1)), about])) }
  } catch {
    return null
  }
}

const USUAL = {
  cli_auth_credentials_store: ['file'], model_provider: ['openai'], chatgpt_base_url: ['https://chatgpt.com/backend-api/', 'https://chatgpt.com/backend-api'],
  openai_base_url: [], profile: [], experimental_thread_config_endpoint: [],
}

export const usesSignInFile = ({ config } = {}) => !!config && typeof config === 'object'
  && Object.entries(USUAL).every(([name, usual]) => [undefined, null, ...usual].includes(config[name]))

export function keepCodexSignIn({ clock = Date.now, ticks = () => performance.now(), keptMs = KEPT_MS } = {}) {
  let kept = null
  let round = 0
  const isNew = ({ at, tick }) => [clock() - at, ticks() - tick].every(age => age >= 0 && age <= keptMs)
  return {
    known(now) {
      return kept && now && kept.mark === now.mark && isNew(kept) ? kept.seen : null
    },
    begin: () => ({ round, at: clock(), tick: ticks() }),
    keep(seen, { round: began, ...times }, before, after) {
      if (began !== round) return
      const isSure = before && after?.mark === before.mark && seen.state === 'in' && seen.inFile && seen.account.method === before.method && (before.method === 'api_key' || seen.account.fingerprint !== null)
      kept = isSure ? { ...times, mark: before.mark, seen } : null
    },
    forget() {
      kept = null
      round++
    },
  }
}
