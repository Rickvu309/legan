import type { ReactNode } from 'react'
import type { Feedback, FeedbackTheme } from '../../../../../shared/index.ts'
import { ActionMenu, Button, Callout, IconButton, LabelChip, Menu, PropertyRow, copyWithToast, usePopover } from '../../../design-system/index.ts'
import { pageLink } from '../../../lib/pageLink.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { recordPath } from '../kit/kinds.ts'
import { StageMark, stageOf } from '../kit/marks.tsx'
import { RefRow, Section } from '../kit/RecordPage.tsx'
import { editRecord, useRecords } from '../kit/useEdits.ts'
import { openMakeWork } from './MakeWork.tsx'
import type { MenuItem } from './menus.tsx'

export type Around = { previous: string | null; next: string | null }

type SheetActionsProps = { kind: 'feedback' | 'theme'; recordKey: string; around: Around; what: string; menu: MenuItem[] }

export function SheetActions({ kind, recordKey, around, what, menu }: SheetActionsProps) {
  const go = (key: string | null) => key && navigate(recordPath(kind, key), { replace: true })
  return (
    <>
      <IconButton icon="chevronUp" label={`Previous ${what}`} keys="K" disabled={!around.previous} onClick={() => go(around.previous)} />
      <IconButton icon="chevronDown" label={`Next ${what}`} keys="J" disabled={!around.next} onClick={() => go(around.next)} />
      <IconButton icon="link" label="Copy link" onClick={() => void copyWithToast(pageLink(recordPath(kind, recordKey)), 'Link copied')} />
      <ActionMenu size="md" label={`More for ${recordKey}`} items={menu} />
    </>
  )
}

export function ArchivedNote({ kind, record }: { kind: 'feedback' | 'theme'; record: Feedback | FeedbackTheme }) {
  if (!record.archivedAt) return null
  return (
    <Callout size="sm" title={`${record.key} is archived`}>
      <p>It’s hidden from the list. Everything in it is kept.</p>
      <Button size="sm" onClick={() => editRecord(kind === 'theme' ? 'feedbackThemes' : 'feedback', record.id, { archivedAt: null })}>Restore</Button>
    </Callout>
  )
}

type PickRowProps = { label: string; icon?: string; items: MenuItem[] | ((query: string) => MenuItem[]); search?: string; placeholder?: string; checkboxes?: boolean; trailing?: ReactNode; children: ReactNode }

export function PickRow({ label, icon, items, search, placeholder, checkboxes, children }: PickRowProps) {
  const menu = usePopover<HTMLElement>()
  return (
    <div className="fb-prop">
      <span className="fb-prop-name" aria-hidden="true">{label}</span>
      <PropertyRow ref={menu.ref} {...(icon && { icon })} label={label} placeholder={placeholder} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>{children}</PropertyRow>
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} label={label} width={260} search={!!search} {...(search && { placeholder: search })} {...(checkboxes && { checkboxes })} items={items} />}
    </div>
  )
}

export const FactRow = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="fb-prop"><span className="fb-prop-name" aria-hidden="true">{label}</span><PropertyRow label={label}>{children}</PropertyRow></div>
)

export const Labels = ({ ids }: { ids: readonly string[] }) => ids.length ? <span className="fb-labels">{ids.map(id => <LabelChip key={id} id={id} />)}</span> : null

type WorkProps = { from: { kind: 'feedback'; record: Feedback } | { kind: 'theme'; record: FeedbackTheme }; quotes: readonly Feedback[] }

export function ConnectedWork({ from: { kind, record }, quotes }: WorkProps) {
  const requirements = useRecords('requirements', record.project)
  const orders = useRecords('workOrders', record.project)
  const attempts = useStore(s => s.workAttempts)
  const collection = kind === 'theme' ? 'feedbackThemes' : 'feedback'
  const linked = { requirements: record.requirements ?? [], workOrders: record.workOrders ?? [] }
  const link = (field: 'requirements' | 'workOrders', id: string) => editRecord(collection, record.id, { [field]: linked[field].includes(id) ? linked[field].filter(one => one !== id) : [...linked[field], id] })
  const pick = (field: 'requirements' | 'workOrders', records: readonly { id: string; key: string; title: string }[]): MenuItem[] =>
    records.map(one => ({ id: one.id, label: one.title, trail: <span className="type-id">{one.key}</span>, checked: linked[field].includes(one.id), keepOpen: true, onSelect: () => link(field, one.id) }))
  const make = (what: 'requirement' | 'workOrder') => () => openMakeWork({ project: record.project, from: { kind, id: record.id, key: record.key }, title: record.title, make: what, quotes })
  const shownRequirements = requirements.filter(one => linked.requirements.includes(one.id))
  const shownOrders = orders.filter(one => linked.workOrders.includes(one.id))
  const count = shownRequirements.length + shownOrders.length
  return (
    <Section title="Work" count={count} action={(
      <ActionMenu icon="plus" label="Add work" width={240} items={[
        { id: 'order', label: 'New work order…', icon: 'facWorkOrders', onSelect: make('workOrder') },
        { id: 'requirement', label: 'New requirement…', icon: 'facRequirements', onSelect: make('requirement') },
        { separator: true },
        { id: 'link-order', label: 'Link a work order', icon: 'link', disabled: !orders.length, submenu: pick('workOrders', orders), submenuSearch: true, submenuWidth: 340 },
        { id: 'link-requirement', label: 'Link a requirement', icon: 'link', disabled: !requirements.length, submenu: pick('requirements', requirements), submenuSearch: true, submenuWidth: 340 },
      ]} />
    )}>
      {count ? (
        <div className="fac-refs">
          {shownRequirements.map(one => <Linked key={one.id} name={one.key} onUnlink={() => link('requirements', one.id)}><RefRow kind="requirement" record={one} end="Requirement" /></Linked>)}
          {shownOrders.map(one => {
            const latest = attempts?.find(attempt => attempt.id === one.latestAttempt)?.state
            return <Linked key={one.id} name={one.key} onUnlink={() => link('workOrders', one.id)}><RefRow kind="workOrder" record={one} mark={<StageMark stage={one.stage} latestAttempt={latest} />} end={stageOf(one.stage, latest).words} /></Linked>
          })}
        </div>
      ) : <p className="fb-quiet">Nothing is planned for this yet.</p>}
    </Section>
  )
}

const Linked = ({ name, onUnlink, children }: { name: string; onUnlink: () => void; children: ReactNode }) => (
  <div className="fb-linked">{children}<IconButton size="sm" icon="close" label={`Unlink ${name}`} onClick={onUnlink} /></div>
)
