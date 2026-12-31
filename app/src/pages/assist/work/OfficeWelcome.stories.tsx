import type { StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { page, pageParameters } from '../../StoryPage.tsx'

export default {
  title: 'Work/Welcome',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

type Story = StoryObj

export const Welcome: Story = {
  ...page('/work?home=office'),
  name: 'Work welcome',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('heading', { name: 'Welcome to Legan' })).toBeVisible()
    await expect(c.queryByRole('radiogroup', { name: 'Mode' })).toBeNull()
    await expect(c.queryByRole('navigation', { name: 'Chats' })).toBeNull()
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveAttribute('placeholder', 'What would you like to work on or ask about?')
    await expect(c.getByRole('button', { name: 'No computer' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Set up a computer' })).toBeVisible()
    await expect(c.getByRole('button', { name: /Create a new project/ })).toBeVisible()
    await expect(c.getByRole('button', { name: /Research a topic/ })).toBeVisible()
    await expect(c.getByRole('button', { name: /Set up new team/ })).toBeVisible()
    await expect(c.getByText('What’s new in Legan')).toBeVisible()
    await expect(c.getByText('One place to plan, draft, and send.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Agent' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'History' })).toBeVisible()
  },
}
