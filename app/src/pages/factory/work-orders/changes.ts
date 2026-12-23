import type { WorkOrder } from '../../../../../shared/index.ts'
import { confirmDialog, toast } from '../../../design-system/index.ts'
import { currentSaveState, newRequestId, remote } from '../../../lib/remote/index.ts'
import { getState } from '../../../lib/store.ts'
import { factoryApi, standIn } from '../api.ts'
import { editRecord, recordSaved } from '../kit/useEdits.ts'
import type { OrderGroup } from './arrange.ts'
import { missingOf } from './missing.ts'
import type { OrderRow } from './row.ts'
import { refusalOf } from './useOrderAction.ts'

export type StageChange = 'ready' | 'draft' | 'cancel' | 'reopen'

export type Places = { to: ReadonlyMap<string, number>; back: ReadonlyMap<string, number> }

export type Drop = { do: (places?: Places) => void } | { refused: string }

type Editable = Partial<Pick<WorkOrder, 'priority' | 'assignee' | 'phase' | 'labels' | 'type' | 'order'>>

const BUILDING: ReadonlySet<WorkOrder['stage']> = new Set(['queued', 'running', 'needs_input'])

export const editOrder = (id: string, fields: Editable): void => editRecord('workOrders', id, fields)

const MOVED = 'orders-move'
const LONGEST = 18

const shortly = (name: string): string => {
  const [first = '', rest] = name.split(': ')
  const short = rest && name.length > LONGEST ? first : name
  return short.length <= LONGEST ? short : `${short.slice(0, LONGEST).replace(/[\s:,.–-]+\S*$/, '')}…`
}

const movedTo = ({ key }: Pick<OrderRow, 'key'>, label: string): string => `${key} moved to ${shortly(label)}`

const EMPTY = { priority: 'none', assignee: null, phase: null, labels: [], type: 'build' } as const

export function moveOrder(row: Pick<OrderRow, 'id' | 'key' | 'order'>, label: string, fields: Omit<Editable, 'order'>, places?: Places): void {
  const was = Object.fromEntries(Object.keys(fields).map(field => [field, row.order[field as keyof typeof EMPTY] ?? EMPTY[field as keyof typeof EMPTY]]))
  const put = (orders: ReadonlyMap<string, number> | undefined) => { for (const [id, order] of orders ?? []) editOrder(id, { order }) }
  editOrder(row.id, fields)
  put(places?.to)
  toast(movedTo(row, label), {
    replaceKey: MOVED, action: 'Undo',
    onAction: () => {
      editOrder(row.id, was)
      put(places?.back)
    },
  })
}

const say = (error: unknown): void => { toast(refusalOf(error), { tone: 'error' }) }

async function send(id: string, change: StageChange): Promise<void> {
  if (change === 'ready') await recordSaved('workOrders', id)
  await factoryApi().changeWorkOrder(id, change, { requestId: newRequestId(change) })
}

const DONE: Record<StageChange, (key: string) => string> = {
  ready: key => `${key} is ready`,
  draft: key => `${key} is back in draft`,
  cancel: key => `${key} canceled`,
  reopen: key => `${key} reopened`,
}

export function changeStage({ id, key, stage }: Pick<OrderRow, 'id' | 'key' | 'stage'>, change: StageChange): void {
  const done = () => { toast(DONE[change](key), { replaceKey: MOVED }) }
  if (change !== 'cancel') return void send(id, change).then(done).catch(say)
  void confirmDialog({
    title: `Cancel ${key}?`,
    body: BUILDING.has(stage) ? 'The build that is running stops. The work order stays in the list with its attempts and reviews.' : 'It stays in the list with its attempts and reviews. You can reopen it later.',
    confirm: 'Cancel work order', cancel: 'Keep it', danger: true,
    onConfirm: () => send(id, 'cancel').then(done).catch(error => { throw new Error(refusalOf(error), { cause: error }) }),
  })
}

export function stageChanges({ stage, order }: Pick<OrderRow, 'stage' | 'order'>): { change: StageChange; label: string; missing: string | null }[] {
  if (stage === 'canceled') return [{ change: 'reopen', label: 'Reopen', missing: null }]
  const cancel = stage === 'delivering' || stage === 'delivered' ? [] : [{ change: 'cancel' as const, label: 'Cancel…', missing: null }]
  if (stage === 'draft') return [{ change: 'ready', label: 'Mark ready', missing: missingOf(order) }, ...cancel]
  if (stage === 'ready') return [{ change: 'draft', label: 'Move back to draft', missing: null }, ...cancel]
  return cancel
}

const ONLY_BY_ITSELF: Record<string, (key: string) => string> = {
  'Needs you': key => `${key} moves here by itself when it needs you.`,
  Delivered: key => `${key} moves here when its pull request is delivered.`,
}

const TO_WORKING: Partial<Record<WorkOrder['stage'], (key: string) => string>> = {
  draft: key => `Mark ${key} ready, then build it.`,
  review: key => `Review ${key} first. It can be built again when you ask for changes.`,
  accepted: key => `${key} is accepted. Open it to deliver it.`,
  delivered: key => `${key} is already delivered.`,
  canceled: key => `Reopen ${key} first.`,
}

function stageDrop(row: OrderRow, to: string): Drop {
  const { key, stage, order } = row
  if (to === 'Working') return { refused: TO_WORKING[stage]?.(key) ?? `Open ${key} and press Build to start it.` }
  const byItself = ONLY_BY_ITSELF[to]
  if (byItself) return { refused: byItself(key) }
  if (to === 'Canceled') {
    return stage === 'delivered' || stage === 'delivering' ? { refused: `${key} is ${stage === 'delivered' ? 'already delivered' : 'being delivered'}, so it can’t be canceled.` } : { do: () => changeStage(row, 'cancel') }
  }
  if (stage === 'canceled') {
    const back = order.attempts ? null : order.ready ? 'Ready' : 'Draft'
    return back === to ? { do: () => changeStage(row, 'reopen') } : { refused: back ? `${key} goes back to ${back} when you reopen it.` : `Open ${key} to reopen it. It returns to where it was.` }
  }
  if (to === 'Ready') {
    if (stage !== 'draft') return { refused: `${key} was already built, so it can’t go back to ready.` }
    const missing = missingOf(order)
    return missing ? { refused: missing } : { do: () => changeStage(row, 'ready') }
  }
  return stage === 'ready' && !order.attempts ? { do: () => changeStage(row, 'draft') } : { refused: `${key} was already built, so it can’t go back to draft.` }
}

export function dropOn(row: OrderRow, from: Pick<OrderGroup, 'by' | 'value'>, to: Pick<OrderGroup, 'by' | 'value' | 'label'>): Drop | null {
  if (from.value === to.value) return null
  const { value, label } = to
  const moving = (fields: Omit<Editable, 'order'>): Drop => ({ do: places => moveOrder(row, label, fields, places) })
  switch (to.by) {
    case 'none': return null
    case 'stage': return stageDrop(row, value ?? '')
    case 'phase': return moving({ phase: value })
    case 'assignee': return moving({ assignee: value })
    case 'priority': return moving({ priority: (value ?? 'none') as OrderRow['priority'] })
    case 'label': return moving({ labels: [...row.labels.filter(id => id !== from.value && id !== value), ...(value ? [value] : [])] })
    case 'blueprint': {
      if (!value) return { refused: `${row.key} needs a blueprint, so it can’t be taken off.` }
      if (row.order.attempts) return { refused: `${row.key} was already built from its blueprint. Make a new work order for another one.` }
      const approved = getState().blueprints?.find(one => one.id === value)?.approved
      return approved ? { do: () => void pinBlueprint(row.id, value, approved.revision).then(() => { toast(movedTo(row, label), { replaceKey: MOVED }) }).catch(say) } : { refused: 'Approve that blueprint first.' }
    }
  }
}

const pinBlueprint = (id: string, blueprint: string, revision: number) => factoryApi().moveWorkOrder(id, { requestId: newRequestId('pins'), blueprint, revision })

export function pickBlueprint(id: string, blueprint: string, revision: number): void {
  void pinBlueprint(id, blueprint, revision).catch(say)
}

const CANT_REACH = new Set(['starting', 'offline', 'signed-out', 'stopped'])

export const LINKS_OFFLINE = 'You’re offline. Links between work orders are checked by Legan, so they change when you’re back online.'

export const linksReachable = (): boolean => currentSaveState().online && !CANT_REACH.has(remote()?.status ?? 'live') && standIn.reachable

export async function linkOrder(id: string, change: { parent?: string | null; blockedBy?: readonly string[] }): Promise<boolean> {
  try {
    await factoryApi().linkWorkOrder(id, { requestId: newRequestId('links'), ...change })
    return true
  } catch (error) {
    say(error)
    return false
  }
}
