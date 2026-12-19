import { expect, within } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Search',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const Search = page('/search')
export const SearchResults = { ...page('/search?q=launch'), name: 'Search results' }
export const SearchReviews = { ...page('/search?q=launch&type=reviews'), name: 'Search reviews' }
export const SearchEmpty = { ...page('/search', { fresh: true }), name: 'Search empty' }

export const SearchTabGap = {
  ...page('/search'), name: 'Search tabs sit the shared tab gap apart',
  play: async ({ canvasElement }) => {
    const list = await within(canvasElement).findByRole('tablist', { name: 'Search in' })
    const gap = parseFloat(getComputedStyle(list).columnGap)
    await expect(gap).toBe(6)
    const tabs = within(list).getAllByRole('tab').map(t => t.getBoundingClientRect())
    const pairs = tabs.slice(1).map((r, i) => [tabs[i], r]).filter(([a, b]) => Math.abs(a.top - b.top) < 1)
    await expect(pairs.length).toBeGreaterThan(0)
    for (const [a, b] of pairs) await expect(Math.abs(b.left - a.right - gap)).toBeLessThanOrEqual(0.5)
  },
}
