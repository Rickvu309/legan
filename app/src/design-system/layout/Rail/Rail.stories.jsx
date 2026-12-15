import { useArgs } from 'storybook/preview-api'
import { expect, waitFor, fn, userEvent, within } from 'storybook/test'
import { Rail } from './Rail.jsx'

export default {
  title: 'Organisms/Layout/Rail',
  component: Rail,
  parameters: { docs: { description: { component: 'Switch between workspace areas. Navigation, unread indicators and pinned actions are controlled by the caller.' } } },
  args: {
    current: 'home', onNavigate: fn(),
    items: [
      { id: 'home', label: 'Home', icon: 'railHome' },
      { id: 'inbox', label: 'Inbox', icon: 'railInbox', unread: true },
      { id: 'work', label: 'Work', icon: 'railWorkbench' },
      { id: 'reviews', label: 'Reviews', icon: 'railReviews' },
    ],
    footer: [{ id: 'settings', label: 'Settings', icon: 'railSettings' }],
  },
  argTypes: {
    items: { description: 'Destinations with id, label, icon or glyph, optional href, shortcut keys and unread state.' },
    current: { control: 'select', options: ['home', 'inbox', 'work', 'reviews', 'settings'] },
    footer: { description: 'Destinations pinned to the bottom of the rail.' },
    workspace: { control: false, table: { type: { summary: 'Workspace' } }, description: 'Name, initials and menu trigger.' },
  },
  decorators: [Story => <div style={{ height: 400, display: 'flex', background: 'var(--shell)' }}><Story /></div>],
  render: function Example(args) {
    const [, updateArgs] = useArgs()
    return <Rail {...args} onNavigate={id => { updateArgs({ current: id }); args.onNavigate(id) }} />
  },
}

export const Playground = {}
export const WithoutFooter = { args: { footer: [] } }
export const Navigate = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const inbox = c.getByRole('button', { name: 'Inbox' })
    await expect(inbox).toHaveAccessibleDescription('Unread')
    await userEvent.click(inbox)
    await waitFor(() => expect(inbox).toHaveAttribute('aria-current', 'page'))
    await waitFor(() => expect(c.getByRole('button', { name: 'Home' })).not.toHaveAttribute('aria-current'))
    await expect(args.onNavigate).toHaveBeenCalledWith('inbox')
  },
}
