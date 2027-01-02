import type { QueuedCause } from '../../../../shared/index.ts'
import type { RunId } from '../../platform/index.ts'
import type { RunState } from '../runs/index.ts'
import { mainStopped } from './mainStop.ts'
import { LONG_WAIT_MS } from './longWait.ts'

export type What = 'done' | 'failed' | 'stopped' | 'lost' | 'asks' | 'cant_start' | 'full'
export type StoppedBy = 'main_agent' | 'person' | 'with_main'
export type Told = { what: What; counts: 'yes' | 'unread' | 'no' }
export type SubRun = {
  run: RunId
  session: string
  state: RunState
  isNewest: boolean
  isAsked: boolean
  wentOn?: boolean
  each: boolean
  cause: QueuedCause | null
  createdAt: Date
  lostAt: Date | null
  losses: number
  waitsSince: Date | null
  mainStop?: RunId | null
  stoppedBy: StoppedBy | null
  question: 'main' | 'person' | null
  askedPerson: boolean
  tellsQuestion?: boolean
  endedAt: Date | null
  isReported: boolean
  isHeld: boolean
  told: readonly Told[]
  dueAt?: Date | null
}
export type MainRun = { isOpen: boolean; state: RunState; goesOn: boolean; stopAsked: boolean; isWake: boolean; limitedWakes: readonly Date[]; withdrawnAt: Date | null; waits: boolean; isAtLimit: boolean; until: Date | null; endedAt: Date | null; isReported: boolean; isWaitTold: boolean }
export type Ready = { run: RunId; session: string; what: What; isNew: boolean }
export type GoesOn = 'when_done' | 'after_your_answer' | 'at_limit_end' | 'with_your_message'
export type Decision = { working: string[]; start: boolean; withdraw: boolean; ready: Ready[]; report: boolean; tellWait: boolean; askPerson: RunId[]; lookAt: Date | null; goesOn: GoesOn | null; until: Date | null; canWake: boolean; open: 'goes_on' | 'ready' | null }

export const CANT_START_MS = 105_000
export const FULL_MS = 10 * 60_000
export const LOST_MS = 60_000
export const LIMITED_WAKES = 3
export const LOST_WAKES = 2
export const LIMIT_WAIT_MS = 5 * 60_000
export const PERSON_FIRST_MS = 30_000

const EARLY: ReadonlySet<What> = new Set(['failed', 'asks', 'lost', 'cant_start', 'full'])
const OVER: ReadonlySet<What> = new Set(['done', 'failed', 'stopped', 'lost', 'cant_start'])

const after = (at: Date, ms: number): Date => new Date(at.getTime() + ms)
const isFree = (cause: QueuedCause | null): boolean => cause === null || cause === 'computer_full'
const dueOf = ({ state, cause, createdAt, lostAt, waitsSince, dueAt }: SubRun): Date | null =>
  dueAt !== undefined ? dueAt : state === 'queued' ? isFree(cause) ? after(createdAt, FULL_MS) : after(waitsSince ?? createdAt, CANT_START_MS) : state === 'lost' ? after(lostAt ?? createdAt, LOST_MS) : null

const momentOf = (sub: SubRun): number => (sub.endedAt ?? dueOf(sub) ?? sub.createdAt).getTime()

export function whatOf(sub: SubRun, now: Date): What | null {
  const { state, isNewest, isAsked, cause } = sub
  if (sub.wentOn) return null
  if (state === 'done' || state === 'failed') return isNewest || isAsked ? state : null
  if (!isNewest) return null
  if (state === 'stopped') return 'stopped'
  if (state === 'waiting_input') return 'asks'
  const due = dueOf(sub)
  if (!due || due > now) return null
  return state === 'lost' ? 'lost' : isFree(cause) ? 'full' : 'cant_start'
}

export function decide(main: MainRun, subs: readonly SubRun[], now: Date): Decision {
  const seen = subs.map(sub => ({ sub, what: whatOf(sub, now) }))
  const ready = seen.flatMap(({ sub, what }) => {
    const told = sub.told.filter(one => one.what === what).map(one => one.counts)
    if (!what || told.includes('yes') || (what === 'stopped' && sub.stoppedBy === 'main_agent')) return []
    return [{ sub, item: { run: sub.run, session: sub.session, what, isNew: !told.includes('unread') } }]
  })
  const goingOn = seen.some(({ sub, what }) => sub.isAsked && sub.isNewest && (!what || !OVER.has(what)))
  const isWorth = ready.some(({ sub, item }) => sub.isHeld || (sub.isAsked && item.isNew && !mainStopped(sub) && (item.what !== 'lost' || sub.losses < LOST_WAKES)
    && (item.what === 'asks' ? sub.question === 'main' || !!sub.tellsQuestion : !goingOn || sub.each || EARLY.has(item.what))))
  const open = seen.filter(({ sub, what }) => what === 'asks' && !sub.askedPerson)
  const forPerson = (which: (sub: SubRun) => boolean) => open.filter(({ sub }) => sub.question === 'person' || which(sub)).map(({ sub }) => sub.run)
  const wasTold = ({ told }: SubRun) => told.some(({ what, counts }) => what === 'asks' && counts !== 'no')
  const later = seen.flatMap(({ sub, what }) => (sub.isAsked && sub.isNewest && !what ? dueOf(sub) ?? [] : []))
  const isNews = (!main.isReported && (main.state === 'done' || (main.isWake && main.isAtLimit))) || ready.some(({ sub, item }) =>
    sub.isAsked && item.isNew && !sub.isReported && !mainStopped(sub) && sub.endedAt !== null && main.endedAt !== null && sub.endedAt >= main.endedAt)
  const report = isNews && !goingOn && main.state !== 'stopped'
  const result = ({ pausedUntil: paused, ...more }: Partial<Decision> & { pausedUntil?: Date }): Decision => {
    const lookAt = [...later, ...(more.goesOn === 'at_limit_end' && more.until ? [more.until] : []), ...(paused ? [paused] : [])].toSorted((a, b) => a.getTime() - b.getTime())[0] ?? null
    return { working: seen.flatMap(({ sub, what }) => (sub.isAsked && sub.isNewest && !what ? [sub.session] : [])), start: false, withdraw: false, ready: ready.map(({ item }) => item), report: false, tellWait: false, askPerson: [], goesOn: null, until: null, canWake: true, open: goingOn ? 'goes_on' : isWorth ? 'ready' : null, ...more, lookAt }
  }
  const byPerson = ready.length ? 'with_your_message' as const : null

  if (!main.isOpen) return result({ canWake: false, report, askPerson: forPerson(() => true), goesOn: goingOn ? 'with_your_message' : byPerson })
  if (main.goesOn) {
    const isAgain = main.isWake && main.waits && isWorth
    return result({ start: isAgain, withdraw: isAgain, askPerson: forPerson(() => main.waits), goesOn: goingOn ? 'when_done' : null })
  }
  if (main.state === 'waiting_input') return result({ askPerson: forPerson(() => false), goesOn: ready.length || goingOn ? 'after_your_answer' : null })
  const pausedUntil = main.withdrawnAt && after(main.withdrawnAt, PERSON_FIRST_MS)
  if (pausedUntil && pausedUntil > now && isWorth) return result({ goesOn: 'when_done', pausedUntil })
  const newest = Math.max(0, ...ready.map(({ sub }) => momentOf(sub)))
  const failed = main.limitedWakes.filter(at => at.getTime() >= newest).length
  const isLimited = main.isAtLimit || main.until !== null
  const until = main.until && main.isAtLimit && main.endedAt ? new Date(Math.max(main.until.getTime(), main.endedAt.getTime() + LIMIT_WAIT_MS * 2 ** failed)) : main.until
  const isStuck = main.stopAsked || failed >= LIMITED_WAKES || main.state === 'stopped' || main.state === 'lost' || (main.state === 'failed' && main.isWake && !isLimited) || (isLimited && !until)
  if (isStuck) return result({ canWake: false, report, askPerson: forPerson(() => true), goesOn: goingOn ? 'with_your_message' : byPerson })
  if (until && until > now) return result({ report: report && !isWorth, tellWait: isWorth && !main.isWaitTold && until.getTime() - now.getTime() > LONG_WAIT_MS, askPerson: forPerson(() => true), goesOn: isWorth || goingOn ? 'at_limit_end' : byPerson, until })
  if (isWorth) return result({ start: true, report, askPerson: forPerson(wasTold) })
  return result({ report, askPerson: forPerson(wasTold), goesOn: goingOn ? 'when_done' : byPerson })
}
