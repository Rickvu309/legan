import type { WorkOrder } from '../../../../../shared/index.ts'
import { ActionMenu, IconButton, useHotkey } from '../../../design-system/index.ts'
import { copyRecordLink, useCopyKeys } from '../kit/recordMenu.ts'
import { SaveNote } from '../kit/SaveNote.tsx'
import { useEdits } from '../kit/useEdits.ts'
import { changeStage, type StageChange } from './changes.ts'
import { orderMenu } from './menus.tsx'

export function OrderHead({ order }: { order: WorkOrder }) {
  const edits = useEdits('workOrders', order)
  return <span className="wo-head"><span className="type-id">{order.key}</span><SaveNote edits={edits} /></span>
}

export function OrderActions({ order, keys, onStep }: { order: WorkOrder; keys: readonly string[]; onStep: (key: string) => void }) {
  const { key, stage } = order
  const at = keys.indexOf(key)
  const many = at >= 0 && keys.length > 1
  const step = (by: number) => { const next = keys[at + by]; if (next) onStep(next) }
  useHotkey('j', () => step(1), { enabled: many })
  useHotkey('k', () => step(-1), { enabled: many })
  useCopyKeys('workOrder', key)
  const change = (to: StageChange) => () => changeStage(order, to)
  return (
    <>
      {many && <IconButton icon="chevronUp" label="Previous work order" keys="K" disabledReason={at === 0 ? 'This is the first work order.' : undefined} onClick={() => step(-1)} />}
      {many && <IconButton icon="chevronDown" label="Next work order" keys="J" disabledReason={at === keys.length - 1 ? 'This is the last work order.' : undefined} onClick={() => step(1)} />}
      <IconButton icon="link" label="Copy link" keys="Mod Shift ," onClick={() => copyRecordLink('workOrder', key)} />
      <ActionMenu label="Work order options" size="md" width={237} items={orderMenu(order, [
        ...(stage === 'ready' ? [{ id: 'draft', label: 'Move back to draft', icon: 'back', onSelect: change('draft') }] : []),
        ...(stage === 'canceled' ? [{ id: 'reopen', label: 'Reopen work order', icon: 'back', onSelect: change('reopen') }] : []),
        ...(stage === 'delivering' || stage === 'delivered' || stage === 'canceled' ? [] : [{ id: 'cancel', label: 'Cancel work order…', icon: 'close', onSelect: change('cancel') }]),
      ], true)} />
    </>
  )
}
