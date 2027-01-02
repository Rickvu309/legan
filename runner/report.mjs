import { channel } from 'node:diagnostics_channel'
import { MODEL } from './agents.mjs'
import { firstPart } from './cut.mjs'
import { redact } from './redact.mjs'

const HEX = /^[0-9a-f]{64}$/
const ID = /^[\w-]{1,64}$/
const GUEST = /^guest_[\w-]{1,64}$/
const WORD = /^[a-z][a-z0-9_.-]{0,31}$/
const WINDOW = /^[a-z0-9_]{1,40}$/
const HOST = /^[\p{L}\p{N}._\-:[\]]{1,260}$/u
const PLACE = /^(?:[\d.]+|\[[\da-f:]+\]):\d{1,5}$/i
const DATE = /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?$/
const VERSION = /^\d+\.\d+\.\d+$/
const AGENT_VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]{1,20})?$/
const MOST_BEFORE = 5
const LINE = /^\P{C}{1,200}$/u
const UNREADABLE = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u
const isPattern = value => value.trim() !== '' && value.trim().length <= 200 && value.isWellFormed() && !UNREADABLE.test(value)
const REPOSITORY = /^(?=.{1,200}$)[a-z0-9][a-z0-9.-]*(?::\d{1,5})?(?:\/[\w~-][\w.~-]*)+$/i

const text = (max = Infinity) => (value, secrets) => typeof value === 'string' ? firstPart(redact(value, secrets), max) : undefined
const exact = pattern => (value, secrets) => typeof value === 'string' && pattern.test(value) && !secrets.some(secret => value.toLowerCase().includes(secret.toLowerCase())) ? value : undefined
const clean = pattern => (value, secrets) => {
  const name = exact(pattern)(value, secrets)
  return name && redact(name, secrets) === name ? name : undefined
}
const variable = clean(/^[A-Za-z_]\w{0,99}$/)
const plainKey = clean(/^[A-Za-z]{1,32}$/)
const flag = value => typeof value === 'boolean' ? value : undefined
const number = value => Number.isFinite(value) ? value : undefined
const or = (form, otherwise) => (...given) => form(...given) ?? otherwise
const orNull = form => or(form, null)
const unlessNull = form => (value, ...given) => value === null ? null : form(value, ...given)
const list = form => (value, secrets, hear, path = '') => Array.isArray(value) ? value.map(item => form(item, secrets, hear, `${path}[]`)).filter(item => item !== undefined) : undefined
const few = (form, most) => (...given) => list(form)(...given)?.slice(0, most)
const table = form => (value, secrets, hear, path = '') => value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [exact(ID)(key, secrets), form(item, secrets, hear, `${path}[]`)]).filter(pair => !pair.includes(undefined))) : undefined
const record = (needed, more = {}) => (value, secrets, hear, path = '') => {
  if (!value || typeof value !== 'object') return undefined
  const forms = { ...needed, ...more }
  const under = name => path ? `${path}.${name}` : name
  if (hear && !Array.isArray(value)) for (const key of Object.keys(value)) {
    if (value[key] !== undefined && !Object.hasOwn(forms, key)) try { hear(under(plainKey(key, secrets) ?? 'a field')) } catch {}
  }
  const fit = {}
  for (const [name, form] of Object.entries(forms)) {
    const item = Object.hasOwn(value, name) ? form(value[name], secrets, hear, under(name)) : undefined
    if (item !== undefined) fit[name] = item
    else if (Object.hasOwn(needed, name)) return undefined
  }
  return fit
}

const counts = { fresh: number, cached: number, written: number, output: number, requests: number, notCounted: number }
const counted = { model: or(exact(LINE), 'other'), kind: orNull(exact(WORD)) }
const daysOf = total => list(record({ day: exact(DATE) }, { totals: list(total) }))

const limit = unlessNull(record({ tokens: unlessNull(record({ max: number, per: exact(WORD) })), requests: unlessNull(number) }))

const stays = record({ state: exact(WORD) }, { why: orNull(exact(WORD)), fix: orNull(exact(WORD)) })

const dropped = channel('legan.report.unnamed')
const told = new Set()
export const unnamed = log => path => {
  dropped.publish(path)
  if (!log || told.has(path)) return
  told.add(path)
  log(`A report goes out without ${path}, because report.mjs doesn't name it.`)
}

export const repository = record({ key: exact(REPOSITORY), name: text(100) }, {
  defaultBranch: orNull(exact(/^\S{1,200}$/)), host: exact(WORD), install: text(500), env: list(variable), checks: list(record({ name: text(80), command: text(500) }, { online: flag })), tests: list(exact({ test: isPattern })), problem: text(300),
})

export const pollReport = record({}, {
  sender: record({ process: exact(ID), number }),
  sharedComputer: flag,
  sharedLinux: flag,
  agents: list(record({ id: exact(WORD), name: text(80), version: exact(AGENT_VERSION) }, { model: orNull(exact(MODEL)), problem: exact(WORD), settings: exact(WORD), models: list(exact(MODEL)), forks: flag, takesMessages: flag, messagesStay: flag, takesPictures: flag })),
  agentsHeld: list(exact(WORD)),
  accounts: unlessNull(list(record({ agent: exact(WORD), method: exact(WORD) }, {
    plan: orNull(exact(WORD)), label: exact(LINE), fingerprint: orNull(exact(HEX)), mark: orNull(exact(HEX)), address: unlessNull(record({ host: exact(HOST), custom: flag })), expiresAt: orNull(exact(DATE)), refused: flag, whose: exact(/^(?:team|organization|unclear)$/),
  }))),
  sources: list(record({ id: exact(ID), agent: exact(WORD), name: text(60), kind: exact(WORD), host: exact(HOST), rev: number }, { model: orNull(exact(MODEL)), problem: orNull(exact(WORD)) })),
  sourcesHeld: flag,
  repos: list(repository),
  commands: flag,
  left: list(record({ agent: exact(WORD), window: exact(WINDOW), used: number, agoMs: number }, { resetsAt: orNull(exact(DATE)), reached: flag })),
  proxy: orNull(record({ address: exact(PLACE) }, { name: orNull(text(253)) })),
  hub: record({}, {
    rev: orNull(exact(LINE)),
    on: orNull(flag),
    turn: orNull(number),
    state: orNull(record({ address: exact(PLACE) }, {
      version: orNull(exact(VERSION)), accounts: list(record({ id: exact(ID), label: text(80), kind: exact(WORD), form: exact(WORD), on: flag })),
      callers: list(record({ join: exact(ID) }, { lastUsedAt: orNull(exact(DATE)), refused: orNull(exact(WORD)) })),
      allowed: list(record({ id: exact(ID), name: text(80) })),
      guests: list(record({ id: exact(ID) }, { name: text(80), computer: orNull(text(100)), lastUsedAt: orNull(exact(DATE)), by: exact(WORD), limit, used: unlessNull(record({ tokens: number, until: exact(DATE) })), reached: flag, change: unlessNull(exact(ID)), before: few(exact(GUEST), MOST_BEFORE) })),
    })),
    uses: unlessNull(record({ mark: exact(ID), state: exact(WORD) }, { name: text(60), forms: list(record({ form: exact(WORD), kind: exact(WORD) })), limited: record({ until: exact(DATE) }) })),
  }),
  github: record({ host: exact(HOST), state: exact(WORD) }),
  closes: flag,
  looked: record({ mark: number, agoMs: number }),
  network: record({ tailscale: exact(WORD), sharing: flag }, { keyExpiresAt: orNull(exact(DATE)), blocksIncoming: orNull(flag), mark: orNull(exact(HEX)), addresses: list(record({ id: exact(ID), rev: number, on: exact(WORD), open: orNull(flag) })) }),
  staysOn: record({ sleep: stays, restart: stays, power: stays }, { battery: orNull(flag) }),
  checking: list(exact(ID)),
  running: list(exact(ID)),
  stopping: list(exact(ID)),
  silence: record({ why: exact(WORD), agoMs: number }),
  looking: flag,
  version: exact(VERSION),
  notTaken: record({ version: exact(VERSION), why: exact(WORD) }),
})

export const pairing = record({ name: text(), os: text() })

export const hubCount = record({ ledger: exact(ID) }, {
  names: table(text(100)),
  days: daysOf(record({ caller: exact(ID), account: exact(ID), ...counted }, counts)),
  hours: list(record({ at: exact(DATE), tokens: number, requests: number })),
})

export const hubUsed = record({ mark: exact(ID), ledger: exact(ID) }, { name: text(60), days: daysOf(record(counted, counts)) })
