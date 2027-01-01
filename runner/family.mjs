import { execFile, spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { takeReceipt } from './inside.mjs'
import { strangers } from './strangers.mjs'

const LINUX = process.platform === 'linux'
const MARK = 'LEGAN_KEPT'
const HELPER_MS = 1000
const CLEAN_LISTS = 3
const ENV = { PATH: '/bin:/usr/bin', TZ: 'UTC', LC_ALL: 'C' }
const LONGEST_MS = 5000
const LISTS_MS = 13000
export const ENDING_MS = 15000

const read = path => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

const boot = LINUX ? read('/proc/sys/kernel/random/boot_id').trim() : null

function linuxProcess(pid) {
  const stat = read(`/proc/${pid}/stat`)
  const [state, parent, group, session, ...rest] = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  const ticks = rest[15]
  return ticks ? { pid, parent: Number(parent), group: Number(group), session: Number(session), dead: state === 'X' || (state === 'Z' && !(rest[13] > 1)), start: `${boot} ${ticks}`, at: Number(ticks) } : null
}

function listed(line) {
  const [, pid, parent, group, user, state, start, said] = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(\S+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)(.*)$/) ?? []
  return pid ? { pid: Number(pid), parent: Number(parent), group: Number(group), user: Number(user), session: null, dead: state.startsWith('Z'), start, at: Date.parse(`${start} UTC`), said } : null
}

const WHOLE = /^\s*\d+\s+\d+\s+\d+\s+-?\d+\s+[A-Z]\S*(?:\s|$)/

function everyLine(said) {
  const lines = said.split('\n').map(line => ({ line, one: listed(line) }))
  if (lines.some(({ line, one }) => !one && WHOLE.test(line))) throw new Error('A line of the list could not be read.')
  const all = lines.map(({ one }) => one).filter(Boolean)
  if (!all.length) throw new Error('The list names no program.')
  if (new Set(all.map(one => one.pid)).size < all.length) throw new Error('The list names a number twice.')
  return all
}

const sleep = ms => new Promise(ok => setTimeout(ok, ms))

async function everyProcess(marks = false, timeout = LONGEST_MS) {
  if (LINUX) return readdirSync('/proc').filter(name => /^\d+$/.test(name)).map(name => linuxProcess(Number(name))).filter(Boolean)
  let asked = null
  const said = await new Promise((ok, no) => {
    asked = execFile('/bin/ps', ['-A', ...(marks ? ['-Eww'] : []), '-o', `pid=,ppid=,pgid=,uid=,stat=,lstart=${marks ? ',command=' : ''}`], { env: ENV, timeout, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => error ? no(error) : ok(stdout))
  })
  return everyLine(said).filter(one => one.pid !== asked.pid)
}

const carries = (one, mark) => (LINUX ? `\0${read(`/proc/${one.pid}/environ`)}`.includes(`\0${MARK}=${mark}\0`) : ` ${one.said ?? ''} `.includes(` ${MARK}=${mark} `))

export const marked = async mark => (await everyProcess(true).catch(() => null))?.some(one => !one.dead && carries(one, mark)) ?? true

export const markOf = mark => ({ [MARK]: mark })

export function startOf(pid) {
  if (LINUX) return linuxProcess(pid)?.start ?? null
  if (process.platform !== 'darwin') return null
  return spawnSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 10000, env: ENV }).stdout?.trim() || null
}

export function startOfLiving(pid) {
  if (!LINUX) return startOf(pid) ?? undefined
  const one = linuxProcess(pid)
  return one && !one.dead ? one.start : null
}

export function bootOf() {
  if (LINUX) return boot || null
  return spawnSync('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], { encoding: 'utf8', timeout: 2000, env: ENV }).stdout?.trim() || null
}

function childrenOf(pid) {
  try {
    return readdirSync(`/proc/${pid}/task`).flatMap(thread => read(`/proc/${pid}/task/${thread}/children`).split(' ').filter(Boolean).map(Number))
  } catch {
    return []
  }
}

const walks = LINUX && (() => { try { readFileSync('/proc/thread-self/children'); return true } catch { return false } })()

const startedAt = start => LINUX ? Number(start.split(' ')[1]) : Date.parse(`${start} UTC`)

const leaderOf = number => linuxProcess(number)?.start ?? null

export function family(root, mark, first = null) {
  const known = new Map()
  const leaders = new Map()
  const since = first ? startedAt(first.started) : !root ? 0 : LINUX ? linuxProcess(root)?.at ?? 0 : Math.floor(Date.now() / 1000) * 1000
  let looking = null
  let helper = null
  let others = null

  function note(one, startOfLeader) {
    known.set(one.pid, one.start)
    for (const number of [one.group, one.session]) if (number && number !== root && !leaders.has(number)) leaders.set(number, startOfLeader(number))
  }

  if (first) {
    known.set(first.pid, first.started)
    leaders.set(first.pid, first.started)
  }

  function walk() {
    const seen = new Set()
    for (const queue = [root, ...known.keys()]; queue.length;) {
      const parent = queue.pop()
      if (seen.has(parent)) continue
      seen.add(parent)
      if (parent !== root) {
        const here = linuxProcess(parent)
        if (here?.start !== known.get(parent)) {
          known.delete(parent)
          continue
        }
        note(here, leaderOf)
      }
      for (const pid of childrenOf(parent)) {
        const child = linuxProcess(pid)
        if (!child) continue
        note(child, leaderOf)
        queue.push(pid)
      }
    }
  }

  function mine(all) {
    const at = new Map(all.map(one => [one.pid, one]))
    for (const [number, start] of leaders) if (at.has(number) && at.get(number).start !== start) leaders.delete(number)
    const found = new Set()
    const leads = number => leaders.has(number) && (!!root || at.get(number)?.start === leaders.get(number))
    const marked = new Set(mark ? all.filter(one => one.at >= since && carries(one, mark)) : [])
    const belongs = one => known.get(one.pid) === one.start || found.has(one.parent) || one.parent === root || marked.has(one)
      || (one.at >= since && (leads(one.group) || leads(one.session)))
    for (let before = -1; before !== found.size;) {
      before = found.size
      for (const one of all) {
        if (one.pid === root || one.pid === process.pid || one.pid === helper?.pid || found.has(one.pid) || !belongs(one)) continue
        found.add(one.pid)
        note(one, number => at.get(number)?.start ?? null)
      }
    }
    return [...found].map(pid => at.get(pid)).filter(one => !one.dead)
  }

  async function find(all, rest) {
    await helper?.ready(rest())
    if (helper) others ??= strangers(helper)
    const left = mine(all)
    if (!helper) return left
    const ours = new Set(left.map(one => one.pid)).add(root).add(process.pid).add(helper.pid)
    const asked = all.filter(one => !one.dead && !ours.has(one.pid))
    const reached = await helper.reaches(asked.map(one => one.pid), rest())
    const inside = asked.filter(one => reached.has(one.pid)).map(one => ({ ...one, inside: true }))
    for (const { pid } of inside) ours.add(pid)
    if (helper.sure) others.heard({ all, ours, unreached: asked.filter(one => !reached.has(one.pid)), isGone })
    return [...left, ...inside]
  }

  function settle(full) {
    return others?.settle(full) ?? true
  }

  async function signal(list, name, ms) {
    for (const { pid, inside } of list) if (!inside) signalTo(pid, name)
    await helper?.signal(list.filter(one => one.inside).map(one => one.pid), name, ms)
  }

  async function unsure() {
    if (!helper) return 0
    const gone = await helper.over(HELPER_MS)
    if (!gone && helper.pid) signalTo(helper.pid, 'SIGKILL')
    return gone && helper.sure ? 0 : 1
  }

  return {
    helpedBy(one) { helper = one },
    look() {
      looking = (async () => { if (walks) walk(); else mine(await everyProcess()) })().catch(() => {})
      return looking
    },
    async end() {
      const held = new Set()
      const began = performance.now()
      const rest = () => Math.max(1, Math.floor(began + LISTS_MS - performance.now()))
      const list = marks => everyProcess(marks, Math.min(LONGEST_MS, rest())).catch(() => null)
      const named = one => `${one.pid} ${one.start}`
      await looking
      let clean = 0
      let everOpen = false
      for (let left = []; ;) {
        const full = await list(true)
        const all = full ?? await list(false)
        const settled = settle(full)
        everOpen ||= !settled
        if (all) left = await find(all, rest)
        clean = full && !left.length ? (settled ? clean : 0) + 1 : 0
        if (clean && (!helper?.sure || (clean >= CLEAN_LISTS && !others.waiting))) return unsure()
        const fresh = left.filter(one => !held.has(named(one)))
        if (performance.now() > began + LONGEST_MS) {
          await signal(left, 'SIGKILL', rest())
          const ended = new Set(left.map(named))
          const more = []
          let looked = !everOpen
          let again = true
          while (again) {
            const after = await list(true)
            const settled = settle(after)
            const last = after ? await find(after, rest) : []
            const news = last.filter(one => !ended.has(named(one)))
            await signal(news, 'SIGKILL', rest())
            more.push(...news)
            clean = last.length ? 0 : clean + 1
            looked = helper ? looked && after && settled && !news.length : after || (full && !fresh.length)
            again = looked && helper?.sure && (clean < CLEAN_LISTS || others.waiting)
            if (last.length) await sleep(10)
          }
          return Math.max(...await Promise.all([stillThere([...left, ...more]), unsure()]), more.length, looked ? 0 : 1)
        }
        if (!all || !left.length) {
          if (!all || !helper) await sleep(50)
          continue
        }
        for (const one of fresh) held.add(named(one))
        await signal(fresh, 'SIGSTOP', rest())
        if (fresh.length) continue
        await signal(left, 'SIGKILL', rest())
        left = []
        await sleep(10)
      }
    },
  }
}

async function stillThere(list) {
  const there = ({ pid }) => !isGone(pid)
  for (const last = performance.now() + 1000; performance.now() < last && list.some(there);) await sleep(20)
  return list.filter(there).length
}

const isGone = pid => { try { return !process.kill(pid, 0) } catch (error) { return error.code === 'ESRCH' } }

const running = one => !!one?.pid && startOf(one.pid) === one.started

export const signalTo = (pid, name) => { try { process.kill(pid, name) } catch {} }

export async function endLeft({ pid, started, boot: since, child, mark, helped, receipt, left: told }, graceMs) {
  if (process.platform === 'win32') return 0
  const now = bootOf()
  const same = !!now && (LINUX ? started?.startsWith(`${now} `) : since === now)
  if (same && running({ pid, started })) {
    signalTo(pid, 'SIGTERM')
    for (const last = performance.now() + graceMs + ENDING_MS; performance.now() < last && running({ pid, started });) await sleep(50)
    if (running({ pid, started })) signalTo(pid, 'SIGKILL')
  }
  const first = same && child?.started ? child : null
  const left = first || mark ? await family(null, mark, first).end() : 0
  if (!helped || (since && now && since !== now)) return left
  return Math.max(left, told ?? takeReceipt(receipt, mark) ?? 1)
}
