import { expect, fn, userEvent, within } from 'storybook/test'
import { HealthBadge, HEALTH_STATES } from './HealthBadge.jsx'

const Row = ({ children }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 20 }}>{children}</div>

export default {
  title: 'Components/Data display/HealthBadge',
  component: HealthBadge,
  args: { health: 'on-track', showLabel: true, interactive: false },
  argTypes: {
    health: { control: 'inline-radio', options: HEALTH_STATES.map(h => h.id), description: 'on-track, at-risk, off-track or no-updates (dashed ring).' },
    showLabel: { control: 'boolean', description: 'Shows the state name after the icon. Icon-only badges keep an accessible name.' },
    interactive: { control: 'boolean', description: 'Renders a button with a hover pad, to open the health picker.' },
    onClick: { description: 'Called on click when interactive.' },
    className: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: "A project's health from its latest update. Color carries the state; the label always names it." } } },
}

export const Playground = {}
export const AllStates = { render: args => <Row>{HEALTH_STATES.map(h => <HealthBadge key={h.id} {...args} health={h.id} />)}</Row> }
export const IconOnly = { args: { showLabel: false }, render: args => <Row>{HEALTH_STATES.map(h => <HealthBadge key={h.id} {...args} health={h.id} />)}</Row> }
export const Interactive = {
  args: { interactive: true, health: 'at-risk', onClick: fn() },
  play: async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole('button', { name: 'At risk' })
    await userEvent.click(button)
    await expect(args.onClick).toHaveBeenCalledTimes(1)
  },
}
