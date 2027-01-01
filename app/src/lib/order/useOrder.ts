import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { AccountOrder, OrderAccount, OrderAccounts } from '../../../../shared/index.ts'
import { api, newRequestId, remote } from '../remote/index.ts'
import { useStore, type AppState } from '../store.ts'
import { useTimePassed } from '../timePassed/useTimePassed.ts'
import { createOrderBook, type OrderNow, type OrderSource, type SaveAnswer, type Saved } from './orderBook.ts'
import { namesOf } from './orderWords.ts'

const RECORD = ['settings', 'computer'] as const
const ASK_AGAIN_MS = 5 * 60_000
const FRESH_MS = 30_000

type Row = { data: Record<string, unknown> | null; rev: number }
type Outcome = { status: 'applied' | 'conflict' | 'refused'; record?: Row | null; message?: string }
type Results = { results: (Outcome | { status: 'duplicate'; first: Outcome })[] }

const savedIn = (row: Row | null | undefined): Saved | null => row ? { order: (row.data?.['order'] ?? {}) as AccountOrder, rev: row.rev } : null

const answerOf = ({ status, record, message }: Outcome): SaveAnswer =>
  status === 'refused' ? { is: 'refused', text: message || null, now: savedIn(record) } : { is: status === 'applied' ? 'saved' : 'changed', now: savedIn(record) }

type Calls = OrderSource & { accounts: () => Promise<OrderAccount[] | null> }

export const orderCalls: Calls = {
  accounts: async () => remote() ? (await api().request<OrderAccounts>('GET', '/runs/order/accounts')).accounts : null,
  read: () => savedIn(remote()?.copy(...RECORD)),
  follow: fn => remote()?.onRecord(...RECORD, fn) ?? (() => {}),
  save: async (order, from) => {
    const [collection, id] = RECORD
    const mutation = { mutationId: newRequestId('order'), op: 'patch', collection, id, data: { order }, from: { order: Object.keys(from).length ? from : null } }
    const { results: [result] } = await api().request<Results>('POST', '/sync/mutations', { json: { mutations: [mutation] } })
    return answerOf(result!.status === 'duplicate' ? result!.first : result!)
  },
}

const makeBook = () => createOrderBook({ read: () => orderCalls.read(), follow: fn => orderCalls.follow(fn), save: (order, from) => orderCalls.save(order, from) })

type Asked = { revision: number; accounts: readonly OrderAccount[] | null; failed: boolean }

function createAccounts() {
  const listeners = new Set<() => void>()
  let now: Asked = { revision: 0, accounts: null, failed: false }
  let last: { about: string; at: number } | null = null
  const ask = (about: string, again = false) => {
    if (!again && last?.about === about && Date.now() - last.at < FRESH_MS) return
    const asked = last = { about, at: Date.now() }
    const set = (next: Asked) => {
      if (last !== asked) return
      now = next
      for (const fn of listeners) fn()
    }
    orderCalls.accounts().then(accounts => set({ revision: now.revision + 1, accounts, failed: false }), () => {
      set({ ...now, failed: true })
      if (last === asked) last = null
    })
  }
  return { ask, now: () => now, subscribe: (fn: () => void) => { listeners.add(fn); return () => void listeners.delete(fn) } }
}

let book = makeBook()
let accounts = createAccounts()

export function startOrderAnew(): void {
  book = makeBook()
  accounts = createAccounts()
}

const changesIn = ({ agentAccounts, aiSources, computers, hubs }: Pick<AppState, 'agentAccounts' | 'aiSources' | 'computers' | 'hubs'>): string => JSON.stringify([
  agentAccounts?.map(({ id, source, state, label }) => [id, source, state, label]),
  aiSources?.map(({ source, state, name }) => [source, state, name]),
  computers?.map(({ id, name, status, pausedAt }) => [id, name, status, pausedAt]),
  hubs?.map(({ machine, on, accounts: held }) => [machine, on, held.map(({ id, label, on: used }) => [id, label, used])]),
])

const NONE: readonly OrderAccount[] = []
const still = () => () => {}

export type OrderRead = OrderNow & { accounts: readonly OrderAccount[]; read: boolean; failed: boolean; names: ReadonlyMap<string, string>; at: Date }

function useAccountList(wanted: boolean, fresh = false) {
  const answer = useSyncExternalStore(wanted ? accounts.subscribe : still, accounts.now)
  const about = useStore(s => wanted ? changesIn(s) : '')
  useEffect(() => {
    if (!wanted) return
    const ask = () => { if (document.visibilityState === 'visible') accounts.ask(about, fresh) }
    if (fresh) accounts.ask(about, true)
    else ask()
    const every = setInterval(ask, ASK_AGAIN_MS)
    document.addEventListener('visibilitychange', ask)
    return () => {
      clearInterval(every)
      document.removeEventListener('visibilitychange', ask)
    }
  }, [wanted, about, fresh])
  return answer
}

export function useOrder(asked = true): OrderRead {
  const now = useSyncExternalStore(book.subscribe, book.now)
  const answer = useAccountList(asked && now.known)
  const list = (now.known && answer.accounts) || NONE
  const at = useTimePassed(list.map(({ restsUntil }) => restsUntil))
  const names = useMemo(() => namesOf(list), [list])
  return { ...now, accounts: list, read: answer.accounts !== null, failed: answer.failed, names, at }
}

export const changeOrder: ReturnType<typeof createOrderBook>['change'] = (agent, make) => book.change(agent, make)
export const forgetProblem = (): void => book.forget()
export const askAccountsAgain = (): void => accounts.ask('', true)

export function useFreshAccounts() {
  const [before] = useState(accounts.now)
  const answer = useAccountList(true, true)
  const [elapsed, setElapsed] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setElapsed(true), 2000)
    return () => clearTimeout(timer)
  }, [])
  const list = answer.accounts ?? NONE
  const at = useTimePassed(list.map(({ restsUntil }) => restsUntil))
  return { accounts: list, at, checking: answer === before && !elapsed, stale: answer.revision === before.revision }
}
