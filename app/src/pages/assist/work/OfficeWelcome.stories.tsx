import type { StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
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
    const box = await c.findByRole('textbox', { name: 'Message Legan' })
    await expect(c.getByRole('navigation', { name: 'Main' })).toBeVisible()
    await expect(c.getByRole('navigation', { name: 'Chats' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'New chat' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Suggestions' })).toHaveAttribute('aria-expanded', 'false')
    await expect(box).toHaveAttribute('placeholder', 'Ask Legan…')
    await expect(c.getByRole('radio', { name: 'Chat' })).toBeChecked()
    await userEvent.click(c.getByRole('button', { name: 'Dictate' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Dictate' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Dictate' })).toBeNull())
    await userEvent.type(box, 'Keep this draft')
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveValue('Keep this draft')
    await userEvent.click(c.getByRole('button', { name: /^Take a tour of Work/ }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Work in Legan' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Work in Legan' })).toBeNull())
    await userEvent.click(c.getByRole('button', { name: 'Dismiss demo' }))
    await expect(c.queryByRole('button', { name: /^Take a tour of Work/ })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Work options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Show demo' }))
    await expect(await c.findByRole('button', { name: /^Take a tour of Work/ })).toBeVisible()
    await expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveValue('Keep this draft')
  },
}
