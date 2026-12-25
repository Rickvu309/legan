import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { EmptyState, Frame, OverlayHost, Panel } from '../../design-system/index.ts'
import { KeptChanges } from './KeptChanges.tsx'
import { getState, update } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'

type Ask = NonNullable<AppState['askedChanges']>[number]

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

const people: AppState['people'] = [{ id: 'ln', name: 'Linh Nguyen', first: 'Linh', initials: 'LN', color: '#5B7F6A', email: 'linh@example.com', title: '', role: 'Admin', teams: [], online: false, lastSeen: '', localTime: '' }]

function Page({ asks }: { asks: Ask[] }) {
  useState(() => update({ askedChanges: asks, people }))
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

export const OneNewerDescription: Story = {
  render: () => <Page asks={[description]} />,
  play: async ({ canvasElement }) => {
    const notice = await page(canvasElement).findByText('Description wasn’t saved')
    await waitFor(() => expect(notice).toBeVisible())
    await expect(linesOf(notice), 'the notice fits on one line').toBe(1)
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
