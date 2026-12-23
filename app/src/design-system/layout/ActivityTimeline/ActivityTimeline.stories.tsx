import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { ActivityTimeline, ActivityItem, type ActivityTimelineProps } from './ActivityTimeline.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { Composer } from '../../components/forms/Composer/Composer.tsx'
import { Avatar, AvatarStack } from '../../components/data-display/Avatar/Avatar.tsx'
import { Chip } from '../../components/data-display/Chip/Chip.tsx'
import { StatusIcon } from '../../components/data-display/Status/Status.tsx'

interface ActivityStoryArgs extends ActivityTimelineProps {
  onUnsubscribe: () => void
}

const meta = {
  title: 'Organisms/Layout/Activity timeline',
  id: 'layout-activitytimeline',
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
  decorators: [Story => <div style={{ width: 'min(620px, 100%)', padding: 'var(--space-4)', background: 'var(--panel)' }}><Story /></div>],
} satisfies Meta<ActivityStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

function Conversation({ onUnsubscribe, children, ...args }: ActivityStoryArgs) {
  const [subscribed, setSubscribed] = useState(true)
  const [comments, setComments] = useState<string[]>([])
  const actions = <>
    <Button kind="ghost" size="sm" onClick={() => {
      if (subscribed) onUnsubscribe()
      setSubscribed(!subscribed)
    }}>{subscribed ? 'Unsubscribe' : 'Subscribe'}</Button>
    <AvatarStack ids={subscribed ? ['mv', 'ln'] : ['ln']} size={20} />
  </>
  const footer = <Composer variant="comment" placeholder="Leave a comment" submitLabel="Comment" leading={<Avatar id="mv" size={18} />}
    onSubmit={message => setComments(previous => [...previous, message])} />
  return (
    <ActivityTimeline {...args} actions={actions} footer={footer}>
      {children}
      {comments.map((message, index) => <ActivityItem key={index} actor="mv" time="Just now"><p>{message}</p></ActivityItem>)}
    </ActivityTimeline>
  )
}

function Reactions() {
  const [agreed, setAgreed] = useState(false)
  const [resolved, setResolved] = useState(false)
  return <>
    <Chip as="button" aria-pressed={agreed} onClick={() => setAgreed(!agreed)}>Agree ({agreed ? 3 : 2})</Chip>
    <Chip as="button" icon="check" aria-pressed={resolved} onClick={() => setResolved(!resolved)}>{resolved ? 'Resolved' : 'Resolve'}</Chip>
  </>
}

export const Playground: Story = {
  render: args => (
    <Conversation {...args}>
      <ActivityItem actor="mv" action="created the issue" time="5h ago" />
      <ActivityItem actor="legan" action="drafted Tax alert email, revision 2" time="4h ago" />
    </Conversation>
  ),
}

export const EventsAndComments: Story = {
  render: args => (
    <Conversation {...args}>
      <ActivityItem actor="mv" action="created the issue" time="Jan 3" />
      <ActivityItem icon={<StatusIcon status="in-review" />} actorName="Lan Nguyễn" action={<>moved from In Progress to <strong>In Review</strong></>} time="Jan 4" />
      <ActivityItem actor="ln" time="Jan 4" reactions={<Reactions />}
        footer={<Composer variant="reply" placeholder="Leave a reply…" submitLabel="Reply" leading={<Avatar id="mv" size={18} />} />}>
        <p>The draft reads well. Two things before we send it:</p>
        <ul>
          <li>Use the <strong>Jan 15</strong> date in the subject line.</li>
          <li>Link the <a href="./?path=/story/pages--document-detail" target="_top">Tax alert brief</a> instead of pasting it.</li>
        </ul>
        <blockquote>Keep it under 150 words.</blockquote>
      </ActivityItem>
      <ActivityItem label="Reply from Legan" actor="legan" action="replied" time="Jan 4">
        <p>Updated the subject to <code>Tax alert: Jan 15</code> and linked the brief. Revision 3 is ready for review.</p>
      </ActivityItem>
      <ActivityItem actor="mv" action="approved the draft" time="Jan 5" />
    </Conversation>
  ),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('article', { name: 'Comment by Lan Nguyễn' })).toBeInTheDocument()
    await expect(c.getByRole('article', { name: 'Reply from Legan' })).toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: 'Unsubscribe' }))
    await expect(args.onUnsubscribe).toHaveBeenCalled()
    await expect(c.getByRole('button', { name: 'Subscribe' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Agree (2)' }))
    await expect(c.getByRole('button', { name: 'Agree (3)' })).toHaveAttribute('aria-pressed', 'true')
    await expect(c.getByRole('textbox', { name: 'Leave a reply…' })).toBeVisible()
    await userEvent.type(c.getByRole('textbox', { name: 'Leave a comment' }), 'Ready to send.')
    await userEvent.click(c.getByRole('button', { name: 'Comment' }))
    await expect(c.getByText('Ready to send.')).toBeVisible()
  },
}

export const CompactEvents: Story = {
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
