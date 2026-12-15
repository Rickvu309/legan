import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { Banner } from './Banner.jsx'

const TONES = ['neutral', 'accent', 'review', 'pending', 'error']
const TEXT = {
  neutral: 'This view is shared with your team.',
  accent: 'Agents can now draft replies from this inbox.',
  review: 'All 12 issues in this cycle are done.',
  pending: 'Sync with Gmail is paused while you are offline.',
  error: 'Couldn’t save the last change. Try again.',
}

export default {
  title: 'Molecules/Feedback/Banner',
  id: 'components-feedback-banner',
  component: Banner,
  args: { tone: 'accent', children: TEXT.accent, actionLabel: 'Try it', compact: false, onAction: fn() },
  argTypes: {
    tone: { control: 'inline-radio', options: TONES, description: 'neutral, accent, review (done), pending (warning) or error. pending and error announce as alerts.' },
    icon: { control: 'text', description: 'Icon name. Leave empty for the tone default; null hides it.' },
    children: { control: 'text', description: 'One sentence. Bold the number or object with <b>.' },
    actionLabel: { control: 'text', description: 'Text action after the sentence.' },
    onAction: { description: 'Called when the action is clicked.' },
    onDismiss: { description: 'Shows a close button when set.' },
    dismissLabel: { control: 'text', description: 'Accessible name and tooltip of the close button.' },
    compact: { control: 'boolean', description: 'Borderless centered footer bar, as under a board.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'padded', docs: { description: { component: 'An inline notice with one action, or the quiet footer bar under a list or board. One sentence; the action says what it does.' } } },
}

export const Playground = {}
export const CompactFooterBar = {
  args: { compact: true, tone: 'neutral', actionLabel: 'Show options' },
  render: args => <Banner {...args}><b>1 issue</b> hidden by display options</Banner>,
}
export const Tones = {
  render: args => <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 520 }}>{TONES.map(t => <Banner key={t} {...args} tone={t}>{TEXT[t]}</Banner>)}</div>,
}

function DismissDemo(args) {
  const [open, setOpen] = useState(true)
  return open ? <Banner {...args} onDismiss={() => { args.onDismiss(); setOpen(false) }} /> : <p style={{ fontSize: 13, color: 'var(--muted)' }}>Dismissed.</p>
}
export const Dismissible = {
  args: { tone: 'pending', children: TEXT.pending, actionLabel: 'Retry', onDismiss: fn() },
  render: args => <DismissDemo {...args} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Retry' }))
    await expect(args.onAction).toHaveBeenCalledTimes(1)
    await userEvent.click(c.getByRole('button', { name: 'Dismiss' }))
    await expect(args.onDismiss).toHaveBeenCalledTimes(1)
    await expect(c.queryByRole('alert')).not.toBeInTheDocument()
  },
}
