import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { withTestClipboard } from '../../docs/withTestClipboard.js'
import { copyWithToast, toast } from './OverlayHost.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'

export default {
  title: 'Molecules/Overlays/Toast',
  id: 'overlays-toast',
  args: { message: 'MKT-94 created', tone: 'success', action: 'View', onAction: fn() },
  argTypes: {
    message: { control: 'text', description: 'Short feedback on an action the user just took.' },
    tone: { control: 'radio', options: ['success', 'error'] },
    action: { control: 'text', description: 'Optional follow-up action. Omit to show just the message.' },
    onAction: { description: 'Called before the toast leaves.' },
  },
  render: ({ message, ...options }) => <Button onClick={() => toast(message, options)}>Show toast</Button>,
  parameters: { docs: { description: { component: 'Confirm a completed action or report a failure. Toasts pause while hovered or when the document is hidden. Use copyWithToast to report whether the browser actually copied text.' } } },
}

export const Playground = {}
export const WithAction = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Show toast' }))
    await userEvent.click(await screen.findByRole('button', { name: 'View' }))
    await expect(args.onAction).toHaveBeenCalledTimes(1)
  },
}
export const MessageOnly = { args: { action: undefined, message: 'Saved' } }
export const ErrorMessage = { args: { tone: 'error', action: 'Retry', message: 'Could not download the document.' } }
export const Copy = {
  render: () => <Button icon="copy" onClick={() => copyWithToast('MKT-1', 'ID copied')}>Copy ID</Button>,
  play: async ({ canvasElement }) => {
    await withTestClipboard(async user => {
      await user.click(within(canvasElement).getByRole('button', { name: 'Copy ID' }))
      await waitFor(() => expect(screen.getByText('ID copied')).toBeVisible())
      await expect(await navigator.clipboard.readText()).toBe('MKT-1')
    })
  },
}
