import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { page } from '../../src/pages/StoryPage.tsx'

export default { title: 'Checks/Sidebar menus', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const openMenu = async (canvasElement, name) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name }))
  const menu = await screen.findByRole('menu')
  await waitFor(() => expect(menu).toBeVisible())
  return menu
}

const fitsEveryLabel = async menu => {
  for (const label of menu.querySelectorAll('.menu-item-label')) await expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth)
}

export const CustomizeLivesInTheTitleMenuOnly = {
  ...page('/views'),
  play: async ({ canvasElement }) => {
    const title = await openMenu(canvasElement, 'Sidebar options')
    await expect(within(title).getByRole('menuitem', { name: 'Customize sidebar…' })).toBeVisible()
    await fitsEveryLabel(title)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    const more = await openMenu(canvasElement, 'More')
    await expect(within(more).queryByRole('menuitem', { name: 'Customize sidebar…' })).toBeNull()
    await fitsEveryLabel(more)
  },
}
