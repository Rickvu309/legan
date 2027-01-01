import type { AgentRun, AgentSession, Computer, HeldAccount, Hub, WorkKind } from '../../../../../shared/index.ts'
import { untilText, whenText } from '../../../lib/when.ts'
import { hubSources } from '../../../lib/hubs/hubs.ts'
import { jobPath, jobTitle } from '../jobs.ts'
import { spanText } from './onWeek.ts'
import { QUIET, accountTile, and, idsOf, isOver, isToday, planWindows, type HubTable, type Says } from './tableFacts.ts'

export type HubJob = { id: string; title: string; to: string | null; agent: string; computer: string | null; account: string | null; says: string; time: string | null; forHub: boolean }

export type HubWork = { now: HubJob[]; waiting: HubJob[]; last: HubJob | null }

export type Flow = { computer: string | null; account: string | null }

type Run = Pick<AgentRun, 'id' | 'session' | 'state' | 'agent' | 'machine' | 'requestedMachine' | 'choice' | 'work' | 'queuedCause' | 'queuedReason' | 'claimedAt' | 'createdAt' | 'endedAt'>

export type WorkAsk = {
  hub: Hub
  held: readonly HeldAccount[]
  runs: readonly Run[]
  sessions: readonly Pick<AgentSession, 'id' | 'title'>[]
  computers: readonly Pick<Computer, 'id' | 'name'>[]
  factory: boolean
  now: Date
}

export const KINDS: Record<WorkKind, string> = { chat: 'chat', document: 'document', message: 'message', thread: 'conversation', factory_chat: 'Factory chat', build: 'build', test: 'test', delivery: 'pull request', checks: 'checks' }

const SHORT: Partial<Record<NonNullable<Run['queuedCause']>, string>> = { plan_limit: 'waits for the account’s limit to reset', computer_full: 'waits in line', sign_in: 'waits for an account' }

export const minutesText = (ms: number): string => ms < 60_000 ? 'Just started' : spanText(ms).replace(/ (?:minutes?)$/, ' min')

export function workOn({ hub, held, runs, sessions, computers, factory, now }: WorkAsk): HubWork {
  const through = new Set<string>(hubSources(hub.machine))
  const own = idsOf(hub)
  const signIns = new Map(held.flatMap(({ source, id }) => !own.has(id) && source ? [[source, id] as const] : []))
  const keys = held.filter(account => own.has(account.id) && accountTile(account, null, now, undefined, true).usable)
  const keyFor = (agent: string): string | null => {
    const [first, second] = keys.filter(key => key.agent === agent)
    return first && !second ? first.id : null
  }
  const mine = runs.filter(({ choice, machine, requestedMachine }) => {
    const source = choice?.source
    return !!source && (through.has(source) || (signIns.has(source) && (machine ?? requestedMachine ?? hub.machine) === hub.machine))
  })
  const jobOf = (run: Run, says: string, time: string | null, { forHub = false, alone = false } = {}): HubJob => {
    const session = sessions.find(({ id }) => id === run.session)
    const at = run.machine ?? run.requestedMachine
    const isKey = through.has(run.choice!.source!)
    const where = at === null ? null : computers.find(({ id }) => id === at)?.name ?? null
    return {
      id: run.id, title: jobTitle(run, session?.title), to: jobPath(run, !!session, factory), agent: run.agent, computer: at === hub.machine ? null : at,
      account: isKey ? keyFor(run.agent) : signIns.get(run.choice!.source!) ?? null, says: alone ? says : [where, says].filter(Boolean).join(', '), time, forHub,
    }
  }
  const waitingJob = (run: Run): HubJob => {
    const { queuedCause: cause, queuedReason: reason } = run
    const own = !through.has(run.choice!.source!) && (run.machine ?? run.requestedMachine ?? hub.machine) === hub.machine
    if (cause === 'hub_off' || (own && (cause === 'chosen_offline' || cause === 'all_offline'))) return jobOf(run, 'starts when the hub is back', null, { forHub: true })
    return reason ? jobOf(run, reason, null, { alone: true }) : jobOf(run, (cause && SHORT[cause]) ?? 'waits', null)
  }
  const newest = (a: string, b: string) => b.localeCompare(a)
  const kindOf = ({ choice }: Run) => KINDS[choice!.kind] ?? 'job'
  const [last] = mine.filter(({ state, endedAt }) => state === 'done' && endedAt).sort((a, b) => newest(a.endedAt!, b.endedAt!))
  return {
    now: mine.filter(({ state }) => state === 'running' || state === 'stopping').sort((a, b) => newest(a.createdAt, b.createdAt))
      .map(run => jobOf(run, run.state === 'stopping' ? `${kindOf(run)}, stopping` : kindOf(run), minutesText(now.getTime() - Date.parse(run.claimedAt ?? run.createdAt)))),
    waiting: mine.filter(({ state }) => state === 'queued').sort((a, b) => newest(b.createdAt, a.createdAt)).map(waitingJob),
    last: last ? jobOf(last, 'done', whenText(last.endedAt, { short: true, now })) : null,
  }
}

export const flowsOf = ({ now }: HubWork): Flow[] =>
  now.map(({ computer, account }) => ({ computer, account })).filter((flow, i, all) => all.findIndex(one => one.computer === flow.computer && one.account === flow.account) === i)

export const jobsText = (n: number, doing: 'running' | 'waiting'): string => `${n} ${n === 1 ? 'job' : 'jobs'} ${doing}`

export function withWork(table: HubTable, work: HubWork, off: string | null): HubTable {
  const saysOf = (id: string): Says | null => {
    if (off !== null) {
      const waits = work.waiting.filter(({ computer }) => computer === id).length
      return waits ? { tone: 'pending', text: jobsText(waits, 'waiting') } : { tone: 'neutral', text: 'No jobs' }
    }
    const own = work.now.filter(({ computer }) => computer === id)
    if (!own.length) return null
    const used = new Set(own.map(({ account }) => account))
    const name = used.size === 1 ? table.accounts.find(account => account.id === own[0]!.account)?.name : undefined
    return { tone: 'review', text: name ? `Uses ${name}` : jobsText(own.length, 'running') }
  }
  return {
    ...table,
    ...(off !== null && { says: { tone: 'pending', text: off } }),
    computers: table.computers.map(computer => computer.state === 'joined' && computer.lit ? { ...computer, says: saysOf(computer.id) ?? computer.says } : computer),
  }
}

export const isUsed = (hub: Hub, work: HubWork): boolean => work.now.length + work.waiting.length > 0 || work.last !== null || hub.callers.some(({ lastUsedAt }) => lastUsedAt !== null)

export const isSettingUp = ({ computers, accounts }: HubTable, used: boolean): boolean =>
  !accounts.length || (!used && (!accounts.some(({ usable, unsure }) => usable || unsure) || (!computers.some(({ state }) => state === 'joined' || state === 'cut') && computers.some(({ state }) => !QUIET.has(state)))))

export function setupNow(table: HubTable, used: boolean, { known, failed }: { known: boolean; failed: string | null }): boolean | null {
  if (!table.accounts.length && !known) return failed ? false : null
  return isSettingUp(table, used)
}

function limitName(window: string | undefined): string {
  if (window === 'five_hour') return 'five-hour limit'
  if (window?.startsWith('seven_day')) return 'weekly limit'
  const hours = Number(/^(\d+)_minutes$/.exec(window ?? '')?.[1]) / 60
  if (Number.isInteger(hours) && hours > 0) return hours % 24 ? `${hours}-hour limit` : `${hours / 24}-day limit`
  return 'limit'
}

const againAt = (at: string, now: Date): string => isToday(at, now) ? `at ${whenText(at, { short: true, now })}` : whenText(at, { mid: true, now }).replace(/^(?=[A-Z])/, 'on ')

export type LimitNews = { account: string; name: string; text: string }

export function limitNews({ accounts }: HubTable, held: readonly HeldAccount[], now: Date, nextOf: (source: string | null) => { work: string; name: string; waits: string | null } | null = () => null): LimitNews | null {
  const resting = accounts.filter(({ rests }) => rests)
  const [first] = resting
  if (!first) return null
  const fullOf = (id: string) => planWindows(held.find(account => account.id === id)!).filter(window => window.leftPercent <= 0 && !isOver(window, now)).sort((a, b) => (a.resetsAt ?? '').localeCompare(b.resetsAt ?? ''))
  const ends = resting.map(({ id }) => fullOf(id).at(-1)?.resetsAt ?? null).filter(at => at !== null).sort()
  const said = resting.length > 1 ? `${and(resting.map(({ name }) => name))} have reached their limits.` : `${and([first.name])}’s ${limitName(fullOf(first.id).at(-1)?.name)} is used up.`
  const next = resting.length === 1 ? nextOf(held.find(({ id }) => id === first.id)!.source) : null
  if (next) return { account: first.id, name: first.name, text: `${said} N${next.work.slice(1)} goes to ${next.name}${ends.length ? ` until ${untilText(ends[0]!, now)}` : ''}.${next.waits ? ` ${next.waits}` : ''}` }
  const again = !ends.length ? '' : resting.length > 1 ? ` The first can work again ${againAt(ends[0]!, now)}.` : ` It can work again ${againAt(ends[0]!, now)}.`
  const none = accounts.some(({ usable, rests }) => usable && !rests) ? '' : `${again ? ' Until then no' : ' No'} account on this hub can do Legan’s work.`
  return { account: first.id, name: first.name, text: `${said}${again}${none}` }
}
