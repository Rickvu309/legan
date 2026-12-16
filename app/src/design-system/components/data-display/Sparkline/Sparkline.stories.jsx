import { expect, within } from 'storybook/test'
import { Sparkline } from './Sparkline.jsx'

const Row = ({ children }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>{children}</div>
const TONES = ['accent', 'review', 'pending', 'error', 'muted']
const UP = [0, 0, 1, 1, 2, 4, 6, 13]

export default {
  title: 'Atoms/Data display/Sparkline',
  id: 'components-data-display-sparkline',
  component: Sparkline,
  args: { data: UP, width: 44, height: 16, tone: 'muted', showDot: true },
  argTypes: {
    data: { control: 'object', description: 'The actual values, oldest first.' },
    target: { control: 'object', description: 'Planned values on the same scale, drawn dashed.' },
    width: { control: 'number', description: 'Width in px (default 44).' },
    height: { control: 'number', description: 'Height in px (default 16).' },
    tone: { control: 'inline-radio', options: TONES, description: 'Line color by role.' },
    showDot: { control: 'boolean', description: 'Marks the latest value.' },
    label: { control: 'text', description: 'Accessible description; defaults to "Trend from first to last".' },
    className: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: 'A trend in a table cell. No axes; the dashed line is the plan, the solid line is what happened.' } } },
}

export const Playground = {}
export const TrendingUp = { args: { data: UP, tone: 'review' } }
export const WithTarget = { args: { data: [0, 2, 3, 3, 5, 6], target: [0, 2, 4, 6, 8, 10, 12, 14], tone: 'pending', width: 64, height: 20 } }
export const Tones = { render: args => <Row>{TONES.map(t => <Sparkline key={t} {...args} tone={t} />)}</Row> }
// An empty line keeps its own size: it must not pick up EmptyState's page-filling .empty class.
export const Empty = {
  args: { data: [] },
  play: async ({ canvasElement }) => {
    const svg = within(canvasElement).getByRole('img')
    await expect(svg.classList.contains('empty')).toBe(false)
    await expect(svg.getBoundingClientRect().height).toBe(16)
  },
}
