import type { Computer, TailscaleOnComputer, TailscaleSignIn } from '../../../../shared/index.ts'
import { isWindows } from '../../lib/agent/computer.ts'
import { blocksJoining, isAsked, waitsForMac } from './tailscaleSignIn.ts'

export const GOING_MS = 1000
export const SOON_MS = 10_000
export const LATER_MS = 5 * 60_000
export const GIVE_UP_MS = 30_000

export type Followed = Pick<Computer, 'id' | 'name' | 'os' | 'status' | 'runnerVersion'>
type State = TailscaleOnComputer | null
export type Told = { state: State; unread: boolean }
export type AllTold = Readonly<Record<string, Told>>

type Page = { computer: Followed; open: Promise<State> | null; turn: number; timer: ReturnType<typeof setInterval> | undefined; every: number | null }

export type TailscaleBook = {
  told: () => AllTold
  listen: (hear: () => void) => () => void
  start: () => () => void
  follow: (computers: readonly Followed[]) => void
  watch: (machine: string) => () => void
  look: () => void
  read: (machine: string) => Promise<State>
  readAnew: (machine: string) => Promise<State>
  signed: (machine: string, signIn: TailscaleSignIn) => void
}

const isSame = (a: Told | undefined, b: Told): boolean => JSON.stringify(a) === JSON.stringify(b)

export function tailscaleBook(ask: (machine: string, signal: AbortSignal) => Promise<State>, isHidden: () => boolean): TailscaleBook {
  const pages = new Map<string, Page>()
  const watched = new Map<string, number>()
  const listeners = new Set<() => void>()
  let runs = false
  let all: AllTold = {}

  const paceOf = ({ computer: { id, name, os, status } }: Page): number | null => {
    if (!runs || status !== 'online') return null
    const [state, open] = [all[id]?.state, watched.has(id)]
    if (open && isAsked(state)) return GOING_MS
    return blocksJoining(state, name) || waitsForMac(state?.tailscale, os) || (open && (!state || state.tailscale === 'unreadable')) ? SOON_MS : LATER_MS
  }
  const pace = (page: Page) => {
    const every = paceOf(page)
    if (every === page.every) return
    clearInterval(page.timer)
    page.every = every
    page.timer = every === null ? undefined : setInterval(() => { if (!isHidden()) void take(page) }, every)
  }
  const tell = (page: Page, told: Told) => {
    if (!isSame(all[page.computer.id], told)) {
      all = { ...all, [page.computer.id]: told }
      for (const hear of listeners) hear()
    }
    pace(page)
  }

  const begin = (page: Page): Promise<State> => {
    const { id } = page.computer
    const turn = ++page.turn
    const stop = new AbortController()
    const answer = new Promise<State>((resolve, reject) => {
      const late = setTimeout(() => {
        stop.abort()
        reject(new Error('no answer'))
      }, GIVE_UP_MS)
      ask(id, stop.signal).then(resolve, reject).finally(() => clearTimeout(late))
    })
    const over = (told: () => Told) => {
      page.open = null
      if (turn === page.turn && pages.get(id) === page) tell(page, told())
    }
    page.open = answer.then(state => {
      over(() => ({ state, unread: false }))
      return state
    }, () => {
      over(() => ({ state: all[id]?.state ?? null, unread: true }))
      return null
    })
    return page.open
  }
  const take = (page: Page): Promise<State> => page.open ?? begin(page)
  const isRead = ({ computer: { id, status } }: Page) => status === 'online' || watched.has(id)
  const leave = (page: Page) => {
    clearInterval(page.timer)
    page.every = null
  }

  const look = () => { if (runs && !isHidden()) for (const page of pages.values()) if (isRead(page)) void take(page) }
  const read = (machine: string) => {
    const page = pages.get(machine)
    return page ? take(page) : Promise.resolve(null)
  }
  const readAnew = async (machine: string) => {
    await pages.get(machine)?.open
    return read(machine)
  }

  return {
    told: () => all,
    listen(hear) {
      listeners.add(hear)
      return () => { listeners.delete(hear) }
    },
    start() {
      runs = true
      for (const page of pages.values()) pace(page)
      look()
      return () => {
        runs = false
        for (const page of pages.values()) leave(page)
      }
    },
    follow(computers) {
      const here = computers.filter(computer => !isWindows(computer))
      for (const [id, page] of pages) if (!here.some(computer => computer.id === id)) {
        leave(page)
        pages.delete(id)
        const { [id]: _gone, ...left } = all
        all = left
      }
      for (const computer of here) {
        const before = pages.get(computer.id)
        const page = before ?? { computer, open: null, turn: 0, timer: undefined, every: null }
        const { status, runnerVersion } = page.computer
        page.computer = computer
        pages.set(computer.id, page)
        if (!runs) continue
        pace(page)
        if ((!before || status !== computer.status || runnerVersion !== computer.runnerVersion) && isRead(page) && !isHidden()) void readAnew(computer.id)
      }
    },
    watch(machine) {
      watched.set(machine, (watched.get(machine) ?? 0) + 1)
      const page = pages.get(machine)
      if (page && runs) {
        pace(page)
        void take(page)
      }
      return () => {
        const left = watched.get(machine)! - 1
        if (left) watched.set(machine, left)
        else watched.delete(machine)
        const now = pages.get(machine)
        if (now) pace(now)
      }
    },
    look, read, readAnew,
    signed(machine, signIn) {
      const [page, told] = [pages.get(machine), all[machine]]
      if (!page || !told?.state) return
      page.turn++
      tell(page, { state: { ...told.state, signIn }, unread: false })
    },
  }
}
