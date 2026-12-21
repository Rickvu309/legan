import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { Unavailable } from './Unavailable.tsx'

const meta = {
  title: 'App/Unavailable',
  component: Unavailable,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', docs: { description: { component: 'The page Legan shows when it cannot start. No network asks the person to check their connection. A server error says the work is safe and to try again in a minute. Reload keeps the address, so Try again reopens the same place.' } } },
} satisfies Meta<typeof Unavailable>

export default meta

type Story = StoryObj<typeof meta>

export const ServerTrouble: Story = {
  args: { status: 503 },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement)
    await expect(page.getByText('Legan is having trouble right now')).toBeVisible()
    await expect(page.getByText('Your work is safe. Try again in a minute.')).toBeVisible()
    await expect(page.queryByText(/connection/)).toBeNull()
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveFocus()
  },
}

export const NoNetwork: Story = {
  args: { status: 0 },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement)
    await expect(page.getByText('Legan can’t be reached')).toBeVisible()
    await expect(page.getByText('Check your connection, then try again.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveFocus()
  },
}
