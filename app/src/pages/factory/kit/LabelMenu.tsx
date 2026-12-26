import type { ComponentProps } from 'react'
import { LABEL_COLORS, Menu } from '../../../design-system/index.ts'
import { getState, insert, uid, useStore } from '../../../lib/store.ts'
import { byText } from './byText.ts'
import './kit.css'

function newLabel(name: string): string {
  const id = uid('label')
  insert('labels', { id, name, color: LABEL_COLORS[getState().labels.length % LABEL_COLORS.length]! })
  return id
}

export function LabelMenu({ anchor, onClose, value, onChange }: { anchor: NonNullable<ComponentProps<typeof Menu>['anchor']> | null; onClose: () => void; value: readonly string[]; onChange: (ids: string[]) => void }) {
  const labels = useStore(s => s.labels)
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter(one => one !== id) : [...value, id])
  return (
    <Menu anchor={anchor} onClose={onClose} label="Labels" width={240} search checkboxes placeholder="Add labels…"
      items={labels.toSorted((a, b) => byText(a.name, b.name)).map(({ id, name, color }) => ({ id, label: name, iconNode: <span className="wo-dot" style={{ background: color }} />, keepOpen: true, checked: value.includes(id), onSelect: () => toggle(id) }))}
      create={{ label: 'Create label', placeholder: 'Label name', keepOpen: true, onCreate: name => toggle(newLabel(name)) }} />
  )
}
