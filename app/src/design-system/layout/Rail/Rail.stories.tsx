import type { Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import { expect, waitFor, fn, userEvent, within, screen } from 'storybook/test'
import { Menu } from '../../overlays/Menu/Menu.tsx'
import { usePopover } from '../../overlays/Popover/Popover.tsx'
import { Rail, type RailProps } from './Rail.tsx'

interface RailStoryArgs extends RailProps {
  onNavigate: (id: string) => void
}

const meta = {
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
    footer: [{ id: 'help', label: 'Help and changelog', icon: 'help' }],
  },
  argTypes: {
    items: { description: 'Destinations with id, label, icon or glyph, optional href, shortcut keys and unread state.' },
    current: { control: 'select', options: ['home', 'inbox', 'work', 'reviews'] },
    footer: { description: 'Items pinned to the bottom of the rail, drawn round. One that opens a menu passes ref, expanded and onClick.' },
    workspace: { control: false, table: { type: { summary: 'Workspace' } }, description: 'Name, initials and menu trigger.' },
  },
  decorators: [Story => <div style={{ height: 400, display: 'flex', background: 'var(--shell)' }}><Story /></div>],
  render: function Example(args) {
    const [, updateArgs] = useArgs<RailStoryArgs>()
    return <Rail {...args} onNavigate={id => { updateArgs({ current: id }); args.onNavigate(id) }} />
  },
} satisfies Meta<RailStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const WithoutFooter: Story = { args: { footer: [] } }
export const Navigate: Story = {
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

export const FooterMenu: Story = {
  render: function Example(args) {
    const help = usePopover()
    return <>
      <Rail {...args} footer={[{ id: 'help', label: 'Help and changelog', icon: 'help', ref: help.ref, expanded: help.open, onClick: help.toggle }]} />
      {help.open && <Menu anchor={help.anchor} onClose={help.close} side="top" width={225} label="Help and changelog" items={[
        { id: 'docs', label: 'Docs', icon: 'book' },
        { id: 'shortcuts', label: 'Keyboard shortcuts', icon: 'keyboard', shortcut: '⌘ /' },
      ]} />}
    </>
  },
  play: async ({ canvasElement }) => {
    const help = within(canvasElement).getByRole('button', { name: 'Help and changelog' })
    await expect(help).toHaveAttribute('aria-haspopup', 'menu')
    await userEvent.click(help)
    await waitFor(() => expect(help).toHaveAttribute('aria-expanded', 'true'))
    await expect(await screen.findByRole('menuitem', { name: /Keyboard shortcuts/ })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(help).toHaveAttribute('aria-expanded', 'false'))
  },
}
