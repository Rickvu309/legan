import { useState } from 'react'
import { expect, fn, userEvent, within, screen } from 'storybook/test'
import { DatePicker, formatDate } from './DatePicker.jsx'
import { Popover, usePopover } from '../Popover/Popover.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'

function Controlled({ value: initial = null, onChange, ...args }) {
  const [value, setValue] = useState(initial)
  return <DatePicker {...args} value={value} onChange={d => { setValue(d); onChange?.(d) }} />
}

function InPopover({ onChange, ...args }) {
  const p = usePopover()
  const [value, setValue] = useState(null)
  return (
    <>
      <Button ref={p.ref} icon="calendar" aria-expanded={p.open} onClick={p.toggle}>{value ? formatDate(value) : 'Set due date'}</Button>
      {p.open && (
        <Popover anchor={p.anchor} onClose={p.close} width={256}>
          <DatePicker {...args} inline={false} value={value} onChange={d => { setValue(d); onChange?.(d); p.close() }} />
        </Popover>
      )}
    </>
  )
}

export default {
  title: 'Overlays/DatePicker',
  component: DatePicker,
  args: { inline: true, value: null, onChange: fn(), onClear: fn() },
  argTypes: {
    value: { control: 'text', description: 'Date, an ISO day (2026-12-20) or a phrase (“next friday”). null shows no selection.' },
    onChange: { description: 'Called with the picked Date, or null when cleared.' },
    onClear: { description: 'Called after Clear.' },
    presets: { control: false, description: 'Quick dates: [{ label, date: today => Date }]. Defaults to Tomorrow, Next Monday, In 1 week, End of month.' },
    minDate: { control: 'text', description: 'Days before this are disabled (Date or ISO day).' },
    inline: { control: 'boolean', description: 'true draws its own card; false leaves the frame to a surrounding Popover.' },
    className: { table: { disable: true } },
  },
  render: args => <Controlled {...args} />,
  decorators: [Story => <div style={{ minHeight: 460 }}><Story /></div>],
  parameters: { layout: 'padded', docs: { description: { component: 'Linear’s due date picker: type a phrase (“tomorrow”, “fri”, “in 2 weeks”, “dec 20”), pick a quick date, or a day on the month grid. Weekends are shaded, the selected day is Legan Green, Clear removes the date.' } } },
}

export const Playground = {}

export const InsidePopover = {
  render: args => <InPopover {...args} />,
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Set due date' }))
    await userEvent.click(await screen.findByRole('button', { name: /^Tomorrow/ }))
    await expect(args.onChange).toHaveBeenCalledTimes(1)
  },
}

export const Interactive = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const today = new Date()
    const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
    await userEvent.click(c.getByRole('button', { name: /^Tomorrow/ }))
    await expect(args.onChange.mock.calls.at(-1)[0].toDateString()).toBe(tomorrow.toDateString())

    const heading = c.getByRole('grid')
    const before = heading.getAttribute('aria-label')
    await userEvent.click(c.getByRole('button', { name: 'Next month' }))
    await expect(c.getByRole('grid').getAttribute('aria-label')).not.toBe(before)

    const target = new Date(tomorrow.getFullYear(), tomorrow.getMonth() + 1, 15)
    const label = `${target.toLocaleString('en-US', { month: 'long' })} 15, ${target.getFullYear()}`
    await userEvent.click(c.getByRole('button', { name: label }))
    await expect(c.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true')
    await expect(args.onChange.mock.calls.at(-1)[0].toDateString()).toBe(target.toDateString())

    await userEvent.type(c.getByRole('textbox', { name: 'Due date' }), 'in 2 weeks{Enter}')
    const twoWeeks = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 14)
    await expect(args.onChange.mock.calls.at(-1)[0].toDateString()).toBe(twoWeeks.toDateString())

    await userEvent.click(c.getByRole('button', { name: 'Clear' }))
    await expect(args.onChange).toHaveBeenLastCalledWith(null)
    await expect(args.onClear).toHaveBeenCalled()
  },
}

export const WithMinDate = { args: { minDate: new Date() } }
