import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { writePrivate } from './home.mjs'
import { secretsOf } from './source.mjs'

export const FORMS = ['anthropic', 'responses']
const SEEN_MS = 30_000

const isText = value => typeof value === 'string' && value !== ''
const isCaller = caller => isText(caller?.id) && isText(caller.name) && /^[0-9a-f]{64}$/.test(caller.hash) && isText(caller.device?.id) && isText(caller.device.user)
const isAccount = account => isText(account?.id) && isText(account.label) && FORMS.includes(account.form) && URL.canParse(account.address) && (account.key === null || isText(account.key))
  && (account.models === null || (Array.isArray(account.models) && account.models.every(isText))) && typeof account.on === 'boolean'

function read(file, otherwise) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return otherwise
    throw new Error(`${file} can’t be read. Fix it, or move it away.`)
  }
}

function readList(file, key) {
  const list = read(file, { [key]: [] })?.[key]
  if (!Array.isArray(list)) throw new Error(`${file} holds no list of ${key}. Fix it, or move it away.`)
  return list
}

function lastGood(file, key, known, log) {
  let good = []
  let looked = null
  const mark = () => {
    try {
      const { ino, ctimeMs, size } = statSync(file)
      return `${ino} ${ctimeMs} ${size}`
    } catch (error) {
      return error.code
    }
  }
  return () => {
    const now = mark()
    if (now === looked) return good
    looked = now
    try {
      good = readList(file, key).filter(known)
    } catch {
      log(`hub: ${basename(file)} can’t be read, so the last good list stays in use.`)
    }
    return good
  }
}

const DAY = String.raw`\d{4}-\d{2}-\d{2}`
const OWN_FILES = [
  ['.', /^(?:errors\.log|(?:hub|accounts|callers|joined|forgotten|live|background|seen|usage-sent)\.json(?:\.\d+\.tmp)?)$/],
  ['usage', /^ledger\.json(?:\.\d+\.tmp)?$/],
  ['usage/days', new RegExp(`^${DAY}\\.json(?:\\.\\d+\\.tmp)?$`)],
  ['usage/records', new RegExp(`^${DAY}\\.jsonl$`)],
]
const NOT_THERE = ['ENOENT', 'ENOTDIR']

function filesIn(folder, names) {
  let entries = []
  try { entries = readdirSync(folder, { withFileTypes: true }) } catch (error) { if (!NOT_THERE.includes(error.code)) throw error }
  return entries.filter(entry => !entry.isDirectory() && names.test(entry.name)).map(({ name }) => join(folder, name))
}

export function removeFiles(folder, names) {
  for (const file of filesIn(folder, names)) rmSync(file, { force: true })
}

function removeEmpty(folder) {
  if (existsSync(folder) && lstatSync(folder).isDirectory() && !readdirSync(folder).length) rmdirSync(folder)
}

export const hubSecrets = home => hubStore(home).accounts().flatMap(account => secretsOf(account ?? {}))

export function hubStore(home) {
  const folder = join(home.home, 'hub')
  const path = name => join(folder, name)
  const write = (name, value) => {
    home.ensure()
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    chmodSync(folder, 0o700)
    writePrivate(path(name), value)
  }
  const running = name => {
    try {
      return read(path(name), null)
    } catch {
      return null
    }
  }
  const live = () => running('live.json')
  const loop = () => running('background.json')
  const seen = () => {
    try {
      return read(path('seen.json'), {}) ?? {}
    } catch {
      return {}
    }
  }
  return {
    folder,
    settings() {
      const saved = read(path('hub.json'), null)
      return { on: saved?.on === true, port: Number.isInteger(saved?.port) && saved.port > 0 && saved.port < 65536 ? saved.port : null }
    },
    saveSettings: ({ on, port }) => write('hub.json', { on, port }),
    accounts: () => readList(path('accounts.json'), 'accounts'),
    saveAccounts: accounts => write('accounts.json', { accounts }),
    callers: () => readList(path('callers.json'), 'callers'),
    saveCallers: callers => write('callers.json', { callers }),
    joined: () => readList(path('joined.json'), 'callers'),
    saveJoined: callers => write('joined.json', { callers }),
    forgotten: () => readList(path('forgotten.json'), 'joins'),
    saveForgotten: joins => write('forgotten.json', { joins }),
    lists(log) {
      const allowed = lastGood(path('callers.json'), 'callers', isCaller, log)
      const joined = lastGood(path('joined.json'), 'callers', isCaller, log)
      const forgotten = lastGood(path('forgotten.json'), 'joins', isText, log)
      return {
        accounts: lastGood(path('accounts.json'), 'accounts', isAccount, log),
        callers: () => [...allowed(), ...joined().filter(({ id }) => !forgotten().includes(id))],
        joined,
        forgotten,
      }
    },
    live,
    exists: () => OWN_FILES.some(([name, names]) => filesIn(join(folder, name), names).length),
    remove() {
      for (const [name, names] of OWN_FILES) removeFiles(join(folder, name), names)
      for (const [name] of OWN_FILES.toReversed()) removeEmpty(join(folder, name))
    },
    setLive: ({ pid, started, start, address, stuck, before }) => write('live.json', { pid, started, start, address, stuck, before: before?.map(one => ({ pid: one.pid, started: one.started, start: one.start, stuck: one.stuck })) }),
    clearLive: () => live()?.pid === process.pid && rmSync(path('live.json'), { force: true }),
    leftBehind() {
      const now = live()
      return now ? [now, ...(now.before ?? [])] : []
    },
    loop,
    setLoop: ({ pid, started, start }) => write('background.json', { pid, started, start }),
    clearLoop: () => loop()?.pid === process.pid && rmSync(path('background.json'), { force: true }),
    seen,
    keepSeen({ callers, everyMs = SEEN_MS, log }) {
      const changed = new Map()
      let timer = null
      let wrote = 0
      function save() {
        clearTimeout(timer)
        timer = null
        if (!changed.size) return
        wrote = Date.now()
        try {
          const before = seen()
          const entries = callers().map(({ id }) => [id, { at: null, refused: null, ...before[id], ...changed.get(id) }])
          write('seen.json', Object.fromEntries(entries.filter(([, { at, refused }]) => at || refused)))
          changed.clear()
        } catch (error) {
          log(`hub: couldn’t save when each computer was last seen: ${error.message}`)
        }
      }
      function note(id, fact) {
        changed.set(id, { ...changed.get(id), ...fact })
        timer ??= setTimeout(save, Math.max(0, wrote + everyMs - Date.now())).unref()
      }
      const at = () => new Date().toISOString()
      return { used: id => note(id, { at: at() }), refused: (id, reason) => note(id, { refused: { reason, at: at() } }), save }
    },
  }
}
