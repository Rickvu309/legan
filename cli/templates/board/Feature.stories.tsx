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
    const todoCol = await main.findByRole('region', { name: 'Todo' })
    await expect(todoCol).toBeVisible()
    const filter = main.getByRole('textbox', { name: 'Filter cards' })
    await userEvent.type(filter, 'no matches here')
    await userEvent.click(await main.findByRole('button', { name: 'Clear filter' }))
    await expect(filter).toHaveValue('')
  },
}

export const Fresh: Story = {
  ...page(feature.to, { fresh: true }),
  name: 'Fresh workspace',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await userEvent.click(await main.findByRole('button', { name: /^New card/ }))
    const form = within(await screen.findByRole('dialog'))
    await expect(form.getByRole('button', { name: 'Create' })).toBeDisabled()
    await userEvent.type(form.getByRole('textbox'), 'Draft release notes{Enter}')
    await expect(await main.findByRole('button', { name: /Draft release notes/ })).toBeVisible()
  },
}
