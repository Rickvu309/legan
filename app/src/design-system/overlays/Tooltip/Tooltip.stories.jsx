import { useState } from 'react'
import { useHotkey } from '../../hooks/useHotkey.js'
import { Stack } from '../../components/primitives/Stack/Stack.jsx'
import { Text } from '../../components/primitives/Text/Text.jsx'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '../../components/actions/Button/Button.jsx'
import { Tooltip } from './Tooltip.jsx'

function FilterButton({ keys, ...args }) {
  const [mine, setMine] = useState(false)
  const toggle = () => setMine(value => !value)
  useHotkey(keys?.toLowerCase() || '', toggle, { enabled: !!keys })
  return (
    <Stack align="center">
      <Tooltip {...args} keys={keys}>
        <Button icon="filter" aria-pressed={mine} onClick={toggle}>Assigned to me</Button>
      </Tooltip>
      <Text role="status" size="xs" tone="muted">{mine ? '2 of 8 issues' : 'All 8 issues'}</Text>
    </Stack>
  )
}

export default {
  title: 'Molecules/Overlays/Tooltip',
  id: 'overlays-tooltip',
  component: Tooltip,
  args: { label: 'Filter', keys: 'F', side: 'bottom' },
  argTypes: { side: { control: 'inline-radio', options: ['bottom', 'top', 'right'] } },
  render: args => <FilterButton {...args} />,
  parameters: { docs: { description: { component: 'Waits 1s, then neighbours open at once. Hidden after a click until the pointer leaves.' } } },
  decorators: [Story => <div style={{ paddingBlock: 48 }}><Story /></div>],
}

export const Playground = {}

export const Keyboard = {
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Assigned to me' })
    await userEvent.tab()
    await expect(trigger).toHaveFocus()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Filter')
    await expect(trigger).toHaveAccessibleDescription('Filter F')
    await userEvent.keyboard('{Escape}')
    await expect(screen.queryByRole('tooltip')).toBeNull()
    await expect(trigger).toHaveFocus()
    await userEvent.keyboard('f')
    await waitFor(() => expect(trigger).toHaveAttribute('aria-pressed', 'true'))
    await expect(within(canvasElement).getByRole('status')).toHaveTextContent('2 of 8 issues')
    await userEvent.click(trigger)
    await expect(trigger).toHaveAttribute('aria-pressed', 'false')
  },
}
