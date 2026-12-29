import type { ReactNode } from 'react'
import {
  ActivityItem, Avatar, AvatarStack, Badge, Banner, Button, ButtonGroup, Callout, Checkbox, Chip,
  CodeBlock, Collapse, ColorSwatches, Composer, Divider, DocumentCard, EmptyIllustration, Field,
  GroupHead, HealthBadge, Icon, IconButton, Inline, Input, IssueRow, Kbd, LeganLogo, MentionChip, ModelLogo,
  PrefixInput, PriorityIcon, ProgressRing, PropertyRow, RelationChip, ResourceLink, Row,
  SegmentedControl, Select, SelectionBar, SettingsRow, Skeleton, Sparkline, Spinner, SplitButton,
  Stack, StatusIcon, Tabs, Text, Toggle, VirtualList, WorkSessionItem, LABEL_COLORS,
  Card, Cards, PageOutline, PagerLinks, Step, Steps, Tag, Toolbar, ToolbarButton, ToolbarGroup,
} from '../index.ts'
import type { SpaceStep } from '../components/primitives/Stack/Stack.tsx'

const states = ['backlog', 'todo', 'in-progress', 'in-review', 'done']
const marks = ['calendar', 'star', 'projects', 'issues', 'teams', 'link']
const colors = [2, 1, 5, 9].map(i => LABEL_COLORS[i]!)
const squares = [1, 2, 3].map(i => <i key={i} />)
const modes = [{ id: 'list', label: 'List' }, { id: 'board', label: 'Board' }]

function IconSet() {
  return <div className="overview-marks">{marks.map(name => <Icon name={name} size={18} key={name} />)}</div>
}

interface SheetProps {
  children?: ReactNode
  gap?: SpaceStep
  padding?: SpaceStep
}

function Sheet({ children, gap = 2, padding = 2.5 }: SheetProps) {
  return <Stack gap={gap} padding={padding} className="sample-sheet">{children}</Stack>
}

type WindowPart = 'Board' | 'Collection' | 'DataTable' | 'DetailView' | 'Frame' | 'Panel' | 'Rail' | 'Sheet' | 'Sidebar' | 'SidePane' | 'SplitView' | 'Timeline'

interface WindowProps {
  part: WindowPart
}

function Window({ part }: WindowProps) {
  const rail = part === 'Rail' || part === 'Frame'
  const sidebar = part === 'Sidebar' || part === 'Frame'
  const offset = (rail ? 18 : 0) + (sidebar ? 36 : 0)
  return (
    <svg className="sample-window" viewBox="0 0 144 84" fill="var(--field)" aria-hidden="true">
      <rect x=".5" y=".5" width="143" height="83" rx="7" fill="var(--raised)" stroke="var(--field)" />
      {rail && <g fill="var(--muted)">{[11, 25, 39, 53, 73].map(y => <circle key={y} cx="10" cy={y} r="3.5" />)}</g>}
      {sidebar && <g transform={rail ? 'translate(17)' : undefined}>
        <rect x="3" y="4" width="33" height="76" rx="4" fill="var(--shell)" />
        {[11, 26, 35, 44, 53].map((y, i) => <rect key={y} x="8" y={y} width={i === 0 ? 11 : 23} height="3" rx="1.5" fill="var(--status)" />)}
      </g>}
      <rect x={offset + 8} y="9" width="28" height="4" rx="2" fill="var(--caption)" />
      <rect x="117" y="8" width="19" height="6" rx="3" />
      <path d={`M${offset + 6} 21H138`} stroke="var(--rule)" />
      {offset > 0 && <rect x={offset + 6} y="26" width={132 - offset} height="52" rx="3" fill="var(--panel)" />}
      {part === 'Panel' && <rect x="7" y="27" width="130" height="50" fill="var(--shell)" rx="4" />}
      {part === 'Board' && [0, 1, 2].map(i => (
        <g key={i} transform={`translate(${7 + i * 45} 27)`}>
          <circle cx="3" cy="3" r="3" fill={['var(--status)', 'var(--pending)', LABEL_COLORS[5]][i]} />
          <rect x="9" y="1.5" width="16" height="3" rx="1.5" />
          {Array.from({ length: [2, 3, 1][i]! }, (_, j) => <rect key={j} y={11 + j * 14} width="40" height="11" rx="2" fill="var(--shell)" stroke="var(--rule)" />)}
        </g>
      ))}
      {part === 'Timeline' && <>
        <path d="M32 26V78M58 26V78M84 26V78M110 26V78" stroke="var(--rule)" />
        {[8, 37, 74, 56].map((x, i) => <rect key={x} x={x} y={28 + i * 13} width={[52, 64, 51, 29][i]} height="8" rx="3" fill={colors[i]} />)}
      </>}
      {part === 'DetailView' && <>
        {[30, 38, 46, 54].map((y, i) => <rect key={y} x="14" y={y} width={[52, 74, 68, 40][i]} height={i ? 3 : 5} rx="1.5" fill={i ? 'var(--field)' : 'var(--caption)'} />)}
        <rect x="100" y="26" width="38" height="52" rx="3" fill="var(--panel)" />
        {[33, 42, 51].map(y => <rect key={y} x="105" y={y} width="24" height="3" rx="1.5" fill="var(--status)" />)}
      </>}
      {part === 'Sheet' && <>
        {[32, 42, 52, 62, 72].map(y => <rect key={y} x="8" y={y} width="20" height="3" rx="1.5" fill="var(--status)" />)}
        <path d="M34 21.5H143.5V76.5a7 7 0 0 1-7 7H34Z" fill="var(--panel)" stroke="var(--field)" />
        {[31, 41, 47, 53].map((y, i) => <rect key={y} x="42" y={y} width={[44, 58, 52, 34][i]} height={i ? 3 : 5} rx="1.5" fill={i ? 'var(--field)' : 'var(--caption)'} />)}
      </>}
      {part === 'SidePane' && <>
        {[31, 41, 47, 53].map((y, i) => <rect key={y} x="10" y={y} width={[38, 70, 64, 46][i]} height={i ? 3 : 5} rx="1.5" fill={i ? 'var(--field)' : 'var(--caption)'} />)}
        <path d="M94 21V83" stroke="var(--rule)" />
        {[31, 43, 55].map(y => <g key={y}><rect x="101" y={y} width="30" height="3" rx="1.5" fill="var(--caption)" /><rect x="101" y={y + 5} width="18" height="2" rx="1" /></g>)}
      </>}
      {part === 'SplitView' && <>
        <rect x="5" y="25" width="56" height="54" rx="3" fill="var(--panel)" />
        {[32, 40, 48].map((y, i) => <rect key={y} x="10" y={y} width={[40, 34, 44][i]} height="3" rx="1.5" fill="var(--status)" />)}
        <rect x="65" y="25" width="74" height="54" rx="3" fill="var(--panel)" />
        {[31, 39, 45, 51, 57].map((y, i) => <rect key={y} x="71" y={y} width={[38, 60, 54, 60, 42][i]} height={i ? 3 : 4} rx="1.5" fill={i ? 'var(--field)' : 'var(--caption)'} />)}
      </>}
      {['Collection', 'DataTable'].includes(part) && [32, 45, 58, 71].map((y, i) => (
        <g key={y}>
          {part === 'Collection' ? <circle cx="12" cy={y} r="3" fill={colors[i]} /> : <rect x="8" y={y - 2} width="14" height="4" rx="2" />}
          <rect x="27" y={y - 2} width={[48, 36, 52, 31][i]} height="4" rx="2" />
          {part === 'DataTable' && <rect x="90" y={y - 2} width="18" height="4" rx="2" />}
          <circle cx="131" cy={y} r="3.5" fill="var(--status)" />
        </g>
      ))}
    </svg>
  )
}

const samples: Partial<Record<string, ReactNode>> = {
  Avatar: <AvatarStack ids={['ln', 'hp', 'mv']} size={36} />,
  Badge: <Inline gap={2}><Badge>12</Badge><Badge>Beta</Badge><Badge tone="pending">New</Badge></Inline>,
  Button: <Button icon="plus" size="lg">New issue</Button>,
  Checkbox: <Inline gap={4}><Checkbox checked={false} /><Checkbox checked /><Checkbox checked disabled /></Inline>,
  Chip: <Inline gap={1.5}><Chip dot={colors[0]}>Bug</Chip><Chip dot={colors[2]}>Docs</Chip></Inline>,
  Divider: <Divider label="or" />,
  Icon: <IconSet />,
  Input: <Input placeholder="Issue title" readOnly />,
  Kbd: <Inline gap={1}><Kbd>⇧</Kbd><Kbd>⌘</Kbd><Kbd>P</Kbd></Inline>,
  LeganLogo: <LeganLogo size={46} />,
  ModelLogo: <Inline gap={3}>{['claude', 'gpt-5', 'gemini', 'llama'].map(model =>
    <ModelLogo key={model} model={model} size={18} />)}</Inline>,
  PriorityIcon: <Inline gap={3}>{['low', 'medium', 'high', 'urgent'].map(priority =>
    <PriorityIcon key={priority} priority={priority} size={18} />)}</Inline>,
  ProgressRing: <Inline gap={3}>{[25, 50, 75, 100].map(value =>
    <ProgressRing key={value} value={value} label={null} size="lg" />)}</Inline>,
  Skeleton: <Inline gap={3}><Skeleton shape="circle" width={30} /><Stack><Skeleton width={70} /><Skeleton width={48} /></Stack></Inline>,
  Sparkline: <Sparkline data={[2, 3, 3, 7, 5, 6, 5, 9, 12, 8, 10, 10, 14, 13, 17]} width={120} height={40} />,
  Spinner: <Spinner size={24} />,
  Stack: <Inline className="sample-flow" gap={4}><Stack gap={1}>{squares}</Stack><Inline gap={1}>{squares}</Inline></Inline>,
  StatusIcon: <Inline gap={1.5}>{states.map(status => <StatusIcon status={status} size={18} key={status} />)}</Inline>,
  Text: <Text variant="title" tone="heading">Ag</Text>,
  Tag: <Inline gap={1.5}><Tag tone="review" icon="statusInReview">In review</Tag><Tag>Fix</Tag></Inline>,
  Toggle: <Inline gap={4}><Toggle checked={false} /><Toggle checked /></Inline>,

  ButtonGroup: <ButtonGroup>{['star', 'link', 'more'].map(icon => <IconButton key={icon} kind="secondary" icon={icon} />)}</ButtonGroup>,
  IconButton: <IconButton kind="secondary" size="lg" icon="compose" />,
  SplitButton: <SplitButton variant="secondary" icon="plus">Create</SplitButton>,
  Toolbar: <Toolbar label="Formatting"><ToolbarGroup>
    <ToolbarButton icon="bold" label="Bold" pressed /><ToolbarButton icon="italic" label="Italic" /><ToolbarButton icon="bullets" label="Bulleted list" />
  </ToolbarGroup></Toolbar>,
  ColorField: <ColorSwatches colors={colors} value={colors[2]} />,
  Field: <Field label="Project"><Input placeholder="Name" readOnly /></Field>,
  PrefixInput: <PrefixInput icon="search" placeholder="Search" readOnly />,
  Select: <Select options={['Weekly']} value="Weekly" />,
  SegmentedControl: <SegmentedControl options={modes} value="list" />,
  Tabs: <Tabs variant="line" tabs={[{ id: 'All' }, { id: 'Active' }]} value="All" />,
  CodeBlock: <CodeBlock code={'<Button>\n  Save\n</Button>'} copyable={false} />,
  HealthBadge: <HealthBadge health="at-risk" />,
  MentionChip: <MentionChip label="Lan" avatarId="ln" />,
  RelationChip: <RelationChip type="blocks" issueId="ADV-17" />,
  ResourceLink: <ResourceLink title="Brief" icon="docLink" />,
  Banner: <Banner icon="bell">Updates</Banner>,
  Callout: <Callout tone="pending" icon="clock">Due today</Callout>,
  EmptyState: <EmptyIllustration name="issues" size={68} />,
  Collapse: <Stack gap={1}><Inline><Icon name="chevronDown" />Details</Inline><Collapse open><Skeleton width={84} /></Collapse></Stack>,
  DocumentCard: <DocumentCard title="Brief" subtitle="Today" className="sample-doc" />,
  Steps: <Steps><Step title="Connect" /><Step title="Send" /></Steps>,
  Step: <Steps><Step title="Connect" /><Step title="Send" /></Steps>,
  Cards: <Cards style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}><Card title="Quickstart" href="#" icon="book" /></Cards>,
  Card: <Cards style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}><Card title="Quickstart" href="#" icon="book" /></Cards>,
  PageOutline: <PageOutline items={[{ id: 'install', text: 'Install', depth: 2 }, { id: 'macos', text: 'On macOS', depth: 3 }]} active="install" />,
  PagerLinks: <PagerLinks style={{ gridTemplateColumns: 'minmax(0, 1fr)' }} previous={{ title: 'Quickstart', href: '#' }} />,
  GroupHead: <GroupHead label="Todo" count={4} glyph={<StatusIcon status="todo" />} />,
  Row: <Row title="Inbox" leading={<Icon name="railInbox" />} />,
  VirtualList: <Sheet gap={1}><VirtualList items={['Brief', 'Budget', 'Survey']} itemKey={title => title} renderItem={title => <Inline key={title}><Icon name="file" size={12} /><Text size="xs">{title}</Text></Inline>} /></Sheet>,
  HoverCard: <Sheet><Inline><Avatar id="ln" size={24} />Lan Nguyễn</Inline></Sheet>,
  ActionMenu: <Sheet><Inline justify="end"><Icon name="more" /></Inline><Inline><Icon name="edit" />Edit</Inline><Inline><Icon name="trash" />Delete</Inline></Sheet>,
  Menu: <Sheet><Inline><StatusIcon status="todo" />Todo</Inline><Inline><StatusIcon status="in-progress" />In progress</Inline></Sheet>,
  OverlayHost: <Sheet><Inline><Icon name="checkCircle" />Saved<Icon name="close" size={12} /></Inline></Sheet>,
  Popover: <Sheet><Text tone="muted" size="xs">Assignee</Text><AvatarStack ids={['ln', 'hp', 'mv']} size={24} /></Sheet>,
  Tooltip: <Sheet padding={2}><Inline>New issue<Kbd>C</Kbd></Inline></Sheet>,

  Composer: <Composer variant="comment" placeholder="Reply…" footerLeft={<Icon name="attach" />} />,
  FilterBar: <Inline><Icon name="filter" /><Chip dot={colors[2]}>Docs</Chip></Inline>,
  ActivityTimeline: <Stack as="ul" gap={1}>
    <ActivityItem actorName="Lan" action="created" icon="plus" />
    <ActivityItem actorName="Minh" action="edited" icon="edit" />
  </Stack>,
  Board: <Window part="Board" />,
  DataTable: <Window part="DataTable" />,
  ListTools: <Inline gap={1.5}><Input size="sm" placeholder="Search" readOnly /><IconButton kind="secondary" icon="filter" /></Inline>,
  RecordTable: <Window part="DataTable" />,
  Sheet: <Window part="Sheet" />,
  SidePane: <Window part="SidePane" />,
  Tree: <Sheet gap={1}><Inline><Icon name="caretDown" />Invoices</Inline><Inline><span style={{ width: 'var(--space-3)' }} /><Icon name="docRow" />Reminders</Inline></Sheet>,
  DiffView: <code className="sample-diff"><span>- draft</span><span>+ ready</span></code>,
  IssueRow: <IssueRow id="ADV-17" showId={false} title="Launch" status="in-progress" priority="high" />,
  Panel: <Window part="Panel" />,
  PropertyList: <Stack gap={0}>
    <PropertyRow icon={<StatusIcon status="in-review" />}>In review</PropertyRow>
    <PropertyRow icon={<PriorityIcon priority="high" />}>High</PropertyRow>
  </Stack>,
  Rail: <Window part="Rail" />,
  SettingsSection: <SettingsRow label="Alerts" control={<Toggle checked />} size="sm" />,
  Sidebar: <Window part="Sidebar" />,
  Timeline: <Window part="Timeline" />,
  WorkSessionItem: <WorkSessionItem title="Review" status="done" subtitle="Merged" />,
  CommandMenu: <Sheet><Inline><Icon name="search" />Find…</Inline><Divider /><Inline><Icon name="plus" />New issue</Inline></Sheet>,
  ContextMenu: <Sheet><Inline><Icon name="edit" />Edit</Inline><Inline><Icon name="copy" />Copy link</Inline></Sheet>,
  DatePicker: <Sheet><Inline justify="between"><Icon name="arrowLeft" size={12} />May<Icon name="arrowRight" size={12} /></Inline>
    <Inline gap={3}>12 <Badge>13</Badge> 14</Inline></Sheet>,
  ConfirmDialog: <Sheet><Inline>Delete template?</Inline><Inline justify="end"><Button size="sm" kind="ghost">Cancel</Button><Button size="sm" kind="danger">Delete</Button></Inline></Sheet>,
  Dialog: <Sheet><Inline>Delete issue?</Inline><Inline justify="end"><Button size="sm">Delete</Button></Inline></Sheet>,
  FilterPanel: <Sheet><Inline justify="between">Group by<Text tone="muted" size="xs">Phase</Text></Inline><Inline justify="between">Status<Text tone="muted" size="xs">Ready</Text></Inline></Sheet>,
  DisplayPopover: <Sheet padding={2}><Inline><Icon name="display" />Display</Inline><SegmentedControl options={modes} value="board" /></Sheet>,
  SelectionBar: <SelectionBar inline count={3} actions={[{ id: 'copy', label: <Icon name="copy" /> }]} />,
  ShortcutSheet: <Sheet><Inline justify="between">Search<Kbd>/</Kbd></Inline><Inline justify="between">Create<Kbd>C</Kbd></Inline></Sheet>,

  Collection: <Window part="Collection" />,
  FormDialog: <Sheet padding={2}><Inline>New team</Inline><Input placeholder="Name" readOnly size="sm" /></Sheet>,
  Frame: <Window part="Frame" />,
  DetailView: <Window part="DetailView" />,
  SplitView: <Window part="SplitView" />,
}

export interface ComponentSampleProps {
  name: string
}

export function ComponentSample({ name }: ComponentSampleProps) {
  return samples[name]
}

const swatches: Partial<Record<string, ReactNode>> = {
  color: colors.map(value => <i key={value} style={{ backgroundColor: value }} />),
  typography: 'Aa',
  layout: [1, 2, 3, 4, 5].map(step => <i key={step} style={{ width: 'var(--space-' + step + ')' }} />),
  'radius-and-elevation': <><i /><i /></>,
  motion: <svg width="88" height="46" viewBox="0 0 88 46" fill="var(--raised)" stroke="currentColor" strokeWidth="2">
    <path d="M5 41C46 41 23 5 83 5" fill="none" /><circle cx="5" cy="41" r="3" /><circle cx="83" cy="5" r="3" />
  </svg>,
  'motion-lab': <svg width="96" height="38" viewBox="0 0 96 38" fill="currentColor">
    {[0, 1, 2, 3].map(i => <circle key={i} cx={16 + i * 21} cy="19" r="15" opacity={[.1, .25, .55, 1][i]} />)}
  </svg>,
  icons: <IconSet />,
}

export interface FoundationSampleProps {
  token: string
}

export function FoundationSample({ token }: FoundationSampleProps) {
  return <div className={'overview-swatch swatch-' + token}>{swatches[token]}</div>
}
