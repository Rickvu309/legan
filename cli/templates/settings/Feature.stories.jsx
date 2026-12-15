import { expect, userEvent, within } from 'storybook/test'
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
    const [control] = await main.findAllByRole('switch')
    const before = control.getAttribute('aria-checked')
    control.focus()
    await userEvent.keyboard(' ')
    await expect(control).toHaveAttribute('aria-checked', String(before !== 'true'))
  },
}

export const Fresh = {
  ...page(feature.to, { fresh: true }),
  name: 'Fresh workspace',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    const [control] = await main.findAllByRole('switch')
    await expect(control).not.toBeChecked()
    await userEvent.click(control)
    await expect(control).toBeChecked()
  },
}
