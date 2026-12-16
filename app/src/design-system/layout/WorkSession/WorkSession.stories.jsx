import { useState } from 'react'
import { useArgs } from 'storybook/preview-api'
import { Button, Stack, Text } from '../../index.js'
import { expect, fn, userEvent, within } from 'storybook/test'
import { WorkSessionItem, WorkSessionTree, WorkSessionGroup, WorkSessionFold, WorkSessionTip, WorkSpinner, RunStep, ApprovalCard } from './WorkSession.jsx'
import { CodeBlock } from '../../components/data-display/CodeBlock/CodeBlock.jsx'

export default {
  title: 'Organisms/Layout/Work session',
  id: 'layout-worksession',
  component: WorkSessionItem,
  subcomponents: { WorkSessionTree, WorkSessionGroup, WorkSessionFold, WorkSessionTip, WorkSpinner, RunStep, ApprovalCard },
  args: { title: 'Q1 launch email', subtitle: 'Ready to schedule', status: 'needs-review', unread: false, icon: 'server', active: false, onClick: fn() },
  argTypes: {
    title: { control: 'text', description: 'What the session is about.' },
    subtitle: { control: 'text', description: 'The latest step or the outcome.' },
    status: { control: 'inline-radio', options: ['idle', 'running', 'needs-review', 'done', 'failed'], description: 'Current state of the run. Running shows the dotted spinner; needs-review a dot.' },
    unread: { control: 'boolean', description: 'Legan said something the person hasn’t opened yet. Shows a dot and brightens the row.' },
    icon: { control: 'inline-radio', options: ['server', 'documents'], description: 'What the session works on, right-aligned.' },
    iconLabel: { control: 'text', description: 'Screen reader text for the icon.' },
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
}

const drafts = {
  launch: { question: 'Send to 248 customers?', summary: 'Q1 launch email, Jan 15 at 9:00 AM.', outcome: 'Scheduled for Jan 15' },
  invoices: { question: 'Remind 3 clients?', summary: 'Send each client their December balance on Jan 8.', outcome: 'Scheduled for Jan 8' },
}

function Steps({ session, retry, recovered }) {
  switch (session) {
    case 'launch':
      return <>
        <RunStep title="Read issue" detail="MKT-1 Send Q1 launch email" duration="0.4s" />
        <RunStep title="Query customers" detail="248 active customers" duration="1.2s">
          <CodeBlock language="sql" copyable={false} code={"select email, first_name\nfrom customers\nwhere plan = 'active';"} />
        </RunStep>
        <RunStep title="Draft email" detail="Meet the new Minh Corp planner" duration="3.8s">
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
        Send Thao the updated onboarding schedule by Friday.
      </RunStep>
    case 'renewal':
      return recovered
        ? <RunStep title="Read contract" detail="renewal.pdf" defaultOpen>Renewal is due on March 1.</RunStep>
        : <>
          <RunStep title="Open contract" status="error" detail="PDF unavailable" />
          <div><Button onClick={retry}>Try again</Button></div>
        </>
  }
}

function Run({ title, subtitle, onClick, onApprove, onReject }) {
  const [current, select] = useState('launch')
  const [decisions, save] = useState({})
  const [recovered, recover] = useState(false)
  const sessions = [
    { id: 'launch', title, subtitle, status: 'needs-review' },
    { id: 'invoices', title: 'December invoices', subtitle: '3 reminders to review', status: 'needs-review' },
    { id: 'call', title: 'Thao’s client call', subtitle: 'Added notes to CL-4', status: 'done' },
    { id: 'renewal', title: 'Vendor contract', subtitle: recovered ? 'Renews on March 1' : 'Could not open the PDF',
      status: recovered ? 'done' : 'failed' },
  ]
  const draft = drafts[current]
  const decision = decisions[current] || 'pending'
  const decide = next => {
    save({ ...decisions, [current]: next })
    if (next === 'approved') onApprove?.(current)
    else onReject?.(current)
  }
  const heading = sessions.find(session => session.id === current).title
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignContent: 'start', minHeight: 384, background: 'var(--shell)' }}>
      <Stack as="nav" aria-label="Work sessions" padding={2} gap={0.5} style={{ flex: '1 1 240px' }}>
        <Text as="h2" weight="medium" tone="heading" style={{ padding: 8 }}>Work</Text>
        {sessions.map(session => {
          const result = decisions[session.id]
          const outcome = result === 'approved' ? drafts[session.id].outcome : 'Rejected'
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

export const Playground = {
  argTypes: { active: { control: false }, status: { control: false } },
  render: args => <Run {...args} />,
}

export const SessionItem = {
  args: { status: 'running', subtitle: 'Drafting the audience list' },
  render: function Item(args) {
    const [, update] = useArgs()
    return <div style={{ width: 'min(100%, 280px)', padding: 8, background: 'var(--shell)' }}>
      <WorkSessionItem {...args} onClick={() => { update({ active: !args.active }); args.onClick() }} />
    </div>
  },
}

export const Interactive = {
  ...Playground,
  args: { onApprove: fn(), onReject: fn() },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const select = name => userEvent.click(c.getByRole('button', { name }))
    const step = c.getByRole('button', { name: /Query customers/ })
    await expect(step).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(step)
    await expect(step).toHaveAttribute('aria-expanded', 'true')
    await select(/December invoices/)
    await expect(args.onClick).toHaveBeenCalledWith('invoices')
    await expect(c.getByText('Remind 3 clients?')).toBeVisible()
    await select('Reject')
    await expect(args.onReject).toHaveBeenCalledWith('invoices')
    await select(/Q1 launch email/)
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

// The Work sidebar as Linear's Workbench lays it out: a project's sessions, one nested under the session it continues,
// the rest after, a tip, and Done folded at the bottom.
const project = [
  { id: 'brief', title: 'Tighten the Q1 launch brief', subtitle: 'Keep Jan 15, or move to Jan 19?', status: 'needs-review', icon: 'documents' },
  {
    id: 'list', title: 'Check the 248 active recipients', subtitle: 'Compared both unsubscribe lists', icon: 'server',
    children: [
      { id: 'dedupe', title: 'Remove the duplicate addresses', subtitle: 'Reading recipients.csv', status: 'running', icon: 'server',
        children: [{ id: 'domains', title: 'Check the bounced domains', subtitle: 'Waiting on the list', status: 'running', icon: 'server' }] },
      { id: 'segments', title: 'Split recipients by plan', subtitle: '3 segments ready', unread: true, icon: 'server' },
    ],
  },
]
const loose = [{ id: 'nda', title: 'Compare the two NDA templates', subtitle: 'The 2025 template adds a three-year term', icon: 'documents' }]
const done = [{ id: 'email', title: 'Draft the Q1 launch email', subtitle: 'Revision 2 is ready for Lan’s review', icon: 'server' }]

function WorkSidebar() {
  const [active, setActive] = useState('segments')
  const [tip, setTip] = useState(true)
  const [open, setOpen] = useState(false)
  const items = list => list.map(i => ({ ...i, onClick: () => setActive(i.id), children: i.children && items(i.children) }))
  return (
    <nav aria-label="Work sessions" style={{ display: 'flex', flexDirection: 'column', width: 244, minHeight: 640, padding: '0 12px', background: 'var(--shell)' }}>
      <Text as="h2" weight="medium" tone="heading" style={{ padding: '22px 8px' }}>Work</Text>
      <div style={{ flex: 1 }}>
        <WorkSessionGroup label="Q1 launch"><WorkSessionTree items={items(project)} activeId={active} /></WorkSessionGroup>
        <WorkSessionTree items={items(loose)} activeId={active} />
      </div>
      {tip && <WorkSessionTip title="Collapse running work" text="Out of the way until it needs you" onAccept={() => setTip(false)} onDismiss={() => setTip(false)} />}
      <WorkSessionFold label="Done" open={open} onToggle={() => setOpen(o => !o)}><WorkSessionTree items={items(done)} activeId={active} /></WorkSessionFold>
    </nav>
  )
}

export const Sidebar = {
  parameters: { controls: { disable: true } },
  render: () => <WorkSidebar />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('button', { name: /Split recipients by plan/ })).toHaveAttribute('aria-current', 'page')
    await userEvent.click(c.getAllByRole('button', { name: 'Collapse threads' })[0])
    await expect(c.queryByRole('button', { name: /Remove the duplicate addresses/ })).not.toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: 'Expand threads' }))
    await expect(c.getByRole('button', { name: /Remove the duplicate addresses/ })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Done' }))
    await expect(c.getByRole('button', { name: /Draft the Q1 launch email/ })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Q1 launch' }))
    await expect(c.queryByRole('button', { name: /Tighten the Q1 launch brief/ })).not.toBeInTheDocument()
  },
}
