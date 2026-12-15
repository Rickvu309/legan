import { expect, fn, userEvent, within } from 'storybook/test'
import { Timeline, TimelineRow, TimelineBar, MilestoneMarker } from './Timeline.jsx'

export default {
  title: 'Organisms/Layout/Timeline',
  id: 'layout-timeline',
  component: Timeline,
  subcomponents: { TimelineRow, TimelineBar, MilestoneMarker },
  args: { columns: ['Q1 2026', 'Q2 2026', 'Q3 2026', 'Q4 2026'], todayPercent: 54, onBarClick: fn(), onMilestoneClick: fn() },
  argTypes: {
    columns: { control: 'object', description: 'Equal-width column labels across the track: months or quarters.' },
    todayPercent: { control: { type: 'range', min: 0, max: 100 }, description: 'Where today falls across the track, 0-100. Omit to hide the line.' },
    children: { control: false, description: 'TimelineRow elements, each holding TimelineBar and MilestoneMarker.' },
    onBarClick: { description: 'Story helper: receives the clicked project name.' },
    onMilestoneClick: { description: 'Story helper: receives the clicked milestone name.' },
    className: { table: { disable: true } },
  },
  render: ({ onBarClick, onMilestoneClick, ...args }) => (
    <Timeline {...args}>
      <TimelineRow label="Client intake portal" sublabel="Ops, 3 milestones" icon="project">
        <TimelineBar startPercent={4} widthPercent={44} label="Client intake portal" progress={100} tone="review" onClick={() => onBarClick('Client intake portal')} />
        <MilestoneMarker percent={27} label="Discovery" completed onClick={() => onMilestoneClick('Discovery')} />
        <MilestoneMarker percent={38} label="Launch" completed onClick={() => onMilestoneClick('Launch')} />
      </TimelineRow>
      <TimelineRow label="Matter review agent" sublabel="Work, 2 milestones" icon="agent">
        <TimelineBar startPercent={30} widthPercent={45} label="Matter review agent" progress={48} tone="accent" onClick={() => onBarClick('Matter review agent')} />
        <MilestoneMarker percent={53} label="Beta" completed onClick={() => onMilestoneClick('Beta')} />
        <MilestoneMarker percent={65} label="General availability" onClick={() => onMilestoneClick('General availability')} />
      </TimelineRow>
      <TimelineRow label="Billing migration" sublabel="Finance, at risk" icon="finance">
        <TimelineBar startPercent={58} widthPercent={36} label="Billing migration" progress={12} tone="pending" onClick={() => onBarClick('Billing migration')} />
        <MilestoneMarker percent={80} label="Data cutover" onClick={() => onMilestoneClick('Data cutover')} />
      </TimelineRow>
    </Timeline>
  ),
  parameters: { layout: 'padded', docs: { description: { component: 'Linear’s project timeline: a label column beside a time track with column lines, a Legan Green today line, project bars that fill with progress, and milestone diamonds (filled when completed).' } } },
}

export const Playground = {}

export const Tones = {
  render: args => (
    <Timeline columns={['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']} todayPercent={args.todayPercent}>
      {['accent', 'review', 'pending', 'error', 'muted'].map((tone, i) => (
        <TimelineRow key={tone} label={tone[0].toUpperCase() + tone.slice(1)} icon="project">
          <TimelineBar startPercent={i * 10} widthPercent={50} label={`Tone ${tone}`} progress={30 + i * 15} tone={tone} />
        </TimelineRow>
      ))}
    </Timeline>
  ),
}

export const Interactive = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Milestone General availability' }))
    await expect(args.onMilestoneClick).toHaveBeenCalledWith('General availability')
    await userEvent.click(c.getByRole('button', { name: 'Billing migration 12% done' }))
    await expect(args.onBarClick).toHaveBeenCalledWith('Billing migration')
  },
}
