import { useEffect, useRef, useState } from 'react'
import {
  Avatar, AvatarStack, Button, Checkbox, Chip, Collapse, Dialog, EmptyState, Icon, IconButton, Kbd, LabelChip, Menu,
  PriorityIcon, SegmentedControl, StatusIcon, Tabs, Tooltip, Toggle, LeganLogo, WorkspaceAvatar, icons, openDialog, priorityLabel, statusLabel,
  toast, usePopover, STATUSES, PRIORITIES, GroupHead,
} from '../design-system'
import { COLORS, ColorGroup, TypeScale, SpacingTable, Radii, Shadows, Easings, IconGrid } from '../design-system/docs/Specimens.jsx'
import './styleguide.css'

const SECTIONS = [
  ['foundations', 'Foundations', [['color', 'Color'], ['type', 'Typography'], ['layout', 'Layout and spacing'], ['shape', 'Radius and elevation'], ['motion', 'Motion'], ['icons', 'Icons']]],
  ['components', 'Components', [['buttons', 'Buttons'], ['fields', 'Fields and toggles'], ['chips', 'Tabs, chips and keys'], ['identity', 'Avatars and mark'], ['status', 'Status and priority'], ['menus', 'Menus and popovers'], ['dialogs', 'Dialogs, toasts, tooltips'], ['lists', 'Lists'], ['empty', 'Empty states']]],
  ['pages', 'Pages', [['pages', 'Real pages']]],
]

const PAGES = [
  ['Issues', 'My issues: assigned, created, subscribed', '?in#/issues'],
  ['Marketing issues', 'Team list with groups, tree and bulk select', '?in#/team/mkt/issues'],
  ['Marketing board', 'Drag between columns', '?in#/team/mkt/issues?view=board'],
  ['Issue', 'Properties, sub-issues, activity', '?in#/issue/MKT-1'],
  ['Documents', 'Pinned cards and recent table', '?in#/documents'],
  ['Projects', 'Health, lead, progress', '?in#/projects'],
  ['Inbox', 'Notifications with j and k', '?in#/inbox'],
  ['Reviews', 'Approve and send drafts', '?in#/reviews'],
  ['Work', 'Run an agent task', '?in#/workbench'],
  ['Settings', 'Account, labels, connections', '?in#/settings'],
  ['Sign in', 'The auth flow from the start', '#/login'],
  ['Empty workspace', 'Every page with no data', '?in&fresh#/issues'],
]

function Section({ id, title, text, children }) {
  return (
    <section id={'sg-' + id} className="sg-section">
      <h2>{title}</h2>
      {text && <p className="sg-lead">{text}</p>}
      {children}
    </section>
  )
}
const Card = ({ title, children, className = '' }) => (
  <div className={'sg-card ' + className}>{title && <div className="sg-card-title">{title}</div>}<div className="sg-card-body">{children}</div></div>
)

function MenuDemo() {
  const p = usePopover()
  const [status, setStatus] = useState('todo')
  const items = [
    { header: 'Status' },
    ...STATUSES.map(s => ({ id: s.id, label: s.label, iconNode: <StatusIcon status={s.id} />, checked: status === s.id, onSelect: () => setStatus(s.id) })),
    { separator: true },
    { id: 'priority', label: 'Priority', icon: 'priorityHigh', submenu: PRIORITIES.map(x => ({ id: x.id, label: x.label, iconNode: <PriorityIcon priority={x.id} /> })) },
    { id: 'copy', label: 'Copy link', icon: 'link', shortcut: '⌘ L' },
    { id: 'delete', label: 'Delete', icon: 'trash', danger: true },
  ]
  return (
    <>
      <Button ref={p.ref} aria-expanded={p.open} onClick={p.toggle}><StatusIcon status={status} />{statusLabel(status)}</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} search placeholder="Change status…" width={220} />}
    </>
  )
}

function ListDemo() {
  const [open, setOpen] = useState(true)
  const rows = [['MKT-1', 'in-review', 'Draft the Q1 launch email', 0], ['MKT-92', 'in-progress', 'Confirm the 248 recipients', 1], ['MKT-93', 'todo', 'Get final approval', 1]]
  return (
    <div className="sg-list">
      <GroupHead label="In Review" count={3} glyph={<StatusIcon status="in-review" />} open={open} onToggle={() => setOpen(o => !o)} onAdd={() => toast('Add issue')} addLabel="Add issue…" />
      <Collapse open={open}>
        {rows.map(([id, st, title, depth], i) => (
          <div key={id} className={'row sg-row' + (depth ? ' row-child' + (i === rows.length - 1 ? ' last' : '') : '')} style={depth ? { paddingLeft: 60, '--tree': '44px' } : undefined}>
            <button className="list-cell list-priority halo sq" aria-label="Priority"><PriorityIcon priority="none" /></button>
            <span className="id">{id}</span>
            <button className="list-cell list-status halo" aria-label="Status"><StatusIcon status={st} /></button>
            <span className="title">{title}</span>
            <LabelChip id="email" />
          </div>
        ))}
      </Collapse>
    </div>
  )
}

export function Styleguide() {
  const [current, setCurrent] = useState('color')
  const [tab, setTab] = useState('all')
  const [docView, setDocView] = useState('reading')
  const [toggle, setToggle] = useState(true)
  const [check, setCheck] = useState(true)
  const body = useRef(null)

  useEffect(() => {
    const els = [...body.current.querySelectorAll('.sg-section')]
    const io = new IntersectionObserver(entries => {
      const top = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      if (top) setCurrent(top.target.id.slice(3))
    }, { root: body.current, rootMargin: '0px 0px -70% 0px' })
    els.forEach(el => io.observe(el))
    return () => io.disconnect()
  }, [])
  const go = id => body.current.querySelector('#sg-' + id)?.scrollIntoView({ block: 'start' })

  return (
    <div className="app sg">
      <aside className="side sg-side" aria-label="Design system">
        <div className="side-head"><LeganLogo size={18} /><span className="side-title">Legan design system</span></div>
        {SECTIONS.map(([gid, glabel, items]) => (
          <div key={gid}>
            <div className="sg-group">{glabel}</div>
            {items.map(([id, label]) => (
              <button key={id} className="nav-item" aria-current={current === id ? 'page' : undefined} onClick={() => go(id)}>{label}</button>
            ))}
          </div>
        ))}
      </aside>
      <main className="panel">
        <header className="panel-head">
          <div className="panel-title">Design system</div>
          <div className="spacer" />
          <a className="btn ghost md" href="?in#/issues"><Icon name="arrowRight" />Open the app</a>
        </header>
        <div className="panel-body sg-body" ref={body}>
          <div className="sg-hero">
            <h1>Legan</h1>
            <p>A Linear skeleton with one jade accent, Inter only, at 1440 by 900. Every page in the app is built from the parts below, imported from <code>src/design-system</code>.</p>
          </div>

          <Section id="color" title="Color" text="Neutral grays carry the product. Jade marks action and selection only. Click a swatch to copy its token.">
            {COLORS.map(([group, tokens]) => (
              <Card key={group} title={group}><ColorGroup tokens={tokens} /></Card>
            ))}
          </Section>

          <Section id="type" title="Typography" text="Inter 400, 500 and 600. Sentence case, short copy, no em dashes.">
            <Card><TypeScale /></Card>
          </Section>

          <Section id="layout" title="Layout and spacing" text="Learned from Linear: one shared edge inside the panel, rows on a 44px rhythm.">
            <Card><SpacingTable /></Card>
          </Section>

          <Section id="shape" title="Radius and elevation">
            <div className="sg-grid">
              <Card title="Radius"><Radii /></Card>
              <Card title="Elevation"><Shadows /></Card>
            </div>
          </Section>

          <Section id="motion" title="Motion" text="Strong ease-out curves under 300ms. Keyboard actions never animate; exits are shorter than entrances. Click a track to play it.">
            <Card><Easings /></Card>
          </Section>

          <Section id="icons" title="Icons" text={`${Object.keys(icons).length} icons traced from the screens. Click one to copy its name.`}>
            <Card><IconGrid /></Card>
          </Section>

          <Section id="buttons" title="Buttons" text="Pills at 28px. Press scales to .97; an open menu keeps its button in the hover state.">
            <div className="sg-grid">
              <Card title="Kinds"><div className="sg-row"><Button kind="primary">Create issue</Button><Button>Share</Button><Button kind="ghost" icon="plus">New issue</Button><Button kind="danger">Delete</Button><Button disabled>Disabled</Button></div></Card>
              <Card title="Sizes and keys"><div className="sg-row"><Button kind="primary" size="sm">Small</Button><Button kind="primary" kbd="C">Create new issue</Button><Button size="lg" kind="secondary">Large</Button></div></Card>
              <Card title="Icon buttons"><div className="sg-row"><IconButton icon="filter" label="Filter" keys="F" /><IconButton icon="display" label="Display" kind="secondary" /><IconButton icon="compose" label="New issue" keys="C" kind="tinted" /><IconButton icon="star" label="Favorite" pressed /></div></Card>
            </div>
          </Section>

          <Section id="fields" title="Fields and toggles">
            <div className="sg-grid">
              <Card title="Inputs"><div className="sg-stack"><input className="input" placeholder="Issue title" /><input className="input pill" placeholder="Find people…" /><input className="input error" defaultValue="lan@" aria-invalid="true" /></div></Card>
              <Card title="Toggle and checkbox"><div className="sg-row"><Toggle checked={toggle} onChange={setToggle} label="Notifications" /><Checkbox checked={check} onChange={setCheck} label="Select" /><span className="sg-note">Space toggles them; keyboard changes skip animation.</span></div></Card>
            </div>
          </Section>

          <Section id="chips" title="Tabs, chips and keys">
            <div className="sg-grid">
              <Card title="Tabs"><Tabs tabs={[{ id: 'all', label: 'All issues' }, { id: 'active', label: 'Active', count: 4 }, { id: 'backlog', label: 'Backlog' }]} value={tab} onChange={setTab} /></Card>
              <Card title="Segmented control"><SegmentedControl label="View" options={[{ id: 'reading', label: 'Reading' }, { id: 'layout', label: 'Layout' }]} value={docView} onChange={setDocView} /></Card>
              <Card title="Chips and labels"><div className="sg-row"><LabelChip id="email" /><LabelChip id="audience" /><LabelChip id="invoice" /><Chip icon="draftDoc">Draft</Chip><Chip as="button" icon="project">Q1 launch</Chip></div></Card>
              <Card title="Keys"><div className="sg-row"><Kbd>⌘</Kbd><Kbd>K</Kbd><Kbd>G</Kbd><Kbd>I</Kbd><Kbd kind="plain">Esc</Kbd></div></Card>
            </div>
          </Section>

          <Section id="identity" title="Avatars and mark">
            <Card><div className="sg-row"><Avatar id="mv" size={24} /><Avatar id="ln" size={24} /><Avatar id="hp" size={24} /><Avatar id="tn" size={24} /><AvatarStack ids={['mv', 'ln', 'hp', 'tn']} size={20} /><WorkspaceAvatar size={24} /><LeganLogo size={24} /><LeganLogo size={40} /></div></Card>
          </Section>

          <Section id="status" title="Status and priority" text="Tiny icon controls hover with a round halo under the icon, never a box on the button.">
            <div className="sg-grid">
              <Card title="Status"><div className="sg-stack">{STATUSES.map(s => <div key={s.id} className="sg-inline"><button className="list-cell list-status halo" aria-label={s.label}><StatusIcon status={s.id} /></button>{statusLabel(s.id)}</div>)}</div></Card>
              <Card title="Priority"><div className="sg-stack">{PRIORITIES.map(p => <div key={p.id} className="sg-inline"><button className="list-cell list-priority halo sq" aria-label={p.label}><PriorityIcon priority={p.id} /></button>{priorityLabel(p.id)}</div>)}</div></Card>
            </div>
          </Section>

          <Section id="menus" title="Menus and popovers" text="Anchored to the trigger with a 4px gap, 32px rows, type to filter, arrows and Enter, Esc closes. Opens from its trigger; closes on a copy that never blocks clicks.">
            <Card><div className="sg-row"><MenuDemo /></div></Card>
          </Section>

          <Section id="dialogs" title="Dialogs, toasts, tooltips">
            <Card><div className="sg-row">
              <Button onClick={() => openDialog(close => (
                <Dialog title="Save view" onClose={close} width={440} footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={() => { close(); toast('View saved') }}>Save</Button></>}>
                  <div className="dialog-body"><input className="input" autoFocus placeholder="View name" /></div>
                </Dialog>
              ))}>Open dialog</Button>
              <Button onClick={() => toast('MKT-94 created', { action: 'View', onAction: () => {} })}>Show toast</Button>
              <Tooltip label="Tooltips wait 1s" keys="?"><button className="btn secondary md">Hover me</button></Tooltip>
            </div></Card>
          </Section>

          <Section id="lists" title="Lists" text="Group head 36px with a round add button 8px from its edge; rows 44px; sub-issues nest with a connector. Click the head to collapse.">
            <Card className="flush"><ListDemo /></Card>
          </Section>

          <Section id="empty" title="Empty states" text="One pattern for every page: icon tile, title, one line, actions.">
            <Card className="flush"><div style={{ height: 300 }}><EmptyState icon="issues" title="No issues yet" text="Add a task or client request. Legan drafts the first step."><Button kind="primary" kbd="C">Create new issue</Button><Button>Ask Legan</Button></EmptyState></div></Card>
          </Section>

          <Section id="pages" title="Real pages" text="The working app, built only from this system. Each opens signed in with demo data.">
            <div className="sg-pages">{PAGES.map(([name, note, href]) => (
              <a key={name} className="sg-page" href={href}><b>{name}</b><small>{note}</small><Icon name="arrowRight" /></a>
            ))}</div>
          </Section>
        </div>
      </main>
    </div>
  )
}
