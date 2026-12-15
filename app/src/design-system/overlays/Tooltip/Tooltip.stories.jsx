import { Tooltip } from './Tooltip.jsx'

export default {
  title: 'Overlays/Tooltip',
  component: Tooltip,
  args: { label: 'Filter', keys: 'F', side: 'bottom' },
  argTypes: { side: { control: 'inline-radio', options: ['bottom', 'top', 'right'] } },
  render: args => <Tooltip {...args}><button className="btn secondary md">Hover me</button></Tooltip>,
  parameters: { docs: { description: { component: 'Waits 1s, then neighbours open at once. Hidden after a click until the pointer leaves.' } } },
  decorators: [Story => <div style={{ padding: 60 }}><Story /></div>],
}

export const Playground = {}
