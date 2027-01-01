import { createHmac, randomBytes } from 'node:crypto'
import { closeSync, openSync, readSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { settingsFiles } from './codex-address.mjs'
import { WINDOWS, resolveCommand } from './launch.mjs'
import { programFile, real } from './reach.mjs'
import { newer } from './restart.mjs'

const KEPT_MS = 5 * 60_000
const REMEMBERED_FROM = '0.177.3'
const SETTLED_MS = 3000
const FROM_ELSEWHERE = ['CODEX_API_KEY', 'CODEX_ACCESS_TOKEN']
const secret = randomBytes(32)

const seal = value => createHmac('sha256', secret).update(value).digest('hex')

function fileNow(path) {
  const at = realpathSync(path)
  const stat = statSync(at, { bigint: true })
  if (!stat.isFile()) throw Object.assign(new Error('Not a plain file.'), { code: 'NOT_PLAIN' })
  return { mark: [at, ...[stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String)], changedAt: Math.max(Number(stat.mtimeNs / 1_000_000n), Number(stat.ctimeNs / 1_000_000n)) }
}

function settingNow(path) {
  try {
    return fileNow(path)
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return { mark: null, changedAt: -Infinity }
    throw error
  }
}

const OWN_SCRIPT = /[\\/]@openai[\\/]codex[\\/]bin[\\/]codex\.js$/
const OWN_NAME = /^codex(?:-[a-z0-9_-]+)?(?:\.exe)?$/i
const PROGRAMS = new Set(['7f454c46', 'cffaedfe', 'cafebabe', '4d5a'])

function startsAsProgram(file) {
  const open = openSync(file, 'r')
  try {
    const first = Buffer.alloc(4)
    readSync(open, first, 0, 4, 0)
    return PROGRAMS.has(first.toString('hex')) || PROGRAMS.has(first.toString('hex', 0, 2))
  } finally {
    closeSync(open)
  }
}

function ownProgram(command) {
  const file = WINDOWS ? real(resolveCommand(command)?.identity ?? '') : programFile(command)
  return file && (OWN_SCRIPT.test(file) || (OWN_NAME.test(basename(file)) && startsAsProgram(file))) ? file : null
}

const watched = env => resolve(env.CODEX_HOME || join(homedir(), '.codex'))

const samePlace = (one, other) => {
  try {
    return typeof one === 'string' && realpathSync(one) === realpathSync(other)
  } catch {
    return false
  }
}

export function codexSignInNow({ command, version, about = [], env = process.env }) {
  if (!version || newer(REMEMBERED_FROM, version) || FROM_ELSEWHERE.some(name => env[name])) return null
  try {
    const folder = watched(env)
    const program = ownProgram(command)
    if (!program) return null
    const files = [fileNow(join(folder, 'auth.json')), ...settingsFiles({ own: folder }).map(settingNow)]
    const marks = [...files, fileNow(program)].map(({ mark }) => mark)
    return { mark: seal(JSON.stringify([marks, version, Object.entries(env).toSorted(([a], [b]) => (a < b ? -1 : 1)), about])), changedAt: Math.max(...files.map(({ changedAt }) => changedAt)) }
  } catch {
    return null
  }
}

const METHODS = new Set(['chatgpt', 'api_key'])

const USUAL = {
  cli_auth_credentials_store: ['file'], model_provider: ['openai'], chatgpt_base_url: ['https://chatgpt.com/backend-api/', 'https://chatgpt.com/backend-api'],
  openai_base_url: [], profile: [], experimental_thread_config_endpoint: [],
}

export const usesSignInFile = ({ config } = {}, folder, env = process.env) => !!config && typeof config === 'object' && samePlace(folder, watched(env))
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
    keep(seen, { round: began, ...times }, before) {
      if (began !== round) return
      const isSure = before && times.at - before.changedAt >= SETTLED_MS && seen.state === 'in' && seen.inFile && METHODS.has(seen.account.method) && (seen.account.method === 'api_key' || seen.account.fingerprint !== null)
      kept = isSure ? { ...times, mark: before.mark, seen } : null
    },
    forget() {
      kept = null
      round++
    },
  }
}
