import type { Meta, StoryObj } from '@storybook/react-vite'
import { Icon } from './Icon.tsx'
import { icons } from './icons.ts'

const meta = {
  title: 'Atoms/Primitives/Icon',
  component: Icon,
  args: { name: 'issues', size: 16 },
  argTypes: {
    name: { control: 'select', options: Object.keys(icons), description: 'Shared drawing from the icon library.' },
    size: { control: { type: 'range', min: 10, max: 48, step: 2 }, description: 'Longest edge in pixels.' },
    color: { control: 'color', description: 'Inherits the text color by default.' },
  },
  parameters: { docs: { description: { component: 'Decorative glyph. Name the parent control with a visible label or use IconButton. Browse and copy names in Foundations / Icons.' } } },
} satisfies Meta<typeof Icon>
export default meta
type Story = StoryObj<typeof meta>
export const Playground: Story = {}
export const OriginalSize: Story = { args: { size: undefined, name: 'calendar' } }
export const InheritedColor: Story = { args: { name: 'plus' }, decorators: [Story => <span style={{ color: 'var(--accent)' }}><Story /></span>] }
export const ExpandAndCollapse: Story = {
  name: 'Expand and Collapse',
  render: () => <span style={{ display: 'inline-flex', gap: 'var(--space-3)' }}><Icon name="expand" size={16} /><Icon name="collapse" size={16} /></span>,
}
