import { useEffect, useRef, useState } from 'react'
import {
  ActivityItem, ActivityTimeline, ApprovalCard, Avatar, AvatarStack, Badge, Banner, Board, BoardCard, BoardColumn, BoardHiddenRail,
  Button, ButtonGroup, Callout, Checkbox, Chip, CodeBlock, Collapse, CommandMenu, Composer, ContextMenu, DataTable, DatePicker, Dialog,
  DiffView, DisplayPopover, Divider, DocumentCard, DocumentCardGrid, EmptyChord, EmptyState, Field, FilterBar, GroupHead, HealthBadge, HoverCard, Icon, IconButton,
  Inline, InlineCode, Input, Kbd, LabelChip, LeganLogo, MentionChip, Menu, MilestoneMarker, PrefixInput, PriorityIcon, ProgressRing, PropertyList,
  PropertyRow, PropertySection, RelationChip, ResourceLink, RunStep, SegmentedControl, Select, SelectionBar, SettingsCard, SettingsRow,
  SettingsSection, ShortcutSheet, Skeleton, SkeletonRow, Sparkline, Spinner, SplitButton, Stack, StatusIcon, Tabs, Text, Textarea, Timeline, TimelineBar, TimelineRow,
  Toggle, Tooltip, WorkSessionItem, WorkspaceAvatar, icons, openDialog, priorityLabel, statusLabel, toast, usePopover, STATUSES, PRIORITIES,
} from '../design-system'
import { COLORS, ColorGroup, TypeScale, SpacingTable, Radii, Shadows, Easings, IconGrid } from '../design-system/docs/Specimens.jsx'
import './styleguide.css'

const SECTIONS = [
  ['foundations', 'Foundations', [['color', 'Color'], ['type', 'Typography'], ['layout', 'Layout and spacing'], ['shape', 'Radius and elevation'], ['motion', 'Motion'], ['icons', 'Icons']]],
  ['components', 'Components', [['atoms', 'Atoms and primitives'], ['buttons', 'Buttons and groups'], ['fields', 'Fields, select and composer'], ['chips', 'Tabs, chips and badges'], ['identity', 'Avatars and mark'], ['status', 'Status, priority and health'], ['code', 'Code, mentions and links'], ['menus', 'Menus, filters and pickers'], ['dialogs', 'Dialogs, commands and bars'], ['lists', 'Lists, boards and tables'], ['work', 'Work, diff and timeline'], ['empty', 'Empty states and feedback']]],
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
  const [model, setModel] = useState('sonnet')
  const [cmdOpen, setCmdOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')
  const body = useRef(null)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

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
          <SegmentedControl label="Theme" options={[{ id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }]} value={theme} onChange={setTheme} />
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

          <Section id="atoms" title="Atoms and primitives" text="Foundational typography, 4px spacing layout primitives, dividers and loading indicators.">
            <div className="sg-grid">
              <Card title="Text scale"><Stack gap={2}>
                <Text variant="heading">Heading text</Text>
                <Text variant="body">Primary body copy at 13px with optical line height.</Text>
                <Text variant="muted">Muted metadata and secondary helper copy.</Text>
                <Inline gap={3}><Text variant="caption">Caption 12px</Text><Text variant="mono">MKT-92</Text><Text variant="body" tone="accent" weight="medium">Legan Green</Text></Inline>
              </Stack></Card>
              <Card title="Stack, Inline, Divider and Spinner"><Stack gap={3}>
                <Inline gap={2}><Badge tone="accent">Atom</Badge><Divider orientation="vertical" style={{ height: 14 }} /><Text variant="muted">Strict 4px grid</Text><Divider orientation="vertical" style={{ height: 14 }} /><Spinner size={14} label="Syncing" /><Text variant="caption">Syncing…</Text></Inline>
                <Divider label="or" />
                <Inline gap={2}><Spinner size={12} /><Spinner size={14} tone="accent" /><Spinner size={18} tone="heading" /></Inline>
              </Stack></Card>
            </div>
          </Section>

          <Section id="buttons" title="Buttons and groups" text="Pills at 28px. Press scales to .97; an open menu keeps its button in the hover state.">
            <div className="sg-grid">
              <Card title="Kinds"><div className="sg-row"><Button kind="primary">Create issue</Button><Button>Share</Button><Button kind="ghost" icon="plus">New issue</Button><Button kind="danger">Delete</Button><Button disabled>Disabled</Button></div></Card>
              <Card title="Split button and groups"><div className="sg-row">
                <SplitButton variant="primary" onClick={() => toast('Created')} menuItems={[{ id: 'open', label: 'Create and open', onSelect: () => toast('Created and opened') }, { id: 'more', label: 'Create more', onSelect: () => toast('Ready for next') }]}>Create issue</SplitButton>
                <ButtonGroup ariaLabel="View controls"><Button>List</Button><Button>Board</Button><Button>Timeline</Button></ButtonGroup>
              </div></Card>
              <Card title="Sizes and keys"><div className="sg-row"><Button kind="primary" size="sm">Small</Button><Button kind="primary" kbd="C">Create new issue</Button><Button size="lg" kind="secondary">Large</Button></div></Card>
              <Card title="Icon buttons"><div className="sg-row"><IconButton icon="filter" label="Filter" keys="F" /><IconButton icon="display" label="Display" kind="secondary" /><IconButton icon="compose" label="New issue" keys="C" kind="tinted" /><IconButton icon="star" label="Favorite" pressed /></div></Card>
            </div>
          </Section>

          <Section id="fields" title="Fields, select and composer">
            <div className="sg-grid">
              <Card title="Inputs, Field and prefix fields"><Stack gap={3}>
                <Field label="Issue title" description="Keep it short and actionable" required><Input placeholder="Draft Q1 launch email" /></Field>
                <PrefixInput prefix="legan.app/" defaultValue="minhcorp" />
                <PrefixInput icon="search" placeholder="Filter by name…" clearable />
                <Field label="Work email" error="Enter a valid email address"><Input invalid defaultValue="lan@" /></Field>
                <Textarea rows={2} placeholder="Add a short description…" />
              </Stack></Card>
              <Card title="Select, toggle and checkbox"><div className="sg-stack">
                <div className="sg-row"><Select value={model} onChange={setModel} options={[{ value: 'sonnet', label: 'Legan Fast' }, { value: 'opus', label: 'Legan Deep' }]} /><Toggle checked={toggle} onChange={setToggle} label="Notifications" /><Checkbox checked={check} onChange={setCheck} label="Select" /></div>
                <span className="sg-note">Space toggles them; keyboard changes skip animation.</span>
              </div></Card>
            </div>
            <Card title="Composer"><Composer variant="prompt" placeholder="What would you like to work on?" modes={[{ id: 'chat', label: 'Chat', icon: 'agent' }, { id: 'code', label: 'Work', icon: 'railWorkbench' }]} mode="chat" onSubmit={t => toast('Sent: ' + t)} /></Card>
          </Section>

          <Section id="chips" title="Tabs, chips and badges">
            <div className="sg-grid">
              <Card title="Tabs"><Tabs tabs={[{ id: 'all', label: 'All issues' }, { id: 'active', label: 'Active', count: 4 }, { id: 'backlog', label: 'Backlog' }]} value={tab} onChange={setTab} /></Card>
              <Card title="Segmented control"><SegmentedControl label="View" options={[{ id: 'reading', label: 'Reading' }, { id: 'layout', label: 'Layout' }]} value={docView} onChange={setDocView} /></Card>
              <Card title="Chips, badges and relations"><div className="sg-row"><LabelChip id="email" /><LabelChip id="audience" /><Chip icon="draftDoc">Draft</Chip><Badge tone="accent">Admin</Badge><Badge>2</Badge><Badge dot /><RelationChip type="parent" issueId="MKT-1" title="Q1 launch" progress={{ done: 1, total: 3 }} /></div></Card>
              <Card title="Keys"><div className="sg-row"><Kbd>⌘</Kbd><Kbd>K</Kbd><Kbd>G</Kbd><Kbd>I</Kbd><Kbd kind="plain">Esc</Kbd></div></Card>
            </div>
          </Section>

          <Section id="identity" title="Avatars and mark">
            <Card><div className="sg-row"><Avatar id="mv" size={24} /><Avatar id="ln" size={24} /><Avatar id="hp" size={24} /><Avatar id="tn" size={24} /><AvatarStack ids={['mv', 'ln', 'hp', 'tn']} size={20} /><WorkspaceAvatar size={24} /><LeganLogo size={24} /><LeganLogo size={40} /></div></Card>
          </Section>

          <Section id="status" title="Status, priority and health" text="Tiny icon controls hover with a round halo under the icon, never a box on the button.">
            <div className="sg-grid">
              <Card title="Status"><div className="sg-stack">{STATUSES.map(s => <div key={s.id} className="sg-inline"><button className="list-cell list-status halo" aria-label={s.label}><StatusIcon status={s.id} /></button>{statusLabel(s.id)}</div>)}</div></Card>
              <Card title="Priority"><div className="sg-stack">{PRIORITIES.map(p => <div key={p.id} className="sg-inline"><button className="list-cell list-priority halo sq" aria-label={p.label}><PriorityIcon priority={p.id} /></button>{priorityLabel(p.id)}</div>)}</div></Card>
              <Card title="Health, progress and sparklines"><div className="sg-stack">
                <div className="sg-row"><HealthBadge health="on-track" /><HealthBadge health="at-risk" /><HealthBadge health="off-track" /><HealthBadge health="no-updates" /></div>
                <div className="sg-row"><ProgressRing done={1} total={3} pill /><ProgressRing value={65} label="65%" /><Sparkline data={[5, 14, 22, 35, 58, 72]} target={[10, 25, 40, 55, 70, 85]} /></div>
              </div></Card>
            </div>
          </Section>

          <Section id="code" title="Code, mentions and links">
            <div className="sg-grid">
              <Card title="Mentions and resource links"><div className="sg-stack">
                <div className="sg-row"><MentionChip kind="person" label="Lan Nguyen" avatarId="ln" /><MentionChip kind="issue" label="MKT-1" /><MentionChip kind="project" label="Q1 launch" /><InlineCode>--accent</InlineCode></div>
                <div className="sg-row"><ResourceLink title="PR #3545" subtitle="Merged" icon="railReviews" tone="review" /><ResourceLink title="Launch brief" subtitle="Document" icon="documents" /></div>
              </div></Card>
              <Card title="Code block"><CodeBlock language="jsx" code={'import { Button, CommandMenu } from \'../../design-system\''} /></Card>
            </div>
          </Section>

          <Section id="menus" title="Menus, filters and pickers" text="Anchored to the trigger with a 4px gap, 32px rows, type to filter, arrows and Enter, Esc closes.">
            <div className="sg-grid">
              <Card title="Menu, context menu and hover card"><div className="sg-row">
                <MenuDemo />
                <ContextMenu items={[{ id: 'copy', label: 'Copy link', icon: 'link', shortcut: '⌘ L', onSelect: () => toast('Copied') }, { id: 'del', label: 'Delete', icon: 'trash', danger: true }]}>
                  <Button kind="secondary">Right-click me</Button>
                </ContextMenu>
                <HoverCard content={<Stack gap={1}><Inline gap={2}><StatusIcon status="in-review" /><Text variant="mono">MKT-1</Text></Inline><Text variant="body" weight="medium">Draft the Q1 launch email</Text><Text variant="caption">Assigned to Lan Nguyen</Text></Stack>}>
                  <Button kind="ghost">Hover for peek</Button>
                </HoverCard>
              </div></Card>
              <Card title="Filter bar"><FilterBar filters={[{ id: 'st:ip', field: 'Status', operator: 'is', value: 'In Progress' }]} availableFilters={[{ id: 'priority', label: 'Priority', icon: 'priorityHigh', defaultValue: 'High' }]} onAdd={() => toast('Filter added')} onRemove={() => toast('Filter removed')} onToggleOperator={() => toast('Operator toggled')} onClear={() => toast('Cleared')} /></Card>
              <Card title="Date picker"><DatePicker inline value={null} onChange={() => toast('Date picked')} /></Card>
              <Card title="Display popover"><DisplayPopover inline view="list" grouping="status" ordering="priority" properties={[{ id: 'id', label: 'ID', visible: true }, { id: 'labels', label: 'Labels', visible: true }, { id: 'project', label: 'Project', visible: false }]} toggles={[{ id: 'empty', label: 'Show empty groups', checked: false }]} onViewChange={() => {}} onToggleProperty={() => {}} onToggleOption={() => {}} /></Card>
            </div>
          </Section>

          <Section id="dialogs" title="Dialogs, commands and bars">
            <Card><div className="sg-stack">
              <div className="sg-row">
                <Button onClick={() => openDialog(close => (
                  <Dialog title="Save view" onClose={close} width={440} footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={() => { close(); toast('View saved') }}>Save</Button></>}>
                    <div className="dialog-body"><input className="input" autoFocus placeholder="View name" /></div>
                  </Dialog>
                ))}>Open dialog</Button>
                <Button onClick={() => setCmdOpen(true)} kbd="⌘ K">Command menu</Button>
                <Button onClick={() => setShortcutsOpen(true)} kbd="?">Shortcuts</Button>
                <Button onClick={() => toast('MKT-94 created', { action: 'View', onAction: () => {} })}>Show toast</Button>
                <Tooltip label="Tooltips wait 1s" keys="?"><button className="btn secondary md">Hover me</button></Tooltip>
              </div>
              <SelectionBar inline count={3} onClear={() => toast('Selection cleared')} actions={[{ id: 'status', label: 'Status', icon: 'issues', onClick: () => {} }, { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onClick: () => {} }]} />
            </div></Card>
            <CommandMenu open={cmdOpen} onClose={() => setCmdOpen(false)} items={[{ id: 'new', group: 'Issues', label: 'Create new issue…', icon: 'plus', shortcut: 'C', onSelect: () => { setCmdOpen(false); toast('New issue') } }, { id: 'proj', group: 'Projects', label: 'Create new project…', icon: 'projects', shortcut: 'N then P', onSelect: () => setCmdOpen(false) }]} />
            <ShortcutSheet open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} groups={[{ title: 'General', items: [{ label: 'Command menu', keys: '⌘ K' }, { label: 'New issue', keys: 'C' }] }, { title: 'Navigation', items: [{ label: 'Go to Inbox', keys: 'G then I' }, { label: 'Go to Work', keys: 'G then W' }] }]} />
          </Section>

          <Section id="lists" title="Lists, boards and tables" text="Group head 36px with a round add button 8px from its edge; rows 44px; sub-issues nest with a connector.">
            <Card className="flush"><ListDemo /></Card>
            <div className="sg-grid">
              <Card title="Property list"><PropertyList><PropertySection title="Properties"><PropertyRow icon={<StatusIcon status="todo" />} label="Status" placeholder="Todo" onClick={() => {}} /><PropertyRow icon={<PriorityIcon priority="high" />} label="Priority" placeholder="High" onClick={() => {}} /></PropertySection></PropertyList></Card>
              <Card title="Settings card"><SettingsSection><SettingsCard><SettingsRow label="Workspace name" description="Shown across teams" control="Minh Corp" /><SettingsRow label="Announcements" locked /></SettingsCard></SettingsSection></Card>
            </div>
            <Card title="Activity timeline"><ActivityTimeline title="Activity"><ActivityItem actor="mv" actorName="Minh Vu" action="created this issue" time="2h ago" /><ActivityItem actor="ln" actorName="Lan Nguyen" action="commented" time="1h ago">Looks ready for final review.</ActivityItem></ActivityTimeline></Card>
          </Section>

          <Section id="work" title="Work, diff and timeline">
            <div className="sg-grid">
              <Card title="Work session and approval"><div className="sg-stack">
                <WorkSessionItem title="Draft Q1 launch email" subtitle="Checking recipient list" status="running" time="now" active />
                <RunStep title="Read audience segment" detail="248 contacts" status="done" duration="0.8s" />
                <ApprovalCard title="Approve 248 recipients" summary="Excludes 12 unsubscribed contacts" onApprove={() => toast('Approved')} onReject={() => toast('Rejected')} />
              </div></Card>
              <Card title="Diff view"><DiffView filename="app/src/tokens.css" additions={2} deletions={1} hunks={[{ header: '@@ -1,3 +1,4 @@', lines: [{ type: 'context', oldNum: 1, newNum: 1, text: ':root {' }, { type: 'remove', oldNum: 2, newNum: null, text: '  --accent: #5e6ad2;' }, { type: 'add', oldNum: null, newNum: 2, text: '  --accent: #288164;' }, { type: 'add', oldNum: null, newNum: 3, text: '  --accent-hover: #207056;' }] }]} /></Card>
            </div>
            <Card title="Roadmap timeline"><Timeline columns={['Q1', 'Q2', 'Q3', 'Q4']} todayPercent={38}><TimelineRow label="Q1 Launch" icon="projects"><TimelineBar startPercent={8} widthPercent={44} progress={65} label="Q1 Launch" tone="accent" /><MilestoneMarker percent={52} label="GA" /></TimelineRow></Timeline></Card>
          </Section>

          <Section id="empty" title="Empty states, banners and skeletons" text="Linear isometric empty states, notice callouts, footer bars and loading skeletons.">
            <div className="sg-stack">
              <Banner compact actionLabel="Show options" onAction={() => toast('Display options')}>1 issue hidden by display options</Banner>
              <Callout tone="accent" title="Linear source of truth">Legan uses Linear's layout, motion and interaction patterns with Legan logo, Work naming and Legan Green.</Callout>
              <Card title="Skeleton rows" className="flush"><SkeletonRow /><SkeletonRow /></Card>
              <Card className="flush"><div style={{ height: 320 }}><EmptyState illustration="issues" variant="feature" title="Active issues" text="Active issues represent work that is currently in flight or should be worked on next."><Button kind="primary">Create new issue <EmptyChord keys={['C']} /></Button><Button>Documentation</Button></EmptyState></div></Card>
            </div>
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
