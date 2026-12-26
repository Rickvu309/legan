import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Popover, usePopover, type PopoverProps } from './Popover.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { Input } from '../../components/forms/Input/Input.tsx'
import { Menu } from '../Menu/Menu.tsx'

function Demo({ align, side }: Pick<PopoverProps, 'align' | 'side'>) {
  const p = usePopover<HTMLButtonElement>()
  return (
    <>
      <Button ref={p.ref} aria-expanded={p.open} onClick={p.toggle}>Open popover</Button>
      {p.open && <Popover anchor={p.anchor} onClose={p.close} align={align} side={side} width={240}><div style={{ padding: '8px 14px', fontWeight: 400, color: 'var(--muted)' }}>Anchored to its trigger with a 4px gap. Click outside or press Esc to close.</div></Popover>}
    </>
  )
}

const meta = {
  title: 'Molecules/Overlays/Popover',
  id: 'overlays-popover',
  component: Popover,
  args: { align: 'start', side: 'bottom' },
  argTypes: { align: { control: 'inline-radio', options: ['start', 'center', 'end'] }, side: { control: 'inline-radio', options: ['bottom', 'top', 'right', 'left'] } },
  render: args => <Demo {...args} />,
  decorators: [Story => <div style={{ minHeight: 220, padding: 80 }}><Story /></div>],
} satisfies Meta<typeof Popover>
export default meta
type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Centered: Story = {
  args: { align: 'center' },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Open popover' })
    await userEvent.click(trigger)
    const popover = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'Open popover' })
    await waitFor(() => {
      const button = trigger.getBoundingClientRect()
      const panel = popover.getBoundingClientRect()
      const center = (button.left + button.right - panel.width) / 2
      const left = Math.max(8, Math.min(center, window.innerWidth - panel.width - 8))
      expect(Math.abs(panel.left - left)).toBeLessThan(1)
      expect(Math.abs(panel.top - button.bottom - 4)).toBeLessThan(1)
    })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
  },
}

export const Left: Story = {
  args: { side: 'left' },
  decorators: [Story => <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Story /></div>],
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Open popover' })
    await userEvent.click(trigger)
    const popover = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'Open popover' })
    await waitFor(() => {
      const button = trigger.getBoundingClientRect()
      const panel = popover.getBoundingClientRect()
      expect(Math.abs(button.left - 4 - panel.right)).toBeLessThan(1)
      expect(Math.abs(button.top - 6 - panel.top)).toBeLessThan(1)
    })
    await userEvent.keyboard('{Escape}')
  },
}

const saved = fn()

function NameField() {
  const [typed, setTyped] = useState('')
  return <Input autoFocus aria-label="Name" value={typed} onChange={event => setTyped(event.target.value)} onBlur={() => saved(typed)}
    onKeyDown={event => { if (event.key === 'Escape') setTyped('') }} />
}

function Naming() {
  const box = usePopover<HTMLButtonElement>()
  return (
    <>
      <Button ref={box.ref} aria-expanded={box.open} onClick={box.toggle}>Rename</Button>
      {box.open && <Popover anchor={box.anchor} onClose={box.close} width={240} label="Rename"><div style={{ padding: 8 }}><NameField /></div></Popover>}
    </>
  )
}

const typeName = async (canvasElement: HTMLElement) => {
  saved.mockClear()
  const trigger = within(canvasElement).getByRole('button', { name: 'Rename' })
  await userEvent.click(trigger)
  await userEvent.type(await screen.findByRole('textbox', { name: 'Name' }), 'Beta')
  return trigger
}
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

export const PressOutsideSaves: Story = {
  render: () => <Naming />,
  play: async ({ canvasElement }) => {
    await typeName(canvasElement)
    fireEvent.mouseDown(canvasElement)
    await closed()
    await expect(saved.mock.calls).toEqual([['Beta']])
  },
}

export const EscapeSavesNothing: Story = {
  render: () => <Naming />,
  play: async ({ canvasElement }) => {
    const trigger = await typeName(canvasElement)
    await userEvent.keyboard('{Escape}')
    await closed()
    await expect(saved).not.toHaveBeenCalledWith('Beta')
    await waitFor(() => expect(trigger).toHaveFocus())
  },
}

export const PressOnTriggerSaves: Story = {
  render: () => <Naming />,
  play: async ({ canvasElement }) => {
    await userEvent.click(await typeName(canvasElement))
    await closed()
    await expect(saved.mock.calls).toEqual([['Beta']])
  },
}

const picked = fn()

function Searching() {
  const box = usePopover<HTMLButtonElement>()
  return (
    <>
      <Button ref={box.ref} aria-haspopup="menu" aria-expanded={box.open} onClick={box.toggle}>Choose</Button>
      {box.open && <Menu anchor={box.anchor} onClose={box.close} label="Choose" search items={['Alpha', 'Beta'].map(label => ({ id: label, label, onSelect: () => picked(label) }))} />}
    </>
  )
}

export const PressOutsideSearch: Story = {
  render: () => <Searching />,
  play: async ({ canvasElement }) => {
    picked.mockClear()
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Choose' }))
    await userEvent.type(await screen.findByRole('textbox'), 'Be')
    fireEvent.mouseDown(canvasElement)
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await expect(picked).not.toHaveBeenCalled()
  },
}
