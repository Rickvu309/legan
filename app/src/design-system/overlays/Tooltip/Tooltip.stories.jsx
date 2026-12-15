import { expect, screen, userEvent, within } from 'storybook/test'
import { Button } from '../../components/actions/Button/Button.jsx'
import { Tooltip } from './Tooltip.jsx'

export default {
  title: 'Molecules/Overlays/Tooltip',
  id: 'overlays-tooltip',
  component: Tooltip,
  args: { label: 'Filter', keys: 'F', side: 'bottom' },
  argTypes: { side: { control: 'inline-radio', options: ['bottom', 'top', 'right'] } },
  render: args => <Tooltip {...args}><Button>Hover me</Button></Tooltip>,
  parameters: { docs: { description: { component: 'Waits 1s, then neighbours open at once. Hidden after a click until the pointer leaves.' } } },
  decorators: [Story => <div style={{ padding: 60 }}><Story /></div>],
}

export const Playground = {}

export const Keyboard = {
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Hover me' })
    await userEvent.tab()
    await expect(trigger).toHaveFocus()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Filter')
    await expect(trigger).toHaveAccessibleDescription('Filter F')
    await userEvent.keyboard('{Escape}')
    await expect(screen.queryByRole('tooltip')).toBeNull()
    await expect(trigger).toHaveFocus()
  },
}
