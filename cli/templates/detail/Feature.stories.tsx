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
    const statusButton = await main.findByRole('button', { name: /Status:/ })
    await userEvent.click(statusButton)
    const menu = within(await screen.findByRole('menu'))
    await userEvent.click(menu.getByRole('menuitemradio', { name: 'Done' }))
    await expect(statusButton).toHaveTextContent('Done')
    const composer = main.getByRole('textbox', { name: 'Leave a comment…' })
    await userEvent.type(composer, 'Ready for review')
    await userEvent.click(main.getByRole('button', { name: 'Post' }))
    await expect(await main.findByText('Ready for review')).toBeVisible()
  },
}

export const Fresh: Story = {
  ...page(feature.to, { fresh: true }),
  name: 'Fresh workspace',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await userEvent.click(await main.findByRole('button', { name: 'Create brief' }))
    await expect(await main.findByRole('heading', { level: 1 })).toBeVisible()
  },
}

export const Delete: Story = {
  ...page(feature.to),
  name: 'Delete with confirmation',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await userEvent.click(await main.findByRole('button', { name: 'Brief actions' }))
    await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /Delete brief/ }))
    const dialog = within(await screen.findByRole('alertdialog'))
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.click(dialog.getByRole('button', { name: 'Delete brief' }))
    await expect(await main.findByRole('button', { name: 'Create brief' })).toBeVisible()
  },
}
