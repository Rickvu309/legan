import { useState, type ComponentProps, type ComponentType, type CSSProperties, type ReactNode, type RefObject } from 'react'
import type { Project, Update } from '../../../../shared/index.ts'
import { Avatar, Field, Icon, IconButton, Menu, PropertyRow, Textarea, usePopover } from '../../design-system/index.ts'
import { AgentMark, Byline } from '../../lib/byline/byline.tsx'
import { useDisplayPeople } from '../../lib/presentation.ts'
import { Health, PROJECT_COLORS } from './common.tsx'
import { PickMenu, usePick } from './kit/pick.tsx'
import { describedBy } from './projectRules.ts'
import { Editor, newBlock } from './documents/index.ts'
import { whenText } from '../../lib/when.ts'

type MenuItems = ComponentProps<typeof Menu>['items']

type EditableProps = {
  value: string
  onChange?: ((value: string) => void) | undefined
  className?: string
  placeholder?: string
  multiline?: boolean
  label?: string
  required?: boolean
  problemOf?: (value: string, stored: string) => string | null
}

type LatestCardProps = { u: Update; onOpen?: () => void; health?: boolean }

type IconTileProps = { icon: string; color: string; colorId?: string | null | undefined; onColor?: ((id: string) => void) | undefined; label: string }

type InspectorCardProps = { title: string; action?: ReactNode; children?: ReactNode; className?: string }

type PropRowProps = Omit<ComponentProps<typeof PickMenu>, 'pick' | 'items'> & {
  items?: ComponentProps<typeof PickMenu>['items'] | undefined
  label: string
  icon?: ComponentProps<typeof PropertyRow>['icon']
  empty?: string
  tip?: string
  children?: ReactNode
  hotkey?: string
  numberKeys?: boolean
}

type MoreButtonProps = { items: MenuItems; label?: string }

type EditorBlock = { text?: string }

type DescriptionEditorBodyProps = { initial: unknown[]; placeholder: string; takesPictures: boolean; readOnly: boolean; onChange: (blocks: EditorBlock[]) => void }

const DescriptionBody = Editor as ComponentType<DescriptionEditorBodyProps>

type DescriptionChanges = { descriptionBody: unknown[]; description: string }

type DescriptionEditorProps = { record: Pick<Project, 'id' | 'description' | 'descriptionBody'>; onChange?: ((changes: DescriptionChanges) => void) | undefined }

export function Editable({ value, onChange, className, placeholder, multiline, label, required, problemOf }: EditableProps) {
  const [held, setHeld] = useState<string | null>(null)
  const problem = held === null ? null : problemOf?.(held, value)
  const text = held ?? value
  const edit = (next: string) => {
    const refused = !!problemOf?.(next, value)
    setHeld(refused ? next : null)
    if (!refused) onChange?.(next)
  }
  if (!onChange) return value ? <div className={className}>{value}</div> : null
  return (
    <Field {...(problem && { error: problem })}><Textarea bare autoSize rows={1} className={className} placeholder={placeholder} aria-label={label} value={text}
      onChange={e => edit(multiline ? e.target.value : e.target.value.replace(/\n/g, ' '))}
      onKeyDown={e => {
        if (!multiline && e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
      onBlur={() => { if (required && !text.trim()) onChange('Untitled') }} /></Field>
  )
}

export function LatestCard({ u, onOpen, health = true }: LatestCardProps) {
  const people = useDisplayPeople()
  const who = people.find(p => p.id === u.who)
  return (
    // oxlint-disable-next-line outtrue/no-rebuilt-primitives
    <button type="button" className="ws-latest" onClick={onOpen}>
      <span className="sr-only">Open updates </span>
      <header>{u.agent ? <><AgentMark size={20} /><b><Byline person={who?.name ?? 'someone'} agent={u.agent} /></b></> : <><Avatar person={who} id={u.who} size={20} /><b>{who?.name}</b></>}<span>{whenText(u.date, { day: true })}</span>{health && <span className="wx-hl"><Health value={u.health} gap={8} /></span>}</header>
      <div className="wx-body">{u.lines.map((l, i) => <p key={i}>{l}</p>)}</div>
    </button>
  )
}

export function IconTile({ icon, color, colorId, onColor, label }: IconTileProps) {
  const p = usePopover<HTMLButtonElement>()
  const tile: CSSProperties & { '--tile': string } = { '--tile': color }
  if (!onColor) return <span className="ws-ptile2" style={tile}><Icon name={icon} size={24} /></span>
  return (
    <>
      {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
      <button type="button" ref={p.ref} className="ws-ptile2" style={tile} aria-label={label} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>
        <Icon name={icon} size={24} />
      </button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={184} items={PROJECT_COLORS.map(c => ({
        id: c.id, label: c.label, checked: (colorId || PROJECT_COLORS[0].id) === c.id,
        iconNode: <i className="ws-ldot" style={{ background: c.color }} />, onSelect: () => onColor(c.id),
      }))} />}
    </>
  )
}

export function InspectorCard({ title, action, children, className = '' }: InspectorCardProps) {
  const [open, setOpen] = useState(true)
  return (
    <section className={'ws-icard ' + className} aria-label={title}>
      <header className="ws-icard-head">
        {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
        <button type="button" className="ws-icard-title" aria-expanded={open} onClick={() => setOpen(o => !o)}>
          {title}<Icon name="caretDown" className={open ? '' : 'wx-shut'} />
        </button>
        <span className="spacer" />
        {action}
      </header>
      {open && <div className="ws-icard-body">{children}</div>}
    </section>
  )
}

export function PropRow({ label, icon, items = [], empty, tip, children, hotkey, numberKeys, ...menu }: PropRowProps) {
  const pick = usePick(items, { hotkey, numberKeys, disabled: !items.length })
  return (
    <div className="ws-prow">
      <span className="ws-pk">{label}</span>
      <div className="ws-pv" ref={pick.ref as RefObject<HTMLElement | null> as RefObject<HTMLDivElement | null>}>
        <PropertyRow icon={icon} label={label} placeholder={empty} tip={tip} {...(items.length && { onClick: pick.toggle, 'aria-haspopup': 'menu', 'aria-expanded': pick.open })}>{children}</PropertyRow>
      </div>
      <PickMenu pick={pick} items={items} {...menu} />
    </div>
  )
}

export function MoreButton({ items, label = 'More actions' }: MoreButtonProps) {
  const p = usePopover<HTMLButtonElement>()
  return (
    <>
      <IconButton ref={p.ref} icon="more" label={label} pressed={p.open} onClick={p.toggle} />
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={260} items={items} />}
    </>
  )
}

export function DescriptionEditor({ record, onChange }: DescriptionEditorProps) {
  const initial = record.descriptionBody || (record.description || '').split('\n').filter(Boolean).map(line => newBlock('p', line))
  return (
    <div className="ws-pdesc2">
      <DescriptionBody key={record.id} initial={initial} takesPictures={false} readOnly={!onChange} placeholder={onChange ? 'Add description…' : ''}
        onChange={blocks => onChange?.(describedBy(blocks))} />
    </div>
  )
}
