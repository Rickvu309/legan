import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within, screen, waitFor } from 'storybook/test'
import { DatePicker, DatePopover, formatDate, type DateInput, type DatePickerProps } from './DatePicker.tsx'
import { usePopover } from '../Popover/Popover.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { STORY_NOW, atClock } from '../../testing/clock.ts'

function Controlled({ value: initial = null, onChange, ...args }: DatePickerProps) {
  const [value, setValue] = useState<DateInput>(initial)
  return <DatePicker {...args} value={value} onChange={d => { setValue(d); onChange?.(d) }} />
}

function InPopover({ onChange, ...args }: DatePickerProps) {
  const p = usePopover()
  const [value, setValue] = useState<Date | null>(null)
  return (
    <>
      <Button ref={p.ref} icon="calendar" aria-expanded={p.open} onClick={p.toggle}>{value ? formatDate(value) : 'Set due date'}</Button>
      {p.open && <DatePopover {...args} anchor={p.anchor} onClose={p.close} confirm={false} value={value}
        onChange={d => { setValue(d); onChange?.(d) }} />}
    </>
  )
}

const meta = {
  title: 'Organisms/Overlays/Date picker',
  id: 'overlays-datepicker',
  component: DatePicker,
  args: { inline: true, value: null, onChange: fn(), onClear: fn() },
  argTypes: {
    value: { control: 'text', description: 'Date, an ISO day (2026-12-20) or a phrase (“next friday”). null shows no selection.' },
    onChange: { description: 'Called with the picked Date, or null when cleared.' },
    onClear: { description: 'Called after Clear.' },
    presets: { control: false, description: 'Quick dates: [{ label, date: today => Date }]. Defaults to Tomorrow, Next Monday, In 1 week, End of month.' },
    confirm: { control: 'boolean', description: 'Stage a calendar choice until Set date, Enter or double-click.' },
    weekStart: { control: 'select', options: ['Monday', 'Sunday', 'Saturday'], description: 'First day of the calendar week and the Home key destination.' },
    today: { control: 'text', description: 'Optional reference day for a demo workspace. Defaults to the local day.' },
    minDate: { control: 'text', description: 'Days before this are disabled (Date or ISO day).' },
    inline: { control: 'boolean', description: 'true draws its own card; false leaves the frame to a surrounding Popover.' },
    className: { table: { disable: true } },
  },
  render: args => <Controlled key={String(args.value)} {...args} />,
  decorators: [Story => <div style={{ minHeight: 460 }}><Story /></div>],
  parameters: { layout: 'padded', docs: { description: { component: 'Linear’s due date picker: type a phrase (“tomorrow”, “fri”, “in 2 weeks”, “dec 20”), pick a quick date, or a day on the month grid. Weekends are shaded, the selected day is Legan Green, Clear removes the date.' } } },
} satisfies Meta<typeof DatePicker>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const SundayFirst: Story = {
  args: { today: '2027-01-13', weekStart: 'Sunday' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getAllByRole('columnheader')[0]).toHaveAccessibleName('sunday')
    c.getByRole('button', { name: 'January 13, 2027' }).focus()
    await userEvent.keyboard('{Home}')
    await expect(c.getByRole('button', { name: 'January 10, 2027' })).toHaveFocus()
    await userEvent.keyboard('{End}')
    await expect(c.getByRole('button', { name: 'January 16, 2027' })).toHaveFocus()
  },
}

export const InsidePopover: Story = {
  render: args => <InPopover {...args} />,
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Set due date' }))
    await userEvent.click(await screen.findByRole('button', { name: /^Tomorrow/ }))
    await expect(args.onChange).toHaveBeenCalledTimes(1)
  },
}

export const Interactive: Story = {
  beforeEach: atClock(STORY_NOW),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const today = new Date()
    const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
    await userEvent.click(c.getByRole('button', { name: /^Tomorrow/ }))
    await expect(args.onChange!.mock.calls.at(-1)![0]!.toDateString()).toBe(tomorrow.toDateString())

    const heading = c.getByRole('grid')
    const before = heading.getAttribute('aria-label')
    await userEvent.click(c.getByRole('button', { name: 'Next month' }))
    await expect(c.getByRole('grid').getAttribute('aria-label')).not.toBe(before)

    const target = new Date(tomorrow.getFullYear(), tomorrow.getMonth() + 1, 15)
    const label = `${target.toLocaleString('en-US', { month: 'long' })} 15, ${target.getFullYear()}`
    await userEvent.click(c.getByRole('button', { name: label }))
    await expect(c.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true')
    await expect(args.onChange!.mock.calls.at(-1)![0]!.toDateString()).toBe(target.toDateString())

    await userEvent.type(c.getByRole('textbox', { name: 'Due date' }), 'in 2 weeks{Enter}')
    const twoWeeks = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 14)
    await expect(args.onChange!.mock.calls.at(-1)![0]!.toDateString()).toBe(twoWeeks.toDateString())

    await userEvent.click(c.getByRole('button', { name: 'Clear' }))
    await expect(args.onChange).toHaveBeenLastCalledWith(null)
    await expect(args.onClear).toHaveBeenCalled()
  },
}

export const WithMinDate: Story = { render: args => <DatePicker {...args} minDate={new Date()} /> }

export const ConfirmDate: Story = {
  args: { value: '2028-02-28', today: '2028-02-21', confirm: true },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const day = (name: string) => c.getByRole('button', { name })
    day('February 28, 2028').focus()
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(day('February 29, 2028')).toHaveFocus())
    await userEvent.keyboard(' ')
    await expect(day('February 29, 2028')).toHaveAttribute('aria-pressed', 'true')
    await expect(args.onChange).not.toHaveBeenCalled()
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(day('March 1, 2028')).toHaveFocus())
    await userEvent.keyboard('{Enter}')
    await expect(args.onChange).toHaveBeenLastCalledWith(new Date(2028, 2, 1))
    await userEvent.click(day('Clear'))
    await expect(args.onChange).toHaveBeenLastCalledWith(null)
  },
}

export const InvalidDate: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.type(c.getByRole('textbox', { name: 'Due date' }), '2027-02-29{Enter}')
    await expect(c.getByRole('button', { name: 'No matching date' })).toBeDisabled()
    await expect(args.onChange).not.toHaveBeenCalled()
  },
}

export const DayOrMonthFirst: Story = {
  name: 'A date typed as numbers, both readings',
  args: { today: '2027-01-02' },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const field = c.getByRole('textbox', { name: 'Due date' })
    await userEvent.type(field, '05/01/2027')
    const dayFirst = c.getByRole('button', { name: /^Jan 5\s*Tuesday$/ })
    const monthFirst = c.getByRole('button', { name: /^May 1\s*Saturday$/ })
    await expect(dayFirst.compareDocumentPosition(monthFirst) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await userEvent.keyboard('{Enter}')
    await expect(args.onChange).toHaveBeenLastCalledWith(new Date(2027, 0, 5))
    await userEvent.type(field, '05/01/2027')
    await userEvent.click(c.getByRole('button', { name: /^May 1\s*Saturday$/ }))
    await expect(args.onChange).toHaveBeenLastCalledWith(new Date(2027, 4, 1))
    await userEvent.type(field, '3/4/20')
    await expect(c.getByRole('button', { name: /^Apr 3, 2020/ })).toBeVisible()
    await userEvent.keyboard('2')
    await expect(c.getByRole('button', { name: 'No matching date' })).toBeDisabled()
    await userEvent.keyboard('6{Enter}')
    await expect(args.onChange).toHaveBeenLastCalledWith(new Date(2026, 3, 3))
  },
}

export const TwoDigitYear: Story = {
  args: { today: '2027-01-02' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(c.getByRole('textbox', { name: 'Due date' }), '3/4/26')
    const first = c.getByRole('button', { name: /^Apr 3, 2026\s*Friday$/ })
    const second = c.getByRole('button', { name: /^Mar 4, 2026\s*Wednesday$/ })
    await expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  },
}
