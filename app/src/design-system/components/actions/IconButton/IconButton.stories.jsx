import { useState } from 'react'
import { useArgs } from 'storybook/preview-api'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { useHotkey } from '../../../hooks/useHotkey.js'
import { IssueList } from '../../../docs/IssueList.jsx'
import { Inline, Stack } from '../../primitives/Stack/Stack.jsx'
import { Text } from '../../primitives/Text/Text.jsx'
import { IconButton } from './IconButton.jsx'

function ToggleButton({ onClick, keys, ...args }) {
  useHotkey(keys?.toLowerCase() || '', onClick, { enabled: !!keys && !args.disabled })
  return <IconButton {...args} keys={keys} onClick={onClick} />
}

function Toolbar({ kinds, ...args }) {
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

export default {
  title: 'Molecules/Actions/Icon button',
  id: 'components-actions-icon-button',
  component: IconButton,
  args: { icon: 'filter', label: 'Assigned to me', keys: 'F', pressed: false, onClick: fn() },
  argTypes: {
    icon: { control: 'text', description: 'Icon name.' },
    label: { description: 'Accessible name and tooltip text. Always set it.' },
    keys: { description: 'Shortcut shown in the tooltip, space separated (for example "G I").' },
    kind: { control: 'inline-radio', options: ['ghost', 'secondary', 'tinted'], description: 'Ghost for an unfilled control, secondary on a toolbar, tinted for navigation.' },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'], description: '24, 28 (default) or 32px.' },
    tone: { control: false, table: { type: { summary: "'inherit'" } }, description: 'inherit rests in the color of the part that holds it, such as a tinted group head; hover and open still read as heading.' },
    pressed: { control: 'boolean', description: 'Toggle state (aria-pressed).' },
    onClick: { description: 'Called on click.' },
    className: { table: { disable: true } }, children: { table: { disable: true } },
  },
  render: function Example(args, { parameters }) {
    const [, update] = useArgs()
    const toggle = event => { update({ pressed: !args.pressed }); args.onClick(event) }
    if (parameters.favorite) return (
      <Inline>
        <Text>Q1 launch</Text>
        <ToggleButton {...args} onClick={toggle} />
      </Inline>
    )
    return <Toolbar {...args} kinds={parameters.kinds} onClick={toggle} />
  },
}

export const Playground = {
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
export const Kinds = {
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
export const Pressed = {
  args: { icon: 'star', label: 'Favorite', pressed: true, keys: '' },
  parameters: { favorite: true },
}
