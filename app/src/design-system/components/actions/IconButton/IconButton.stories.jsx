import { fn } from 'storybook/test'
import { IconButton } from './IconButton.jsx'

const Row = ({ children }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>{children}</div>

export default {
  title: 'Molecules/Actions/Icon button',
  id: 'components-actions-icon-button',
  component: IconButton,
  args: { icon: 'filter', label: 'Filter', keys: 'F', onClick: fn() },
  argTypes: {
    icon: { control: 'text', description: 'Icon name.' },
    label: { description: 'Accessible name and tooltip text. Always set it.' },
    keys: { description: 'Shortcut shown in the tooltip, space separated (for example "G I").' },
    kind: { control: 'inline-radio', options: ['ghost', 'secondary', 'tinted'], description: 'Ghost for an unfilled control, secondary on a toolbar, tinted for navigation.' },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'], description: '24, 28 (default) or 32px.' },
    pressed: { control: 'boolean', description: 'Toggle state (aria-pressed).' },
    onClick: { description: 'Called on click.' },
    className: { table: { disable: true } }, children: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: 'A 28px round button with a tooltip (1s delay). Keeps its hover look while its menu is open.' } } },
}

export const Playground = {}
export const Kinds = { render: args => <Row><IconButton {...args} /><IconButton {...args} kind="secondary" icon="display" label="Display" /><IconButton {...args} kind="tinted" icon="compose" label="New issue" keys="C" /></Row> }
export const Pressed = { args: { icon: 'star', label: 'Favorite', pressed: true } }
