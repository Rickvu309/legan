import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import { signOutFailed } from './areas.ts'
import { page, pageParameters } from './pages/StoryPage.tsx'

const meta = {
  title: 'Pages/Session',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

export const AnotherLogin: StoryObj<typeof meta> = {
  ...page('/inbox'),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    signOutFailed(412)
    await waitFor(() => expect(screen.getByText(/You logged in again after this page opened/)).toBeVisible())
    await expect(screen.getByRole('button', { name: 'Reload' })).toBeVisible()
    await expect(screen.getByRole('button', { name: 'Dismiss notification' })).toBeVisible()
  },
}
