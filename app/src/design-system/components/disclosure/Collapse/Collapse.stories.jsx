import { useArgs } from 'storybook/preview-api'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Collapse } from './Collapse.jsx'
import { Button } from '../../actions/Button/Button.jsx'
import { Text } from '../../primitives/Text/Text.jsx'

export default {
  title: 'Molecules/Disclosure/Collapse',
  id: 'components-disclosure-collapse',
  component: Collapse,
  args: { open: true, children: 'Announce the Q1 launch to 248 active customers on Jan 15.' },
  argTypes: {
    open: { control: 'boolean', description: 'Show the content and make it keyboard accessible.' },
    children: { control: 'text', description: 'Content stays mounted while collapsed.' },
  },
  parameters: { docs: { description: { component: 'Keeps its children mounted and animates height and opacity in 220ms. Opening from the keyboard is instant.' } } },
  render: function Render({ open, children }) {
    const [, updateArgs] = useArgs()
    return (
      <div style={{ width: 'min(320px, 80vw)' }}>
        <Button aria-expanded={open} onClick={() => updateArgs({ open: !open })}>{open ? 'Hide' : 'Show'} details</Button>
        <Collapse open={open}><Text as="p" tone="muted" weight="normal" style={{ paddingBlock: 'var(--space-3)' }}>{children}</Text></Collapse>
      </div>
    )
  },
}

export const Playground = {}
export const Default = { args: { open: false } }
export const Toggle = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const button = c.getByRole('button', { name: /Hide details/ })
    button.focus()
    await userEvent.keyboard(' ')
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'))
    await expect(c.getByText(/^Announce/).closest('[inert]')).not.toBeNull()
  },
}
