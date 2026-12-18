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

export const Fresh = {
  ...page(feature.to, { fresh: true }),
  name: 'Fresh workspace',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await userEvent.click(await main.findByRole('button', { name: 'Create brief' }))
    await expect(await main.findByRole('heading', { level: 1 })).toBeVisible()
  },
}
