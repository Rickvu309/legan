import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { EmptyState, Frame, OverlayHost, Panel } from '../../design-system/index.ts'
import { KeptChanges } from './KeptChanges.tsx'
import { getState, update } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'

type Ask = NonNullable<AppState['askedChanges']>[number]

const removable: { clipboard?: Clipboard } = navigator

const navigation = { current: 'home', items: [{ id: 'home', icon: 'railHome', label: 'Home' }, { id: 'inbox', icon: 'railInbox', label: 'Inbox' }] }

const title: Ask = { id: 'a', collection: 'issues', record: 'ADV-12', kind: 'changed', mine: { title: 'Draft the pricing copy for April' }, theirs: { title: 'Draft the pricing copy', status: 'todo' } }
const status: Ask = { id: 'b', collection: 'issues', record: 'ADV-14', kind: 'changed', mine: { status: 'done' }, theirs: { title: 'Collect the bank statements', status: 'canceled' } }
const taken: Ask = { id: 'c', collection: 'issues', record: 'ADV-31', kind: 'taken', mine: { title: 'Call the auditor', status: 'backlog' }, theirs: { title: 'Book the room' } }
const reused: Ask = { id: 'i', collection: 'issues', record: 'ADV-32', kind: 'taken', mine: { title: 'Plan the open day', status: 'backlog' }, theirs: null, stays: { issues: ['ADV-33'], documents: 1 } }
const gone: Ask = { id: 'd', collection: 'projects', record: 'p-9', kind: 'gone', mine: { name: 'Year-end review' }, theirs: null }

const paragraph = 'We compared three suppliers over the last month and asked each for the same three things: a fixed price, a named contact and a date they can hold. '
const description: Ask = { id: 'e', collection: 'issues', record: 'ADV-16', kind: 'changed', mine: { description: `${paragraph.repeat(3)}Go with the second supplier, because the first one could not name a date before the summer. ${paragraph.repeat(2)}` }, theirs: { title: 'Pick a paper supplier', description: `${paragraph.repeat(3)}Wait for the third supplier, who promised a lower price by Friday and a contact in the same city. ${paragraph}` } }
const emptied: Ask = { id: 'f', collection: 'issues', record: 'ADV-17', kind: 'changed', mine: { description: 'Ask the landlord about the second key.' }, theirs: { title: 'Move the office', description: '' } }
const priority: Ask = { id: 'g', collection: 'issues', record: 'ADV-18', kind: 'changed', mine: { priority: 'high' }, theirs: { title: 'Renew the insurance', priority: 'none' } }
const assignee: Ask = { id: 'h', collection: 'issues', record: 'ADV-19', kind: 'changed', mine: { assignee: 'ln' }, theirs: { title: 'Send the invoices', assignee: null } }
const dueDate: Ask = { id: 'q', collection: 'issues', record: 'ADV-27', kind: 'changed', mine: { due: 'Jan 22', dueFull: 'Jan 22', dueSort: 22, dueDate: '2027-01-22' }, theirs: { title: 'Order the winter coats', due: 'Jan 20', dueFull: 'Jan 20', dueSort: 20, dueDate: '2027-01-20' } }
const noDueDate: Ask = { id: 'r', collection: 'issues', record: 'ADV-28', kind: 'changed', mine: { due: 'Jan 5', dueFull: 'Jan 5', dueSort: 377, dueDate: '2028-01-05' }, theirs: { title: 'Repair the roof', due: null, dueFull: null, dueSort: null, dueDate: null } }
const project: Ask = { id: 's', collection: 'issues', record: 'ADV-29', kind: 'changed', mine: { project: 'winter-stock' }, theirs: { title: 'Count the gloves', project: null } }
const unknownProject: Ask = { id: 't', collection: 'issues', record: 'ADV-30', kind: 'changed', mine: { project: 'p-hidden' }, theirs: { title: 'Paint the door', project: 'winter-stock' } }

const ONE_WORD = 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft_final_v12_signed_2026.pdf'
const HEBREW = 'שליחת החשבונית ללקוח!'
const JAPANESE = '来月の会議の前に三つの見積もりを比べて、納品日と価格と担当者を確認してください。'.repeat(5)
const longWord: Ask = { id: 'j', collection: 'issues', record: 'ADV-20', kind: 'taken', mine: { title: ONE_WORD }, theirs: { title: 'Y' } }
const hebrew: Ask = { id: 'k', collection: 'issues', record: 'ADV-21', kind: 'gone', mine: { title: HEBREW }, theirs: null }
const noSpaces: Ask = { id: 'l', collection: 'issues', record: 'ADV-22', kind: 'changed', mine: { description: `${JAPANESE}第一社にします。${JAPANESE}` }, theirs: { title: 'X', description: `${JAPANESE}第二社にします。${JAPANESE}` } }

const comment = (id: string, record: string, said: NonNullable<Ask['said']>, text: string, files?: string): Ask => ({ id, collection: 'activity', record, kind: said.why === 'deleted' ? 'gone' : 'refused', mine: { value: [{ id, kind: 'comment', text, ...(files && { files }) }] }, theirs: null, said })
const tooLong = comment('m', 'ADV-23', { what: 'comment', why: 'long' }, 'The second supplier can deliver on Monday.')
const deletedMeanwhile = comment('n', 'ADV-24', { what: 'edit', why: 'deleted' }, 'Ask for the signed copy first!')
const editedMeanwhile = comment('p', 'ADV-26', { what: 'edit', why: 'edited' }, 'Order forty cups, not thirty.')
const onlyFiles = comment('o', 'ADV-25', { what: 'comment', why: 'other' }, '', 'plan.pdf, notes.txt')

const people: AppState['people'] = [{ id: 'ln', name: 'Linh Nguyen', first: 'Linh', initials: 'LN', color: '#5B7F6A', email: 'linh@example.com', title: '', role: 'Admin', teams: [], online: false, lastSeen: '', localTime: '' }]

const projects: AppState['projects'] = [{ id: 'winter-stock', name: 'Winter stock', team: 'mkt', health: 'On track', priority: 'none', lead: 'ln', target: '', issues: 0, progress: 0, status: 'active', initiative: null }]

function Page({ asks }: { asks: Ask[] }) {
  useState(() => update({ askedChanges: asks, people, projects }))
  return (
    <OverlayHost>
      <KeptChanges />
      <Frame style={{ height: 'min(100dvh, 640px)' }} navigation={navigation}>
        <Panel title="My issues"><EmptyState title="No issues assigned to you" /></Panel>
      </Frame>
    </OverlayHost>
  )
}

const meta = {
  title: 'Pages/Kept changes',
  component: KeptChanges,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', docs: { description: { component: 'One notice for changes made before a reload that meet newer data. It names what wasn’t saved and opens one dialog, which shows both values and where each change is used or left.' } } },
} satisfies Meta<typeof KeptChanges>

export default meta

type Story = StoryObj<typeof meta>

const page = (canvasElement: HTMLElement) => within(canvasElement.ownerDocument.body)

function linesOf(element: HTMLElement): number {
  const line = document.createRange()
  line.selectNodeContents(element)
  return new Set([...line.getClientRects()].map(rect => Math.round(rect.top))).size
}

export const OneNewerTitle: Story = {
  render: () => <Page asks={[title]} />,
  play: async ({ canvasElement }) => {
    const notice = await page(canvasElement).findByText('Title of ADV-12 wasn’t saved')
    await waitFor(() => expect(notice).toBeVisible())
    await expect(linesOf(notice), 'the notice fits on one line').toBe(1)
    await expect(page(canvasElement).getAllByRole('button', { name: 'Review' })).toHaveLength(1)
  },
}

export const SeveralGiveOneNotice: Story = {
  render: () => <Page asks={[title, status, taken, gone]} />,
  play: async ({ canvasElement }) => {
    const notice = await page(canvasElement).findByText('4 changes weren’t saved')
    await waitFor(() => expect(notice).toBeVisible())
    await expect(page(canvasElement).getAllByRole('button', { name: 'Review' })).toHaveLength(1)
  },
}

export const Reviewing: Story = {
  render: () => <Page asks={[title, status, taken, gone]} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(await page(canvasElement).findByRole('button', { name: 'Review' }))
    const dialog = within(await page(canvasElement).findByRole('dialog', { name: 'Changes that weren’t saved' }))
    await waitFor(() => expect(dialog.getByText('Now Canceled. Yours was Done.')).toBeVisible())
    await expect(dialog.getByText('Another issue already uses ADV-31.')).toBeVisible()
    await expect(dialog.getByText('Deleted before your change was saved.')).toBeVisible()
    await expect(dialog.getAllByRole('button', { name: /^Use mine/ }).map(button => button.getAttribute('aria-label'))).toEqual(['Use mine: Title of ADV-12', 'Use mine: Status of “Collect the bank statements”'])
  },
}

export const LongDescription: Story = {
  render: () => <Page asks={[description, emptied, priority, assignee]} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(await page(canvasElement).findByRole('button', { name: 'Review' }))
    const dialog = within(await page(canvasElement).findByRole('dialog', { name: 'Changes that weren’t saved' }))
    const row = await dialog.findByText(/Go with the second supplier/)
    await waitFor(() => expect(row).toBeVisible())
    await expect(row).toHaveTextContent('Wait for the third supplier')
    await expect(row.textContent!.length, 'a long description is shown where the two differ, not whole').toBeLessThan(340)
    await expect(dialog.getByText('Now empty. Yours was “Ask the landlord about the second key.”')).toBeVisible()
    await expect(dialog.getByText('Now No priority. Yours was High.')).toBeVisible()
    await expect(dialog.getByText('Now no assignee. Yours was Linh Nguyen.')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Use mine: Description of “Pick a paper supplier”' })).toBeVisible()
  },
}

const flags = '🇻🇳'.repeat(40)
const flagDescription: Ask = { ...description, mine: { description: `Option A ${flags}` }, theirs: { title: 'Choose a banner', description: `Option B ${flags}` } }

export const LongDescriptionWithFlags: Story = {
  render: () => <Page asks={[flagDescription]} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(await page(canvasElement).findByRole('button', { name: 'Review' }))
    const dialog = within(await page(canvasElement).findByRole('dialog', { name: 'Changes that weren’t saved' }))
    const row = await dialog.findByText(/Option B/)
    await waitFor(() => expect(row).toBeVisible())
    const shown = '🇻🇳'.repeat(32)
    await expect(row).toHaveTextContent(`Now “Option B ${shown}…” Yours was “Option A ${shown}…”`)
  },
}

export const OneNewerDescription: Story = {
  render: () => <Page asks={[description]} />,
  play: async ({ canvasElement }) => {
    const notice = await page(canvasElement).findByText('Description wasn’t saved')
    await waitFor(() => expect(notice).toBeVisible())
    await expect(linesOf(notice), 'the notice fits on one line').toBe(1)
  },
}

export const OneNewerDueDate: Story = {
  render: () => <Page asks={[dueDate]} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(page(canvasElement).getByText('Due date of ADV-27 wasn’t saved')).toBeVisible())
    await userEvent.click(page(canvasElement).getByRole('button', { name: 'Review' }))
    const dialog = within(await page(canvasElement).findByRole('dialog', { name: 'Changes that weren’t saved' }))
    await waitFor(() => expect(dialog.getByText('Now Jan 20. Yours was Jan 22.')).toBeVisible())
    await expect(dialog.getByText('Due date of “Order the winter coats”')).toBeVisible()
    await expect(dialog.getAllByRole('button', { name: /^Use mine/ })).toHaveLength(1)
  },
}

export const NewerDueDatesAndProjects: Story = {
  render: () => <Page asks={[dueDate, noDueDate, project, unknownProject]} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(await page(canvasElement).findByRole('button', { name: 'Review' }))
    const dialog = within(await page(canvasElement).findByRole('dialog', { name: 'Changes that weren’t saved' }))
    await waitFor(() => expect(dialog.getByText('Now no due date. Yours was Jan 5, 2028.')).toBeVisible())
    await expect(dialog.getByText('Now no project. Yours was “Winter stock”.')).toBeVisible()
    await expect(dialog.getByText('Now “Winter stock”. Yours was a project you can’t open now.')).toBeVisible()
    await expect(dialog.getByText('Project of “Count the gloves”')).toBeVisible()
  },
}

export const AnsweringEachCloses: Story = {
  render: () => <Page asks={[title, gone]} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(await page(canvasElement).findByRole('button', { name: 'Review' }))
    const dialog = within(await page(canvasElement).findByRole('dialog', { name: 'Changes that weren’t saved' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Use mine: Title of ADV-12' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Dismiss: “Year-end review”' }))
    await waitFor(() => expect(page(canvasElement).queryByRole('dialog')).toBeNull())
    await expect(getState().askedChanges).toEqual([])
  },
}

export const NewIssueWithSubIssue: Story = {
  render: () => <Page asks={[taken, reused]} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(await page(canvasElement).findByRole('button', { name: 'Review' }))
    const dialog = within(await page(canvasElement).findByRole('dialog', { name: 'Changes that weren’t saved' }))
    await waitFor(() => expect(dialog.getByText('ADV-32 was already used. If you discard it, its sub-issue ADV-33 and document will stay.')).toBeVisible())
    await expect(dialog.getByText('Another issue already uses ADV-31.')).toBeVisible()
  },
}

export const AnsweringNewIssuesCloses: Story = {
  render: () => <Page asks={[taken, reused]} />,
  play: async ({ canvasElement }) => {
    update({ issues: [], teams: [] })
    await userEvent.click(await page(canvasElement).findByRole('button', { name: 'Review' }))
    const dialog = within(await page(canvasElement).findByRole('dialog', { name: 'Changes that weren’t saved' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Discard: “Plan the open day”' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Create as new: “Call the auditor”' }))
    await waitFor(() => expect(page(canvasElement).queryByRole('dialog')).toBeNull())
  },
}

export const NamesOfAnyLengthAndLanguage: Story = {
  render: () => <Page asks={[longWord, hebrew, noSpaces]} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(await page(canvasElement).findByRole('button', { name: 'Review' }))
    const dialog = within(await page(canvasElement).findByRole('dialog', { name: 'Changes that weren’t saved' }))
    const name = await dialog.findByText(`“${ONE_WORD}”`)
    await waitFor(() => expect(name).toBeVisible())
    const line = document.createRange()
    line.selectNodeContents(name)
    await expect(line.getBoundingClientRect().right, 'a long word stays clear of the buttons').toBeLessThanOrEqual(dialog.getByRole('button', { name: /^Discard/ }).getBoundingClientRect().left)
    await expect(dialog.getByText(`“\u2068${HEBREW}\u2069”`), 'the end of the sentence stays at its end').toBeVisible()
    const both = dialog.getByText(/^Now “…/)
    await expect(both, 'the part that differs is shown').toHaveTextContent('第一社')
    await expect(both).toHaveTextContent('第二社')
  },
}

export const AfterAnAnswerTheNextIsReady: Story = {
  render: () => <Page asks={[title, status, gone]} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(await page(canvasElement).findByRole('button', { name: 'Review' }))
    const dialog = within(await page(canvasElement).findByRole('dialog', { name: 'Changes that weren’t saved' }))
    const button = (name: string) => dialog.getByRole('button', { name })
    button('Use mine: Status of “Collect the bank statements”').focus()
    await userEvent.keyboard('{Enter}')
    await expect(button('Dismiss: “Year-end review”')).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(button('Keep current: Title of ADV-12'), 'after the last row the one before it').toHaveFocus()
  },
}

export const OneCommentNotSaved: Story = {
  render: () => <Page asks={[tooLong]} />,
  play: async ({ canvasElement }) => {
    const notice = await page(canvasElement).findByText('Your comment wasn’t saved')
    await waitFor(() => expect(notice).toBeVisible())
    await expect(page(canvasElement).queryByText(/second supplier/), 'the notice doesn’t show the words').toBeNull()
  },
}

export const CommentsNotSaved: Story = {
  render: () => <Page asks={[tooLong, deletedMeanwhile, editedMeanwhile, onlyFiles]} />,
  play: async ({ canvasElement }) => {
    const copied: string[] = []
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { copied.push(text) } }, configurable: true })
    try {
      await userEvent.click(await page(canvasElement).findByRole('button', { name: 'Review' }))
      const dialog = within(await page(canvasElement).findByRole('dialog', { name: 'Changes that weren’t saved' }))
      await waitFor(() => expect(dialog.getByText('The comments on this issue are too long to add more. Yours was “The second supplier can deliver on Monday.”')).toBeVisible())
      await expect(dialog.getByText('The comment was deleted before your edit was saved. Yours was “Ask for the signed copy first!”')).toBeVisible()
      await expect(dialog.getByText('The comment was edited somewhere else before your edit was saved. Yours was “Order forty cups, not thirty.”')).toBeVisible()
      await expect(dialog.getByText('Legan couldn’t save this. Yours was “plan.pdf, notes.txt”.')).toBeVisible()
      await expect(dialog.getAllByRole('button', { name: /^Copy text/ }).map(button => button.getAttribute('aria-label'))).toEqual(['Copy text: Comment on ADV-23', 'Copy text: Comment on ADV-24', 'Copy text: Comment on ADV-26'])
      await expect(copied, 'nothing is copied before the press').toEqual([])
      await userEvent.click(dialog.getByRole('button', { name: 'Copy text: Comment on ADV-23' }))
      await waitFor(() => expect(copied).toEqual(['The second supplier can deliver on Monday.']))
      await expect(dialog.getByRole('button', { name: 'Dismiss: Comment on ADV-23' }), 'copying doesn’t dismiss it').toBeVisible()
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
      else delete removable.clipboard
    }
  },
}

export const PhaseNameTaken: Story = {
  render: () => <Page asks={[{ id: 'phase', collection: 'factoryPhases', record: 'one', kind: 'changed', mine: { name: 'Ship' }, theirs: { name: 'Build' } }]} />,
  play: async ({ canvasElement }) => {
    const body = page(canvasElement)
    await userEvent.click(await body.findByRole('button', { name: 'Review' }))
    const dialog = within(await body.findByRole('dialog', { name: 'Changes that weren’t saved' }))
    const before = getState().factoryPhases
    const phase = { id: 'one', name: 'Build', project: 'p', start: null, end: null, order: 1 }
    try {
      update({ factoryPhases: [phase, { ...phase, id: 'two', name: 'SHIP', order: 2 }] })
      await userEvent.click(dialog.getByRole('button', { name: 'Use mine: Name' }))
      await expect(await body.findByText('“Ship” is taken. Not renamed.')).toBeVisible()
      await expect(getState().askedChanges).toHaveLength(1)
      await userEvent.click(dialog.getByRole('button', { name: 'Keep current: Name' }))
      await expect(getState().askedChanges).toEqual([])
    } finally {
      update({ factoryPhases: before })
    }
  },
}
