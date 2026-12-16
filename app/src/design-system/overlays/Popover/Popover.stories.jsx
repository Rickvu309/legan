import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Popover, usePopover } from './Popover.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'

function Demo({ align, side }) {
  const p = usePopover()
  return (
    <>
      <Button ref={p.ref} aria-expanded={p.open} onClick={p.toggle}>Open popover</Button>
      {p.open && <Popover anchor={p.anchor} onClose={p.close} align={align} side={side} width={240}><div style={{ padding: '8px 14px', fontWeight: 400, color: 'var(--muted)' }}>Anchored to its trigger with a 4px gap. Click outside or press Esc to close.</div></Popover>}
    </>
  )
}

export default {
  title: 'Molecules/Overlays/Popover',
  id: 'overlays-popover',
  component: Popover,
  args: { align: 'start', side: 'bottom' },
  argTypes: { align: { control: 'inline-radio', options: ['start', 'center', 'end'] }, side: { control: 'inline-radio', options: ['bottom', 'top', 'right', 'left'] } },
  render: args => <Demo {...args} />,
  decorators: [Story => <div style={{ minHeight: 220, padding: 80 }}><Story /></div>],
}

export const Playground = {}

export const Centered = {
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

// Beside its trigger, top-aligned: the labels menu opens to the left so the chips it changes stay in view.
export const Left = {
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
