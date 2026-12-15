import { useState } from 'react'
import { useArgs } from 'storybook/preview-api'
import { Button, Stack, Text } from '../../index.js'
import { expect, fn, userEvent, within } from 'storybook/test'
import { WorkSessionItem, RunStep, ApprovalCard } from './WorkSession.jsx'
import { CodeBlock } from '../../components/data-display/CodeBlock/CodeBlock.jsx'

export default {
  title: 'Organisms/Layout/Work session',
  id: 'layout-worksession',
  component: WorkSessionItem,
  subcomponents: { RunStep, ApprovalCard },
  args: { title: 'Q1 launch email', subtitle: 'Ready to schedule', status: 'needs-review', time: '2m', active: false, onClick: fn() },
  argTypes: {
    title: { control: 'text', description: 'What the session is about.' },
    subtitle: { control: 'text', description: 'The latest step or the outcome.' },
    status: { control: 'inline-radio', options: ['idle', 'running', 'needs-review', 'done', 'failed'], description: 'Current state of the run.' },
    time: { control: 'text', description: 'Short relative time.' },
    active: { control: 'boolean', description: 'The session open in the Panel.' },
    onClick: { description: 'Opens the session.' },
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

function Run({ title, subtitle, time, onClick, onApprove, onReject }) {
  const [current, select] = useState('launch')
  const [decisions, save] = useState({})
  const [recovered, recover] = useState(false)
  const sessions = [
    { id: 'launch', title, subtitle, time, status: 'needs-review' },
    { id: 'invoices', title: 'December invoices', subtitle: '3 reminders to review', time: '1h', status: 'needs-review' },
    { id: 'call', title: 'Thao’s client call', subtitle: 'Added notes to CL-4', time: 'Yesterday', status: 'done' },
    { id: 'renewal', title: 'Vendor contract', subtitle: recovered ? 'Renews on March 1' : 'Could not open the PDF',
      time: 'Mon', status: recovered ? 'done' : 'failed' },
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
