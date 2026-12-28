import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import type { IssueListPrefs } from '../../../../shared/index.ts'
import { getRoute } from '../../lib/router.ts'
import { getState, update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'

const meta = {
  title: 'Pages/Project issue menu',
  id: 'pages-project-issue-menu',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const PROJECT = '/project/q1-launch?tab=issues'
const LISTING = 'Clean up the client mailing list'
const FAQ = 'Review the client FAQ'
const idOf = (title: string) => getState().issues.find(i => i.title === title)?.id

async function menuOn(canvasElement: HTMLElement, title: string) {
  await userEvent.pointer({ keys: '[MouseRight]', target: await within(canvasElement).findByText(title) })
  const menu = await screen.findByRole('menu')
  await waitFor(() => expect(menu).toBeVisible())
  return within(menu)
}

const copies = (name: string, path: string): Story => ({
  ...page(path),
  name,
  play: async ({ canvasElement }) => {
    const before = getState().issues.length
    await userEvent.click((await menuOn(canvasElement, LISTING)).getByRole('menuitem', { name: 'Make a copy…' }))
    const form = within(await screen.findByRole('dialog', { name: 'New issue' }))
    await waitFor(() => expect(form.getByRole('textbox', { name: 'Issue title' })).toHaveValue(LISTING))
    await waitFor(() => expect(form.getByRole('button', { name: /Todo$/ })).toBeVisible())
    await waitFor(() => expect(form.getByRole('button', { name: /Tax alert$/ })).toBeVisible())
    await expect(getState().issues, 'nothing is created before the form is sent').toHaveLength(before)
  },
})

export const CopyFromProject = copies('Make a copy in a project’s list opens a new issue with the same title, status and project', PROJECT)
export const CopyFromTeam = copies('Make a copy in a team’s list opens a new issue with the same title, status and project', '/team/mkt/issues')

const deletes = (name: string, path: string): Story => ({
  ...page(path),
  name,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const id = idOf(FAQ)!
    const { path: at } = getRoute()
    await userEvent.click((await menuOn(canvasElement, FAQ)).getByRole('menuitem', { name: /^Delete/ }))
    await waitFor(() => expect(c.queryByText(FAQ)).toBeNull())
    await expect(idOf(FAQ)).toBeUndefined()
    await waitFor(() => expect(screen.getByText(id + ' deleted')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(c.getByText(FAQ)).toBeVisible())
    await expect([idOf(FAQ), getRoute().path]).toEqual([id, at])
  },
})

export const DeleteFromProject = deletes('Delete in a project’s list removes the issue, and Undo brings it back', PROJECT)
export const DeleteFromTeam = deletes('Delete in a team’s list removes the issue, and Undo brings it back', '/team/mkt/issues')

export const DeleteSeveralFromProject: Story = {
  ...page(PROJECT),
  name: 'Delete in a project’s list removes every selected issue and ends the selection',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const picked = [FAQ, LISTING]
    const box = (title: string) => within(c.getByText(title).closest<HTMLElement>('.issue-row')!).getByRole('checkbox')
    await c.findByText(FAQ)
    for (const title of picked) box(title).click()
    for (const title of picked) await waitFor(() => expect(box(title)).toBeChecked())
    await userEvent.click((await menuOn(canvasElement, FAQ)).getByRole('menuitem', { name: /^Delete/ }))
    await waitFor(() => expect(screen.getByText('2 issues deleted')).toBeVisible())
    await expect(picked.map(idOf)).toEqual([undefined, undefined])
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => { for (const title of picked) expect(c.getByText(title)).toBeVisible() })
    for (const title of picked) await expect(box(title), title + ' is no longer selected').not.toBeChecked()
  },
}

const asBoard = () => update(s => ({ issuesList: { ...s.issuesList, prefs: { ...s.issuesList.prefs, 'project:q1-launch': { view: 'board' } as IssueListPrefs } } }))

export const DeleteBesideHiddenColumn: Story = {
  ...page(PROJECT, { setup: asBoard }),
  name: 'Delete on a project’s board leaves a selected issue of a hidden column alone',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const [faq, listing] = [idOf(FAQ)!, idOf(LISTING)!]
    const card = (id: string, title: string) => c.getByRole('button', { name: `${id} ${title}` })
    await c.findByText(FAQ)
    for (const [id, title] of [[faq, FAQ], [listing, LISTING]] as const) {
      fireEvent.click(card(id, title), { ctrlKey: true })
      await waitFor(() => expect(card(id, title)).toHaveAccessibleDescription('Selected'))
    }
    await userEvent.click(c.getByRole('button', { name: 'Todo column options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Hide column' }))
    await waitFor(() => expect(c.queryByText(LISTING)).toBeNull())
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await userEvent.click((await menuOn(canvasElement, FAQ)).getByRole('menuitem', { name: /^Delete/ }))
    await waitFor(() => expect(screen.getByText(faq + ' deleted')).toBeVisible())
    await expect([idOf(FAQ), idOf(LISTING)]).toEqual([undefined, listing])
  },
}
