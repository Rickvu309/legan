import { useRef, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '../../components/actions/Button/Button.tsx'
import { Stack } from '../../components/primitives/Stack/Stack.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import { Row } from '../../layout/Row/Row.tsx'
import { Menu, type MenuItem } from '../Menu/Menu.tsx'
import { ActionMenu, type ActionMenuProps } from './ActionMenu.tsx'

interface ActionMenuStoryArgs extends ActionMenuProps {
  onOpen: () => void
  onAction: (name: string) => void
}

function TemplateRow({ onOpen, onAction, ...args }: ActionMenuStoryArgs) {
  const [last, setLast] = useState('')
  const act = (name: string) => () => { setLast(name); onAction(name) }
  const items: MenuItem[] = [
    { id: 'edit', label: 'Edit template', icon: 'edit', onSelect: act('Edit template') },
    { id: 'copy', label: 'Duplicate', icon: 'copy', onSelect: act('Duplicate') },
    { separator: true },
    { id: 'delete', label: 'Delete template', icon: 'trash', danger: true, onSelect: act('Delete template') },
  ]
  return (
    <Stack gap={3}>
      <Row title="Engagement letter for new clients" onOpen={onOpen}
        trailing={<ActionMenu {...args} items={items} />} />
      <Text role="status" tone="muted">{last ? last + ' chosen' : 'No action chosen'}</Text>
    </Stack>
  )
}

const meta = {
  title: 'Molecules/Overlays/Action menu',
  id: 'overlays-action-menu',
  component: ActionMenu,
  args: { label: 'Actions for Engagement letter', icon: 'more', size: 'sm', align: 'end', width: 200, onOpen: fn(), onAction: fn(), onOpenChange: fn() },
  argTypes: {
    items: { control: false, table: { type: { summary: 'MenuItem[] | () => MenuItem[]' } }, description: 'Menu items, or a function that builds them when the menu opens.' },
    label: { control: 'text', description: 'Accessible name of the trigger and the menu.' },
    icon: { control: 'text', description: 'Trigger icon.' },
    size: { control: 'select', options: ['sm', 'md', 'lg'] },
    align: { control: 'select', options: ['start', 'center', 'end'], description: 'Menu edge aligned to the trigger.' },
    side: { control: 'select', options: ['bottom', 'top'] },
    width: { control: { type: 'range', min: 160, max: 320, step: 4 } },
    variant: { control: 'select', options: ['ghost', 'secondary', 'tinted'], description: 'Trigger emphasis.' },
    ref: { control: false, table: { type: { summary: 'Ref<HTMLElement>' } }, description: 'Receives the trigger, to anchor a follow-up picker to it.' },
    children: { control: false, table: { type: { summary: 'ReactElement | (trigger) => ReactNode' } }, description: 'Custom trigger. A function receives ref, aria props, onClick, open and close.' },
    search: { control: 'boolean', description: 'Filter items as you type, for long menus.' },
    placeholder: { control: 'text', if: { arg: 'search' } },
    onOpenChange: { control: false, description: 'Called with true or false when the menu opens or closes.' },
    onOpen: { table: { disable: true } },
    onAction: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: 'A more button with its menu. It sets aria-haspopup and aria-expanded, returns focus to the trigger on close and keeps its clicks from reaching a clickable row.' } } },
  render: args => <TemplateRow {...args} />,
} satisfies Meta<ActionMenuStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Open: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const trigger = c.getByRole('button', { name: 'Actions for Engagement letter' })
    await expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
    await userEvent.click(trigger)
    const menu = await screen.findByRole('menu')
    await waitFor(() => expect(menu).toBeVisible())
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /Delete template/ })).toBeVisible())
    await expect(args.onOpen).not.toHaveBeenCalled()
    await expect(args.onOpenChange).toHaveBeenCalledWith(true)
  },
}

export const ChooseAndReturnFocus: Story = {
  name: 'Choose and return focus',
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const trigger = c.getByRole('button', { name: 'Actions for Engagement letter' })
    await userEvent.click(trigger)
    await userEvent.click(await screen.findByRole('menuitem', { name: /Duplicate/ }))
    await expect(c.getByRole('status')).toHaveTextContent('Duplicate chosen')
    await expect(args.onOpen).not.toHaveBeenCalled()
    await waitFor(() => expect(trigger).toHaveFocus())
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  },
}

export const EscapeCloses: Story = {
  name: 'Close with Escape',
  play: async ({ canvasElement, args }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Actions for Engagement letter' })
    await userEvent.click(trigger)
    await screen.findByRole('menu')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    await expect(trigger).toHaveFocus()
    await expect(args.onAction).not.toHaveBeenCalled()
  },
}

export const CustomTrigger: Story = {
  name: 'Custom trigger',
  render: function CustomTriggerExample(args) {
    const [view, setView] = useState('List')
    return (
      <Stack gap={3} align="start">
        <ActionMenu label="Change view" width={180} onOpenChange={args.onOpenChange} items={['List', 'Board', 'Timeline'].map(name => ({
          id: name, label: name, radio: true, checked: view === name, onSelect: () => setView(name),
        }))}>
          {trigger => <Button {...trigger} icon="display">{view}</Button>}
        </ActionMenu>
      </Stack>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const trigger = c.getByRole('button', { name: 'List' })
    await userEvent.click(trigger)
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Board/ }))
    await waitFor(() => expect(c.getByRole('button', { name: 'Board' })).toHaveFocus())
  },
}

export const AnchorFromTrigger: Story = {
  name: 'Anchor a follow-up picker',
  render: function AnchorFromTriggerExample() {
    const trigger = useRef<HTMLElement>(null)
    const [picking, setPicking] = useState(false)
    const [reminder, setReminder] = useState('')
    return (
      <Stack gap={3} align="start">
        <ActionMenu ref={trigger} label="Document options" align="start" items={[
          { id: 'remind', label: 'Remind me', icon: 'clock', onSelect: () => setPicking(true) },
          { id: 'copy', label: 'Copy link', icon: 'link' },
        ]} />
        {picking && <Menu anchor={trigger.current} align="start" width={200} label="Remind me" onClose={() => setPicking(false)}
          items={['In one hour', 'Tomorrow', 'Next week'].map(when => ({ id: when, label: when, onSelect: () => setReminder(when) }))} />}
        <Text role="status" tone="muted">{reminder ? 'Reminder set for ' + reminder.toLowerCase() : 'No reminder'}</Text>
      </Stack>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const trigger = c.getByRole('button', { name: 'Document options' })
    await userEvent.click(trigger)
    await userEvent.click(await screen.findByRole('menuitem', { name: /Remind me/ }))
    const picker = await screen.findByRole('menu', { name: 'Remind me' })
    const box = picker.getBoundingClientRect()
    const anchor = trigger.getBoundingClientRect()
    await expect(Math.round(box.left)).toBe(Math.round(anchor.left))
    await userEvent.click(within(picker).getByRole('menuitem', { name: /Tomorrow/ }))
    await expect(c.getByRole('status')).toHaveTextContent('Reminder set for tomorrow')
  },
}
