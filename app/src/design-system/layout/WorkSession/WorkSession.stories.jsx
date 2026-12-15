import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { WorkSessionItem, RunStep, ApprovalCard } from './WorkSession.jsx'
import { CodeBlock } from '../../components/data-display/CodeBlock/CodeBlock.jsx'

export default {
  title: 'Organisms/Layout/Work session',
  id: 'layout-worksession',
  component: WorkSessionItem,
  subcomponents: { RunStep, ApprovalCard },
  args: { title: 'Q1 launch email', subtitle: 'Drafting the audience list', status: 'running', time: '2m', active: false, onClick: fn() },
  argTypes: {
    title: { control: 'text', description: 'What the session is about.' },
    subtitle: { control: 'text', description: 'The latest step or the outcome.' },
    status: { control: 'inline-radio', options: ['idle', 'running', 'needs-review', 'done', 'failed'], description: 'Running shows a Legan Green pulse.' },
    time: { control: 'text', description: 'Short relative time.' },
    active: { control: 'boolean', description: 'The session open in the Panel.' },
    onClick: { description: 'Opens the session.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: "Parts of a Work session, from Linear's agent sessions: the sidebar row, foldable run steps and the approval card." } } },
}

const SESSIONS = [
  { id: 's1', title: 'Q1 launch email', subtitle: 'Drafting the audience list', status: 'running', time: '2m' },
  { id: 's2', title: 'Invoice reminders for December', subtitle: 'Ready for your review', status: 'needs-review', time: '1h' },
  { id: 's3', title: 'Summarize Thao’s client call', subtitle: 'Added notes to CL-4', status: 'done', time: 'Yesterday' },
  { id: 's4', title: 'Vendor contract renewal', subtitle: 'Could not open the PDF', status: 'failed', time: 'Mon' },
]

function Run({ onApprove = fn(), onReject = fn(), onOpen = fn() }) {
  const [current, setCurrent] = useState('s1')
  const [decision, setDecision] = useState('pending')
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignContent: 'start', minHeight: 400, background: 'var(--shell)' }}>
      <nav aria-label="Work sessions" style={{ flex: '1 1 240px', minWidth: 0, padding: '12px 8px', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', alignContent: 'start', gap: 2 }}>
        <div style={{ padding: '4px 8px 8px', fontSize: 13, fontWeight: 600, color: 'var(--heading)' }}>Work</div>
        {SESSIONS.map(s => (
          <WorkSessionItem key={s.id} {...s} active={current === s.id} onClick={() => { setCurrent(s.id); onOpen(s.id) }} />
        ))}
      </nav>
      <main style={{ flex: '3 1 420px', minWidth: 0, margin: 8, padding: 'clamp(12px, 4%, 32px)', borderRadius: 'var(--r-panel)', background: 'var(--panel)', boxShadow: 'inset 0 0 0 .5px var(--hairline)', overflow: 'auto' }}>
        <div style={{ maxWidth: 640, margin: '0 auto', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
          <RunStep status="done" title="Read issue" detail="MKT-1 Send Q1 launch email" duration="0.4s" />
          <RunStep status="done" title="Query customers" detail="248 active customers" duration="1.2s">
            <CodeBlock language="sql" copyable={false} code={"select email, first_name\nfrom customers\nwhere plan = 'active';"} />
          </RunStep>
          <RunStep status="done" title="Draft email" detail="Subject: Meet the new Minh Corp planner" duration="3.8s">
            Hi {'{first_name}'}, the new planner is out on Jan 15. Here is what changes for your team.
          </RunStep>
          <RunStep status="running" title="Check brand voice" detail="Comparing with Brand voice" />
          <RunStep status="pending" title="Schedule send" detail="Jan 15, 9:00 AM" />
          <div style={{ marginTop: 12 }}>
            <ApprovalCard
              title="Send to 248 customers?"
              summary="Legan will schedule the Q1 launch email for Jan 15 at 9:00 AM."
              status={decision}
              onApprove={() => { setDecision('approved'); onApprove() }}
              onReject={() => { setDecision('rejected'); onReject() }}
              approveLabel="Approve and schedule"
            />
          </div>
        </div>
      </main>
    </div>
  )
}

// The full Work run: session list, finished and running steps, and the approval gate.
export const Playground = { render: () => <Run /> }

export const SessionItem = {
  render: args => (
    <div style={{ width: 'min(100%, 280px)', padding: 8, background: 'var(--shell)' }}><WorkSessionItem {...args} /></div>
  ),
}

export const Interactive = {
  args: { onApprove: fn(), onReject: fn() },
  render: ({ onApprove, onReject, onClick }) => <Run onApprove={onApprove} onReject={onReject} onOpen={onClick} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const step = c.getByRole('button', { name: /Query customers/ })
    await expect(step).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(step)
    await expect(step).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(c.getByRole('button', { name: /Invoice reminders/ }))
    await expect(args.onClick).toHaveBeenCalledWith('s2')
    await userEvent.click(c.getByRole('button', { name: /Approve and schedule/ }))
    await expect(args.onApprove).toHaveBeenCalled()
    await expect(c.getByRole('status')).toHaveTextContent('Approved')
  },
}
