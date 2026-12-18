import { expect, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.js'
import { getState, update } from '../../src/lib/store.js'
import { TYPES } from '../../src/pages/assist/match.js'
import { page } from '../../src/pages/StoryPage.jsx'

export default { title: 'Checks/Search', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const rowsOf = canvasElement => [...canvasElement.querySelectorAll('.as-s-row')]
const titleLeft = row => Math.round(row.querySelector('.as-s-title').getBoundingClientRect().left)

export const RowsKeepTheirColumnsOnEveryTab = {
  ...page('/search?q=launch'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(rowsOf(canvasElement).length).toBeGreaterThan(0))
    const left = titleLeft(rowsOf(canvasElement)[0])
    for (const type of TYPES.filter(t => t.id !== 'all')) {
      await userEvent.click(c.getByRole('tab', { name: type.label }))
      await waitFor(() => expect(canvasElement.querySelector('[aria-label="Searching"]')).toBeNull())
      for (const row of rowsOf(canvasElement)) {
        await expect(row.querySelector('.as-s-kind')?.textContent).toBe(type.kind)
        await expect(titleLeft(row)).toBe(left)
        const team = row.querySelector('.as-s-team').textContent
        await expect(team === '' || getState().teams.some(t => t.name === team)).toBe(true)
      }
    }
  },
}

export const WordsMatchTheScopes = {
  ...page('/search'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('combobox', { name: 'Search' })).toHaveAttribute('placeholder', 'Search…')
    update({ recents: ['launch'] })
    navigate('/search')
    await expect(await c.findByText('Clear history')).toBeVisible()
  },
}
