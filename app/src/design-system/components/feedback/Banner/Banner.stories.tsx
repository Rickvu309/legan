import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { Button, Row, Stack } from '../../../index.ts'
import { Banner, type BannerTone } from './Banner.tsx'

const TONES: BannerTone[] = ['neutral', 'accent', 'review', 'pending', 'error']
const TEXT: Record<BannerTone, string> = {
  neutral: 'This view is shared with your team.',
  accent: 'Agents can now draft replies from this inbox.',
  review: 'All 12 issues in this cycle are done.',
  pending: 'Sync with Gmail is paused while you are offline.',
  error: 'Couldn’t save the last change. Try again.',
}

const meta = {
  title: 'Molecules/Feedback/Banner',
  id: 'components-feedback-banner',
  component: Banner,
  args: { tone: 'neutral', children: TEXT.neutral, actionLabel: 'Make private', size: 'md', onAction: fn() },
  argTypes: {
    tone: { control: 'inline-radio', options: TONES, description: 'neutral, accent, review (done), pending (warning) or error. pending and error announce as alerts.' },
    icon: { control: 'text', description: 'Icon name. Leave empty for the tone default; null hides it.' },
    children: { control: 'text', description: 'One sentence. Bold the number or object with <b>.' },
    actionLabel: { control: 'text', description: 'Text action after the sentence.' },
    onAction: { description: 'Called when the action is clicked.' },
    onDismiss: { description: 'Shows a close button when set.' },
    dismissLabel: { control: 'text', description: 'Accessible name and tooltip of the close button.' },
    size: { control: 'inline-radio', options: ['md', 'sm'], description: 'Small is a borderless, centered footer bar, as under a board.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'padded' },
  decorators: [Story => <div style={{ maxWidth: 520, margin: '0 auto' }}><Story /></div>],
} satisfies Meta<typeof Banner>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  render: function ShareNotice(args) {
    const [shared, setShared] = useState(true)
    return (
      <Banner {...args} actionLabel={shared ? args.actionLabel : 'Share with team'}
        onAction={() => { setShared(!shared); args.onAction!() }}>
        {shared ? args.children : 'Only you can see this view.'}
      </Banner>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Make private' }))
    await expect(c.getByRole('status')).toHaveTextContent('Only you')
    await userEvent.click(c.getByRole('button', { name: 'Share with team' }))
    await expect(c.getByRole('status')).toHaveTextContent(TEXT.neutral)
  },
}
export const CompactFooterBar: Story = {
  args: { size: 'sm', actionLabel: 'Show issue' },
  render: function HiddenIssue(args) {
    const [visible, setVisible] = useState(false)
    return (
      <>
        {visible && <Row title="Review the launch brief" />}
        <Banner {...args} actionLabel={visible ? 'Hide issue' : args.actionLabel}
          onAction={() => { setVisible(!visible); args.onAction!() }}>
          {visible ? 'All issues visible' : <><b>1 issue</b> hidden by display options</>}
        </Banner>
      </>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Show issue' }))
    await expect(c.getByText('Review the launch brief')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Hide issue' }))
    await expect(c.queryByText('Review the launch brief')).toBeNull()
  },
}
export const Tones: Story = {
  render: () => <Stack>{TONES.map(t => <Banner key={t} tone={t}>{TEXT[t]}</Banner>)}</Stack>,
}

export const Dismissible: Story = {
  args: { tone: 'pending', children: TEXT.pending, actionLabel: 'Retry', onDismiss: fn() },
  render: function SyncNotice({ onAction, onDismiss, ...args }) {
    const [open, setOpen] = useState(true)
    const [synced, setSynced] = useState(false)
    return open ? (
      <Banner {...args} tone={synced ? 'neutral' : args.tone}
        actionLabel={synced ? undefined : args.actionLabel}
        onAction={() => { setSynced(true); onAction!() }}
        onDismiss={() => { onDismiss!(); setOpen(false) }}>
        {synced ? 'Inbox up to date.' : args.children}
      </Banner>
    ) : <Button onClick={() => { setSynced(false); setOpen(true) }}>Show notice</Button>
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Retry' }))
    await expect(args.onAction).toHaveBeenCalledTimes(1)
    await expect(c.getByRole('status')).toHaveTextContent('Inbox up to date.')
    await userEvent.click(c.getByRole('button', { name: 'Dismiss' }))
    await expect(args.onDismiss).toHaveBeenCalledTimes(1)
    await expect(c.queryByRole('status')).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Show notice' }))
    await expect(c.getByRole('alert')).toHaveTextContent(TEXT.pending)
  },
}
