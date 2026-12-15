import { useState } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Collapse } from './Collapse.jsx'
import { Button } from '../../actions/Button/Button.jsx'

export default {
  title: 'Components/Disclosure/Collapse',
  component: Collapse,
  parameters: { docs: { description: { component: 'Keeps its children mounted and animates height and opacity in 220ms. Opening from the keyboard is instant.' } } },
  render: function Render() {
    const [open, setOpen] = useState(true)
    return (
      <div style={{ width: 320 }}>
        <Button onClick={() => setOpen(o => !o)}>{open ? 'Hide' : 'Show'} details</Button>
        <Collapse open={open}><p style={{ padding: '12px 2px', color: 'var(--muted)', fontWeight: 400 }}>Announce the Q1 launch to 248 active customers on Jan 15.</p></Collapse>
      </div>
    )
  },
}

export const Playground = {}
export const Default = {}
export const Toggle = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: /Hide details/ }))
    await waitFor(() => expect(c.getByRole('button', { name: /Show details/ })).toBeInTheDocument())
  },
}
