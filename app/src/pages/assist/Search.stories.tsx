import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import { getRoute } from '../../lib/router.ts'
import { page, pageParameters } from '../StoryPage.tsx'

export default {
  title: 'Pages/Search',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

export const Search: Story = page('/search')
export const SearchResults: Story = { ...page('/search?q=tax'), name: 'Search results' }
export const SearchIssueKey: Story = { ...page('/search?q=ADV-1'), name: 'Search for an exact issue key, still' }
export const SearchReviews: Story = { ...page('/search?q=tax&type=reviews'), name: 'Search reviews' }
export const SearchEmpty: Story = { ...page('/search', { fresh: true }), name: 'Search empty' }

export const SearchBack: Story = {
  ...page('/search?type=issues'), name: 'Back from an issue restores the search and tab',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const search = await canvas.findByRole('combobox', { name: 'Search' })
    await userEvent.click(search)
    fireEvent.change(search, { target: { value: 'tax alert' } })
    const results = () => canvas.findByRole('listbox', { name: 'Search results' })
    const count = within(await results()).getAllByRole('option').length
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await waitFor(() => expect(getRoute().path).toMatch(/^\/issue\//))
    history.back()
    await expect(await canvas.findByRole('combobox', { name: 'Search' })).toHaveValue('tax alert')
    await expect(getRoute().query['type']).toBe('issues')
    await expect(within(await results()).getAllByRole('option')).toHaveLength(count)
  },
}

export const SearchTabGap: Story = {
  ...page('/search'), name: 'Search tabs sit the shared tab gap apart',
  play: async ({ canvasElement }) => {
    const list = await within(canvasElement).findByRole('tablist', { name: 'Search in' })
    const gap = parseFloat(getComputedStyle(list).columnGap)
    await expect(gap).toBe(6)
    const tabs = within(list).getAllByRole('tab').map(t => t.getBoundingClientRect())
    const pairs = tabs.slice(1).map((r, i): [DOMRect, DOMRect] => [tabs[i]!, r]).filter(([a, b]) => Math.abs(a.top - b.top) < 1)
    await expect(pairs.length).toBeGreaterThan(0)
    for (const [a, b] of pairs) await expect(Math.abs(b.left - a.right - gap)).toBeLessThanOrEqual(0.5)
  },
}
