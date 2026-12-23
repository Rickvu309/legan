import type { WorkOrder } from '../../../../../shared/index.ts'
import { confirmDialog, listCount, toast, type ListNoun } from '../../../design-system/index.ts'
import { newRequestId } from '../../../lib/remote/index.ts'
import { factoryApi } from '../api.ts'
import { recordSaved } from '../kit/useEdits.ts'
import { editOrder, stageChanges, type StageChange } from './changes.ts'
import type { OrderRow } from './row.ts'
import { refusalOf } from './useOrderAction.ts'

export type Plain = Partial<Pick<WorkOrder, 'priority' | 'assignee' | 'phase' | 'labels' | 'type'>>

export const ORDERS: ListNoun = { one: 'work order', many: 'work orders' }

export const orderCount = (n: number): string => listCount(n, n, ORDERS)

const plainOf = ({ priority, assignee, phase, labels, type }: OrderRow): Required<Plain> => ({ priority, assignee, phase, labels: [...labels], type })

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export function editMany(rows: readonly OrderRow[], before: readonly OrderRow[], change: (row: OrderRow) => Plain): void {
  for (const row of rows) {
    const next = change(row)
    const now = plainOf(row)
    if (Object.entries(next).some(([field, value]) => !same(value, now[field as keyof Plain]))) editOrder(row.id, next)
  }
  const fields = Object.keys(change(rows[0]!)) as (keyof Plain)[]
  toast(`${orderCount(rows.length)} changed`, {
    replaceKey: 'orders-bulk', action: 'Undo',
    onAction: () => {
      for (const row of before) {
        const was = plainOf(row)
        editOrder(row.id, Object.fromEntries(fields.map(field => [field, was[field]])))
      }
    },
  })
}

export const allowing = (rows: readonly OrderRow[], change: StageChange): OrderRow[] =>
  rows.filter(row => stageChanges(row).some(one => one.change === change && !one.missing))

const DONE: Record<'ready' | 'draft' | 'cancel', string> = { ready: 'marked ready', draft: 'back to draft', cancel: 'canceled' }

async function sendAll(rows: readonly OrderRow[], change: 'ready' | 'draft' | 'cancel', leftOut: number): Promise<void> {
  const results = await Promise.allSettled(rows.map(async ({ id }) => {
    if (change === 'ready') await recordSaved('workOrders', id)
    await factoryApi().changeWorkOrder(id, change, { requestId: newRequestId(change) })
  }))
  const failed = results.filter(one => one.status === 'rejected')
  const done = rows.length - failed.length
  if (!done) return void toast(refusalOf(failed[0]!.reason), { tone: 'error' })
  const left = leftOut + failed.length
  toast(`${done} ${DONE[change]}${left ? `, ${left} left out` : ''}`, failed.length ? { tone: 'error' } : {})
}

export function changeMany(rows: readonly OrderRow[], change: 'ready' | 'draft' | 'cancel'): void {
  const able = allowing(rows, change)
  const leftOut = rows.length - able.length
  if (!able.length) return
  if (change !== 'cancel') return void sendAll(able, change, leftOut)
  void confirmDialog({
    title: `Cancel ${orderCount(able.length)}?`,
    body: `${able.length === 1 ? 'It stays' : 'They stay'} in the list with ${able.length === 1 ? 'its' : 'their'} attempts and reviews, and a running build stops. You can reopen ${able.length === 1 ? 'it' : 'them'} later.${leftOut ? ` ${leftOut} selected can’t be canceled and ${leftOut === 1 ? 'is' : 'are'} left out.` : ''}`,
    confirm: `Cancel ${orderCount(able.length)}`, cancel: 'Keep', danger: true,
    onConfirm: () => sendAll(able, 'cancel', leftOut),
  })
}
