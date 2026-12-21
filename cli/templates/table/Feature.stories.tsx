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
    await expect(await main.findByRole('table', { name: feature.label })).toBeVisible()
    const filter = main.getByRole('textbox', { name: 'Filter rows' })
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
    await userEvent.click(await main.findByRole('button', { name: /^New record/ }))
    const form = within(await screen.findByRole('dialog'))
    await expect(form.getByRole('button', { name: 'Create' })).toBeDisabled()
    await userEvent.type(form.getByRole('textbox'), 'Q3 renewal plan{Enter}')
    await expect(await main.findByText('Q3 renewal plan')).toBeVisible()
  },
}
