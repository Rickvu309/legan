import { MODEL } from './agents.mjs'
import { redact } from './redact.mjs'

const HEX = /^[0-9a-f]{64}$/
const ID = /^[\w-]{1,64}$/
const WORD = /^[a-z][a-z0-9_.-]{0,31}$/
const WINDOW = /^[a-z0-9_]{1,40}$/
const HOST = /^[\p{L}\p{N}._\-:[\]]{1,260}$/u
const PLACE = /^(?:[\d.]+|\[[\da-f:]+\]):\d{1,5}$/i
const DATE = /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?$/
const VERSION = /^\d+\.\d+\.\d+$/
const LINE = /^\P{C}{1,200}$/u
const UNREADABLE = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u
const isPattern = value => value.trim() !== '' && value.trim().length <= 200 && value.isWellFormed() && !UNREADABLE.test(value)
const REPOSITORY = /^(?=.{1,200}$)[a-z0-9][a-z0-9.-]*(?::\d{1,5})?(?:\/[\w~-][\w.~-]*)+$/i

const text = (max = Infinity) => (value, secrets) => typeof value === 'string' ? redact(value, secrets).slice(0, max) : undefined
const exact = pattern => (value, secrets) => typeof value === 'string' && pattern.test(value) && !secrets.some(secret => value.toLowerCase().includes(secret.toLowerCase())) ? value : undefined
const variable = (value, secrets) => {
  const name = exact(/^[A-Za-z_]\w{0,99}$/)(value, secrets)
  return name && redact(name, secrets) === name ? name : undefined
}
const flag = value => typeof value === 'boolean' ? value : undefined
const number = value => Number.isFinite(value) ? value : undefined
const or = (form, otherwise) => (value, secrets) => form(value, secrets) ?? otherwise
const orNull = form => or(form, null)
const unlessNull = form => (value, secrets) => value === null ? null : form(value, secrets)
const list = form => (value, secrets) => Array.isArray(value) ? value.map(item => form(item, secrets)).filter(item => item !== undefined) : undefined
const table = form => (value, secrets) => value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [exact(ID)(key, secrets), form(item, secrets)]).filter(pair => !pair.includes(undefined))) : undefined
const record = (needed, more = {}) => (value, secrets) => {
  if (!value || typeof value !== 'object') return undefined
  const fit = {}
  for (const [name, form] of Object.entries({ ...needed, ...more })) {
    const item = Object.hasOwn(value, name) ? form(value[name], secrets) : undefined
    if (item !== undefined) fit[name] = item
    else if (Object.hasOwn(needed, name)) return undefined
  }
  return fit
}

export const repository = record({ key: exact(REPOSITORY), name: text(100) }, {
  defaultBranch: orNull(exact(/^\S{1,200}$/)), host: exact(WORD), install: text(500), env: list(variable), checks: list(record({ name: text(80), command: text(500) }, { online: flag })), tests: list(exact({ test: isPattern })), problem: text(300),
})

export const pollReport = record({}, {
  agents: list(record({ id: exact(WORD), name: text(80), version: exact(VERSION) }, { model: orNull(exact(MODEL)), problem: exact(WORD), settings: exact(WORD), models: list(exact(MODEL)) })),
  accounts: unlessNull(list(record({ agent: exact(WORD), method: exact(WORD) }, {
    plan: orNull(exact(WORD)), label: exact(LINE), fingerprint: orNull(exact(HEX)), mark: orNull(exact(HEX)), address: unlessNull(record({ host: exact(HOST), custom: flag })), expiresAt: orNull(exact(DATE)), refused: flag,
  }))),
  sources: list(record({ id: exact(ID), agent: exact(WORD), name: text(60), kind: exact(WORD), host: exact(HOST), rev: number }, { model: orNull(exact(MODEL)), problem: orNull(exact(WORD)) })),
  sourcesHeld: flag,
  repos: list(repository),
  commands: flag,
  left: list(record({ agent: exact(WORD), window: exact(WINDOW), used: number, agoMs: number }, { resetsAt: orNull(exact(DATE)) })),
  proxy: orNull(record({ address: exact(PLACE) }, { name: orNull(text(253)) })),
  hub: record({}, {
    rev: orNull(exact(LINE)),
    state: orNull(record({ address: exact(PLACE) }, {
      version: orNull(exact(VERSION)), accounts: list(record({ id: exact(ID), label: text(80), kind: exact(WORD), form: exact(WORD), on: flag })),
      callers: list(record({ join: exact(ID) }, { lastUsedAt: orNull(exact(DATE)), refused: orNull(exact(WORD)) })),
    })),
  }),
  github: record({ host: exact(HOST), state: exact(WORD) }),
  closes: flag,
  looked: record({ mark: number, agoMs: number }),
  network: record({ tailscale: exact(WORD), sharing: flag }, { keyExpiresAt: orNull(exact(DATE)), blocksIncoming: orNull(flag), mark: orNull(exact(HEX)), addresses: list(record({ id: exact(ID), rev: number, on: exact(WORD), open: orNull(flag) })) }),
  checking: list(exact(ID)),
  running: list(exact(ID)),
  version: exact(VERSION),
})

export const pairing = record({ name: text(), os: text() })

export const hubCount = record({ ledger: exact(ID) }, {
  names: table(text(100)),
  days: list(record({ day: exact(DATE) }, {
    totals: list(record({ caller: exact(ID), account: exact(ID), model: or(exact(LINE), 'other'), kind: orNull(exact(WORD)) }, { fresh: number, cached: number, written: number, output: number, requests: number, notCounted: number })),
  })),
})
