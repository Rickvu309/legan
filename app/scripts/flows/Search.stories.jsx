import { expect, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.js'
import { update } from '../../src/lib/store.js'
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
    for (const tab of c.getAllByRole('tab').filter(tab => tab.textContent !== 'All')) {
      const kind = tab.textContent.replace(/s$/, '')
      await userEvent.click(tab)
      await waitFor(() => expect(tab).toHaveAttribute('aria-selected', 'true'))
      await waitFor(() => expect(canvasElement.querySelector('[aria-label="Searching"]')).toBeNull())
      await waitFor(() => expect(rowsOf(canvasElement).map(row => row.querySelector('.as-s-kind')?.textContent ?? '').filter(text => text !== kind)).toEqual([]))
      for (const row of rowsOf(canvasElement)) {
        await expect(titleLeft(row)).toBe(left)
        await expect(row.querySelector('.as-s-team').textContent).not.toMatch(/^[A-Z]+-\d+$/)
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
