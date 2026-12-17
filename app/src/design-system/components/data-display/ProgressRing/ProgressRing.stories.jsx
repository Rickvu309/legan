import { ProgressRing } from './ProgressRing.jsx'

const Row = ({ children }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>{children}</div>
const TONES = ['accent', 'muted', 'review', 'pending', 'error']

export default {
  title: 'Atoms/Data display/Progress ring',
  id: 'components-data-display-progressring',
  component: ProgressRing,
  args: { value: 13, size: 'md', tone: 'accent', pill: false },
  argTypes: {
    value: { control: { type: 'range', min: 0, max: 100, step: 1 }, description: 'Percent complete, 0-100. Ignored when done and total are set.' },
    done: { control: 'number', description: 'Completed count, shown as done/total.' },
    total: { control: 'number', description: 'Total count.' },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'], description: 'Ring 12, 14 (default) or 18px.' },
    tone: { control: 'inline-radio', options: TONES, description: 'Arc color by role. Accent by default, as on sub-issue counts.' },
    label: { control: 'text', description: 'Replaces the text; null hides it.' },
    pill: { control: 'boolean', description: 'Sits in a subtle bordered chip, as on sub-issue counts.' },
    className: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: 'Completion as an arc that fills clockwise over a faint track. Fractions for sub-issues, percentages for projects.' } } },
}

export const Playground = {}
export const FractionPill = { args: { done: 2, total: 3, pill: true }, render: args => <Row><ProgressRing {...args} done={0} /><ProgressRing {...args} /><ProgressRing {...args} done={3} tone="review" /></Row> }
export const Percentage = { render: args => <Row>{[0, 13, 50, 87, 100].map(v => <ProgressRing key={v} {...args} value={v} />)}</Row> }
export const Tones = { render: args => <Row>{TONES.map(t => <ProgressRing key={t} {...args} value={60} tone={t} label={t} />)}</Row> }
export const Sizes = { render: args => <Row><ProgressRing {...args} size="sm" /><ProgressRing {...args} size="md" /><ProgressRing {...args} size="lg" /></Row> }
