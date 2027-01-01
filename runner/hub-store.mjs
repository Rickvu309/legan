import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { writePrivate } from './home.mjs'
import { isHeard, isLimit, isMoment, learnBoot } from './hub-limits.mjs'
import { withLists } from './hub-lock.mjs'
import { filesIn, removeEmpty, removeFiles } from './own-files.mjs'
import { secretsOf } from './source.mjs'

export const FORMS = ['anthropic', 'responses', 'chat']
const KEPT_ASIDE = { 'guests.json': 'guests.ended.json', 'limits.json': 'limits.ended.json' }
const SEEN_MS = 30_000
const MOST_MARKS = 500
const WITH_TEAMMATES = 'with_teammates'
const REMOVED = 'It says who may no longer use this hub, so don’t move it away. Fix it.'
const LIMITS = 'It says how much each teammate may use, so don’t move it away. Fix it.'
const MOST_BEFORE = 50

const isText = value => typeof value === 'string' && value !== ''
export const formsOf = ({ form, also = [] }) => [...new Set([form, ...also])]
const holds = caller => isText(caller?.id) && isText(caller.name) && /^[0-9a-f]{64}$/.test(caller.hash) && isText(caller.device?.id) && isText(caller.device.user)
const isCaller = caller => holds(caller) && caller.device.tag === undefined
export const byCommand = guest => guest.by === 'command'
const isGuest = guest => holds(guest) && (byCommand(guest) ? guest.invite === undefined && guest.device.tag === undefined : isText(guest.invite) && [undefined, true].includes(guest.device.tag))
const isInvitation = one => isText(one?.id) && isText(one.name) && /^[0-9a-f]{64}$/.test(one.hash) && isText(one.made) && isText(one.until)
const isLimited = one => isText(one?.guest) && isLimit(one.limit) && (one.change === null || isText(one.change)) && (one.before === undefined || (Array.isArray(one.before) && one.before.every(isText)))
export const stillHere = (guests, gone) => guests.filter(({ id, invite, left }) => !left && !gone.includes(id) && !gone.includes(invite))
const isAccount = account => isText(account?.id) && isText(account.label) && FORMS.includes(account.form) && URL.canParse(account.address) && (account.key === null || isText(account.key))
  && (account.models === null || (Array.isArray(account.models) && account.models.every(isText))) && typeof account.on === 'boolean'
  && (account.also === undefined || (Array.isArray(account.also) && account.also.every(form => FORMS.includes(form))))

function read(file, otherwise, way = 'Fix it, or move it away.') {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return otherwise
    throw new Error(`${file} can’t be read. ${way}`, { cause: error })
  }
}

function readWhole(file, key, way) {
  const whole = read(file, { [key]: [] }, way)
  if (!Array.isArray(whole?.[key])) throw new Error(`${file} holds no list of ${key}. ${way ?? 'Fix it, or move it away.'}`)
  return whole
}

const readList = (file, key, way) => readWhole(file, key, way)[key]

function allOf(known) {
  return one => {
    if (!known(one)) throw new TypeError()
    return true
  }
}

function lastGood(file, key, known, log, more = '') {
  let good = []
  let beside = {}
  let sound = true
  let looked = null
  const mark = () => {
    try {
      const { ino, ctimeMs, size } = statSync(file)
      return `${ino} ${ctimeMs} ${size}`
    } catch (error) {
      return error.code
    }
  }
  const list = () => {
    const now = mark()
    if (now === looked) return good
    looked = now
    try {
      const { [key]: all, ...rest } = readWhole(file, key)
      good = all.filter(known)
      beside = rest
      sound = true
    } catch {
      sound = false
      log(`hub: ${basename(file)} can’t be read, so the last good list stays in use${more}.`)
    }
    return good
  }
  const isSound = () => {
    list()
    return sound
  }
  return Object.assign(list, { isSound, beside: () => (isSound() ? beside : {}) })
}

const DAY = String.raw`\d{4}-\d{2}-\d{2}`
const OWN_FILES = [
  ['.', /^(?:errors\.log|(?:guests|limits)\.ended\.json|(?:hub|accounts|callers|joined|forgotten|invites|guests|limits|live|background|asked|seen|usage-sent|wait|heard)\.json(?:\.\d+\.tmp)?|lists\.(?:lock\.\d+|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp(?:\.\d+\.tmp)?))$/],
  ['usage', /^(?:ledger\.json(?:\.\d+\.tmp)?|stopped)$/],
  ['usage/days', new RegExp(`^${DAY}\\.json(?:\\.\\d+\\.tmp)?$`)],
  ['usage/records', new RegExp(`^${DAY}\\.jsonl$`)],
]

export const hubSecrets = home => hubStore(home).accounts().flatMap(account => secretsOf(account ?? {}))

export function hubStore(home, log = () => {}) {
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
  const markIn = name => {
    const mark = running(name)?.mark
    return isText(mark) ? mark : null
  }
  const loop = () => running('background.json')
  const seen = () => {
    try {
      return read(path('seen.json'), {}) ?? {}
    } catch {
      return {}
    }
  }
  const marks = () => readList(path('forgotten.json'), 'joins', REMOVED)
  const heardAt = () => readWhole(path('forgotten.json'), 'joins', REMOVED).heard
  const forgotten = () => marks().filter(id => id !== WITH_TEAMMATES)
  const isNew = () => {
    try {
      return !marks().includes(WITH_TEAMMATES)
    } catch {
      return false
    }
  }
  const ofTeammates = (name, key, way) => (isNew() ? [] : readList(path(name), key, way))
  const invitations = () => ofTeammates('invites.json', 'invitations').filter(isInvitation)
  const limits = () => {
    const all = ofTeammates('limits.json', 'limits', LIMITS)
    if (!all.every(isLimited)) throw new Error(`${path('limits.json')} holds a limit that can’t be read. ${LIMITS}`)
    return all
  }
  const saveLimits = all => write('limits.json', { limits: all })
  const withoutLimits = ids => {
    const all = limits()
    const kept = all.filter(({ guest }) => !ids.includes(guest))
    if (kept.length < all.length) saveLimits(kept)
  }
  const locked = (act, options) => {
    home.ensure()
    return withLists(folder, act, options)
  }
  const amongTeammates = (act, options) => locked(() => {
    begin()
    return act()
  }, options)
  function begin() {
    if (!isNew()) return
    const done = []
    try {
      for (const [name, aside] of Object.entries(KEPT_ASIDE)) if (existsSync(path(name))) {
        moveAside(name, aside)
        done.push(`${name} was moved to ${aside}`)
      }
      if (existsSync(path('invites.json'))) {
        rmSync(path('invites.json'))
        done.push('invites.json was deleted')
      }
      write('forgotten.json', { joins: [...forgotten().slice(-MOST_MARKS), WITH_TEAMMATES] })
    } finally {
      if (done.length) log(`hub: this hub starts without the teammates and codes of the hub that was here before: ${done.join(', ')}.`)
    }
  }
  function moveAside(name, aside) {
    try {
      renameSync(path(name), path(aside))
    } catch (error) {
      throw new Error(`Nothing was saved, because ${path(name)} is from a hub that was here before and couldn’t be moved to ${aside} (${error.code}). Move it away, then try again.`, { cause: error })
    }
  }
  const guests = () => ofTeammates('guests.json', 'guests').filter(isGuest)
  const changeGuests = (next, options) => amongTeammates(() => write('guests.json', { guests: next(guests()) }), options)
  const listed = () => {
    try {
      return new Set([['joined.json', 'callers'], ['guests.json', 'guests'], ['invites.json', 'invitations']].flatMap(([name, key]) => readList(path(name), key)).flatMap(one => [one?.id, one?.invite]))
    } catch {
      return null
    }
  }
  function endingWith(ids) {
    let entries
    try {
      entries = guests()
    } catch {
      return ids
    }
    const ending = new Set(ids)
    const devices = new Set()
    const users = new Set()
    const before = new Set()
    for (const one of entries) {
      if (!ending.has(one.id)) continue
      devices.add(one.device.id)
      if (!one.device.tag) users.add(one.device.user)
      for (const id of one.before ?? []) before.add(id)
    }
    for (const one of entries) {
      if (!one.left || byCommand(one)) continue
      if (devices.has(one.device.id) || (!one.device.tag && users.has(one.device.user)) || before.has(one.id)) ending.add(one.id)
    }
    return [...ending]
  }
  function saveMarks(ids) {
    const [marks, kept] = [[...new Set([...forgotten().filter(id => !ids.includes(id)), ...ids])], listed()]
    const joins = kept ? [...marks.filter(id => !kept.has(id)).slice(-MOST_MARKS), ...marks.filter(id => kept.has(id))] : marks
    const heard = heardAt()
    write('forgotten.json', { joins: [...joins, WITH_TEAMMATES], ...(isMoment(heard) && { heard }) })
    try { withoutLimits(ids) } catch {}
  }
  const mark = (ids, options) => amongTeammates(() => saveMarks(endingWith(ids)), options)
  const callers = () => readList(path('callers.json'), 'callers')
  const saveCallers = callers => write('callers.json', { callers })
  const changeCallers = next => locked(() => saveCallers(next(callers())))
  const changeLimit = (guest, next, options) => amongTeammates(() => {
    const all = limits()
    const old = all.find(one => one.guest === guest)
    const now = { guest, change: old?.change ?? null, ...next(old), ...(old?.before && { before: old.before }) }
    saveLimits([...all.filter(one => one !== old), ...(now.limit || now.change || now.before ? [now] : [])])
  }, options)
  return {
    folder,
    settings() {
      const saved = read(path('hub.json'), null)
      return { on: saved?.on === true, port: Number.isInteger(saved?.port) && saved.port > 0 && saved.port < 65536 ? saved.port : null, owner: isText(saved?.owner) ? saved.owner : null, turn: Number.isInteger(saved?.turn) && saved.turn > 0 ? saved.turn : 0 }
    },
    saveSettings: ({ on, port, owner = null, turn = 0 }) => write('hub.json', { on, port, ...(owner && { owner }), ...(turn && { turn }) }),
    accounts: () => readList(path('accounts.json'), 'accounts'),
    saveAccounts: accounts => write('accounts.json', { accounts }),
    callers,
    changeCallers,
    saveCallers: callers => changeCallers(() => callers),
    end: ({ marks, allowed }) => locked(() => {
      if (marks.length) {
        begin()
        saveMarks(endingWith(marks))
      }
      if (allowed.length) saveCallers(callers().filter(({ id }) => !allowed.includes(id)))
    }),
    joined: () => readList(path('joined.json'), 'callers'),
    saveJoined: callers => write('joined.json', { callers }),
    guests,
    changeGuests,
    saveGuests: guests => changeGuests(() => guests),
    invitations,
    saveInvitations: invitations => amongTeammates(() => write('invites.json', { invitations })),
    addInvitation: one => amongTeammates(() => write('invites.json', { invitations: [...invitations().filter(({ until }) => Date.parse(until) > Date.now()), one] })),
    forgotten,
    limits,
    changeLimit,
    saveLimit: (guest, limit, change) => changeLimit(guest, () => ({ limit, ...(change !== undefined && { change }) })),
    copyLimit: (from, to, options) => amongTeammates(() => {
      const all = limits()
      const old = all.find(({ guest }) => guest === from)
      if (old) saveLimits([...all, { ...old, guest: to, before: [from, ...old.before ?? []].slice(0, MOST_BEFORE) }])
    }, options),
    dropLimits: (ids, options) => amongTeammates(() => withoutLimits(ids), options),
    mark,
    heard() {
      learnBoot()
      try {
        return isHeard(heardAt())
      } catch {
        return false
      }
    },
    saveHeard: (heard, options) => locked(() => {
      const joins = marks()
      if (joins.includes(WITH_TEAMMATES)) write('forgotten.json', { joins, heard })
    }, options),
    cancel(ids, options) {
      if (!ids.length) return
      amongTeammates(() => {
        saveMarks(ids)
        write('invites.json', { invitations: invitations().filter(({ id }) => !ids.includes(id)) })
      }, options)
    },
    lists(log) {
      const allowed = lastGood(path('callers.json'), 'callers', isCaller, log)
      const joined = lastGood(path('joined.json'), 'callers', isCaller, log)
      const marks = lastGood(path('forgotten.json'), 'joins', isText, log, ', and no teammate can use the hub until it can')
      const forgotten = () => marks().filter(id => id !== WITH_TEAMMATES)
      const listed = lastGood(path('guests.json'), 'guests', isGuest, log)
      const guests = () => (marks().includes(WITH_TEAMMATES) ? stillHere(listed(), forgotten()) : [])
      return {
        accounts: lastGood(path('accounts.json'), 'accounts', isAccount, log),
        callers: () => [
          ...allowed(),
          ...joined().filter(({ id }) => !forgotten().includes(id)),
          ...(marks.isSound() ? guests() : []).map(guest => ({ ...guest, guest: true })),
        ],
        allowed,
        joined,
        forgotten,
        limits: lastGood(path('limits.json'), 'limits', allOf(isLimited), log, ', and no teammate gets an answer until it can'),
        guests: () => listed.isSound() && marks.isSound() ? guests() : null,
        shared: () => marks.isSound() && marks().includes(WITH_TEAMMATES),
        heardAt: () => marks.beside().heard,
        heard: () => isHeard(marks.beside().heard),
        unsure: () => !listed.isSound() || !marks.isSound(),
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
    asked() {
      const left = running('asked.json')
      return isText(left?.request) && isText(left.action) && Number.isFinite(left.at) ? left : null
    },
    saveAsked: ({ request, action, at, hub }) => write('asked.json', { request, action, at, hub: hub && { pid: hub.pid, started: hub.started, start: hub.start } }),
    clearAsked: () => rmSync(path('asked.json'), { force: true }),
    waiting: () => markIn('wait.json'),
    saveWait: mark => write('wait.json', { mark }),
    clearWait: () => rmSync(path('wait.json'), { force: true }),
    confirmed: () => markIn('heard.json'),
    confirm: mark => write('heard.json', { mark }),
    seen,
    keepSeen({ callers, everyMs = SEEN_MS, log }) {
      const changed = new Map()
      let timer = null
      let wrote = -Infinity
      function save() {
        clearTimeout(timer)
        timer = null
        if (!changed.size) return
        wrote = performance.now()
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
        timer ??= setTimeout(save, Math.max(0, Math.ceil(wrote + everyMs - performance.now()))).unref()
      }
      const at = () => new Date().toISOString()
      return { used: id => note(id, { at: at() }), refused: (id, reason) => note(id, { refused: { reason, at: at() } }), save }
    },
  }
}
