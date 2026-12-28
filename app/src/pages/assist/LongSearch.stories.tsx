import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'

export default {
  title: 'Pages/Search',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export const LongSearch: StoryObj = {
  ...page('/search?q=Invoice&type=issues', { setup: () => {
    update({ issues: Array.from({ length: 320 }, (_, i) => ({
      id: 'ADV-' + (i + 1), title: 'Invoice ' + (i + 1) + (i % 4 ? ' paid' : ''), team: 'mkt', status: 'todo', priority: 'none', creator: 'mv', labels: [], assignee: null,
    })) })
  } }),
  name: 'A long search keeps the active result available while scrolling',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const input = await canvas.findByRole('combobox', { name: 'Search' })
    const list = await canvas.findByRole('listbox', { name: 'Search results' })
    const scroller = list.closest('.collection-results')!
    await userEvent.click(input)
    await userEvent.keyboard('{ArrowDown}')
    const first = within(list).getByRole('option', { selected: true })
    await expect(first).toHaveAttribute('aria-setsize', '320')
    await expect(first).toHaveAttribute('aria-posinset', '1')
    scroller.scrollTop = scroller.scrollHeight
    await waitFor(() => expect(list.querySelector('[aria-posinset="320"]')).toBeInTheDocument())
    await expect(list.querySelectorAll('[role="option"]').length).toBeLessThan(100)
    await expect(first).toBeInTheDocument()
    await expect(input).toHaveAttribute('aria-activedescendant', first.id)
    await userEvent.keyboard('{ArrowDown}')
    await expect(within(list).getByRole('option', { selected: true })).toHaveAttribute('aria-posinset', '2')
    await expect(input).toHaveFocus()
    scroller.scrollTop = scroller.scrollHeight
    await waitFor(() => expect(list.querySelector('[aria-posinset="320"]')).toBeInTheDocument())
    await userEvent.type(input, ' paid')
    await waitFor(() => expect(list.querySelector('[aria-posinset="1"]')).toHaveAttribute('aria-setsize', '240'))
    await expect(scroller.scrollTop, 'new words start the list at its top').toBe(0)
  },
}

const LINE = 'Invoice terms agreed with the client'

export const LongSearchTwoLines: StoryObj = {
  ...page('/search?q=Invoice&type=documents', { setup: () => {
    update({ documents: Array.from({ length: 320 }, (_, i) => ({
      id: 'doc-' + (i + 1), title: i % 3 ? 'Invoice ' + (i + 1) : 'Terms ' + (i + 1), owner: 'mv', visibility: 'Workspace', body: [{ id: 'line', type: 'p', text: LINE }],
    })) })
  } }),
  name: 'A long search reaches its last result when some show a second line',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const list = await canvas.findByRole('listbox', { name: 'Search results' })
    const scroller = list.closest('.collection-results')!
    const drawn = () => [...list.querySelectorAll<HTMLElement>('[role="option"]')]
    scroller.scrollTop = scroller.scrollHeight
    await waitFor(() => expect(list.querySelector('[aria-posinset="320"]')).toBeInTheDocument())
    await waitFor(() => expect(drawn().at(-1)!.getBoundingClientRect().bottom).toBeLessThanOrEqual(scroller.getBoundingClientRect().bottom))
    await expect(drawn().length).toBeLessThan(100)
    const input = canvas.getByRole('combobox', { name: 'Search' })
    await userEvent.click(input)
    await userEvent.keyboard('{ArrowDown>3/}')
    const active = within(list).getByRole('option', { selected: true })
    await expect(active).toHaveAttribute('aria-posinset', '3')
    await waitFor(() => expect(active.getBoundingClientRect().top).toBeGreaterThanOrEqual(scroller.getBoundingClientRect().top - 1))
  },
}
