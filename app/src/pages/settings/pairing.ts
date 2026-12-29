import type { Computer } from '../../../../shared/index.ts'
import type { ApiError } from '../../lib/remote/index.ts'
import { isWindows } from './computerFacts.ts'

type PairingCode = { expiresAt: string; commands: Record<string, string> }

export type Pairing = PairingCode & { until: number }

const CODE_LIFE = 600_000

export function watchPairing(
  page: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> & { defaultView?: EventTarget | null },
  request: () => Promise<unknown>,
  setPairing: (pairing: Pairing | null) => void,
  setError: (error: ApiError | null) => void,
) {
  let live = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let gone: ReturnType<typeof setTimeout> | undefined
  let due = true
  const ask = () => {
    if (!live || !due || page.visibilityState !== 'visible') return
    due = false
    setError(null)
    void request().then(got, (failure: ApiError) => {
      if (!live) return
      due = true
      setError(failure)
    })
  }
  const got = (fields: unknown) => {
    if (!live) return
    const next: PairingCode = fields as PairingCode
    const now = Date.now()
    const left = Date.parse(next.expiresAt) - now
    const life = left > 0 && left <= CODE_LIFE ? left : CODE_LIFE
    setPairing({ ...next, until: now + CODE_LIFE })
    timer = setTimeout(() => { due = true; ask() }, life)
    clearTimeout(gone)
    gone = setTimeout(() => setPairing(null), CODE_LIFE)
  }
  ask()
  page.addEventListener('visibilitychange', ask)
  page.defaultView?.addEventListener('online', ask)
  page.defaultView?.addEventListener('pageshow', ask)
  return () => {
    live = false
    clearTimeout(timer)
    clearTimeout(gone)
    page.removeEventListener('visibilitychange', ask)
    page.defaultView?.removeEventListener('online', ask)
    page.defaultView?.removeEventListener('pageshow', ask)
  }
}

type Paired = Pick<Computer, 'id' | 'os' | 'lastSeenAt'>

const JOIN_MS = 60_000

export type Arrivals = ReadonlyMap<string, number>

export const alreadyThere = (listed: readonly Pick<Computer, 'id'>[]): Arrivals => new Map(listed.map(({ id }) => [id, -Infinity]))

export function noticeNew(known: Arrivals, listed: readonly Pick<Computer, 'id'>[], now: number): Arrivals {
  const fresh = listed.filter(({ id }) => !known.has(id))
  return fresh.length ? new Map([...known, ...fresh.map(({ id }) => [id, now] as const)]) : known
}

export const joinEnds = (arrivals: Arrivals): string[] => [...arrivals.values()].filter(Number.isFinite).map(at => new Date(at + JOIN_MS).toISOString())

export function firstComputers<C extends Paired>(paired: readonly C[], arrivals: Arrivals, now: number): { ready: C | undefined; joining: C | undefined; windows: C | undefined; waiting: C[] } {
  const seen = paired.filter(one => one.lastSeenAt)
  const starting = paired.filter(one => !one.lastSeenAt && now - (arrivals.get(one.id) ?? -Infinity) < JOIN_MS)
  return {
    ready: seen.find(one => !isWindows(one)),
    joining: starting.findLast(one => !isWindows(one)),
    windows: seen.find(isWindows) ?? starting.findLast(isWindows),
    waiting: paired.filter(one => !one.lastSeenAt && !starting.includes(one)),
  }
}
