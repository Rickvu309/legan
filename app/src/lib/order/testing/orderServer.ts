import type { AccountOrder, OrderAccount, OrderEntry } from '../../../../../shared/index.ts'
import { needsYes } from '../order.ts'
import type { Saved } from '../orderBook.ts'
import { orderCalls, startOrderAnew } from '../useOrder.ts'

type Shows = { accounts?: OrderAccount[]; order?: AccountOrder; hears?: boolean; fails?: boolean; member?: boolean }

export function orderServer({ accounts = [], order = {}, hears = true, fails = false, member = false }: Shows = {}) {
  let row: Saved = { order, rev: 1 }
  let copy = row
  const listeners = new Set<() => void>()
  const sent: AccountOrder[] = []
  const write = (next: AccountOrder) => {
    row = { order: next, rev: row.rev + 1 }
    if (!hears) return
    copy = row
    for (const fn of listeners) fn()
  }
  const unpaid = (entries: readonly OrderEntry[]) => entries.map(entry => accounts.find(one => one.source === entry.source && one.account === entry.account && needsYes(one, entry))).find(one => !!one)
  const now: { fails: boolean; accounts: OrderAccount[] } = { fails, accounts }
  return {
    now,
    sent,
    saved: () => row.order,
    otherTab: write,
    calls: {
      accounts: async () => now.accounts,
      read: () => member ? null : copy,
      follow: (fn: () => void) => { listeners.add(fn); return () => void listeners.delete(fn) },
      save: async (next: AccountOrder, from: AccountOrder) => {
        if (now.fails) throw new Error('away')
        sent.push(next)
        if (JSON.stringify(from) !== JSON.stringify(row.order)) return { is: 'changed' as const, now: row }
        const [refused] = Object.values(next).flatMap(entries => unpaid(entries) ?? [])
        if (refused) return { is: 'refused' as const, text: `“${refused.label}” costs money per use. Say yes to that first, then save the order again.`, now: row }
        write(next)
        return { is: 'saved' as const, now: row }
      },
    } satisfies typeof orderCalls,
    install(this: { calls: typeof orderCalls }) {
      const before = { ...orderCalls }
      Object.assign(orderCalls, this.calls)
      startOrderAnew()
      return () => {
        Object.assign(orderCalls, before)
        startOrderAnew()
      }
    },
  }
}
