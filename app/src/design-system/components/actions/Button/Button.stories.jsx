import { fn } from 'storybook/test'
import { Button } from './Button.jsx'

const Row = ({ children }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>{children}</div>

export default {
  title: 'Components/Actions/Button',
  component: Button,
  args: { children: 'Create issue', kind: 'primary', size: 'md', onClick: fn() },
  argTypes: {
    children: { description: 'Label. Sentence case, two to four words.' },
    kind: { control: 'inline-radio', options: ['primary', 'secondary', 'ghost', 'danger'], description: 'primary for the one main action, secondary for the rest, ghost in headers, danger to delete.' },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'], description: 'sm 24px, md 28px (default), lg 40px.' },
    icon: { control: 'text', description: 'Icon name shown before the label.' },
    kbd: { control: 'text', description: 'Keyboard shortcut shown after the label.' },
    disabled: { control: 'boolean', description: 'Dims the button and ignores clicks.' },
    onClick: { description: 'Called on click.' },
    className: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: 'Pill buttons at 28px. Press scales to .97. One primary per view.' } } },
}

export const Playground = {}
export const Primary = { args: { kind: 'primary' } }
export const Secondary = { args: { kind: 'secondary', children: 'Share' } }
export const Ghost = { args: { kind: 'ghost', icon: 'plus', children: 'New issue' } }
export const Danger = { args: { kind: 'danger', children: 'Delete' } }
export const WithShortcut = { args: { kbd: 'C', children: 'Create new issue' } }
export const Disabled = { args: { disabled: true } }
export const Sizes = { render: args => <Row><Button {...args} size="sm">Small</Button><Button {...args} size="md">Medium</Button><Button {...args} size="lg">Large</Button></Row> }
