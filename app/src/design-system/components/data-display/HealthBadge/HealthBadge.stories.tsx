import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import { Menu, usePopover } from '../../../index.ts'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { HealthBadge, HEALTH_STATES } from './HealthBadge.tsx'

const Row = ({ children }: { children?: ReactNode }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 20 }}>{children}</div>

const meta = {
  title: 'Molecules/Data display/Health badge',
  id: 'components-data-display-healthbadge',
  component: HealthBadge,
  render: function HealthPicker(args) {
    const [, update] = useArgs()
    const menu = usePopover<HTMLButtonElement>()
    if (!args.interactive) return <HealthBadge {...args} />
    return <>
      <HealthBadge {...args} ref={menu.ref} aria-haspopup="menu" aria-expanded={menu.open}
        onClick={e => { menu.toggle(); args.onClick?.(e) }} />
      {menu.open && <Menu label="Project health" anchor={menu.anchor} onClose={menu.close}
        items={HEALTH_STATES.map(state => ({
          ...state, radio: true, checked: args.health === state.id, onSelect: () => update({ health: state.id }),
        }))} />}
    </>
  },
  args: { health: 'on-track', showLabel: true, interactive: false },
  argTypes: {
    health: { control: 'inline-radio', options: HEALTH_STATES.map(h => h.id), description: 'on-track, at-risk, off-track or no-updates (dashed ring).' },
    showLabel: { control: 'boolean', description: 'Shows the state name after the icon. Icon-only badges keep an accessible name.' },
    dotSize: { control: { type: 'range', min: 4, max: 12 }, description: 'Show a small dot instead of the status icon.' },
    interactive: { control: 'boolean', description: 'Renders a button with a hover pad, to open the health picker.' },
    onClick: { description: 'Called on click when interactive.' },
    className: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: "A project's health from its latest update. Color carries the state; the label always names it." } } },
} satisfies Meta<typeof HealthBadge>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Dot: Story = { args: { dotSize: 8 } }
export const AllStates: Story = { render: args => <Row>{HEALTH_STATES.map(h => <HealthBadge key={h.id} {...args} health={h.id} interactive={false} />)}</Row> }
export const IconOnly: Story = { args: { showLabel: false }, render: args => <Row>{HEALTH_STATES.map(h => <HealthBadge key={h.id} {...args} health={h.id} interactive={false} />)}</Row> }
export const Interactive: Story = {
  args: { interactive: true, health: 'at-risk', onClick: fn() },
  play: async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole('button', { name: 'At risk' })
    await userEvent.click(button)
    await expect(args.onClick).toHaveBeenCalledTimes(1)
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'On track' }))
    await expect(await within(canvasElement).findByRole('button', { name: 'On track' })).toHaveAttribute('aria-expanded', 'false')
  },
}
