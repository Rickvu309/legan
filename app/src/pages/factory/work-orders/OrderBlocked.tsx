import { Callout, confirmDialog } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { recordPath } from '../kit/kinds.ts'
import { stageIs } from '../kit/stages.ts'
import type { OrderRow } from './row.ts'
import { waitingWords } from './waiting.ts'
import type { Before } from './slots.ts'

const WITHOUT = 'The agent works from the repository as it is now, without that work.'

const listed = new Intl.ListFormat('en', { type: 'conjunction' })

export const buildAnyway = ({ key, waitsFor }: Pick<OrderRow, 'key' | 'waitsFor'>): Before => go => {
  if (!waitsFor.length) return go()
  const undelivered = waitsFor.filter(one => !one.pull)
  const names = (list: typeof waitsFor) => listed.format(list.map(one => `${one.name || 'Untitled'} (${one.key})`))
  const said = [
    ...(undelivered.length ? [`${names(undelivered)} ${undelivered.length === 1 ? 'isn’t' : 'aren’t'} delivered yet.`] : []),
    ...waitsFor.flatMap(one => one.pull ? [`${one.name || 'Untitled'} (${one.key}) is ${one.pull.state === 'closed' ? 'not delivered' : 'delivered'}. ${waitingWords(one)}.`] : []),
  ]
  void confirmDialog({ title: `Build ${key} before what it waits for?`, body: `${said.join(' ')} ${WITHOUT}`, confirm: 'Build anyway', cancel: 'Wait', onConfirm: () => go(true) })
}

export const askAnyway = (key: string, waits: string, go: () => void): void =>
  void confirmDialog({ title: `Build ${key} before what it waits for?`, body: `${waits} ${WITHOUT}`, confirm: 'Build anyway', cancel: 'Wait', onConfirm: go })

export function OrderBlocked({ row, rows }: { row: OrderRow; rows: readonly OrderRow[] }) {
  if (!row.waitsFor.length || !(row.stage === 'draft' || stageIs(row.stage, 'starts'))) return null
  return (
    <Callout size="sm" icon="clock" title={`Waits for ${row.waitsFor.length === 1 ? 'another work order' : `${row.waitsFor.length} work orders`}`}>
      <ul className="wo-waits">
        {row.waitsFor.map(one => <li key={one.id}><a href={hrefTo(recordPath('workOrder', one.key))}>{one.name || 'Untitled'}</a> <span className="wo-quiet">{one.key}</span> {waitingWords(one) ?? rows.find(other => other.id === one.id)?.short}</li>)}
      </ul>
    </Callout>
  )
}
