import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, spyOn, userEvent, within } from 'storybook/test'
import { Consent } from './Consent.tsx'

const meta = {
  title: 'Pages/Access/Connect an agent',
  id: 'pages-connect-agent',
  component: Consent,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Consent>

export default meta

export const NotOpenYet: StoryObj<typeof meta> = {
  beforeEach: () => {
    const asked = spyOn(globalThis, 'fetch')
    return () => asked.mockRestore()
  },
  play: async ({ canvasElement }) => {
    const page = within(within(canvasElement).getByRole('main'))
    await expect(page.getByRole('heading', { level: 1 })).toHaveTextContent(/^Connecting agents to Legan isn’t open yet$/)
    const away = page.getByRole('link', { name: 'Go to Legan' })
    await expect(away).toHaveAttribute('href', '/')
    await userEvent.tab()
    await expect(away).toHaveFocus()
    await expect(globalThis.fetch).not.toHaveBeenCalled()
  },
}
