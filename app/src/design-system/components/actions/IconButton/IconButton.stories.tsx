import { useState, type MouseEvent } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { useHotkey } from '../../../hooks/useHotkey.ts'
import { IssueList } from '../../../docs/IssueList.tsx'
import { Inline, Stack } from '../../primitives/Stack/Stack.tsx'
import { Text } from '../../primitives/Text/Text.tsx'
import { Button } from '../Button/Button.tsx'
import { IconButton, type IconButtonProps } from './IconButton.tsx'

type ToggleEvent = KeyboardEvent | MouseEvent<HTMLButtonElement>

interface ToggleButtonProps extends Omit<IconButtonProps, 'keys' | 'onClick'> {
  keys?: string
  onClick: (event: ToggleEvent) => void
}

interface ToolbarProps extends ToggleButtonProps {
  kinds?: boolean
}

function ToggleButton({ onClick, keys, ...args }: ToggleButtonProps) {
  useHotkey(keys?.toLowerCase() || '', onClick, { enabled: !!keys && !args.disabled })
  return <IconButton {...args} keys={keys} onClick={onClick} />
}

function Toolbar({ kinds, ...args }: ToolbarProps) {
  const [ordered, setOrdered] = useState(false)
  const [starred, setStarred] = useState(false)
  return (
    <Stack gap={1}>
      <Inline justify="between">
        <Text tone="heading">{args.pressed ? 'Assigned to me' : 'All issues'}</Text>
        <Inline gap={1}>
          <ToggleButton {...args} />
          {kinds && <>
            <IconButton kind="secondary" icon="display" label="Sort by title"
              pressed={ordered} onClick={() => setOrdered(!ordered)} />
            <IconButton kind="tinted" icon="star" label="Favorite view"
              pressed={starred} onClick={() => setStarred(!starred)} />
          </>}
        </Inline>
      </Inline>
      <IssueList mine={args.pressed} alphabetical={ordered} />
    </Stack>
  )
}

const meta = {
  title: 'Molecules/Actions/Icon button',
  id: 'components-actions-icon-button',
  component: IconButton,
  args: { icon: 'filter', label: 'Assigned to me', keys: 'F', pressed: false, onClick: fn() },
  argTypes: {
    icon: { control: 'text', description: 'Icon name.' },
    label: { description: 'Accessible name and tooltip text. Always set it.' },
    keys: { description: 'Shortcut shown in the tooltip, space separated (for example "G I").' },
    kind: { control: 'inline-radio', options: ['ghost', 'secondary', 'tinted'], description: 'Ghost for an unfilled control, secondary on a toolbar, tinted for navigation.' },
    size: { control: 'inline-radio', options: ['xs', 'sm', 'md', 'lg'], description: '20, 24, 28 (default) or 32px.' },
    tone: { control: false, table: { type: { summary: "'inherit'" } }, description: 'inherit rests in the color of the part that holds it, such as a tinted group head; hover and open still read as heading.' },
    pressed: { control: 'boolean', description: 'Toggle state (aria-pressed).' },
    count: { control: 'number', description: 'A small count on the corner, such as active filters. Shows 99+ above 99, never moves the layout, and is spoken in the name: "Filter, 3 active".' },
    countLabel: { control: 'text', description: 'The word spoken after the count. Defaults to "active".' },
    onClick: { description: 'Called on click.' },
    className: { table: { disable: true } }, children: { table: { disable: true } },
  },
  render: function Example(args, { parameters }) {
    const [, update] = useArgs()
    const toggle = (event: ToggleEvent) => { update({ pressed: !args.pressed }); args.onClick(event) }
    if (parameters['favorite']) return (
      <Inline>
        <Text>Tax alert</Text>
        <ToggleButton {...args} onClick={toggle} />
      </Inline>
    )
    return <Toolbar {...args} kinds={parameters['kinds']} onClick={toggle} />
  },
} satisfies Meta<ToolbarProps>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const button = c.getByRole('button', { name: 'Assigned to me' })
    await userEvent.tab()
    await expect(button).toHaveFocus()
    await userEvent.keyboard('f')
    await waitFor(() => expect(button).toHaveAttribute('aria-pressed', 'true'))
    await expect(c.queryByText('Review pricing')).toBeNull()
    await userEvent.click(button)
    await expect(await c.findByText('Review pricing')).toBeVisible()
  },
}
export const Kinds: Story = {
  parameters: { kinds: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Sort by title' }))
    await expect(c.getAllByRole('listitem')[0]).toHaveTextContent('Confirm the release date')
    const star = c.getByRole('button', { name: 'Favorite view' })
    await userEvent.click(star)
    await expect(star).toHaveAttribute('aria-pressed', 'true')
  },
}
export const Pressed: Story = {
  args: { icon: 'star', label: 'Favorite', pressed: true, keys: '' },
  parameters: { favorite: true },
}

function FilterCount({ start = 0 }: { start?: number }) {
  const [count, setCount] = useState(start)
  return (
    <Inline gap={2}>
      <IconButton icon="filter" label="Filter" count={count} onClick={() => setCount(0)} />
      <IconButton kind="secondary" icon="filter" label="Filter" count={count} />
      <Button onClick={() => setCount(count + 1)}>Add one</Button>
      <Button onClick={() => setCount(120)}>Add many</Button>
    </Inline>
  )
}

const box = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return [r.left, r.top, el.offsetWidth, el.offsetHeight].map(Math.round) }
const height = (el: HTMLElement) => el.offsetHeight

export const Count: Story = {
  render: () => <FilterCount />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const button = c.getAllByRole('button', { name: 'Filter' })[0]!
    const rest = box(button)
    await userEvent.click(c.getByRole('button', { name: 'Add one' }))
    const one = c.getAllByRole('button', { name: 'Filter, 1 active' })[0]!
    await expect(one).toBe(button)
    await expect(box(button)).toEqual(rest)
    const small = within(button).getByText('1')
    await expect(small).toHaveAttribute('aria-hidden', 'true')
    const smallHeight = height(small)
    await userEvent.click(c.getByRole('button', { name: 'Add many' }))
    await expect(c.getAllByRole('button', { name: 'Filter, 120 active' })[0]).toBe(button)
    const many = within(button).getByText('99+')
    await expect(height(many)).toBe(smallHeight)
    await expect(box(button)).toEqual(rest)
    await userEvent.click(button)
    await expect(c.getAllByRole('button', { name: 'Filter' })[0]).toBe(button)
    await expect(within(button).queryByText('99+')).toBeNull()
    await expect(box(button)).toEqual(rest)
  },
}
export const CountAtRest: Story = {
  render: () => (
    <Stack gap={2}>
      <FilterCount start={1} />
      <FilterCount start={3} />
      <FilterCount start={120} />
    </Stack>
  ),
}

export const DisabledWithReason: Story = {
  args: { icon: 'trash', label: 'Delete', disabledReason: 'Only the owner can delete this' },
  parameters: { docs: { description: { story: 'It stays in reach of the pointer and the keyboard, so the reason can be read.' } } },
  render: args => <IconButton {...args} />,
  play: async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole('button', { name: 'Delete' })
    await expect(button).toHaveAttribute('aria-description', 'Only the owner can delete this')
    await expect(getComputedStyle(button)).toMatchObject({ opacity: '0.62', pointerEvents: 'auto', cursor: 'help' })
    await userEvent.click(button)
    await expect(args.onClick).not.toHaveBeenCalled()
  },
}

export const PressedSecondary: Story = {
  args: { icon: 'filter', label: 'Filter', kind: 'secondary', pressed: true },
  parameters: { docs: { description: { story: 'A pressed secondary button keeps its own surface and gets a stronger edge, on every page.' } } },
  render: args => <Inline gap={1}><IconButton {...args} /><IconButton {...args} label="Sort" icon="display" pressed={false} /></Inline>,
  play: async ({ canvasElement }) => {
    const style = (name: string) => getComputedStyle(within(canvasElement).getByRole('button', { name }))
    await waitFor(() => expect(style('Filter').boxShadow).toMatch(/0px 0px 0px 1px inset$/))
    await expect(style('Filter').backgroundColor).toBe(style('Sort').backgroundColor)
    await expect(style('Filter').color).not.toBe(style('Sort').color)
  },
}
