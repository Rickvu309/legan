import type { Meta, StoryObj } from '@storybook/react-vite'
import { Callout, type CalloutTone } from './Callout.tsx'

const TONES: CalloutTone[] = ['neutral', 'accent', 'review', 'pending', 'error']

const meta = {
  title: 'Molecules/Feedback/Callout',
  id: 'components-feedback-callout',
  component: Callout,
  args: { tone: 'neutral', title: 'Drafts only', children: 'A reviewer must approve the email before it goes out.' },
  argTypes: {
    tone: { control: 'inline-radio', options: TONES, description: 'Use neutral for general notes.' },
    size: { control: 'inline-radio', options: ['md', 'sm'], description: 'Use sm on settings pages, where body text is 13px.' },
    icon: { control: 'text', description: "An icon name. Leave it out for the tone's default; null shows none." },
    title: { control: 'text', description: 'A short bold first line.' },
    children: { control: 'text', description: 'The note itself.' },
    className: { table: { disable: true } },
  },
  decorators: [Story => <div style={{ width: 'min(560px, 100%)' }}><Story /></div>],
} satisfies Meta<typeof Callout>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

const copy: Record<CalloutTone, [string, string]> = {
  neutral: ['Context', 'Customers on the legacy plan get the launch email a day later.'],
  accent: ['Drafted by Legan', 'Review the subject line before Jan 15.'],
  review: ['Approved', 'Lan Nguyễn approved the audience list.'],
  pending: ['Waiting on finance', 'The discount needs sign-off from Hải Phạm.'],
  error: ['Send failed', '3 addresses bounced. Fix them and try again.'],
}

export const Tones: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 12 }}>
      {TONES.map(t => <Callout key={t} tone={t} title={copy[t][0]}>{copy[t][1]}</Callout>)}
    </div>
  ),
}

export const CompactNote: Story = { args: { tone: 'neutral', title: undefined, children: 'Replies go to marketing@kestrel.example.' } }

export const SettingsSize: Story = { args: { tone: 'pending', size: 'sm', icon: 'alertCircle', title: 'Codex can’t write files on this computer', children: 'Codex runs each session in a sandbox, and bubblewrap isn’t installed.' } }
