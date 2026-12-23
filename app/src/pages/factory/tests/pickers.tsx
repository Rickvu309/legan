import type { ComponentProps, ReactNode } from 'react'
import type { Criterion, Requirement, TestCase } from '../../../../../shared/index.ts'
import { LabelChip, Menu, PropertyRow, usePopover } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'

type Items = NonNullable<ComponentProps<typeof Menu>['items']>

type Link = Pick<TestCase, 'requirement' | 'criterion'>

export const criterionText = (criteria: readonly Criterion[], id: string | null): string | null => {
  const at = criteria.findIndex(one => one.id === id)
  return at < 0 ? null : `${at + 1}. ${criteria[at]!.text}`
}

export const requirementItems = (requirements: readonly Requirement[], now: string | null, pick: (link: Link) => void): Items => [
  { id: 'none', label: 'No requirement', radio: true, checked: !now, onSelect: () => pick({ requirement: null, criterion: null }) },
  ...requirements.map(one => ({ id: one.id, label: one.title, trail: one.key, icon: 'facRequirements', radio: true, checked: one.id === now, onSelect: () => { if (one.id !== now) pick({ requirement: one.id, criterion: null }) } })),
]

export const criterionItems = (requirement: Requirement | undefined, now: string | null, pick: (criterion: string | null) => void): Items => [
  { id: 'none', label: 'The whole requirement', radio: true, checked: !now, onSelect: () => pick(null) },
  ...(requirement?.criteria ?? []).map((one, i) => ({ id: one.id, label: `${i + 1}. ${one.text}`, radio: true, checked: one.id === now, onSelect: () => pick(one.id) })),
]

export function useLabelItems(now: readonly string[], change: (labels: string[]) => void): Items {
  const labels = useStore(s => s.labels)
  if (!labels.length) return [{ id: 'none', label: 'No labels in this workspace', disabled: true }]
  return labels.map(one => ({
    id: one.id, label: one.name, iconNode: <span className="tst-dot" style={{ background: one.color }} />, checked: now.includes(one.id), keepOpen: true,
    onSelect: () => change(now.includes(one.id) ? now.filter(id => id !== one.id) : [...now, one.id]),
  }))
}

export const Labels = ({ ids }: { ids: readonly string[] }) => <span className="tst-labels">{ids.map(id => <LabelChip key={id} id={id} />)}</span>

type MenuRowProps = { icon?: ComponentProps<typeof PropertyRow>['icon']; label: string; items: Items; search?: boolean; width?: number; placeholder?: string; children?: ReactNode; tip?: string | undefined; named?: boolean }

export function MenuRow({ icon, label, items, search = false, width = 300, placeholder, children, tip, named = false }: MenuRowProps) {
  const menu = usePopover<HTMLElement>()
  const row = (
    <>
      <PropertyRow ref={menu.ref} {...(icon && { icon })} label={label} placeholder={placeholder} {...(tip && { tip })} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>{children}</PropertyRow>
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} label={label} items={items} search={search} width={width} />}
    </>
  )
  return named ? <NamedRow label={label}>{row}</NamedRow> : row
}

export const NamedRow = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="tst-prop"><span className="tst-prop-name" aria-hidden="true">{label}</span>{children}</div>
)
