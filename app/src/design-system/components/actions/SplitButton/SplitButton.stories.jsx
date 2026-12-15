import { expect, fn, userEvent, within, screen } from 'storybook/test'
import { SplitButton } from './SplitButton.jsx'

const Row = ({ children }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>{children}</div>

const ITEMS = [
  { id: 'from-template', label: 'Create from template', icon: 'draftDoc' },
  { id: 'sub-issue', label: 'Create sub-issue', icon: 'issue', shortcut: '⇧ C' },
  { separator: true },
  { id: 'copy-link', label: 'Copy create link', icon: 'link' },
]

export default {
  title: 'Molecules/Actions/Split button',
  id: 'components-actions-splitbutton',
  component: SplitButton,
  args: { children: 'Create issue', variant: 'primary', size: 'md', menuItems: ITEMS, menuLabel: 'More options', onClick: fn(), onMenuClick: fn() },
  argTypes: {
    children: { description: 'Main action label. Sentence case, two to four words.' },
    variant: { control: 'inline-radio', options: ['primary', 'secondary', 'danger'], description: 'Same kinds as Button. One primary per view.' },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'], description: 'sm 24px, md 28px (default), lg 40px.' },
    icon: { control: 'text', description: 'Icon name shown before the label.' },
    disabled: { control: 'boolean', description: 'Dims both halves and ignores clicks.' },
    menuLabel: { control: 'text', description: 'Accessible name of the chevron trigger.' },
    menuItems: { control: false, description: 'Menu items: [{ id, label, icon, shortcut, danger, disabled, onSelect } | { separator } | { header }]' },
    onClick: { description: 'Called when the main half is clicked.' },
    onMenuClick: { description: 'Called with the chosen item id.' },
    menuWidth: { control: 'number', description: 'Menu width in px.' },
    className: { table: { disable: true } },
  },
  decorators: [Story => <div style={{ minHeight: 200 }}><Story /></div>],
  parameters: { layout: 'padded', docs: { description: { component: 'A main action joined to a chevron that opens related actions. The menu aligns to the right edge of the pill.' } } },
}

export const Playground = {}
export const Primary = { args: { variant: 'primary', icon: 'plus' } }
export const Secondary = { args: { variant: 'secondary', children: 'Build' } }
export const Danger = { args: { variant: 'danger', children: 'Delete', menuItems: [{ id: 'archive', label: 'Archive instead', icon: 'trash' }] } }
export const Disabled = { args: { variant: 'secondary', disabled: true } }
export const Sizes = { render: args => <Row><SplitButton {...args} size="sm">Small</SplitButton><SplitButton {...args} size="md">Medium</SplitButton><SplitButton {...args} size="lg">Large</SplitButton></Row> }
export const WithMenu = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Create issue' }))
    await expect(args.onClick).toHaveBeenCalledTimes(1)
    const trigger = c.getByRole('button', { name: 'More options' })
    await userEvent.click(trigger)
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(await screen.findByRole('menuitem', { name: /Create sub-issue/ }))
    await expect(args.onMenuClick).toHaveBeenCalledWith('sub-issue')
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  },
}
