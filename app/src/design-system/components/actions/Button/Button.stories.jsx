import { expect, fn, userEvent, within } from 'storybook/test'
import { Button } from './Button.jsx'

const Row = ({ children }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>{children}</div>

export default {
  title: 'Atoms/Actions/Button',
  id: 'components-actions-button',
  component: Button,
  args: { children: 'Create issue', kind: 'primary', size: 'md', onClick: fn() },
  argTypes: {
    type: { control: 'select', options: ['button', 'submit', 'reset'] },
    children: { description: 'Label. Sentence case, two to four words.' },
    kind: { control: 'inline-radio', options: ['primary', 'secondary', 'ghost', 'danger'], description: 'Use one primary action per view.' },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'], description: 'sm 24px, md 28px (default), lg 40px.' },
    icon: { control: 'text', description: 'Icon name shown before the label.' },
    kbd: { control: 'text', description: 'Keyboard shortcut shown after the label.' },
    href: { control: 'text', description: 'Use a link for navigation.' },
    loading: { control: 'boolean', description: 'Shows a spinner and prevents repeated activation.' },
    disabled: { control: 'boolean', description: 'Dims the button and ignores clicks.' },
    onClick: { description: 'Called on click.' },
    className: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: 'Pill buttons at 28px. Press scales to .96. One primary per view.' } } },
}

export const Playground = {}
export const Primary = {
  args: { kind: 'primary' },
  play: async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole('button', { name: 'Create issue' })
    await expect(button).toHaveAttribute('type', 'button')
    await userEvent.click(button)
    await expect(args.onClick).toHaveBeenCalledTimes(1)
  },
}
export const Loading = {
  args: { kind: 'secondary', loading: true, children: 'Saving' },
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole('button')
    await expect(button).toBeDisabled()
    await expect(button).toHaveAttribute('aria-busy', 'true')
    await expect(within(button).getByRole('status')).toBeInTheDocument()
  },
}
export const Navigation = { args: { href: './?path=/story/pages--my-issues', target: '_top', children: 'Open issues' } }
export const Secondary = { args: { kind: 'secondary', children: 'Share' } }
export const Ghost = { args: { kind: 'ghost', icon: 'plus', children: 'New issue' } }
export const Danger = { args: { kind: 'danger', children: 'Delete' } }
export const WithShortcut = { args: { kbd: 'C', children: 'Create new issue' } }
export const Disabled = { args: { kind: 'secondary', disabled: true } }
export const Sizes = { render: args => <Row><Button {...args} size="sm">Small</Button><Button {...args} size="md">Medium</Button><Button {...args} size="lg">Large</Button></Row> }
