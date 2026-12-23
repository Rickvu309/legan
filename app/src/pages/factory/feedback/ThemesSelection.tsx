import { useState } from 'react'
import type { FeedbackTheme, Person } from '../../../../../shared/index.ts'
import { Menu, SelectionBar } from '../../../design-system/index.ts'
import { archiveThemes, setThemeAssignee, setThemePriority, setThemeStatus } from './actions.ts'
import { personItems, priorityItems, statusItems, type MenuItem } from './menus.tsx'

type Field = 'status' | 'priority' | 'assignee'

const FIELDS: Record<Field, { label: string; icon: string }> = {
  status: { label: 'Status', icon: 'statusTodo' },
  priority: { label: 'Priority', icon: 'priorityHigh' },
  assignee: { label: 'Assignee', icon: 'person' },
}

const shared = <T,>(values: readonly T[]): T | undefined => values.every(value => value === values[0]) ? values[0] : undefined

export function ThemesSelection({ themes, people, onClear }: { themes: readonly FeedbackTheme[]; people: readonly Person[]; onClear: () => void }) {
  const [open, setOpen] = useState<{ field: Field; anchor: HTMLElement } | null>(null)
  const after = <V,>(set: (themes: readonly FeedbackTheme[], value: V) => void) => (value: V) => {
    set(themes, value)
    onClear()
  }
  const items: Record<Field, () => MenuItem[]> = {
    status: () => statusItems(shared(themes.map(one => one.status)) ?? null, after(setThemeStatus)),
    priority: () => priorityItems(shared(themes.map(one => one.priority)) ?? null, after(setThemePriority)),
    assignee: () => personItems(people, shared(themes.map(one => one.assignee)), after(setThemeAssignee)),
  }
  return (
    <>
      <SelectionBar count={themes.length} onClear={onClear} actions={[
        ...(Object.keys(FIELDS) as Field[]).map(field => ({ id: field, ...FIELDS[field], onClick: (event: { currentTarget: HTMLElement }) => setOpen({ field, anchor: event.currentTarget }) })),
        { id: 'archive', label: 'Archive', icon: 'folder', onClick: () => { archiveThemes(themes); onClear() } },
      ]} />
      {open && themes.length > 0 && <Menu anchor={open.anchor} side="top" onClose={() => setOpen(null)} label={FIELDS[open.field].label} search={open.field === 'assignee'} items={items[open.field]()} />}
    </>
  )
}
