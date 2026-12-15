import { expect, fn, userEvent, within } from 'storybook/test'
import { ActivityTimeline, ActivityItem } from './ActivityTimeline.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { AvatarStack } from '../../components/data-display/Avatar/Avatar.jsx'
import { Chip } from '../../components/data-display/Chip/Chip.jsx'
import { StatusIcon } from '../../components/data-display/Status/Status.jsx'

export default {
  title: 'Layout/ActivityTimeline',
  component: ActivityTimeline,
  subcomponents: { ActivityItem },
  args: { title: 'Activity', onUnsubscribe: fn() },
  argTypes: {
    title: { description: 'Section heading.' },
    actions: { control: false, description: 'Nodes on the right of the heading, such as Unsubscribe and the subscribers.' },
    footer: { control: false, description: 'Below the timeline, usually the comment box.' },
    children: { table: { disable: true } }, className: { table: { disable: true } },
    onUnsubscribe: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: 'An issue\'s Activity: compact event rows on a thin timeline (avatar, actor, action, time) and Raised comment cards with a header, a formatted body and reactions.' } } },
  decorators: [Story => <div style={{ width: 620, padding: 16, background: 'var(--panel)' }}><Story /></div>],
}

const headActions = onUnsubscribe => <><Button kind="ghost" size="sm" onClick={onUnsubscribe}>Unsubscribe</Button><AvatarStack ids={['mv', 'ln']} size={20} /></>
const composer = (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 82, padding: '12px 14px', borderRadius: 'var(--r-card)', background: 'var(--raised)', boxShadow: '0 0 0 .5px var(--hairline), var(--shadow-control)', fontSize: 14, color: 'var(--caption)' }}>
    Leave a comment…
    <span style={{ display: 'flex', justifyContent: 'flex-end', gap: 4, marginTop: 'auto' }}><IconButton icon="attach" label="Attach a file" size="sm" /><IconButton icon="send" label="Comment" size="sm" /></span>
  </div>
)

export const Playground = {
  render: ({ onUnsubscribe, ...args }) => (
    <ActivityTimeline {...args} actions={headActions(onUnsubscribe)} footer={composer}>
      <ActivityItem actor="mv" action="created the issue" time="5h ago" />
      <ActivityItem actor="legan" action="drafted Q1 launch email, revision 2" time="4h ago" />
    </ActivityTimeline>
  ),
}

export const EventsAndComments = {
  render: ({ onUnsubscribe, ...args }) => (
    <ActivityTimeline {...args} actions={headActions(onUnsubscribe)} footer={composer}>
      <ActivityItem actor="mv" action="created the issue" time="Jan 3" />
      <ActivityItem icon={<StatusIcon status="in-review" />} actorName="Lan Nguyen" action={<>moved from In Progress to <strong>In Review</strong></>} time="Jan 4" />
      <ActivityItem actor="ln" time="Jan 4" actions={<IconButton icon="more" label="Comment actions" size="sm" />}
        reactions={<><Chip as="button" aria-label="Agree, 2 reactions">+1 2</Chip><Chip as="button" icon="check" aria-label="Mark resolved">Resolve</Chip></>}>
        <p>The draft reads well. Two things before we send it:</p>
        <ul>
          <li>Use the <strong>Jan 15</strong> date in the subject line.</li>
          <li>Link the <a href="#/document/q1-brief">Q1 launch brief</a> instead of pasting it.</li>
        </ul>
        <blockquote>Keep it under 150 words.</blockquote>
      </ActivityItem>
      <ActivityItem actor="legan" action="replied" time="Jan 4">
        <p>Updated the subject to <code>Q1 launch: Jan 15</code> and linked the brief. Revision 3 is ready for review.</p>
      </ActivityItem>
      <ActivityItem actor="mv" action="approved the draft" time="Jan 5" />
    </ActivityTimeline>
  ),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('article', { name: 'Comment by Lan Nguyen' })).toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: 'Unsubscribe' }))
    await expect(args.onUnsubscribe).toHaveBeenCalled()
  },
}

export const CompactEvents = {
  render: ({ onUnsubscribe, ...args }) => (
    <ActivityTimeline {...args}>
      <ActivityItem actor="mv" action="created the issue" time="5h ago" />
      <ActivityItem actor="ln" action="set priority to High" time="4h ago" />
      <ActivityItem actor="hp" action="added the label Email" time="3h ago" />
      <ActivityItem icon="calendar" actorName="Legan" action="set the due date to Jan 15" time="2h ago" />
      <ActivityItem actor="tn" action="subscribed" time="1h ago" />
    </ActivityTimeline>
  ),
}
