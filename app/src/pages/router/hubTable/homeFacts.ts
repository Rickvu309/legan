import type { AgentAccount, AgentRun, AgentSession, Computer, HeldWindow, PlansLeft } from '../../../../../shared/index.ts'
import { sourcesOf, type Source } from '../../../lib/accounts/accountStates.ts'
import type { Account } from '../../../lib/accounts/accounts.ts'
import { isWindows } from '../../../lib/agent/computer.ts'
import { capital } from '../../../lib/hubs/hubs.ts'
import { isWholePlan } from '../../../lib/planWindows/planWindows.ts'
import { whenText } from '../../../lib/when.ts'
import { waitingWords } from '../happened.ts'
import { hasPlan, subscriptionName } from '../hubHeld.ts'
import { thisWeek, tokenTable, type Week } from '../hubTokens.ts'
import { jobPath, jobTitle } from '../jobs.ts'
import { accountTile, and, isOver, shapeOf, type AccountTile, type Says } from './tableFacts.ts'
import type { Shape } from './tableLayout.ts'
import { KINDS, jobsText, minutesText, type HubJob } from './workNow.ts'

export type HomeComputer = { id: string; name: string; shape: Shape; lit: boolean; does: Says | null }

export type HomeJobs = { now: HubJob[]; waiting: HubJob[]; latest: HubJob[] }

export type DayBar = { day: string; name: string; tokens: number }

export type HomeWeek = { bars: DayBar[]; today: string; most: number; tokens: number; notCounted: number }

type Run = Pick<AgentRun, 'id' | 'session' | 'state' | 'agent' | 'machine' | 'requestedMachine' | 'choice' | 'work' | 'queuedReason' | 'claimedAt' | 'createdAt' | 'endedAt' | 'reason'>

const LATEST = 4
const DAY = 24 * 60 * 60_000
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const ENDED: Partial<Record<AgentRun['state'], string>> = { done: 'done', failed: 'failed', stopped: 'stopped', lost: 'lost contact' }

const isNow = ({ state }: Run): boolean => state === 'running' || state === 'stopping'

const placeText = (names: readonly string[]): string => names.length > 1 ? `On ${names.length} computers` : `On ${and(names)}`

const windowsIn = (left: PlansLeft | null, source: string | null): HeldWindow[] => (left?.plans.find(plan => plan.source === source)?.windows ?? [])
  .map(({ window, used, resetsAt, reportedAt }) => ({ name: window, leftPercent: 100 - used, resetsAt, reportedAt, ...(!isWholePlan(window) && { someModels: true as const }) }))

function signInTile(one: Source, left: PlansLeft | null, now: Date): AccountTile {
  const { account } = one.held[0]!
  const isPlan = hasPlan(account)
  const windows = isPlan ? windowsIn(left, one.source) : []
  const isFull = windows.some(window => !window.someModels && window.leftPercent <= 0 && !isOver(window, now))
  const tile = accountTile({
    id: one.source ?? one.key, kind: isPlan ? 'subscription' : 'key', agent: one.agent, name: isPlan ? subscriptionName(one.agent) : one.label, who: one.who, plan: account.plan,
    source: one.source ?? one.key, alsoOn: [], renews: 'sign_in', windows, state: isFull ? 'limit' : 'ready',
  }, null, now, undefined, false)
  if (!one.takesWork) return { ...tile, left: null, rests: false, usable: false, says: { tone: one.tone === 'review' ? 'neutral' : one.tone, text: one.situation === 'ready' ? 'Its computer is paused' : one.state } }
  return left?.plans.length && windows.length ? tile : { ...tile, says: { tone: null, text: placeText(one.held.map(({ computer }) => computer.name)) } }
}

const ownTile = ({ source, agent, name, paid, stops, own, computer, called, hub }: Account): AccountTile => ({
  id: source, name: called === 'hub' ? capital(hub!.label) : own?.name ?? name, kind: called === 'hub' ? 'Teammate’s hub' : paid ? 'API key' : 'Local model', marks: [own?.name ?? name, agent], left: null, rests: false,
  usable: !stops, shared: true, unsure: false, says: stops ? { tone: 'pending', text: stops } : { tone: null, text: computer ? placeText([computer.name]) : 'Ready' },
})

export function homeAccounts({ computers, accounts, list, left, now }: { computers: readonly Computer[]; accounts: readonly AgentAccount[]; list: readonly Account[]; left: PlansLeft | null; now: Date }): AccountTile[] {
  const signIns = sourcesOf(computers, accounts).filter(({ situation }) => situation !== 'unnamed').map(one => signInTile(one, left, now))
  const own = list.filter(({ called, hub }, i) => called === 'address' || (hub?.guest && list.findIndex(one => one.hub?.machine === hub.machine) === i)).map(ownTile)
  const all = [...signIns, ...own]
  return [...all.filter(({ usable }) => usable), ...all.filter(({ usable }) => !usable)]
}

export function homeComputers(computers: readonly Computer[], runs: readonly Run[], accounts: readonly AccountTile[]): HomeComputer[] {
  const shown = computers.map((computer): HomeComputer => {
    const { id, name, status } = computer
    const lit = status === 'online'
    const own = lit ? runs.filter(run => isNow(run) && run.machine === id) : []
    const used = new Set(own.map(({ choice }) => choice?.source))
    const account = used.size === 1 ? accounts.find(one => one.id === [...used][0]) : undefined
    const idle: Says | null = lit && isWindows(computer) ? { tone: 'neutral', text: 'Runs Windows' } : null
    return { id, name, shape: shapeOf(computer, false), lit, does: own.length ? { tone: 'review', text: account ? `Uses ${account.name}` : jobsText(own.length, 'running') } : idle }
  })
  return [...shown.filter(({ lit }) => lit), ...shown.filter(({ lit }) => !lit)]
}

export function homeJobs({ runs, sessions, computers, factory, now }: { runs: readonly Run[]; sessions: readonly Pick<AgentSession, 'id' | 'title'>[]; computers: readonly Pick<Computer, 'id' | 'name'>[]; factory: boolean; now: Date }): HomeJobs {
  const jobOf = (run: Run, says: string, time: string | null, alone = false): HubJob => {
    const session = sessions.find(({ id }) => id === run.session)
    const at = run.machine ?? run.requestedMachine
    const where = computers.find(({ id }) => id === at)?.name
    return { id: run.id, title: jobTitle(run, session?.title), to: jobPath(run, !!session, factory), agent: run.agent, computer: at, account: run.choice?.source ?? null, says: alone ? says : [where, says].filter(Boolean).join(', '), time, forHub: false }
  }
  const kindOf = ({ choice }: Run) => (choice && KINDS[choice.kind]) ?? 'job'
  const here = new Set(computers.map(({ id }) => id))
  const newest = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return {
    now: newest.filter(run => isNow(run) && here.has(run.machine ?? '')).map(run => jobOf(run, run.state === 'stopping' ? `${kindOf(run)}, stopping` : kindOf(run), minutesText(now.getTime() - Date.parse(run.claimedAt ?? run.createdAt)))),
    waiting: newest.filter(({ state }) => state === 'queued').reverse().map(run => run.queuedReason ? jobOf(run, waitingWords(run.queuedReason, run), null, true) : jobOf(run, 'starts soon', null)),
    latest: newest.filter(({ state, endedAt, reason }) => ENDED[state] && endedAt && reason !== 'withdrawn').sort((a, b) => b.endedAt!.localeCompare(a.endedAt!)).slice(0, LATEST)
      .map(run => jobOf(run, ENDED[run.state]!, whenText(run.endedAt, { short: true, now }))),
  }
}

const iso = (at: Date): string => new Date(Date.UTC(at.getFullYear(), at.getMonth(), at.getDate())).toISOString().slice(0, 10)

export function homeWeek(week: Week | null, now: Date): HomeWeek {
  const monday = thisWeek(now)
  const rows = week?.from === monday ? tokenTable(week, 'day') : null
  const bars = DAYS.map((name, i): DayBar => {
    const day = new Date(Date.parse(monday) + i * DAY).toISOString().slice(0, 10)
    return { day, name, tokens: rows?.rows.find(({ id }) => id === day)?.numbers?.total ?? 0 }
  })
  return { bars, today: iso(now), most: Math.max(0, ...bars.map(({ tokens }) => tokens)), tokens: rows?.week.numbers?.total ?? 0, notCounted: rows?.week.notCounted ?? 0 }
}
