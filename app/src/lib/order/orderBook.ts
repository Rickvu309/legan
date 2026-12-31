import type { AccountOrder, AgentId, OrderEntry } from '../../../../shared/index.ts'

export type Saved = { order: AccountOrder; rev: number }

export type SaveAnswer = { is: 'saved' | 'changed'; now: Saved | null } | { is: 'refused'; text: string | null; now: Saved | null }

export type OrderSource = {
  read: () => Saved | null
  follow: (fn: () => void) => () => void
  save: (order: AccountOrder, from: AccountOrder) => Promise<SaveAnswer>
}

export type OrderNow = { order: AccountOrder; known: boolean; saving: boolean; problem: string | null }

type Change = { agent: AgentId; make: (list: readonly OrderEntry[]) => OrderEntry[] }

export const CHANGED = 'The order was changed in another tab or on another device. This is the newest one. Make your change again if you still want it.'
export const NOT_SAVED = 'Legan couldn’t save this change. Check your connection, then try again.'

const made = (order: AccountOrder, { agent, make }: Change): AccountOrder => ({ ...order, [agent]: make(order[agent] ?? []) })
const isEqual = (a: AccountOrder, b: AccountOrder): boolean => JSON.stringify(a) === JSON.stringify(b)

export function createOrderBook({ read, follow, save }: OrderSource) {
  const listeners = new Set<() => void>()
  let answered: Saved | null = null
  let waiting: Change[] = []
  let sending = false
  let problem: string | null = null
  let shown: OrderNow | null = null
  let stop: (() => void) | null = null

  const saved = (): Saved | null => {
    const record = read()
    return !record || (answered && answered.rev > record.rev) ? answered : record
  }

  const now = (): OrderNow => {
    const known = saved()
    const order = waiting.reduce(made, known?.order ?? {})
    return { order, known: !!known, saving: waiting.length > 0, problem }
  }

  const tell = () => {
    const next = now()
    if (shown && shown.known === next.known && shown.saving === next.saving && shown.problem === next.problem && isEqual(shown.order, next.order)) return
    shown = next
    for (const fn of listeners) fn()
  }

  const giveUp = (text: string) => {
    waiting = []
    problem = text
  }

  async function send() {
    if (sending) return
    sending = true
    while (waiting.length) {
      const [change] = waiting
      const from = saved()?.order ?? {}
      const order = made(from, change!)
      try {
        const answer = isEqual(order, from) ? null : await save(order, from)
        if (answer?.now && !(answered && answered.rev > answer.now.rev)) answered = answer.now
        if (answer?.is === 'changed') giveUp(CHANGED)
        else if (answer?.is === 'refused') giveUp(answer.text ?? NOT_SAVED)
        else waiting = waiting.slice(1)
      } catch {
        giveUp(NOT_SAVED)
      }
      tell()
    }
    sending = false
  }

  return {
    now: () => (shown ??= now()),
    change(agent: AgentId, make: Change['make']): void {
      problem = null
      waiting = [...waiting, { agent, make }]
      void send()
      tell()
    },
    forget() {
      problem = null
      tell()
    },
    subscribe(fn: () => void) {
      if (!listeners.size) {
        stop = follow(tell)
        shown = now()
      }
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
        if (!listeners.size) stop?.()
      }
    },
  }
}
