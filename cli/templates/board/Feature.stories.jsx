import { expect, screen, userEvent, within } from 'storybook/test'
import { page } from '../StoryPage.jsx'
import feature from './feature.json'

export default {
  title: __TITLE__,
  id: __ID__,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', controls: { disable: true }, actions: { disable: true } },
}

export const Page = {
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

export const Fresh = {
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
