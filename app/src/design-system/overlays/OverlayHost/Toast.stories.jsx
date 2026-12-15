import { fn } from 'storybook/test'
import { toast } from './OverlayHost.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'

export default {
  title: 'Overlays/Toast',
  args: { message: 'MKT-94 created', action: 'View', onAction: fn() },
  render: args => <Button onClick={() => toast(args.message, args.action ? { action: args.action, onAction: args.onAction } : undefined)}>Show toast</Button>,
  parameters: { docs: { description: { component: 'toast(message, { action, onAction }). Slides in over 400ms, leaves in 180ms, pauses while hovered or while the tab is hidden.' } } },
}

export const Playground = {}
export const WithAction = {}
export const MessageOnly = { args: { action: undefined, message: 'Saved' } }
