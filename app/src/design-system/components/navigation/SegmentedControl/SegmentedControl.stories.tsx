import type { Decorator, Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import { expect, waitFor, fn, userEvent, within } from 'storybook/test'
import { SegmentedControl, type SegmentOption } from './SegmentedControl.tsx'
import { Text } from '../../primitives/Text/Text.tsx'

const VIEWS = [{ id: 'reading', label: 'Reading' }, { id: 'layout', label: 'Layout' }] as const satisfies readonly SegmentOption[]

const meta = {
  title: 'Molecules/Navigation/Segmented control',
  id: 'components-navigation-segmented-control',
  component: SegmentedControl,
  args: { options: VIEWS, value: 'reading', label: 'View', variant: 'track', fill: false, iconOnly: false, disabled: false, onChange: fn() },
  argTypes: {
    value: { control: 'select', options: VIEWS.map(view => view.id), description: 'ID of the selected option.' },
    variant: { control: 'inline-radio', options: ['track', 'pills', 'inset'] },
    fill: { description: 'Stretch to the width of its container, with equal segments.' },
    iconOnly: { description: 'Show only each option’s icon. The word stays as the option’s name and becomes its tooltip, unless the option has its own tip.' },
    label: { description: 'Name for the group of related options, when no visible label names it.' },
    id: { control: false, table: { type: { summary: 'string' } }, description: 'Id for the group, for a page that points at it.' },
    'aria-labelledby': { control: false, table: { type: { summary: 'string' } }, description: 'Id of a visible label that names the group. It replaces label.' },
    onChange: { description: 'Receives the ID selected with a click or arrow key.' },
  },
  render: function Render(args) {
    const [, updateArgs] = useArgs()
    return <SegmentedControl {...args} onChange={x => { updateArgs({ value: x }); args.onChange!(x) }} />
  },
  parameters: { docs: { description: { component: 'Choose one of a few related options. Arrow keys move the selection and skip disabled options.' } } },
} satisfies Meta<typeof SegmentedControl>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Reading: Story = { args: { options: [...VIEWS, { id: 'focus', label: 'Focus', disabled: true }] } }
export const Layout: Story = { args: { value: 'layout' } }
const MODES = [{ id: 'chat', label: 'Chat', icon: 'compose' }, { id: 'code', label: 'Code', icon: 'agent' }] as const satisfies readonly SegmentOption[]
export const IconOnly: Story = {
  args: { options: MODES, value: 'chat', label: 'Mode', variant: 'pills', iconOnly: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const code = c.getByRole('radio', { name: 'Code' })
    await expect(c.getByRole('radio', { name: 'Chat' })).toHaveAttribute('aria-checked', 'true')
    await expect(code.getBoundingClientRect().width, 'only the icon shows').toBeLessThanOrEqual(28)
    await expect(code.getBoundingClientRect().width).toBeGreaterThanOrEqual(24)
    await userEvent.hover(code)
    await waitFor(() => expect(within(document.body).getByRole('tooltip')).toHaveTextContent('Code'), { timeout: 3000 })
    await userEvent.unhover(code)
  },
}
export const ClickAndArrows: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Layout' }))
    await waitFor(() => expect(c.getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true'))
    await expect(args.onChange).toHaveBeenCalledWith('layout')
    await userEvent.keyboard('{ArrowLeft}')
    await waitFor(() => expect(c.getByRole('radio', { name: 'Reading' })).toHaveAttribute('aria-checked', 'true'))
  },
}

export const Pills: Story = {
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

const SYSTEMS = [{ id: 'unix', label: 'macOS / Linux' }, { id: 'windows', label: 'Windows' }] as const satisfies readonly SegmentOption[]
const onDialog = (width: number): Decorator => function OnDialog(Story) {
  return <div style={{ width, boxSizing: 'border-box', padding: 'var(--space-6)', background: 'var(--raised)', borderRadius: 'var(--r-dialog)', boxShadow: 'var(--shadow-dialog)' }}><Story /></div>
}

export const FullWidthInset: Story = {
  name: 'Full width, inset track',
  argTypes: { value: { options: SYSTEMS.map(system => system.id) } },
  args: { variant: 'inset', fill: true, label: 'System', value: 'unix', options: SYSTEMS },
  decorators: [onDialog(480)],
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const group = c.getByRole('radiogroup', { name: 'System' })
    await expect(group.getBoundingClientRect().width).toBe(480 - 48)
    const [unix, windows] = c.getAllByRole('radio')
    await expect(Math.abs(unix!.getBoundingClientRect().width - windows!.getBoundingClientRect().width)).toBeLessThan(1)
    await userEvent.click(windows!)
    await waitFor(() => expect(windows).toBeChecked())
    await userEvent.keyboard('{ArrowLeft}')
    await waitFor(() => expect(unix).toBeChecked())
    await expect(unix).toHaveFocus()
  },
}

export const FullWidthInsetNarrow: Story = {
  name: 'Full width, inset track, 320px',
  argTypes: FullWidthInset.argTypes,
  args: FullWidthInset.args,
  decorators: [onDialog(320)],
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const group = c.getByRole('radiogroup', { name: 'System' })
    for (const segment of c.getAllByRole('radio')) {
      await expect(segment.getBoundingClientRect().right).toBeLessThanOrEqual(group.getBoundingClientRect().right)
      await expect(segment.scrollWidth).toBeLessThanOrEqual(segment.clientWidth)
    }
  },
}

export const FullWidthInsetKeyboard: Story = {
  name: 'Full width, inset track, keyboard focus',
  argTypes: FullWidthInset.argTypes,
  args: FullWidthInset.args,
  decorators: [onDialog(480)],
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.tab()
    await userEvent.keyboard('{ArrowRight}')
    const windows = c.getByRole('radio', { name: 'Windows' })
    await waitFor(() => expect(windows).toBeChecked())
    await expect(windows).toHaveFocus()
  },
}

export const NamedByVisibleLabel: Story = {
  render: function Render(args) {
    const [, updateArgs] = useArgs()
    return (
      <div style={{ display: 'grid', gap: 8, justifyItems: 'start' }}>
        <Text id="reading-mode-label" size="xs" weight="medium" tone="heading">Reading mode</Text>
        <SegmentedControl {...args} label={undefined} id="reading-mode" aria-labelledby="reading-mode-label"
          onChange={x => { updateArgs({ value: x }); args.onChange!(x) }} />
      </div>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const group = c.getByRole('radiogroup', { name: 'Reading mode' })
    await expect(group).toHaveAttribute('id', 'reading-mode')
    await expect(group).not.toHaveAttribute('aria-label')
  },
}
