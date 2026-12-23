import type { WorkOrder } from '../../../../../shared/index.ts'
import { IconButton, Menu, copyWithToast, useHotkey, usePopover } from '../../../design-system/index.ts'
import { pageLink } from '../../../lib/pageLink.ts'
import { recordPath } from '../kit/kinds.ts'
import { archiveRecord } from '../kit/RecordPage.tsx'
import { SaveNote } from '../kit/SaveNote.tsx'
import { useEdits } from '../kit/useEdits.ts'
import { changeStage, type StageChange } from './changes.ts'

const AT_WORK: ReadonlySet<WorkOrder['stage']> = new Set(['queued', 'running', 'needs_input', 'delivering'])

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
  const copyLink = () => copyWithToast(pageLink(recordPath('workOrder', key)), 'Link copied')
  const copyId = () => copyWithToast(key, 'ID copied')
  useHotkey('mod+shift+,|mod+<', copyLink)
  useHotkey('mod+.', copyId)
  const menu = usePopover<HTMLButtonElement>()
  const change = (to: StageChange) => () => changeStage(order, to)
  return (
    <>
      {many && <IconButton icon="chevronUp" label="Previous work order" keys="K" disabled={at === 0} onClick={() => step(-1)} />}
      {many && <IconButton icon="chevronDown" label="Next work order" keys="J" disabled={at === keys.length - 1} onClick={() => step(1)} />}
      <IconButton icon="link" label="Copy link" keys="Mod Shift ," onClick={copyLink} />
      <IconButton ref={menu.ref} icon="more" label="Work order options" pressed={menu.open} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={237} label="Work order options" items={[
          { id: 'id', label: 'Copy ID', icon: 'copy', shortcut: '⌘ .', onSelect: copyId },
          ...(stage === 'ready' ? [{ id: 'draft', label: 'Move back to draft', icon: 'back', onSelect: change('draft') }] : []),
          ...(stage === 'canceled' ? [{ id: 'reopen', label: 'Reopen work order', icon: 'back', onSelect: change('reopen') }] : []),
          ...(AT_WORK.has(stage) || order.archivedAt ? [] : [{ id: 'archive', label: 'Archive', icon: 'folder', onSelect: () => archiveRecord('workOrder', order) }]),
          ...(stage === 'delivering' || stage === 'delivered' || stage === 'canceled' ? [] : [{ separator: true }, { id: 'cancel', label: 'Cancel work order…', icon: 'close', onSelect: change('cancel') }]),
        ]} />
      )}
    </>
  )
}
