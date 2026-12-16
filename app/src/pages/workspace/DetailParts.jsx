// Pieces the project and initiative pages share: editable title text, the latest-update card, the colored icon tile,
// property chips under the title and the raised cards of the Details panel.
import { useState } from 'react'
import { Avatar, Icon, IconButton, Menu, PropertyRow, Textarea, usePopover } from '../../design-system'
import { useDisplayPeople } from '../../lib/presentation.js'
import { Health, PROJECT_COLORS, PickMenu, usePick } from './common.jsx'
import { Editor, newBlock } from './documents/Editor.jsx'

export function Editable({ value, onChange, className, placeholder, multiline, label, required }) {
  return (
    <Textarea bare autoSize rows={1} className={className} placeholder={placeholder} aria-label={label} value={value}
      onChange={e => onChange(multiline ? e.target.value : e.target.value.replace(/\n/g, ' '))}
      onKeyDown={e => {
        if (!multiline && e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
      onBlur={() => { if (required && !value.trim()) onChange('Untitled') }} />
  )
}

export function LatestCard({ u, onOpen }) {
  const people = useDisplayPeople()
  const who = people.find(p => p.id === u.who)
  return (
    <button type="button" className="ws-latest" onClick={onOpen}>
      <span className="sr-only">Open updates </span>
      <header><Avatar person={who} id={u.who} size={20} /><b>{who?.name}</b><span>{u.date}</span><span className="wx-hl"><Health value={u.health} gap={8} /></span></header>
      <div className="wx-body">{u.lines.map((l, i) => <p key={i}>{l}</p>)}</div>
    </button>
  )
}

// Linear's 36px "Choose icon" tile: the icon at 24px on a wash of its color, opening a color menu.
export function IconTile({ icon, color, colorId, onColor, label }) {
  const p = usePopover()
  return (
    <>
      <button type="button" ref={p.ref} className="ws-ptile2" style={{ '--tile': color }} aria-label={label} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>
        <Icon name={icon} size={24} />
      </button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={184} items={PROJECT_COLORS.map(c => ({
        id: c.id, label: c.label, checked: (colorId || PROJECT_COLORS[0].id) === c.id,
        iconNode: <i className="ws-ldot" style={{ background: c.color }} />, onSelect: () => onColor(c.id),
      }))} />}
    </>
  )
}

// A raised Details card with a collapsible title and an optional action on the right.
export function InspectorCard({ title, action, children, className = '' }) {
  const [open, setOpen] = useState(true)
  return (
    <section className={'ws-icard ' + className} aria-label={title}>
      <header className="ws-icard-head">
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

// One labelled property in the Details card: a PropertyRow value that opens its menu, from a click or its chord.
// `empty` is the text shown while the property has no value; `placeholder` is the menu's search text.
export function PropRow({ label, icon, items, empty, children, hotkey, numberKeys, ...menu }) {
  const pick = usePick(items, { hotkey, numberKeys })
  return (
    <div className="ws-prow">
      <span className="ws-pk">{label}</span>
      <div className="ws-pv" ref={pick.ref}>
        <PropertyRow icon={icon} label={label} placeholder={empty} onClick={pick.toggle} aria-haspopup="menu" aria-expanded={pick.open}>{children}</PropertyRow>
      </div>
      <PickMenu pick={pick} items={items} {...menu} />
    </div>
  )
}

// The header's "…": a project's or initiative's actions.
export function MoreButton({ items, label = 'More actions' }) {
  const p = usePopover()
  return (
    <>
      <IconButton ref={p.ref} icon="more" label={label} pressed={p.open} onClick={p.toggle} />
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={260} items={items} />}
    </>
  )
}

// A project's or initiative's description in the document editor: headings, lists and marks. The blocks are kept in
// `descriptionBody`, and `description` keeps the plain words for search and summaries.
export function DescriptionEditor({ record, onChange }) {
  const initial = record.descriptionBody || (record.description || '').split('\n').filter(Boolean).map(line => newBlock('p', line))
  return (
    <div className="ws-pdesc2">
      <Editor key={record.id} initial={initial} placeholder="Add description…"
        onChange={blocks => onChange({ descriptionBody: blocks, description: blocks.map(b => b.text).filter(Boolean).join('\n') })} />
    </div>
  )
}
