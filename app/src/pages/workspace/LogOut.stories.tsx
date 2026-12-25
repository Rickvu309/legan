import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { EmptyState, Frame, OverlayHost, Panel } from '../../design-system/index.ts'
import { update } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import { LogOutHost } from './LogOut.tsx'

type Leaving = NonNullable<AppState['leaving']>

const navigation = { current: 'home', items: [{ id: 'home', icon: 'railHome', label: 'Home' }, { id: 'inbox', icon: 'railInbox', label: 'Inbox' }] }

function Page({ state, count = 3, from = 0, unsaved, started = false, reachable = true }: { state: Leaving['state']; count?: number; from?: number; unsaved?: Leaving['left']; started?: boolean; reachable?: boolean }) {
  useState(() => {
    const issues = Array.from({ length: 20 }, (_, i) => ({ id: `ADV-${i + 11}`, title: i ? `Prepare statement ${i + 1}` : 'Draft the pricing copy for April' }))
    update({ documents: [{ id: 'doc-1', title: 'Offer for the spring campaign' }], issues, projects: [], composerDrafts: { 'comment:ADV-11': 'A note' }, issueDrafts: started ? { adv: { title: 'New pricing' } } : {} } as unknown as Partial<AppState>)
    const left = unsaved ?? [
      { collection: 'documents', id: 'doc-1', stuck: false },
      { collection: 'issues', id: 'ADV-11', stuck: false },
      { collection: 'messages', id: 'ses-1', stuck: true },
      ...issues.slice(1).map(issue => ({ collection: 'issues', id: issue.id, stuck: false })),
    ].slice(from, count)
    update({ leaving: { state, reachable, left } })
  })
  return (
    <OverlayHost>
      <LogOutHost />
      <Frame style={{ height: 'min(100dvh, 640px)' }} navigation={navigation}>
        <Panel title="My issues"><EmptyState title="Private page content" /></Panel>
      </Frame>
    </OverlayHost>
  )
}

const meta = {
  title: 'Pages/Log out',
  component: LogOutHost,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', docs: { description: { component: 'Log out waits until everything is saved. After five seconds it asks. The page behind the dialog is not readable while it waits or asks.' } } },
  beforeEach: () => () => update({ leaving: null }),
} satisfies Meta<typeof LogOutHost>

export default meta

type Story = StoryObj<typeof meta>

const page = (canvasElement: HTMLElement) => within(canvasElement.ownerDocument.body)
const hidden = async (canvasElement: HTMLElement) => expect(within(canvasElement).getByText('Private page content')).not.toBeVisible()

export const Saving: Story = {
  render: () => <Page state="saving" />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('dialog', { name: 'Saving your changes…' })
    await waitFor(() => expect(dialog).toBeVisible())
    await hidden(canvasElement)
    await expect(within(dialog).queryByRole('button', { name: /Log out and lose/ })).toBeNull()
  },
}

export const Asking: Story = {
  render: () => <Page state="asking" />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '3 changes aren’t saved yet' })
    await waitFor(() => expect(dialog).toBeVisible())
    await hidden(canvasElement)
    await expect(within(dialog).getByText('A message to Legan')).toBeVisible()
    await expect(within(dialog).getByRole('button', { name: 'Log out and lose them' })).toBeVisible()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Stay logged in' })).toHaveFocus())
  },
}

export const AskingWhenNothingGetsThrough: Story = {
  render: () => <Page state="asking" reachable={false} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '3 changes aren’t saved yet' })
    await waitFor(() => expect(within(dialog).getByText('Your changes can’t be saved right now.')).toBeVisible())
    await expect(within(dialog).getByRole('button', { name: 'Log out and lose them' })).toBeVisible()
  },
}

export const NeedsThePerson: Story = {
  render: () => <Page state="asking" from={2} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '1 change isn’t saved yet' })
    await waitFor(() => expect(within(dialog).getByText('Stay logged in to finish it.')).toBeVisible())
    await expect(within(dialog).getByRole('button', { name: 'Log out and lose it' })).toBeVisible()
  },
}

export const DraftsNotSent: Story = {
  render: () => <Page state="asking" unsaved={[{ collection: 'unsent', id: 'work', stuck: true }, { collection: 'unsent', id: 'comment:ADV-12', stuck: true }]} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '2 drafts aren’t sent yet' })
    await waitFor(() => expect(within(dialog).getByText('An unfinished comment on ADV-12')).toBeVisible())
    await expect(within(dialog).getByText('Stay logged in to finish them.')).toBeVisible()
  },
}

const FACTORY = { requirements: [{ id: 'r-1', key: 'REQ-1048' }], workOrders: [{ id: 'w-1', key: 'WO-2093' }] } as unknown as Partial<AppState>

export const FactoryDraftsNotSent: Story = {
  beforeEach: () => { update(FACTORY) },
  render: () => <Page state="asking" unsaved={['factory:comment:requirement:r-1', 'factory:edit:workOrders:w-1', 'factory:result:run-1:case-1', 'attempt:a-1:answer', 'factory:edit:blueprints:gone'].map(id => ({ collection: 'unsent', id, stuck: true }))} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '5 drafts aren’t sent yet' })
    await waitFor(() => expect(within(dialog).getByText('An unfinished comment on REQ-1048')).toBeVisible())
    for (const name of ['An unfinished edit to WO-2093', 'A test result', 'An answer to Legan', 'An unfinished edit to a Factory record']) await expect(within(dialog).getByText(name)).toBeVisible()
  },
}

export const DraftsInTheOtherApp: Story = {
  beforeEach: () => { update(FACTORY) },
  render: () => <Page state="asking" unsaved={[{ collection: 'unsent', id: 'comment:ENG-204', stuck: true }, ...['factory:comment:requirement:r-1', 'factory:edit:workOrders:w-1', 'factory-chat:p'].map(id => ({ collection: 'unsent', id, stuck: true, app: 'factory', where: 'the Factory' }))]} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '4 drafts aren’t sent yet' })
    await waitFor(() => expect(within(dialog).getByText('An unfinished comment on REQ-1048 in the Factory')).toBeVisible())
    for (const name of ['An unfinished comment on ENG-204', 'An unfinished edit to WO-2093 in the Factory', 'A message to Legan in the Factory']) await expect(within(dialog).getByText(name)).toBeVisible()
  },
}

export const AnIssueAndCommentsMadeOffline: Story = {
  render: () => <Page state="asking" reachable={false} unsaved={[{ collection: 'issues', id: 'ADV-11', stuck: false }, { collection: 'storeOrder', id: 'issues', stuck: false }, { collection: 'activity', id: 'ADV-11', stuck: false }, { collection: 'comments', id: 'ADV-11', stuck: false }, { collection: 'unsent', id: 'comment:ADV-11', stuck: true }]} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '3 changes aren’t saved yet' })
    await waitFor(() => expect(dialog).toBeVisible())
    await expect(within(dialog).getAllByRole('listitem').map(item => item.textContent)).toEqual(['ADV-11 Draft the pricing copy for April', 'A comment on ADV-11', 'An unfinished comment on ADV-11'])
  },
}

export const AnOwedStopAndAStartedIssue: Story = {
  render: () => <Page state="asking" unsaved={[{ collection: 'stops', id: 'ses-1', stuck: false }]} started />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '1 change isn’t saved yet' })
    await waitFor(() => expect(within(dialog).getByText('A stop for a run')).toBeVisible())
    await expect(within(dialog).getByText('You’re logged out once saved, and the new item you started is removed.')).toBeVisible()
  },
}

export const AskingAboutMany: Story = {
  render: () => <Page state="asking" count={14} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '14 changes aren’t saved yet' })
    await waitFor(() => expect(within(dialog).getByText('10 more')).toBeVisible())
    await expect(within(dialog).getAllByRole('listitem')).toHaveLength(5)
  },
}

export const Offline: Story = {
  render: () => <Page state="offline" />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('dialog', { name: 'You can’t log out while offline' })
    await waitFor(() => expect(dialog).toBeVisible())
    await hidden(canvasElement)
    await expect(within(dialog).queryByRole('button', { name: /Log out and lose/ })).toBeNull()
  },
}

export const EscapeStaysAndShowsThePageAgain: Story = {
  render: () => <Page state="asking" />,
  play: async ({ canvasElement }) => {
    await page(canvasElement).findByRole('alertdialog')
    await hidden(canvasElement)
    await userEvent.keyboard('{Escape}')
    update({ leaving: null })
    await waitFor(() => expect(page(canvasElement).queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(within(canvasElement).getByText('Private page content')).toBeVisible())
  },
}
