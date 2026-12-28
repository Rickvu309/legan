import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.tsx'
import { getState } from '../../lib/store.ts'

const meta = {
  title: 'Pages/Project issue keys',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const TAB = '/project/q1-launch?tab=issues'

async function rowsOf(canvas: HTMLElement) {
  await waitFor(() => expect(canvas.querySelectorAll('.issue-row[data-id]').length).toBeGreaterThan(2))
  return [...canvas.querySelectorAll<HTMLElement>('.issue-row[data-id]')].map(row => row.dataset['id']!)
}
const titleOf = (id: string) => getState().issues.find(issue => issue.id === id)!.title
const selectedCount = () => screen.queryByRole('toolbar', { name: 'Bulk actions' })?.querySelector('.selbar-count')?.textContent

export const SelectByKeyboard: Story = {
  ...page(TAB),
  name: 'Project issues, two rows selected by keyboard',
  play: async ({ canvasElement }) => {
    await rowsOf(canvasElement)
    await userEvent.keyboard('j{Shift>}jj{/Shift}')
    await waitFor(() => expect(selectedCount()).toBe('2 selected'))
  },
}

export const SelectAllByKeyboard: Story = {
  ...page(TAB),
  name: 'Project issues, all rows selected, then none',
  play: async ({ canvasElement }) => {
    const ids = await rowsOf(canvasElement)
    await userEvent.keyboard('{Control>}a{/Control}')
    await waitFor(() => expect(selectedCount()).toBe(`${ids.length} selected`))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(selectedCount()).toBeUndefined())
  },
}

export const PriorityByKeyboard: Story = {
  ...page(TAB),
  name: 'Project issues, priority set by keyboard',
  play: async ({ canvasElement }) => {
    const [first] = await rowsOf(canvasElement)
    await userEvent.keyboard('jp')
    await expect(await screen.findByPlaceholderText('Set priority to…')).toHaveFocus()
    await userEvent.keyboard('Urgent{Enter}')
    await waitFor(() => expect(getState().issues.find(issue => issue.id === first)!.priority).toBe('urgent'))
  },
}

export const DeleteFromRowMenu: Story = {
  ...page(TAB),
  name: 'Project issues, an issue deleted from its menu',
  play: async ({ canvasElement }) => {
    const [first] = await rowsOf(canvasElement)
    await userEvent.pointer({ keys: '[MouseRight]', target: canvasElement.querySelector(`.issue-row[data-id="${first}"]`)! })
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Delete/ }))
    await waitFor(() => expect(getState().issues.some(issue => issue.id === first)).toBe(false))
    await expect(await screen.findByText(`${first} deleted`)).toBeInTheDocument()
  },
}

export const StepThroughIssues: Story = {
  ...page(TAB),
  name: 'Issue opened from a project, then the next one',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const ids = await rowsOf(canvasElement)
    await userEvent.keyboard('j{Enter}')
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Title' })).toHaveValue(titleOf(ids[0]!)))
    await userEvent.keyboard('j')
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Title' })).toHaveValue(titleOf(ids[1]!)))
    await expect(c.getByRole('button', { name: 'Next issue' })).toBeVisible()
  },
}

export const BackToProjectIssues: Story = {
  ...page(TAB),
  name: 'Issue opened from a project, then back to its list',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await rowsOf(canvasElement)
    await userEvent.keyboard('j{Enter}')
    await c.findByRole('textbox', { name: 'Title' })
    await userEvent.keyboard('{Escape}')
    await rowsOf(canvasElement)
    await expect(c.getByRole('tab', { name: 'Issues' })).toHaveAttribute('aria-selected', 'true')
  },
}

export const OpenProjectPicker: Story = {
  ...page('/projects'),
  name: 'Projects, O then P opens the picker from a highlighted row',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('[data-project]')).not.toBeNull())
    await userEvent.keyboard('j')
    await waitFor(() => expect(canvasElement.querySelector('[data-project][data-focused]')).not.toBeNull())
    await userEvent.keyboard('op')
    await expect(await screen.findByRole('combobox', { name: 'Search projects…' })).toHaveFocus()
  },
}
