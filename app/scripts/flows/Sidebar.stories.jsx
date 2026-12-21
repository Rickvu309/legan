import { expect, within } from 'storybook/test'
import { getState } from '../../src/lib/store.ts'
import { page } from '../../src/pages/StoryPage.jsx'

export default { title: 'Checks/Sidebar', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const labelsOf = side => [...side.querySelectorAll('a.nav-item')].map(link => link.textContent.trim())

const namesWhereYouAre = async canvasElement => {
  const side = await within(canvasElement).findByRole('complementary', { name: 'Home' })
  await expect(side.querySelector('.side-title').textContent.trim()).toBe(getState().workspace.name)
  const labels = labelsOf(side)
  await expect(labels.filter(text => text === 'Home')).toHaveLength(1)
  await expect(labels.slice(0, 2)).toEqual(['My issues', 'My documents'])
}

export const NamesWhereYouAreOnViews = {
  ...page('/views'),
  play: async ({ canvasElement }) => namesWhereYouAre(canvasElement),
}

export const NamesWhereYouAreOnATeam = {
  ...page('/team/mkt'),
  play: async ({ canvasElement }) => namesWhereYouAre(canvasElement),
}
