import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useArrived } from '../../hooks/useArrived.ts'
import { useArgs } from 'storybook/preview-api'
import { Button, Stack, StatusIcon, Text } from '../../index.ts'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { WorkSessionItem, WorkSessionPreview, WorkSessionTree, WorkSessionGroup, WorkSessionFold, WorkSpinner, RunStep, ApprovalCard } from './WorkSession.tsx'
import type { ApprovalStatus, WorkSessionItemProps, WorkSessionStatus, WorkSessionTreeItem } from './WorkSession.tsx'
import { CodeBlock } from '../../components/data-display/CodeBlock/CodeBlock.tsx'
import { expectMotion, expectNoEntranceOnLoad, settled } from '../../testing/motion.ts'

const meta = {
  title: 'Organisms/Layout/Work session',
  id: 'layout-worksession',
  component: WorkSessionItem,
  subcomponents: { WorkSessionPreview, WorkSessionTree, WorkSessionGroup, WorkSessionFold, WorkSpinner, RunStep, ApprovalCard },
  args: { title: 'Tax alert email', subtitle: 'Ready to schedule', status: 'needs-review', unread: false, icon: 'server', active: false, onClick: fn() },
  argTypes: {
    title: { control: 'text', description: 'What the session is about.' },
    subtitle: { control: 'text', description: 'The latest step or the outcome.' },
    statusLabel: { control: 'text', description: 'The word for the state in the row’s accessible name, from the app’s state labels. Without it the row names its mark: Working, Needs input, Lost contact and so on.' },
    done: { control: 'boolean', description: 'The person marked it done. With no state mark or unread dot, the lead slot shows a faint check, so a done child kept under an open parent reads as done.' },
    status: { control: 'inline-radio', options: ['idle', 'running', 'stopping', 'waiting', 'needs-review', 'lost', 'done', 'stopped', 'failed'], description: 'Current state of the run, shown in the lead slot, which every row keeps so titles never move. Running shows a turning arc; stopping holds it still; waiting, queued until a computer can take it, a hollow muted ring; needs-review a filled yellow dot; failed, and lost when the computer dropped out, a red dot: the run ended without finishing. Done and stopped show the kind icon.' },
    unread: { control: 'boolean', description: 'Legan said something the person hasn’t opened yet. Brightens the title and status line, and shows the Inbox’s 6px unread dot when no state mark takes the slot.' },
    icon: { control: 'inline-radio', options: ['server', 'documents'], description: 'Where the session runs, right-aligned.' },
    iconLabel: { control: 'text', description: 'Screen reader text for the icon.' },
    badge: { control: false, table: { type: { summary: 'ReactNode' } }, description: 'A 14px glyph before the icon, such as the status of the issue the session works on.' },
    badgeLabel: { control: 'text', table: { type: { summary: 'string' } }, description: 'Screen reader text for the badge.' },
    action: { control: false, table: { type: { summary: '{ icon, label, onClick }' } }, description: '{ icon, label, onClick }: the row’s one decision, such as Mark as done. It takes the icon’s place on hover and focus.' },
    menu: { control: false, table: { type: { summary: 'MenuItem[] | (event) => MenuItem[]' } }, description: 'Context menu items, or a function that returns them.' },
    preview: { control: false, table: { type: { summary: 'ReactNode' } }, description: 'The hover card beside the row, usually a WorkSessionPreview.' },
    time: { control: 'text', table: { type: { summary: 'string' } }, description: 'A short timestamp at the end of the status line.' },
    pinned: { control: 'boolean', description: 'Kept at the top of its group: a small pin before the badge, hidden while the action shows.' },
    faded: { control: 'boolean', description: 'One quiet line: a parent shown only for context, in the section its child sits in.' },
    active: { control: 'boolean', description: 'The session open in the Panel.' },
    href: { control: 'text', description: 'Opens the session as a link. Without it the title is a button.' },
    onClick: { description: 'Opens the session.' },
    depth: { control: { type: 'number', min: 0, max: 3 }, description: 'Nesting level, 21px each. WorkSessionTree sets it with the tree lines.' },
    expanded: { control: 'boolean', description: 'A parent’s caret: open or folded. Leave unset for a row without children.' },
    onToggle: { description: 'Folds or opens the children.' },
    guides: { table: { disable: true } },
    last: { table: { disable: true } },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'Review the steps in a run before approving an action.' } } },
} satisfies Meta<typeof WorkSessionItem>

export default meta

type Story = StoryObj<typeof meta>

interface Draft {
  question: string
  summary: string
  outcome: string
}

interface StepsProps {
  session: string
  retry: () => void
  recovered: boolean
}

interface RunArgs extends Omit<WorkSessionItemProps, 'title' | 'onClick'> {
  title: string
  onClick: (id: string) => void
  onApprove?: (id: string) => void
  onReject?: (id: string) => void
}

interface RunSession {
  id: string
  title: string
  subtitle?: ReactNode
  status: WorkSessionStatus
}

interface ItemArgs extends Omit<WorkSessionItemProps, 'onClick'> {
  onClick: () => void
}

interface SeedRow {
  id: string
  group?: boolean
  parent?: string
  title: string
  subtitle: string
  status?: WorkSessionStatus
  icon: string
  time: string
  issue?: string
  unread?: boolean
  done?: boolean
}

interface WideRow extends WorkSessionTreeItem {
  title: string
}

const drafts: Record<string, Draft> = {
  launch: { question: 'Send to 248 customers?', summary: 'Tax alert email, Jan 15 at 9:00 AM.', outcome: 'Scheduled for Jan 15' },
  invoices: { question: 'Remind 3 clients?', summary: 'Send each client their December balance on Jan 8.', outcome: 'Scheduled for Jan 8' },
}

function Steps({ session, retry, recovered }: StepsProps): ReactNode {
  switch (session) {
    case 'launch':
      return <>
        <RunStep title="Read issue" detail="ADV-1 Send the tax alert email" duration="0.4s" />
        <RunStep title="Query customers" detail="248 active clients" duration="1.2s">
          <CodeBlock language="sql" copyable={false} code={"select email, first_name\nfrom customers\nwhere plan = 'active';"} />
        </RunStep>
        <RunStep title="Draft email" detail="Meet the new Kestrel Co planner" duration="3.8s">
          Your planner goes live on Jan 15. You can now see the deadlines for all your projects in one place.
        </RunStep>
      </>
    case 'invoices':
      return <>
        <RunStep title="Check overdue invoices" detail="3 open invoices" duration="0.6s">
          INV-041, INV-043 and INV-049
        </RunStep>
        <RunStep title="Draft reminders" detail="3 drafts" defaultOpen>
          Your December invoice is overdue. Please let us know if you need another copy.
        </RunStep>
      </>
    case 'call':
      return <RunStep title="Add call notes" detail="CL-4" defaultOpen>
        Send Thảo the updated onboarding schedule by Friday.
      </RunStep>
    case 'renewal':
      return recovered
        ? <RunStep title="Read contract" detail="renewal.pdf" defaultOpen>Renewal is due on March 1.</RunStep>
        : <>
          <RunStep title="Open contract" status="error" detail="PDF unavailable" />
          <div><Button onClick={retry}>Try again</Button></div>
        </>
    default:
      return undefined
  }
}

function Run({ title, subtitle, onClick, onApprove, onReject }: RunArgs) {
  const [current, select] = useState('launch')
  const [decisions, save] = useState<Record<string, ApprovalStatus>>({})
  const [recovered, recover] = useState(false)
  const sessions: RunSession[] = [
    { id: 'launch', title, subtitle, status: 'needs-review' },
    { id: 'invoices', title: 'December invoices', subtitle: '3 reminders to review', status: 'needs-review' },
    { id: 'call', title: 'Thảo’s client call', subtitle: 'Added notes to CL-4', status: 'done' },
    { id: 'renewal', title: 'Vendor contract', subtitle: recovered ? 'Renews on March 1' : 'Could not open the PDF',
      status: recovered ? 'done' : 'failed' },
  ]
  const draft = drafts[current]
  const decision = decisions[current] || 'pending'
  const decide = (next: ApprovalStatus) => {
    save({ ...decisions, [current]: next })
    if (next === 'approved') onApprove?.(current)
    else onReject?.(current)
  }
  const heading = sessions.find(session => session.id === current)!.title
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignContent: 'start', minHeight: 384, background: 'var(--shell)' }}>
      <Stack as="nav" aria-label="Work sessions" padding={2} gap={0.5} style={{ flex: '1 1 240px' }}>
        <Text as="h2" weight="medium" tone="heading" style={{ padding: 8 }}>Work</Text>
        {sessions.map(session => {
          const result = decisions[session.id]
          const outcome = result === 'approved' ? drafts[session.id]!.outcome : 'Rejected'
          return <WorkSessionItem key={session.id} {...session} active={current === session.id}
            status={result ? 'done' : session.status} subtitle={result ? outcome : session.subtitle}
            onClick={() => { select(session.id); onClick(session.id) }} />
        })}
      </Stack>
      <section aria-label={heading} style={{ flex: '3 1 420px', minWidth: 0, margin: 8, padding: 'clamp(12px, 4%, 32px)', borderRadius: 'var(--r-panel)', background: 'var(--panel)', boxShadow: 'inset 0 0 0 .5px var(--hairline)' }}>
        <Stack gap={3} style={{ maxWidth: 600, margin: '0 auto' }}>
          <Text as="h2" variant="section" tone="heading">{heading}</Text>
          <Stack key={current} gap={0.5}>
            <Steps session={current} recovered={recovered} retry={() => recover(true)} />
          </Stack>
          {draft && <ApprovalCard title={draft.question} summary={draft.summary} status={decision}
            onApprove={() => decide('approved')} onReject={() => decide('rejected')} approveLabel="Approve and schedule" />}
        </Stack>
      </section>
    </div>
  )
}

export const Playground: StoryObj<RunArgs> = {
  argTypes: { active: { control: false }, status: { control: false } },
  render: args => <Run {...args} />,
}

export const SessionItem: StoryObj<ItemArgs> = {
  args: {
    status: 'running', subtitle: 'Drafting the audience list', time: '2m',
    action: { icon: 'clock', label: 'Snooze until it needs you', onClick: fn() },
    preview: <WorkSessionPreview working state="Working" summary="Reading the 248 active clients and dropping the ones who unsubscribed this week." />,
  },
  render: function Item(args) {
    const [, update] = useArgs()
    return <div style={{ width: 'min(100%, 280px)', padding: 8, background: 'var(--shell)' }}>
      <WorkSessionItem {...args} onClick={() => { update({ active: !args.active }); args.onClick() }} />
    </div>
  },
}

export const Interactive: StoryObj<RunArgs> = {
  ...Playground,
  args: { onApprove: fn(), onReject: fn() },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const select = (name: string | RegExp) => userEvent.click(c.getByRole('button', { name }))
    const step = c.getByRole('button', { name: /Query customers/ })
    await expect(step).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(step)
    await expect(step).toHaveAttribute('aria-expanded', 'true')
    await select(/December invoices/)
    await expect(args.onClick).toHaveBeenCalledWith('invoices')
    await expect(c.getByText('Remind 3 clients?')).toBeVisible()
    await select('Reject')
    await expect(args.onReject).toHaveBeenCalledWith('invoices')
    await select(/Tax alert email/)
    await select('Approve and schedule')
    await expect(args.onApprove).toHaveBeenCalledWith('launch')
    await expect(c.getByRole('status')).toHaveTextContent('Approved')
    await select(/December invoices/)
    await expect(c.getByRole('status')).toHaveTextContent('Rejected')
    await select(/Vendor contract/)
    await select('Try again')
    await expect(c.getByText('Renewal is due on March 1.')).toBeInTheDocument()
  },
}

const SEED: SeedRow[] = [
  { id: 'brief', group: true, title: 'Tighten the tax alert brief', subtitle: 'Keep Jan 15, or move to Jan 19?', status: 'needs-review', icon: 'documents', time: '4m' },
  { id: 'list', group: true, title: 'Check the 248 active recipients', subtitle: 'Compared both unsubscribe lists', icon: 'server', time: '1h', issue: 'in-progress' },
  { id: 'dedupe', parent: 'list', title: 'Remove the duplicate addresses', subtitle: 'Reading recipients.csv', status: 'running', icon: 'server', time: 'now' },
  { id: 'domains', parent: 'dedupe', title: 'Check the bounced domains', subtitle: 'Waiting on the list', status: 'running', icon: 'server', time: 'now' },
  { id: 'segments', parent: 'list', title: 'Split recipients by plan', subtitle: '3 segments ready', unread: true, icon: 'server', time: '20m' },
  { id: 'bounces', parent: 'list', title: 'Count last month’s bounces', subtitle: '12 bounced, all on two domains', icon: 'server', time: '2h', done: true },
  { id: 'nda', title: 'Compare the two NDA templates', subtitle: 'The 2025 template adds a three-year term', icon: 'documents', time: '3h' },
  { id: 'email', title: 'Draft the client tax alert', subtitle: 'Revision 2 is ready for Lan’s review', icon: 'server', time: '1d', issue: 'done', done: true },
]

function tree(rows: SeedRow[], inDone: boolean, decorate: (row: SeedRow) => WorkSessionTreeItem) {
  const doneWithParents = (r: SeedRow): boolean => !!r.done && (!r.parent || !rows.some(p => p.id === r.parent) || doneWithParents(rows.find(p => p.id === r.parent)!))
  const here = rows.filter(r => doneWithParents(r) === inDone)
  const ids = new Set(here.map(r => r.id))
  const ghosts = new Map<string, WorkSessionTreeItem>()
  const top: WorkSessionTreeItem[] = []
  const node = (r: SeedRow): WorkSessionTreeItem => ({ ...decorate(r), children: here.filter(c => c.parent === r.id).map(node) })
  for (const r of here) {
    if (r.parent && ids.has(r.parent)) continue
    const parent = r.parent && rows.find(p => p.id === r.parent)
    if (!parent) { top.push(node(r)); continue }
    if (!ghosts.has(parent.id)) {
      ghosts.set(parent.id, { ...decorate(parent), id: parent.id + '-faded', faded: true, children: [] })
      top.push(ghosts.get(parent.id)!)
    }
    ghosts.get(parent.id)!.children!.push(node(r))
  }
  return top
}

function WorkSidebar() {
  const [rows, setRows] = useState(SEED)
  const [active, setActive] = useState('segments')
  const [open, setOpen] = useState(false)
  const [size, setSize] = useState(160)
  const setDone = (id: string, done: boolean) => setRows(all => all.map(r => r.id === id ? { ...r, done } : r))
  const decorate = ({ group, parent, done, issue, ...r }: SeedRow): WorkSessionTreeItem => ({
    ...r,
    done,
    onClick: () => setActive(r.id),
    badge: issue && <StatusIcon status={issue} size={14} />,
    badgeLabel: issue && (issue === 'done' ? 'Issue done' : 'Issue in progress'),
    action: done ? { icon: 'reply', label: 'Mark as not done', onClick: () => setDone(r.id, false) }
      : r.status === 'running' ? { icon: 'clock', label: 'Snooze until it needs you', onClick: () => {} }
      : { icon: 'check', label: 'Mark as done', onClick: () => setDone(r.id, true) },
    menu: [
      done ? { label: 'Mark as not done', icon: 'reply', onSelect: () => setDone(r.id, false) } : { label: 'Mark as done', icon: 'check', onSelect: () => setDone(r.id, true) },
      { label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: () => {} },
    ],
    preview: <WorkSessionPreview state={r.status === 'running' ? 'Working' : 'Finished ' + r.time + ' ago'} working={r.status === 'running'} summary={r.subtitle}
      artifacts={issue ? [{ label: 'ADV-4 Check the launch list', badge: <StatusIcon status={issue} size={14} /> }] : []} />,
  })
  const open_ = tree(rows, false, decorate)
  return (
    <nav aria-label="Work sessions" style={{ display: 'flex', flexDirection: 'column', width: 244, height: 680, padding: '0 12px', background: 'var(--shell)' }}>
      <Text as="h2" weight="medium" tone="heading" style={{ padding: '22px 8px' }}>Work</Text>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <WorkSessionGroup label="Tax alert" action={{ icon: 'compose', label: 'New chat in Tax alert', onClick: () => {} }}>
          <WorkSessionTree items={open_.filter(i => SEED.find(r => r.id === i.id)?.group)} activeId={active} />
        </WorkSessionGroup>
        <WorkSessionTree items={open_.filter(i => !SEED.find(r => r.id === i.id)?.group)} activeId={active} />
      </div>
      <WorkSessionFold label="Done" open={open} onToggle={() => setOpen(o => !o)} size={size} onResize={setSize}>
        <WorkSessionTree items={tree(rows, true, decorate)} activeId={active} />
      </WorkSessionFold>
    </nav>
  )
}

export const Sidebar: Story = {
  parameters: { controls: { disable: true } },
  render: () => <WorkSidebar />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('button', { name: /Split recipients by plan/ })).toHaveAttribute('aria-current', 'page')
    await userEvent.click(c.getAllByRole('button', { name: 'Collapse threads' })[0]!)
    await expect(c.queryAllByRole('button', { name: /Remove the duplicate addresses/ }).filter(b => !b.closest('[inert]'))).toEqual([])
    await userEvent.click(c.getByRole('button', { name: 'Expand threads' }))
    await waitFor(() => expect(c.getByRole('button', { name: /Remove the duplicate addresses/ })).toBeVisible())
    glide(canvasElement, 0, 0)
    await userEvent.click(c.getByRole('button', { name: 'Done' }))
    const done = within(c.getByRole('region', { name: 'Done' }))
    await waitFor(() => expect(done.getByRole('button', { name: /Draft the client tax alert/ })).toBeVisible())
    await expect(done.queryByRole('button', { name: /^Check the 248 active recipients/ })).not.toBeInTheDocument()
    await expect(done.queryByRole('button', { name: /^Count last month’s bounces/ })).not.toBeInTheDocument()
    const parent = c.getByRole('button', { name: /^Check the 248 active recipients/ })
    const child = c.getByRole('button', { name: /^Count last month’s bounces/ })
    await expect(child.closest('.wsess-tree')).toBe(parent.closest('.wsess-tree'))
    await expect(parent.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await expect(lead(child.closest('.wsess-item')).firstElementChild).toHaveClass('wsess-done')
    await expect(lead(parent.closest('.wsess-item')).firstElementChild).not.toHaveClass('wsess-done')
    const edge = c.getByRole('separator', { name: 'Resize Done panel' })
    edge.focus()
    await userEvent.keyboard('{ArrowUp}')
    await expect(edge).toHaveAttribute('aria-valuenow', '176')
    await userEvent.click(c.getAllByRole('button', { name: 'Mark as done' })[0]!)
    await waitFor(() => expect(done.getByRole('button', { name: /Tighten the tax alert brief/ })).toBeVisible())
    await settled(canvasElement, { subtree: true })
    glide(canvasElement, 0, 0)
    await userEvent.click(done.getAllByRole('button', { name: 'Mark as not done' })[0]!)
    await expect(done.queryByRole('button', { name: /Tighten the tax alert brief/ })).not.toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: 'Tax alert' }))
    await expect(c.getByRole('button', { name: /Tighten the tax alert brief/ }).closest('[inert]')).not.toBeNull()
  },
}

const SAME_NAME = [
  { id: 'web-mkt', label: 'Website', hint: 'ADV', rows: [{ id: 'hero', title: 'Rewrite the hero copy', subtitle: 'Two drafts ready', icon: 'documents', time: '5m' }] },
  { id: 'web-fin', label: 'Website', hint: 'FIN', rows: [{ id: 'pricing', title: 'Check the pricing table', subtitle: 'Prices match the plan', icon: 'server', time: '1h' }] },
  { id: 'long', label: 'Customer onboarding for the spring enterprise accounts programme', hint: 'ADV, Jan 15', rows: [] },
]

export const GroupsWithTheSameName: Story = {
  name: 'Groups with the same name',
  parameters: { controls: { disable: true } },
  render: () => (
    <nav aria-label="Work sessions" style={{ width: 244, padding: '12px', background: 'var(--shell)' }}>
      {SAME_NAME.map(g => (
        <WorkSessionGroup key={g.id} label={g.label} hint={g.hint} flipKey={'g-' + g.id}
          action={{ icon: 'compose', label: 'New chat in ' + g.label + ', ' + g.hint, onClick: () => {} }}>
          <WorkSessionTree items={g.rows} />
        </WorkSessionGroup>
      ))}
    </nav>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('group', { name: 'Website, ADV' })).toBeVisible()
    await expect(c.getByRole('group', { name: 'Website, FIN' })).toBeVisible()
    await expect(c.getByRole('button', { name: /^Website\W+ADV$/ })).toHaveAttribute('aria-expanded', 'true')
    const long = c.getByRole('button', { name: /^Customer onboarding.*programme\W+ADV, Jan 15$/ })
    const hint = within(long).getByText('ADV, Jan 15')
    await expect(hint).toBeVisible()
    await expect(hint.getBoundingClientRect().right).toBeLessThanOrEqual(long.getBoundingClientRect().right)
    await expect(hint.scrollWidth).toBeLessThanOrEqual(hint.clientWidth)
    await expect(long.closest('.wsess-group-row')).toHaveAttribute('data-flip-key', 'g-long')
  },
}

const FLIPS: [WorkSessionStatus, boolean][] = [['idle', false], ['running', false], ['needs-review', false], ['failed', false], ['waiting', false], ['done', true], ['done', false]]

function LeadSlot() {
  const [step, setStep] = useState(0)
  const [status, unread] = FLIPS[step]!
  return (
    <Stack gap={3} style={{ width: 244, padding: 12, background: 'var(--shell)' }}>
      <Button size="sm" onClick={() => setStep(n => (n + 1) % FLIPS.length)}>Next state</Button>
      <div>
        <WorkSessionGroup label="Tax alert">
          <WorkSessionTree items={[
            { id: 'flip', title: 'Draft the client tax alert', subtitle: 'Revision 2 is ready', status, unread, icon: 'server', time: '4m' },
            { id: 'read', title: 'Compare the two NDA templates', subtitle: 'The 2025 template adds a term', icon: 'documents', time: '3h' },
            { id: 'new', title: 'Split recipients by plan', subtitle: '3 segments ready', unread: true, icon: 'server', time: '20m' },
          ]} />
        </WorkSessionGroup>
      </div>
    </Stack>
  )
}

const lead = (row: Element | null): Element => row!.getElementsByClassName('wsess-item-lead')[0]!

export const LeadSlotStates: Story = {
  name: 'Lead slot',
  parameters: { controls: { disable: true } },
  render: () => <LeadSlot />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expectNoEntranceOnLoad(canvasElement)
    const title = () => c.getByText('Draft the client tax alert')
    const row = () => title().closest('.wsess-item')
    const left = title().getBoundingClientRect().left
    const label = c.getByText('Tax alert', { selector: '.wsess-group-label' })
    await expect(label.getBoundingClientRect().left).toBe(left)
    await expect(c.getByText('Compare the two NDA templates').getBoundingClientRect().left).toBe(left)
    await expect(lead(row()).firstElementChild).toHaveClass('wsess-item-kind')
    const seen: string[] = []
    for (const [status] of FLIPS.slice(1)) {
      await userEvent.click(c.getByRole('button', { name: 'Next state' }))
      await expect(row()).toHaveClass('is-' + status)
      await expect(title().getBoundingClientRect().left).toBe(left)
      const sub = c.getByText('Revision 2 is ready')
      await expect(Math.abs(sub.getBoundingClientRect().left - left)).toBeLessThanOrEqual(0.5)
      const mark = lead(row()).firstElementChild
      seen.push(mark!.getAttribute('class')!.replace(' fade-in', ''))
      if (!mark!.classList.contains('wsess-item-kind')) await expect(mark).toHaveClass('fade-in')
    }
    await expect(seen).toEqual(['wsess-spinner', 'wsess-dot is-input', 'wsess-dot is-failed', 'wsess-dot is-waiting', 'wsess-dot is-unread', 'wsess-item-kind'])
    const unreadRow = c.getByText('Split recipients by plan').closest('.wsess-item')
    await expect(lead(unreadRow).firstElementChild).toHaveClass('wsess-dot is-unread')
    await expect(getComputedStyle(lead(unreadRow).firstElementChild!).width).toBe('6px')
    await expect(lead(c.getByText('Compare the two NDA templates').closest('.wsess-item')).firstElementChild).toHaveClass('wsess-item-kind')
  },
}

export const SidebarPreviewBeside: Story = {
  name: 'Sidebar, preview beside the list',
  parameters: { controls: { disable: true } },
  render: () => <WorkSidebar />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const row = c.getByRole('button', { name: /^Compare the two NDA templates/ })
    const box = row.closest('.wsess-item')
    await userEvent.hover(row)
    const card = await within(document.body).findByRole('tooltip', {}, { timeout: 1500 })
    await expect(card).toHaveTextContent('The 2025 template adds a three-year term')
    await expect(getComputedStyle(card).pointerEvents).toBe('none')
    await expect(card.getBoundingClientRect().left).toBeGreaterThanOrEqual(box!.getBoundingClientRect().right)
    await userEvent.unhover(row)
  },
}

const center = (el: Element): [number, number] => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] }
function glide(target: Element, x: number, y: number) {
  target.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x + 40, clientY: y + 40, pointerType: 'mouse' }))
}
export const SidebarMarkDone: Story = {
  name: 'Sidebar, mark as done',
  parameters: { controls: { disable: true } },
  render: () => <WorkSidebar />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const group = c.getByRole('group', { name: 'Tax alert' })
    const brief = within(group).getByRole('button', { name: /^Tighten the tax alert brief/ }).closest<HTMLElement>('.wsess-item')!
    const next = within(group).getByRole('button', { name: /^Check the 248 active recipients/ }).closest<HTMLElement>('.wsess-item')!
    const above = c.getByRole('heading', { name: 'Work' })
    const headTop = above.getBoundingClientRect().top
    const button = within(brief).getByRole('button', { name: 'Mark as done' })
    const [x, y] = center(button)
    await userEvent.click(button)
    const ghost = within(group).getByText('Tighten the tax alert brief').closest('[data-flip-key]')!
    await expect(ghost).toHaveClass('exit-ghost')
    await expectMotion(ghost, { property: 'opacity', duration: '--duration-base', easing: '--ease-quad-out' })
    await expectMotion(next, { property: 'transform', duration: '--duration-shift', easing: '--ease-list-shift' })
    await expect(next).toHaveAttribute('data-shifting')
    await expect(getComputedStyle(within(next).getAllByRole('button', { name: 'Mark as done' })[0]!).pointerEvents).toBe('none')
    await settled(canvasElement, { subtree: true })
    await expect(above.getBoundingClientRect().top).toBe(headTop)
    await expect(document.documentElement).toHaveAttribute('data-rows-held')
    const under = document.elementFromPoint(x, y)!
    await expect(under.closest('.wsess-item-action')).toBeNull()
    await userEvent.click(under)
    await expect(c.getByRole('group', { name: 'Tax alert' })).toContainElement(next)
    await expect(next).toHaveClass('is-idle')
    glide(canvasElement, x, y)
    await expect(document.documentElement).not.toHaveAttribute('data-rows-held')
    await expect(document.elementFromPoint(x, y)!.closest('.wsess-item-action')).not.toBeNull()
  },
}

export const SidebarMarkDoneByKey: Story = {
  name: 'Sidebar, mark as done by key',
  parameters: { controls: { disable: true } },
  render: () => <WorkSidebar />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const group = within(c.getByRole('group', { name: 'Tax alert' }))
    const brief = group.getByRole('button', { name: /^Tighten the tax alert brief/ }).closest<HTMLElement>('.wsess-item')!
    within(brief).getByRole('button', { name: 'Mark as done' }).focus()
    await userEvent.keyboard('{Enter}')
    await expect(group.queryByRole('button', { name: /^Tighten the tax alert brief/ })).not.toBeInTheDocument()
    await expect(group.getByRole('button', { name: /^Check the 248 active recipients/ })).toHaveFocus()
    await expect(document.documentElement).not.toHaveAttribute('data-rows-held')
    await expect(canvasElement.getAnimations({ subtree: true }).filter(a => a.id === 'legan-flip')).toEqual([])
  },
}

const pinOf = (row: Element | null) => row!.getElementsByClassName('wsess-item-pin')[0]

export const PinnedRow: Story = {
  parameters: { controls: { disable: true } },
  render: () => (
    <div style={{ width: 'min(100%, 280px)', padding: 8, background: 'var(--shell)' }}>
      <WorkSessionItem title="Weekly revenue digest" subtitle="Runs every Monday" pinned icon="server" action={{ icon: 'check', label: 'Mark as done', onClick: fn() }} />
      <WorkSessionItem title="Tax alert email" subtitle="Ready to schedule" icon="server" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const link = c.getByRole('button', { name: /^Weekly revenue digest/ })
    await expect(link).toHaveAccessibleName(/, Pinned$/)
    const row = link.closest('.wsess-item')
    const pin = pinOf(row)
    await expect(pin).toBeVisible()
    await expect((pin!.firstChild as Element).getBoundingClientRect().width).toBe(12)
    await expect(pinOf(c.getByRole('button', { name: /^Tax alert email/ }).closest('.wsess-item'))).toBeUndefined()
    link.focus()
    await waitFor(() => expect(getComputedStyle(pin!).opacity).toBe('0'))
  },
}

export const LongGroupName: Story = {
  parameters: { controls: { disable: true } },
  render: () => (
    <div style={{ width: 240, padding: 8, background: 'var(--shell)' }}>
      <WorkSessionGroup label="Quarterly planning for the northern region partner accounts" hint="Jan 8" action={{ icon: 'plus', label: 'New chat in this project', onClick: fn() }}>
        <WorkSessionItem title="Draft the partner letter" subtitle="Ready to review" />
      </WorkSessionGroup>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const label = c.getByText('Quarterly planning for the northern region partner accounts')
    const button = c.getByRole('button', { name: 'New chat in this project' })
    const before = label.getBoundingClientRect().right
    button.focus()
    await waitFor(() => expect(getComputedStyle(button.parentElement!).opacity).toBe('1'))
    await expect(label.getBoundingClientRect().right).toBe(before)
    await expect(label.scrollWidth).toBeGreaterThan(label.clientWidth)
    await expect(label.parentElement!.lastElementChild!.getBoundingClientRect().right).toBeLessThan(button.getBoundingClientRect().left)
  },
}

const DONE = Array.from({ length: 20 }, (_, i): WorkSessionTreeItem => ({ id: 'done-' + i, title: 'Finished task ' + (i + 1), subtitle: 'Done', status: 'done' }))

export const DoneFoldWithCount: Story = {
  parameters: { controls: { disable: true } },
  render: () => (
    <div style={{ width: 244, padding: '0 12px', background: 'var(--shell)' }}>
      <WorkSessionFold label="Done" count={DONE.length} open onToggle={fn()} size={216}>
        <WorkSessionTree items={DONE} />
      </WorkSessionFold>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const head = c.getByRole('button', { name: /^Done ?, 20$/ })
    await expect(within(head).getByText('20')).toBeVisible()
    const body = c.getByRole('button', { name: /^Finished task 1\b(?!\d)/ }).closest('.wsess-fold-body')!
    await expect(body.scrollHeight).toBeGreaterThan(body.clientHeight)
    await waitFor(() => expect(getComputedStyle(body, '::after').opacity).toBe('1'))
    await expect(getComputedStyle(body, '::before').opacity).toBe('0')
  },
}

export const GroupArrives: Story = {
  parameters: { controls: { disable: true } },
  render: function Arrives() {
    const [groups, setGroups] = useState(['Tax alert'])
    const arrived = useArrived(groups)
    return (
      <div style={{ width: 244, padding: '0 12px', background: 'var(--shell)' }}>
        <Button size="sm" onClick={() => setGroups(['Q2 planning', ...groups])}>Start a chat in Q2 planning</Button>
        {groups.map(g => (
          <WorkSessionGroup key={g} label={g} flipKey={g} arriving={arrived(g)}>
            <WorkSessionTree items={[{ id: g + '-chat', title: 'First chat in ' + g, subtitle: 'Reading the brief', status: 'running' }]} />
          </WorkSessionGroup>
        ))}
      </div>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expectNoEntranceOnLoad(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Start a chat in Q2 planning' }))
    const fresh = c.getByRole('group', { name: 'Q2 planning' })
    await expectMotion(fresh, { property: 'clip-path', duration: '--duration-shift', easing: '--ease-list-shift' })
    await expect(fresh.getAnimations().filter(a => a.id === 'legan-flip-in').map(a => a.effect!.getTiming().duration).sort()).toEqual([220, 250])
    const old = c.getByRole('group', { name: 'Tax alert' })
    await expect(old.getAnimations().filter(a => a.id === 'legan-flip-in')).toEqual([])
  },
}

export const StoppingHoldsTheSpinner: Story = {
  parameters: { controls: { disable: true } },
  render: function Stopping() {
    const [status, setStatus] = useState<WorkSessionStatus>('running')
    return (
      <div style={{ width: 'min(100%, 280px)', padding: 8, background: 'var(--shell)' }}>
        <WorkSessionItem title="Tax alert email" subtitle="Drafting the audience list" status={status} />
        <Button size="sm" onClick={() => setStatus('stopping')}>Stop</Button>
      </div>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const spinner = lead(c.getByRole('button', { name: /^Tax alert email/ }).closest('.wsess-item')).firstChild as Element
    await expect(spinner).toHaveAttribute('aria-hidden', 'true')
    await expect(spinner.getAnimations({ subtree: true }).some(a => a.playState === 'running')).toBe(true)
    await userEvent.click(c.getByRole('button', { name: 'Stop' }))
    const held = lead(c.getByRole('button', { name: /^Tax alert email/ }).closest('.wsess-item')).firstChild as Element
    await expect(held).toBe(spinner)
    await expect(held).toHaveClass('is-static')
    await expect(held.getAnimations({ subtree: true })).toEqual([])
    await expect(c.getByRole('button', { name: /^Tax alert email/ })).toHaveAccessibleName(/Stopping$/)
  },
}

const colourOf = (token: string) => {
  const probe = document.createElement('span')
  probe.style.color = 'var(' + token + ')'
  document.body.append(probe)
  const colour = getComputedStyle(probe).color
  probe.remove()
  return colour
}

export const MarksDifferAtAGlance: Story = {
  name: 'Lead slot, running, needs you and waiting differ at a glance',
  parameters: { controls: { disable: true } },
  render: () => (
    <div style={{ width: 'min(100%, 280px)', padding: 8, background: 'var(--shell)' }}>
      <WorkSessionItem title="Tax alert email" subtitle="Drafting the audience list" status="running" />
      <WorkSessionItem title="Tighten the tax alert brief" subtitle="Keep Jan 15, or move to Jan 19?" status="needs-review" />
      <WorkSessionItem title="Invoice reminders" subtitle="Waiting for a computer" status="waiting" />
      <WorkSessionItem title="Renewal notice" subtitle="The computer dropped out" status="lost" icon="server" />
      <WorkSessionItem title="Vendor list cleanup" subtitle="Stopped before the end" status="stopped" statusLabel="Stopped before finishing" icon="server" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const markOf = (name: RegExp) => lead(c.getByRole('button', { name }).closest('.wsess-item')).firstElementChild!
    const spinner = markOf(/^Tax alert email/)
    await expect(spinner).toHaveClass('wsess-spinner')
    await expect([...spinner.children].map(shape => shape.getAttribute('class'))).toEqual(['wsess-spinner-track', 'wsess-spinner-arc'])
    const input = getComputedStyle(markOf(/^Tighten the tax alert brief/))
    await expect(input.backgroundColor).toBe(colourOf('--pending'))
    const waiting = getComputedStyle(markOf(/^Invoice reminders/))
    await expect(waiting.backgroundColor).toBe('rgba(0, 0, 0, 0)')
    await expect(waiting.boxShadow).toContain(colourOf('--muted'))
    await expect(waiting.boxShadow).not.toContain(colourOf('--pending'))
    const arc = getComputedStyle(spinner.lastElementChild!)
    await expect(waiting.boxShadow).toContain(arc.stroke)
    await expect(arc.opacity).toBe('1')
    await expect(Math.round(parseFloat(arc.strokeWidth) * spinner.getBoundingClientRect().width / 16 * 4) / 4).toBe(1.5)
    const lost = markOf(/^Renewal notice/)
    await expect(lost).toHaveClass('wsess-dot', 'is-failed')
    await expect(getComputedStyle(lost).backgroundColor).toBe(colourOf('--error'))
    await expect(lost.getAnimations()).toEqual([])
    const scale = (svg: Element) => svg.getBoundingClientRect().width / 16
    const outer = {
      running: spinner.firstElementChild!.getBoundingClientRect().width + 2.12 * scale(spinner),
      input: markOf(/^Tighten the tax alert brief/).getBoundingClientRect().width,
      waiting: markOf(/^Invoice reminders/).getBoundingClientRect().width,
      lost: lost.getBoundingClientRect().width,
    }
    await expect(Object.fromEntries(Object.entries(outer).map(([mark, size]) => [mark, Math.round(size * 4) / 4]))).toEqual({ running: 10, input: 10, waiting: 10, lost: 10 })
    await expect(c.getByRole('button', { name: /^Renewal notice/ })).toHaveAccessibleName(/, Lost contact$/)
    await expect(markOf(/^Vendor list cleanup/)).toHaveClass('wsess-item-kind')
    await expect(c.getByRole('button', { name: /^Vendor list cleanup/ })).toHaveAccessibleName(/, Stopped before finishing$/)
  },
}

export const RunningAndStopping: Story = {
  parameters: { controls: { disable: true } },
  render: () => (
    <div style={{ width: 'min(100%, 280px)', padding: 8, background: 'var(--shell)' }}>
      <WorkSessionItem title="Tax alert email" subtitle="Drafting the audience list" status="running" />
      <WorkSessionItem title="Invoice reminders" subtitle="Stopping…" status="stopping" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const markOf = (name: RegExp) => lead(c.getByRole('button', { name }).closest('.wsess-item')).firstChild as Element
    const held = markOf(/^Invoice reminders ?, Stopping/)
    await expect(held).toHaveClass('is-static')
    await expect(held.getAnimations({ subtree: true })).toEqual([])
    await expect(c.queryAllByRole('img')).toEqual([])
    await expect(markOf(/^Tax alert email ?, Working/).getAnimations({ subtree: true }).length).toBeGreaterThan(0)
  },
}

export const StatusInTheName: Story = {
  parameters: { controls: { disable: true } },
  render: () => (
    <div style={{ width: 'min(100%, 280px)', padding: 8, background: 'var(--shell)' }}>
      {(['running', 'stopping', 'done', 'stopped', 'lost'] satisfies WorkSessionStatus[]).map(status => <WorkSessionItem key={status} title={'Run ' + status} subtitle="Tax alert" status={status} />)}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const said = { running: 'Working', stopping: 'Stopping', done: 'Done', stopped: 'Stopped', lost: 'Lost contact' }
    for (const [status, word] of Object.entries(said)) {
      await expect(c.getByRole('button', { name: new RegExp('^Run ' + status) })).toHaveAccessibleName(new RegExp(', ' + word + '$'))
    }
    await expect(c.queryAllByRole('img')).toEqual([])
  },
}

export const SubtitleFadesOnStatus: Story = {
  parameters: { controls: { disable: true } },
  render: function Steps() {
    const [step, setStep] = useState(1)
    const [status, setStatus] = useState<WorkSessionStatus>('running')
    return (
      <div style={{ width: 'min(100%, 280px)', padding: 8, background: 'var(--shell)' }}>
        <WorkSessionItem title="Tax alert email" subtitle={status === 'running' ? 'Step ' + step + ' of 3' : 'Ready to review'} status={status} />
        <Button size="sm" onClick={() => setStep(s => s + 1)}>Next step</Button>
        <Button size="sm" onClick={() => setStatus('needs-review')}>Finish</Button>
      </div>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const first = c.getByText('Step 1 of 3')
    await expect(first.getAnimations().filter(a => (a as CSSAnimation).animationName === 'fade')).toEqual([])
    await userEvent.click(c.getByRole('button', { name: 'Next step' }))
    const second = c.getByText('Step 2 of 3')
    await expect(second).toBe(first)
    await expect(second.getAnimations().filter(a => (a as CSSAnimation).animationName === 'fade')).toEqual([])
    await userEvent.click(c.getByRole('button', { name: 'Finish' }))
    const done = c.getByText('Ready to review')
    await expectMotion(done, { property: 'opacity', duration: '--duration-base', easing: '--ease-out' })
    await expect(done.getAnimations().find(a => (a as CSSAnimation).animationName === 'fade')!.effect!.getTiming().delay).toBe(0)
  },
}

export const GroupFolds: Story = {
  parameters: { controls: { disable: true } },
  render: () => (
    <div style={{ width: 244, padding: '0 12px', background: 'var(--shell)' }}>
      <WorkSessionGroup label="Tax alert">
        <WorkSessionTree items={[{ id: 'a', title: 'Draft the client tax alert', subtitle: 'Ready to review' }, { id: 'b', title: 'Check the recipients', subtitle: 'Done' }]} />
      </WorkSessionGroup>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const head = c.getByRole('button', { name: 'Tax alert' })
    const caret = head.lastElementChild!
    const body = c.getByText('Draft the client tax alert').closest('.collapse')!
    await userEvent.click(head)
    await expect(head).toHaveAttribute('aria-expanded', 'false')
    await expectMotion(body, { property: 'grid-template-rows', duration: '--duration-shift', easing: '--ease-out' })
    await expectMotion(caret, { property: 'transform', duration: '--duration-shift', easing: '--ease-out' })
    await waitFor(() => expect(body.getBoundingClientRect().height).toBe(0))
    await expect(body).toHaveAttribute('inert')
    await userEvent.click(head)
    await waitFor(() => expect(c.getByText('Check the recipients')).toBeVisible())
  },
}

export const SyncPaused: Story = {
  parameters: { controls: { disable: true } },
  render: () => (
    <div style={{ width: 'min(100%, 280px)', padding: 8, background: 'var(--shell)' }}>
      <WorkSessionItem title="Tax alert email" subtitle="Drafting the audience list" status="running" />
      <div data-sync="paused">
        <WorkSessionItem title="Invoice reminders" subtitle="Waiting for the connection" status="running" />
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const spinnerOf = (name: RegExp) => lead(c.getByRole('button', { name }).closest('.wsess-item')).firstChild as Element
    await expect(spinnerOf(/^Tax alert email/).getAnimations({ subtree: true }).length).toBeGreaterThan(0)
    await expect(spinnerOf(/^Invoice reminders/).getAnimations({ subtree: true })).toEqual([])
  },
}

export const PreviewWorking: Story = {
  parameters: { controls: { disable: true } },
  render: () => (
    <div style={{ width: 'min(100%, 320px)', background: 'var(--raised)' }}>
      <WorkSessionPreview working state="Working" summary="Reading the 248 active clients." />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const state = within(canvasElement).getByText('Working')
    await expect(state).toHaveClass('shimmer-text')
    const [sweep] = state.getAnimations().filter(a => (a as CSSAnimation).animationName === 'shimmer-sweep')
    await expect(sweep).toBeTruthy()
    await expect(sweep!.effect!.getTiming().duration).toBe(2400)
  },
}

const WIDE: WideRow[] = [
  { id: 'run', title: 'Check the 248 active recipients against the unsubscribes', subtitle: 'Reading recipients.csv', status: 'running', icon: 'documents', iconLabel: 'Works on a document', action: { icon: 'clock', label: 'Snooze', onClick: () => {} } },
  { id: 'idle', title: 'Draft the client tax alert for the 248 active clients', subtitle: 'Revision 2 is ready', status: 'idle', icon: 'server', iconLabel: 'Runs on this computer', action: { icon: 'check', label: 'Mark as done', onClick: () => {} } },
  { id: 'pin', title: 'Weekly revenue digest for the finance team', subtitle: 'Runs every Monday', status: 'idle', pinned: true, icon: 'server', iconLabel: 'Runs on this computer' },
  { id: 'ghost', title: 'Parent shown for context', status: 'idle', faded: true, icon: 'documents' },
]

export const TitlesUseTheRow: Story = {
  name: 'Rows, a title uses the whole row',
  parameters: { controls: { disable: true } },
  render: () => (
    <nav aria-label="Work sessions" style={{ width: 244, padding: '12px', background: 'var(--shell)' }}>
      <WorkSessionTree items={WIDE} />
    </nav>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const lineOf = (id: string) => c.getByText(WIDE.find(r => r.id === id)!.title).closest('.wsess-item-line')!
    for (const id of ['run', 'idle']) {
      const title = c.getByText(WIDE.find(r => r.id === id)!.title)
      const box = title.closest('.wsess-item-box')!
      await expect(title.scrollWidth).toBeGreaterThan(title.clientWidth)
      const inner = box.getBoundingClientRect().right - parseFloat(getComputedStyle(box).paddingRight)
      await expect(title.getBoundingClientRect().right).toBeGreaterThanOrEqual(inner - 1)
      const rest = [title.getBoundingClientRect().width, title.scrollWidth]
      title.closest<HTMLElement>('a, button')!.focus()
      await expect(title.closest('.wsess-item')!.matches(':focus-within')).toBe(true)
      await expect([title.getBoundingClientRect().width, title.scrollWidth]).toEqual(rest)
      await expect(getComputedStyle(title).maskImage).toContain('23px')
      title.closest<HTMLElement>('a, button')!.blur()
    }
    await expect(lineOf('idle').firstElementChild!.firstElementChild).toHaveClass('wsess-item-kind')
    await expect(lineOf('run').firstElementChild!.firstElementChild).not.toHaveClass('wsess-item-kind')
    await expect(c.getByRole('button', { name: /^Check the 248.*Works on a document/ })).toBeVisible()
    await expect(lineOf('pin').lastElementChild!.firstElementChild).toHaveClass('wsess-item-pin')
    await expect(lineOf('ghost').firstElementChild!.children).toHaveLength(0)
  },
}

function FocusedRows() {
  const nav = useRef<HTMLElement>(null)
  useEffect(() => { (nav.current!.getElementsByClassName('wsess-item-link')[1] as HTMLElement).focus() }, [])
  return (
    <nav ref={nav} aria-label="Work sessions" style={{ width: 244, padding: '12px', background: 'var(--shell)' }}>
      <WorkSessionTree items={WIDE} />
    </nav>
  )
}

export const TitleFadesUnderAction: Story = {
  name: 'Rows, a title fades under the action',
  parameters: { controls: { disable: true } },
  render: () => <FocusedRows />,
  play: async ({ canvasElement }) => {
    const title = within(canvasElement).getByText(WIDE[1]!.title)
    await waitFor(() => expect(title.closest('.wsess-item')!.matches(':focus-within')).toBe(true))
    await expect(getComputedStyle(title).maskImage).toContain('23px')
  },
}

const opened = fn(), done = fn()
const AREA: WorkSessionTreeItem[] = [
  { id: 'plain', title: 'Short', subtitle: 'Ready', time: '4m', menu: [{ id: 'rename', label: 'Rename' }], onClick: () => opened('plain') },
  { id: 'long', title: 'Check the 248 active recipients against the unsubscribes', subtitle: 'Reading every row of recipients.csv and the unsubscribes', time: '4m', action: { icon: 'check', label: 'Mark as done', onClick: done }, onClick: () => opened('long') },
  { id: 'parent', title: 'Tax alert', subtitle: 'Ready', pinned: true, badge: <StatusIcon status="todo" />, onClick: () => opened('parent'), children: [{ id: 'child', title: 'Subject lines', onClick: () => opened('child') }] },
]

export const RowOpensAnywhere: Story = {
  name: 'Rows, a click anywhere on a row opens it',
  parameters: { controls: { disable: true } },
  render: () => (
    <nav aria-label="Work sessions" style={{ width: 244, padding: 12, background: 'var(--shell)' }}>
      <WorkSessionTree items={AREA} />
    </nav>
  ),
  play: async ({ canvasElement }) => {
    const row = (id: string) => canvasElement.querySelector<HTMLElement>(`[data-flip-key="${id}"]`)!
    const part = (id: string, name: string) => row(id).querySelector<HTMLElement>('.wsess-item-' + name)!
    const missed: string[] = []
    for (const id of ['plain', 'long', 'parent', 'child']) {
      const box = part(id, 'box').getBoundingClientRect(), left = part(id, 'title').getBoundingClientRect().left
      const line = part(id, 'line').getBoundingClientRect()
      for (const [what, x] of [['text', left + 4], ['middle', left + 110], ['right side', box.right - 12]] as const) {
        for (let y = 0; y < box.height; y++) {
          const at = box.top + y + .25
          if (id === 'long' && what === 'right side' && at > line.top - 5 && at < line.bottom + 5) continue
          opened.mockClear()
          const hit = document.elementFromPoint(x, at)
          hit?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
          if (opened.mock.calls.length !== 1 || opened.mock.calls[0]![0] !== id) missed.push(`${id}, ${what}, pixel ${y}`)
        }
      }
      const area = getComputedStyle(part(id, 'link'), '::after')
      await expect([area.width, area.height, area.borderRadius], `${id}: the focus ring goes around the whole row`).toEqual([box.width + 'px', box.height + 'px', getComputedStyle(part(id, 'box')).borderRadius])
    }
    await expect(missed.length, `clicks that didn’t open their row: ${missed.join('; ')}`).toBe(0)

    const root = document.documentElement, link = part('plain', 'link')
    try {
      root.dataset['focus'] = 'key'
      link.focus({ focusVisible: true })
      await expect(link.matches(':focus-visible'), 'the row is focused by key').toBe(true)
      await expect(getComputedStyle(link).outlineStyle, 'no second ring around the title').toBe('none')
      await expect(getComputedStyle(link, '::after').boxShadow, 'the ring around the row').not.toBe('none')
    } finally {
      delete root.dataset['focus']
      link.blur()
    }

    for (const id of ['long', 'parent']) {
      const end = part(id, 'end').getBoundingClientRect(), line = part(id, 'line').getBoundingClientRect()
      await expect([end.right, end.top + end.height / 2], `${id}: the end of the title line`).toEqual([line.right, line.top + line.height / 2])
    }

    const press = async (button: HTMLElement) => {
      opened.mockClear()
      const { left, top, width, height } = button.getBoundingClientRect()
      const hit = document.elementFromPoint(left + width / 2, top + height / 2)
      await expect(button.contains(hit), `${button.getAttribute('aria-label')} lies on top`).toBe(true)
      await userEvent.click(button)
      await expect(opened, 'the row stays closed').not.toHaveBeenCalled()
    }
    done.mockClear()
    await press(within(row('long')).getByRole('button', { name: 'Mark as done' }))
    await expect(done).toHaveBeenCalledTimes(1)
    await press(within(row('parent')).getByRole('button', { name: 'Collapse threads' }))
    await expect(within(row('parent')).getByRole('button', { name: 'Expand threads' })).toHaveAttribute('aria-expanded', 'false')

    const time = part('plain', 'time').getBoundingClientRect()
    const at = { clientX: time.left + 2, clientY: time.top + 8 }
    document.elementFromPoint(at.clientX, at.clientY)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ...at }))
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}
