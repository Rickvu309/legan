import { fn } from 'storybook/test'
import { Chip, LabelChip } from './Chip.jsx'

const Row = ({ children }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>{children}</div>

export default {
  title: 'Atoms/Data display/Chip',
  id: 'components-data-display-chip',
  component: Chip,
  args: { children: 'Email', dot: '#43987C' },
  argTypes: { dot: { control: 'color' }, icon: { control: 'text' }, as: { control: 'inline-radio', options: ['span', 'button'] } },
}

export const Playground = {}
export const WithIcon = { args: { icon: 'draftDoc', dot: undefined, children: 'Draft' } }
export const Clickable = { args: { as: 'button', icon: 'project', dot: undefined, children: 'Q1 launch', onClick: fn() } }
export const Labels = { render: () => <Row><LabelChip id="email" /><LabelChip id="audience" /><LabelChip id="invoice" /></Row> }
