import { useArgs } from 'storybook/preview-api'
import { expect, waitFor, fn, userEvent, within } from 'storybook/test'
import { SegmentedControl } from './SegmentedControl.jsx'

const VIEWS = [{ id: 'reading', label: 'Reading' }, { id: 'layout', label: 'Layout' }]

export default {
  title: 'Molecules/Navigation/Segmented control',
  id: 'components-navigation-segmented-control',
  component: SegmentedControl,
  args: { options: VIEWS, value: 'reading', label: 'View', variant: 'track', disabled: false, onChange: fn() },
  argTypes: {
    value: { control: 'select', options: VIEWS.map(view => view.id), description: 'ID of the selected option.' },
    variant: { control: 'inline-radio', options: ['track', 'pills'] },
    label: { description: 'Name for the group of related options.' },
    onChange: { description: 'Receives the ID selected with a click or arrow key.' },
  },
  render: function Render(args) {
    const [, updateArgs] = useArgs()
    return <SegmentedControl {...args} onChange={x => { updateArgs({ value: x }); args.onChange(x) }} />
  },
  parameters: { docs: { description: { component: 'Choose one of a few related options. Arrow keys move the selection and skip disabled options.' } } },
}

export const Playground = {}
export const Reading = { args: { options: [...VIEWS, { id: 'focus', label: 'Focus', disabled: true }] } }
export const Layout = { args: { value: 'layout' } }
export const ClickAndArrows = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Layout' }))
    await waitFor(() => expect(c.getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true'))
    await expect(args.onChange).toHaveBeenCalledWith('layout')
    await userEvent.keyboard('{ArrowLeft}')
    await waitFor(() => expect(c.getByRole('radio', { name: 'Reading' })).toHaveAttribute('aria-checked', 'true'))
  },
}

export const Pills = {
  argTypes: { value: { options: ['ask', 'plan'] } },
  args: { variant: 'pills', label: 'Composer mode', value: 'ask',
    options: [{ id: 'ask', label: 'Ask' }, { id: 'edit', label: 'Edit', disabled: true }, { id: 'plan', label: 'Plan' }] },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    c.getByRole('radio', { name: 'Ask' }).focus()
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(c.getByRole('radio', { name: 'Plan' })).toBeChecked())
    await userEvent.keyboard('{Home}')
    await waitFor(() => expect(c.getByRole('radio', { name: 'Ask' })).toBeChecked())
  },
}
