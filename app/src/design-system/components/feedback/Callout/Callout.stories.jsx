import { Callout } from './Callout.jsx'

const TONES = ['neutral', 'accent', 'review', 'pending', 'error']

export default {
  title: 'Molecules/Feedback/Callout',
  id: 'components-feedback-callout',
  component: Callout,
  args: { tone: 'accent', title: 'Drafts only', children: 'Legan writes the email and the audience list. Nothing is sent until a reviewer approves it.' },
  argTypes: {
    tone: { control: 'inline-radio', options: TONES, description: 'neutral, accent (Legan Green), review, pending or error.' },
    icon: { control: 'text', description: "An icon name. Leave it out for the tone's default; null shows none." },
    title: { control: 'text', description: 'A short bold first line.' },
    children: { control: 'text', description: 'The note itself.' },
    className: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: "Linear's callout block for documents and descriptions: 6px radius, a faint wash and a hairline in the tone's color." } } },
  decorators: [Story => <div style={{ width: 'min(560px, 100%)' }}><Story /></div>],
}

export const Playground = {}

const copy = {
  neutral: ['Context', 'Customers on the legacy plan get the launch email a day later.'],
  accent: ['Drafted by Legan', 'Review the subject line before Jan 15.'],
  review: ['Approved', 'Lan Nguyen approved the audience list.'],
  pending: ['Waiting on finance', 'The discount needs sign-off from Hai Pham.'],
  error: ['Send failed', '3 addresses bounced. Fix them and try again.'],
}

export const Tones = {
  render: () => (
    <div style={{ display: 'grid', gap: 12 }}>
      {TONES.map(t => <Callout key={t} tone={t} title={copy[t][0]}>{copy[t][1]}</Callout>)}
    </div>
  ),
}

export const CompactNote = { args: { tone: 'neutral', title: undefined, children: 'Replies go to marketing@minhcorp.vn.' } }
