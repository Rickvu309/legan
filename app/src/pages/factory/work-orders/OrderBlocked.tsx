import type { WorkOrder } from '../../../../../shared/index.ts'
import { Callout, confirmDialog } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { recordPath } from '../kit/kinds.ts'
import type { OrderRow } from './row.ts'
import type { Before } from './slots.ts'

const STARTS: ReadonlySet<WorkOrder['stage']> = new Set(['draft', 'ready', 'failed', 'changes_requested', 'delivery_failed'])

const listed = new Intl.ListFormat('en', { type: 'conjunction' })

export const buildAnyway = ({ key, waitsFor }: Pick<OrderRow, 'key' | 'waitsFor'>): Before => go => {
  if (!waitsFor.length) return go()
  const keys = listed.format(waitsFor.map(one => one.key))
  void confirmDialog({ title: `${keys} ${waitsFor.length === 1 ? 'isn’t' : 'aren’t'} delivered yet. Build ${key} anyway?`, body: 'The agent works from the repository as it is now, without what is still missing.', confirm: 'Build anyway', cancel: 'Wait', onConfirm: go })
}

export function OrderBlocked({ row, rows }: { row: OrderRow; rows: readonly OrderRow[] }) {
  if (!row.waitsFor.length || !STARTS.has(row.stage)) return null
  return (
    <Callout size="sm" icon="clock" title={`Waits for ${listed.format(row.waitsFor.map(one => one.key))}`}>
      <ul className="wo-waits">
        {row.waitsFor.map(one => <li key={one.id}><a href={hrefTo(recordPath('workOrder', one.key))}>{one.name}</a> {rows.find(other => other.id === one.id)?.words}</li>)}
      </ul>
    </Callout>
  )
}
