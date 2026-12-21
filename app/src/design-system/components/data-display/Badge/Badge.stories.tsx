import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Badge, type BadgeTone } from './Badge.tsx'
import { Icon } from '../../../icons/Icon.tsx'

const Row = ({ children }: { children?: ReactNode }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>{children}</div>
const TONES: BadgeTone[] = ['neutral', 'accent', 'review', 'pending', 'error']

const RailIcon = ({ icon, label, unread, tone }: { icon: string, label: string, unread?: boolean, tone?: BadgeTone }) => (
  <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, borderRadius: 8, background: 'var(--shell)', color: 'var(--muted)' }} aria-label={label} role="img">
    <Icon name={icon} />
    {unread && <Badge dot tone={tone} aria-label={`${label}: unread`} style={{ position: 'absolute', top: 6, right: 6 }} />}
  </span>
)

const meta = {
  title: 'Atoms/Data display/Badge',
  id: 'components-data-display-badge',
  component: Badge,
  args: { children: 'Beta', tone: 'accent', size: 'md', dot: false },
  argTypes: {
    children: { description: 'Count or short word', control: 'text' },
    tone: { description: 'Color role; a pill defaults to neutral, a dot to accent', control: 'inline-radio', options: TONES },
    dot: { description: 'Render only an unread dot', control: 'boolean' },
    size: { description: 'sm 16px or md 18px', control: 'inline-radio', options: ['sm', 'md'] },
    className: { table: { disable: true } },
  },
} satisfies Meta<typeof Badge>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Tones: Story = {
  render: () => (
    <Row>
      <Badge tone="neutral">Enterprise</Badge>
      <Badge tone="accent">Beta</Badge>
      <Badge tone="review">Live</Badge>
      <Badge tone="pending">New</Badge>
      <Badge tone="error">Failed</Badge>
    </Row>
  ),
}

export const Counts: Story = {
  render: () => (
    <Row>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 28, padding: '0 10px', borderRadius: 9999, fontSize: 13, color: 'var(--muted)', background: 'var(--raised)', boxShadow: 'inset 0 0 0 .5px var(--field)' }}>
        Created <Badge size="sm">2</Badge>
      </span>
      <Badge size="sm">3</Badge>
      <Badge>12</Badge>
      <Badge tone="accent">99+</Badge>
    </Row>
  ),
}

export const NotificationDots: Story = {
  render: () => (
    <Row>
      <RailIcon icon="railInbox" label="Inbox" unread />
      <RailIcon icon="railReviews" label="Reviews" unread />
      <RailIcon icon="railHome" label="Home" />
      <Badge dot tone="error" aria-label="Failed run" />
    </Row>
  ),
}
