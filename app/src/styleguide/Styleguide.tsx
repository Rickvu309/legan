import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import {
  DesignSystemProvider, FormDialog, Frame, IssueRow, Panel, Sidebar, useDesignSystem, useHotkey,
  ActivityItem, ActivityTimeline, ApprovalCard, Avatar, AvatarStack, Badge, Banner, Board, BoardCard, BoardColumn, BoardHiddenRail,
  Button, ButtonGroup, Callout, Checkbox, Chip, CodeBlock, ColorField, LABEL_COLORS, isHexColor, Collapse, CommandMenu, Composer, ContextMenu, DataTable, DatePicker,
  DiffView, DisplayPopover, Divider, DocumentCard, DocumentCardGrid, EmptyChord, EmptyState, Field, FilterBar, GroupHead, HealthBadge, HoverCard, Icon, IconButton,
  Inline, InlineCode, Input, Kbd, LabelChip, LeganLogo, MentionChip, ModelLogo, Menu, MilestoneMarker, PrefixInput, PriorityIcon, ProgressRing, PropertyList,
  PropertyRow, PropertySection, RelationChip, ResourceLink, RunStep, SegmentedControl, Select, SelectionBar, SettingsCard, SettingsRow,
  SettingsSection, ShortcutSheet, Skeleton, SkeletonRow, Sparkline, Spinner, SplitButton, Stack, StatusIcon, Tabs, Text, Textarea, Timeline, TimelineBar, TimelineRow,
  Toggle, Tooltip, VirtualList, WorkSessionItem, WorkSessionTree, WorkspaceAvatar, icons, openDialog, priorityLabel, statusLabel, toast, usePopover, STATUSES, PRIORITIES,
} from '../design-system/index.ts'
import { COLORS, ColorGroup, ContrastPicker, TypeScale, SpacingScale, SpacingTable, Radii, Shadows, Easings, DurationTokens, IconGrid } from '../design-system/docs/Specimens.tsx'
import { Composition } from '../design-system/docs/Composition.tsx'
import './styleguide.css'

const SECTIONS: [string, string, [string, string][]][] = [
  ['introduction', 'Introduction', [['composition', 'Atomic design']]],
  ['foundations', 'Foundations', [['color', 'Color'], ['type', 'Typography'], ['layout', 'Layout and spacing'], ['shape', 'Radius and elevation'], ['motion', 'Motion'], ['icons', 'Icons']]],
  ['components', 'Components', [['atoms', 'Atoms and primitives'], ['buttons', 'Buttons and groups'], ['fields', 'Fields, select and composer'], ['chips', 'Tabs, chips and badges'], ['identity', 'Avatars and mark'], ['status', 'Status, priority and health'], ['code', 'Code, mentions and links'], ['menus', 'Menus, filters and pickers'], ['dialogs', 'Dialogs, commands and bars'], ['lists', 'Lists, boards and tables'], ['work', 'Work, diff and timeline'], ['empty', 'Empty states and feedback']]],
  ['pages', 'Pages', [['pages', 'Real pages']]],
]

const PAGES = [
  ['Issues', 'My issues: assigned, created, subscribed', '?in#/issues'],
  ['Advisory issues', 'Team list with groups, tree and bulk select', '?in#/team/mkt/issues'],
  ['Advisory board', 'Drag between columns', '?in#/team/mkt/issues?view=board'],
  ['Issue', 'Properties, sub-issues, activity', '?in#/issue/ADV-1'],
  ['Documents', 'Pinned cards and recent table', '?in#/documents'],
  ['Projects', 'Health, lead, progress', '?in#/projects'],
  ['Inbox', 'Notifications with j and k', '?in#/inbox'],
  ['Reviews', 'Approve and send drafts', '?in#/reviews'],
  ['Work', 'Run an agent task', '?in#/workbench'],
  ['Settings', 'Account, labels, connections', '?in#/settings'],
  ['Sign in', 'The auth flow from the start', '#/login'],
  ['Empty workspace', 'Every page with no data', '?in&fresh#/issues'],
]

function Section({ id, title, text, children }: { id: string; title: string; text?: string; children: ReactNode }) {
  return (
    <section id={'sg-' + id} className="sg-section">
      <h2>{title}</h2>
      {text && <p className="sg-lead">{text}</p>}
      {children}
    </section>
  )
}
const Card = ({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) => (
  <div className={'sg-card ' + className}>{title && <div className="sg-card-title">{title}</div>}<div className="sg-card-body">{children}</div></div>
)

function MenuDemo() {
  const p = usePopover()
  const [status, setStatus] = useState('todo')
  const [priority, setPriority] = useState('none')
  const items = [
    { header: 'Status' },
    ...STATUSES.map(s => ({ id: s.id, label: s.label, iconNode: <StatusIcon status={s.id} />, checked: status === s.id, onSelect: () => setStatus(s.id) })),
    { separator: true },
    { id: 'priority', label: 'Priority', icon: 'priorityHigh', submenu: PRIORITIES.map(x => ({
      id: x.id, label: x.label, iconNode: <PriorityIcon priority={x.id} />, checked: priority === x.id, onSelect: () => setPriority(x.id),
    })) },
  ]
  return (
    <>
      <Button ref={p.ref} aria-expanded={p.open} onClick={p.toggle}><StatusIcon status={status} />{statusLabel(status)}<PriorityIcon priority={priority} /></Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} search placeholder="Change status…" width={220} />}
    </>
  )
}

function NameDialog({ close, title, save }: { close: () => void; title: string; save: (name: string) => void }) {
  const [name, setName] = useState('')
  return (
    <FormDialog title={title} onClose={close} width={440} submitLabel="Save" disabled={!name.trim()}
      onSubmit={() => { save(name.trim()); close() }}>
      <Field label="Name" required><Input autoFocus value={name} onChange={e => setName(e.target.value)} /></Field>
    </FormDialog>
  )
}

const CONTRACTS = Array.from({ length: 1000 }, (_, i) => ({ id: 'ADV-' + (i + 1), title: 'Review contract ' + (i + 1) }))
const contractKey = (c: { id: string; title: string }) => c.id

function ListDemo() {
  const [open, setOpen] = useState(true)
  const [rows, setRows] = useState([
    { id: 'ADV-1', status: 'in-review', title: 'Draft the client tax alert', depth: 0 },
    { id: 'ADV-92', status: 'in-progress', title: 'Confirm the 248 recipients', depth: 1 },
    { id: 'ADV-93', status: 'todo', title: 'Get final approval', depth: 1 },
  ])
  const [selected, setSelected] = useState<string[]>([])
  const add = () => openDialog(close => <NameDialog close={close} title="Add sub-issue" save={title => {
    setRows(old => [...old, { id: 'ADV-' + (91 + old.length), status: 'todo', title, depth: 1 }])
    setOpen(true)
  }} />)
  return (
    <div className="sg-list">
      <GroupHead label="Launch" count={rows.length} open={open} onToggle={() => setOpen(o => !o)} onAdd={add} addLabel="Add sub-issue…" />
      <Collapse open={open}>
        {rows.map((row, i) => (
          <IssueRow key={row.id} {...row} last={i === rows.length - 1} priority="none"
            labels={[{ name: 'Email', color: 'var(--email)' }]}
            selected={selected.includes(row.id)} selecting={!!selected.length}
            onSelect={on => setSelected(ids => on ? [...ids, row.id] : ids.filter(id => id !== row.id))} />
        ))}
      </Collapse>
      <SelectionBar inline count={selected.length} onClear={() => setSelected([])} actions={[
        { id: 'finish', label: 'Mark done', icon: 'check', onClick: () => {
          setRows(old => old.map(row => selected.includes(row.id) ? { ...row, status: 'done' } : row))
          setSelected([])
        } },
      ]} />
    </div>
  )
}

function DisplayDemo() {
  const [view, setView] = useState<ComponentProps<typeof DisplayPopover>['view']>('list')
  const [visible, setVisible] = useState({ ID: true, Labels: true, Project: false })
  const [empty, setEmpty] = useState(false)
  return <DisplayPopover inline view={view} onViewChange={setView}
    properties={Object.keys(visible).map(key => ({ id: key, label: key, visible: visible[key as keyof typeof visible] }))}
    onToggleProperty={(key, show) => setVisible({ ...visible, [key]: show })}
    toggles={[{ id: 'empty', label: 'Show empty groups', checked: empty }]}
    onToggleOption={(_, checked) => setEmpty(checked as boolean)} />
}

function FilterDemo() {
  const [filters, set] = useState<NonNullable<ComponentProps<typeof FilterBar>['filters']>>([{ id: 'status', field: 'Status', operator: 'is', value: 'In Progress' }])
  return <FilterBar filters={filters} availableFilters={[
    { id: 'status', label: 'Status', icon: 'statusInProgress', defaultValue: 'In Progress' },
    { id: 'priority', label: 'Priority', icon: 'priorityHigh', defaultValue: 'High' },
  ].filter(item => !filters.some(f => f.field === item.label))}
    onAdd={filter => set([...filters, filter])} onRemove={id => set(filters.filter(f => f.id !== id))}
    onToggleOperator={(id, operator) => set(filters.map(f => f.id === id ? { ...f, operator } : f))}
    onClear={() => set([])} />
}

export function Styleguide() {
  const [current, setCurrent] = useState('composition')
  const [tab, setTab] = useState('all')
  const [docView, setDocView] = useState('reading')
  const [toggle, setToggle] = useState(true)
  const [check, setCheck] = useState(true)
  const [color, setColor] = useState(LABEL_COLORS[0])
  const [model, setModel] = useState('sonnet')
  const [cmdOpen, setCmdOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const { theme: currentTheme } = useDesignSystem()
  const [theme, setTheme] = useState(currentTheme)
  const [favorite, setFavorite] = useState(false)
  const [layout, setLayout] = useState('List')
  const [date, setDate] = useState<Date | null>(null)
  const [savedView, setSavedView] = useState('')
  const [issue, setIssue] = useState('')
  const body = useRef<HTMLDivElement>(null)
  const create = () => openDialog(close => <NameDialog close={close} title="New issue" save={setIssue} />)
  const saveView = () => openDialog(close => <NameDialog close={close} title="Save view" save={setSavedView} />)
  useHotkey('mod+k', () => setCmdOpen(true))
  useHotkey('?', () => setShortcutsOpen(true))
  useHotkey('c', create)
  useHotkey('f', () => go('menus'))
  useHotkey('g i', () => { location.href = '?in#/inbox' })
  useHotkey('g w', () => { location.href = '?in#/workbench' })

  useEffect(() => {
    const els = [...body.current!.querySelectorAll('.sg-section')]
    const io = new IntersectionObserver(entries => {
      const top = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      if (top) setCurrent(top.target.id.slice(3))
    }, { root: body.current, rootMargin: '0px 0px -70% 0px' })
    els.forEach(el => io.observe(el))
    return () => io.disconnect()
  }, [])
  const go = (id: string) => body.current!.querySelector('#sg-' + id)?.scrollIntoView({ block: 'start' })

  const sidebar = (
      <Sidebar id="styleguide" className="sg-side" label="Design system">
        <div className="side-head"><LeganLogo size={18} /><span className="side-title">Legan design system</span></div>
        {SECTIONS.map(([gid, glabel, items]) => (
          <div key={gid}>
            <div className="sg-group">{glabel}</div>
            {items.map(([id, label]) => (
              <button key={id} className="nav-item" aria-current={current === id ? 'page' : undefined} onClick={() => go(id)}>{label}</button>
            ))}
          </div>
        ))}
      </Sidebar>
  )
  return (
    <DesignSystemProvider theme={theme}>
      <Frame className="sg" sidebar={sidebar}>
        <Panel title="Design system" bodyClassName="sg-body" bodyRef={body} actions={<>
          <SegmentedControl label="Theme" options={[{ id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }]} value={theme} onChange={setTheme as (id: string) => void} />
          <Button className="sg-open" kind="ghost" href="?in#/issues" aria-label="Open the app"><Icon name="arrowRight" /><span>Open the app</span></Button>
        </>}>
          <div className="sg-section sg-composition" id="sg-composition"><Composition local /></div>

          <Section id="color" title="Color" text="Neutral grays carry the product. Jade marks action and selection only. Click a swatch to copy its token.">
            <Card title="Text contrast"><ContrastPicker /></Card>
            {COLORS.map(([group, tokens]) => (
              <Card key={group} title={group}><ColorGroup tokens={tokens} /></Card>
            ))}
          </Section>

          <Section id="type" title="Typography" text="Text sizes and weights from the active theme. Choose a row to copy its size token.">
            <Card><TypeScale /></Card>
          </Section>

          <Section id="layout" title="Layout and spacing" text="Shared dimensions keep headers, toolbars and rows aligned.">
            <Card title="Spacing scale"><SpacingScale /></Card>
            <Card title="Component dimensions"><SpacingTable /></Card>
          </Section>

          <Section id="shape" title="Radius and elevation">
            <div className="sg-grid">
              <Card title="Radius"><Radii /></Card>
              <Card title="Elevation"><Shadows /></Card>
            </div>
          </Section>

          <Section id="motion" title="Motion" text="Click a track to compare easing curves at a common speed.">
            <Card title="Easing curves"><Easings /></Card>
            <Card title="Durations"><DurationTokens /></Card>
          </Section>

          <Section id="icons" title="Icons" text={`${Object.keys(icons).length} icons traced from the screens. Click one to copy its name.`}>
            <Card><IconGrid /></Card>
          </Section>

          <Section id="atoms" title="Atoms and primitives" text="Foundational typography, 4px spacing layout primitives, dividers and loading indicators.">
            <div className="sg-grid">
              <Card title="Text scale"><Stack gap={2}>
                <Text tone="heading" size="lg" weight="semibold">Heading text</Text>
                <Text>Primary body copy at 13px with optical line height.</Text>
                <Text tone="muted">Muted metadata and secondary helper copy.</Text>
                <Inline gap={3}><Text tone="caption" size="xs">Caption 12px</Text><Text mono>ADV-92</Text><Text tone="accent" weight="medium">Legan Green</Text></Inline>
              </Stack></Card>
              <Card title="Stack, Inline, Divider and Spinner"><Stack gap={3}>
                <Inline gap={2}><Badge tone="accent">Atom</Badge><Divider orientation="vertical" style={{ height: 14 }} /><Text tone="muted">Spacing scale</Text><Divider orientation="vertical" style={{ height: 14 }} /><Spinner size={14} label="Syncing" /><Text tone="caption" size="xs">Syncing…</Text></Inline>
                <Divider label="or" />
                <Inline gap={2}><Spinner size={12} /><Spinner size={14} tone="accent" /><Spinner size={18} tone={'heading' as string as ComponentProps<typeof Spinner>['tone']} /></Inline>
              </Stack></Card>
            </div>
          </Section>

          <Section id="buttons" title="Buttons and groups" text="Pills at 28px. Press scales to .96. An open menu keeps its button highlighted.">
            <div className="sg-grid">
              <Card title="Kinds">
                <Inline wrap>
                  <Button kind="primary" onClick={create}>Create issue</Button>
                  <Button onClick={saveView}>Save view</Button>
                  <Button kind="ghost" icon="plus" onClick={create}>New issue</Button>
                  <Button kind="danger" disabled={!issue} onClick={() => setIssue('')}>Delete</Button>
                  <Button disabled>Disabled</Button>
                </Inline>
                {issue && <Text>{issue}</Text>}
              </Card>
              <Card title="Split button and groups"><div className="sg-row">
                <SplitButton variant="primary" onClick={() => toast('Created')} menuItems={[{ id: 'open', label: 'Create and open', onSelect: () => toast('Created and opened') }, { id: 'more', label: 'Create more', onSelect: () => toast('Ready for next') }]}>Create issue</SplitButton>
                <ButtonGroup ariaLabel="View controls">{['List', 'Board', 'Timeline'].map(view => (
                  <Button key={view} aria-pressed={layout === view} onClick={() => setLayout(view)}>{view}</Button>
                ))}</ButtonGroup>
              </div></Card>
              <Card title="Sizes and keys"><div className="sg-row"><Button kind="primary" size="sm" onClick={() => toast('Small button')}>Small</Button><Button kind="primary" onClick={create} kbd="C">Create new issue</Button><Button size="lg" kind="secondary" onClick={() => toast('Large button')}>Large</Button></div></Card>
              <Card title="Icon buttons"><div className="sg-row"><IconButton icon="filter" label="Filter" keys="F" onClick={() => go('menus')} /><IconButton icon="display" label="Display" kind="secondary" onClick={() => go('menus')} /><IconButton icon="compose" label="New issue" keys="C" kind="tinted" onClick={create} /><IconButton icon="star" label="Favorite" pressed={favorite} onClick={() => setFavorite(!favorite)} /></div></Card>
            </div>
          </Section>

          <Section id="fields" title="Fields, select and composer">
            <div className="sg-grid">
              <Card title="Inputs, Field and prefix fields"><Stack gap={3}>
                <Field label="Issue title" description="Keep it short and actionable" required><Input placeholder="Draft the client tax alert" /></Field>
                <PrefixInput aria-label="Workspace URL" prefix="task.legan.app/" defaultValue="kestrelco" />
                <PrefixInput aria-label="Filter by name" icon="search" placeholder="Filter by name…" clearable />
                <Field label="Work email" error="Enter a valid email address"><Input invalid defaultValue="lan@" /></Field>
                <Textarea aria-label="Description" rows={2} placeholder="Add a short description…" />
              </Stack></Card>
              <Card title="Select, toggle and checkbox"><div className="sg-stack">
                <div className="sg-row"><Select ariaLabel="Model" value={model} onChange={setModel} options={[{ value: 'sonnet', label: 'Legan Fast' }, { value: 'opus', label: 'Legan Deep' }]} /><Toggle checked={toggle} onChange={setToggle} label="Notifications" /><Checkbox checked={check} onChange={setCheck} label="Select" /></div>
                <span className="sg-note">Press Space to toggle the focused control.</span>
                <Field label="Label color" error={isHexColor(color) ? undefined : 'Enter a six-digit hex color.'}>
                  <ColorField value={color} onChange={setColor} preview={<Chip dot={isHexColor(color) ? color : 'var(--caption)'}>Email</Chip>} />
                </Field>
              </div></Card>
            </div>
            <Card title="Composer"><Composer variant="prompt" placeholder="What would you like to work on?" modes={[{ id: 'chat', label: 'Chat', icon: 'agent' }, { id: 'code', label: 'Work', icon: 'railWorkbench' }]} onSubmit={t => toast('Sent ' + t)} /></Card>
          </Section>

          <Section id="chips" title="Tabs, chips and badges">
            <div className="sg-grid">
              <Card title="Tabs"><Tabs tabs={[{ id: 'all', label: 'All issues' }, { id: 'active', label: 'Active', count: 4 }, { id: 'backlog', label: 'Backlog' }]} value={tab} onChange={setTab} /></Card>
              <Card title="Segmented control"><SegmentedControl label="View" options={[{ id: 'reading', label: 'Reading' }, { id: 'layout', label: 'Layout' }]} value={docView} onChange={setDocView} /></Card>
              <Card title="Chips, badges and relations"><div className="sg-row"><LabelChip id="email" /><LabelChip id="audience" /><Chip icon="draftDoc">Draft</Chip><Badge tone="accent">Admin</Badge><Badge>2</Badge><Badge dot /><RelationChip type="parent" issueId="ADV-1" title="Tax alert" progress={{ done: 1, total: 3 }} /></div></Card>
              <Card title="Keys"><div className="sg-row"><Kbd>⌘</Kbd><Kbd>K</Kbd><Kbd>G</Kbd><Kbd>I</Kbd><Kbd kind="plain">Esc</Kbd></div></Card>
            </div>
          </Section>

          <Section id="identity" title="Avatars and mark">
            <Card><div className="sg-row"><Avatar id="mv" size={24} /><Avatar id="ln" size={24} /><Avatar id="hp" size={24} /><Avatar id="tn" size={24} /><AvatarStack ids={['mv', 'ln', 'hp', 'tn']} size={20} /><WorkspaceAvatar size={24} /><LeganLogo size={24} /><LeganLogo size={40} /><ModelLogo model="claude" size={24} /><ModelLogo model="gpt-5" size={24} /><ModelLogo model="gemini" size={24} /></div></Card>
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
                <div className="sg-row"><MentionChip kind="person" label="Lan Nguyễn" avatarId="ln" /><MentionChip kind="issue" label="ADV-1" /><MentionChip kind="project" label="Tax alert" /><InlineCode>--accent</InlineCode></div>
                <div className="sg-row"><ResourceLink title="PR #3545" subtitle="Merged" icon="railReviews" tone="review" /><ResourceLink title="Launch brief" subtitle="Document" icon="documents" /></div>
              </div></Card>
              <Card title="Code block"><CodeBlock language="jsx" code={'import { Button, CommandMenu } from \'../../design-system\''} /></Card>
            </div>
          </Section>

          <Section id="menus" title="Menus, filters and pickers" text="Anchored to the trigger with a 4px gap, 32px rows, type to filter, arrows and Enter, Esc closes.">
            <div className="sg-grid">
              <Card title="Menu, context menu and hover card"><div className="sg-row">
                <MenuDemo />
                <ContextMenu items={[{ id: 'save', label: 'Save view', icon: 'views', onSelect: saveView }, { id: 'new', label: 'New issue', icon: 'plus', onSelect: create }]}>
                  <Button kind="secondary" onClick={saveView}>Right-click for actions</Button>
                </ContextMenu>
                <HoverCard content={<Stack gap={1}><Inline gap={2}><StatusIcon status="in-review" /><Text mono>ADV-1</Text></Inline><Text weight="medium">Draft the client tax alert</Text><Text tone="caption" size="xs">Assigned to Lan Nguyễn</Text></Stack>}>
                  <Button kind="ghost">Hover for peek</Button>
                </HoverCard>
              </div></Card>
              <Card title="Filter bar"><FilterDemo /></Card>
              <Card title="Date picker"><DatePicker inline value={date} onChange={setDate} /></Card>
              <Card title="Display popover"><DisplayDemo /></Card>
            </div>
          </Section>

          <Section id="dialogs" title="Dialogs, commands and bars">
            <Card><div className="sg-stack">
              <div className="sg-row">
                <Button onClick={saveView}>Open dialog</Button>
                {savedView && <Text>Saved {savedView}</Text>}
                <Button onClick={() => setCmdOpen(true)} kbd="⌘ K">Command menu</Button>
                <Button onClick={() => setShortcutsOpen(true)} kbd="?">Shortcuts</Button>
                <Button onClick={() => toast('ADV-1 selected', { action: 'View', onAction: () => go('lists') })}>Show toast</Button>
                <Tooltip label="Tooltips wait 1s" keys="?"><Button onClick={() => setShortcutsOpen(true)}>Hover for shortcut</Button></Tooltip>
              </div>
              <Button kind="ghost" onClick={() => go('lists')}>Select a row to try bulk actions</Button>
            </div></Card>
            <CommandMenu open={cmdOpen} onClose={() => setCmdOpen(false)} items={[{ id: 'new', group: 'Issues', label: 'Create new issue…', icon: 'plus', shortcut: 'C', onSelect: create }, { id: 'proj', group: 'Projects', label: 'Open projects', icon: 'projects', onSelect: () => { location.href = '?in#/projects' } }]} />
            <ShortcutSheet open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} groups={[{ title: 'General', items: [{ label: 'Command menu', keys: '⌘ K' }, { label: 'New issue', keys: 'C' }] }, { title: 'Navigation', items: [{ label: 'Go to Inbox', keys: 'G then I' }, { label: 'Go to Work', keys: 'G then W' }] }]} />
          </Section>

          <Section id="lists" title="Lists, boards and tables" text="Group head 36px with a round add button 8px from its edge; rows 44px; sub-issues nest with a connector.">
            <Card className="flush"><ListDemo /></Card>
            <Card title="Virtual list, 1,000 rows"><div className="sg-vlist"><VirtualList role="list" aria-label="Contracts" items={CONTRACTS} itemKey={contractKey}
              renderItem={(c, i, position) => <IssueRow key={c.id} role="listitem" {...position} id={c.id} title={c.title} status="todo" />} /></div></Card>
            <div className="sg-grid">
              <Card title="Property list"><PropertyList><PropertySection title="Properties"><PropertyRow icon={<StatusIcon status="todo" />} label="Status" placeholder="Todo" /><PropertyRow icon={<PriorityIcon priority="high" />} label="Priority" placeholder="High" /></PropertySection></PropertyList></Card>
              <Card title="Settings card"><SettingsSection><SettingsCard><SettingsRow label="Workspace name" description="Shown across teams" control="Kestrel Co" /><SettingsRow label="Announcements" locked /></SettingsCard></SettingsSection></Card>
            </div>
            <Card title="Activity timeline"><ActivityTimeline title="Activity"><ActivityItem actor="mv" actorName="Tuấn Đỗ" action="created this issue" time="2h ago" /><ActivityItem actor="ln" actorName="Lan Nguyễn" action="commented" time="1h ago">Looks ready for final review.</ActivityItem></ActivityTimeline></Card>
          </Section>

          <Section id="work" title="Work, diff and timeline">
            <div className="sg-grid">
              <Card title="Work session and approval"><div className="sg-stack">
                <WorkSessionItem title="Draft the client tax alert" subtitle="Checking recipient list" status="running" icon="server" active />
                <WorkSessionTree items={[{ id: 'list', title: 'Check the 248 recipients', subtitle: 'Compared both lists', icon: 'server', children: [{ id: 'dedupe', title: 'Remove duplicates', subtitle: 'Reading recipients.csv', status: 'running', icon: 'server' }, { id: 'split', title: 'Split by plan', subtitle: '3 segments ready', unread: true, icon: 'server' }] }]} />
                <RunStep title="Read audience segment" detail="248 contacts" status="done" duration="0.8s" />
                <ApprovalCard title="Approve 248 recipients" summary="Excludes 12 unsubscribed contacts" onApprove={() => toast('Approved')} onReject={() => toast('Rejected')} />
              </div></Card>
              <Card title="Diff view"><DiffView filename="app/src/tokens.css" additions={2} deletions={1} hunks={[{ header: '@@ -1,3 +1,4 @@', lines: [{ type: 'context', oldNum: 1, newNum: 1, text: ':root {' }, { type: 'remove', oldNum: 2, newNum: null!, text: '  --accent: #5e6ad2;' }, { type: 'add', oldNum: null!, newNum: 2, text: '  --accent: #288164;' }, { type: 'add', oldNum: null!, newNum: 3, text: '  --accent-hover: #207056;' }] }]} /></Card>
            </div>
            <Card title="Roadmap timeline"><Timeline columns={['Q1', 'Q2', 'Q3', 'Q4']} todayPercent={38}><TimelineRow label="Q1 Launch" icon="projects"><TimelineBar startPercent={8} widthPercent={44} progress={65} label="Q1 Launch" tone="accent" /><MilestoneMarker percent={52} label="GA" /></TimelineRow></Timeline></Card>
          </Section>

          <Section id="empty" title="Empty states, banners and skeletons" text="Linear isometric empty states, notice callouts, footer bars and loading skeletons.">
            <div className="sg-stack">
              <Banner compact actionLabel="Show options" onAction={() => toast('Display options')}>1 issue hidden by display options</Banner>
              <Callout tone="accent" title="Linear source of truth">Legan uses Linear’s layout, motion and interaction patterns with Legan logo, Work naming and Legan Green.</Callout>
              <Card title="Skeleton rows" className="flush"><SkeletonRow /><SkeletonRow /></Card>
              <Card className="flush"><div style={{ height: 320 }}><EmptyState illustration="issues" variant="feature" title="Active issues" text="Active issues represent work that is currently in flight or should be worked on next."><Button kind="primary" onClick={create}>Create new issue <EmptyChord keys={['C']} /></Button><Button onClick={() => go('composition')}>Documentation</Button></EmptyState></div></Card>
            </div>
          </Section>

          <Section id="pages" title="Real pages" text="The working app, built only from this system. Each opens signed in with demo data.">
            <div className="sg-pages">{PAGES.map(([name, note, href]) => (
              <a key={name} className="sg-page" href={href}><b>{name}</b><small>{note}</small><Icon name="arrowRight" /></a>
            ))}</div>
          </Section>
        </Panel>
      </Frame>
    </DesignSystemProvider>
  )
}
