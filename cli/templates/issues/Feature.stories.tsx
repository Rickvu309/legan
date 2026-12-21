import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, within } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.tsx'
import feature from './feature.json' with { type: 'json' }

const meta = {
  title: __TITLE__,
  id: __ID__,
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Page: Story = {
  ...page(feature.to),
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    const closed = await main.findByRole('tab', { name: /^Closed/ })
    await userEvent.click(closed)
    await expect(closed).toHaveAttribute('aria-selected', 'true')
    const [issue] = await main.findAllByRole('link')
    await expect(issue).toHaveAttribute('href', expect.stringMatching(/\/issue\//))
    await userEvent.keyboard('{ArrowLeft}')
    await expect(main.getByRole('tab', { name: /^Open/ })).toHaveAttribute('aria-selected', 'true')
  },
}

export const Fresh: Story = {
  ...page(feature.to, { fresh: true }),
  name: 'Fresh workspace',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await expect(await main.findByText('No open issues')).toBeVisible()
    await userEvent.click(main.getByRole('button', { name: 'New issue' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Issue title' }), 'Check launch dates')
    await userEvent.click(dialog.getByRole('button', { name: 'Create issue' }))
    await expect(await main.findByRole('link', { name: 'Check launch dates' })).toBeVisible()
  },
}
