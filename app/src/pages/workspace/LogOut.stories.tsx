import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { EmptyState, Frame, OverlayHost, Panel } from '../../design-system/index.ts'
import { update } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import { LogOutHost } from './LogOut.tsx'

type Leaving = NonNullable<AppState['leaving']>

const navigation = { current: 'home', items: [{ id: 'home', icon: 'railHome', label: 'Home' }, { id: 'inbox', icon: 'railInbox', label: 'Inbox' }] }

const LONG = 'Compare the three offers for the new kitchen at the Haarlem office, including delivery, fitting, the removal of the old cupboards and the days on which nobody can use the canteen, and write down which supplier can start before the summer'
const ONE_WORD = 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft_final_v12_signed_2026.pdf'
const HEBREW = 'שליחת החשבונית ללקוח!'
const ANY_LANGUAGE = ['X', LONG, ONE_WORD, HEBREW, 'Đặt mua cốc mới cho văn phòng ở Nguyễn Thị Minh Khai trước Tết Nguyên Đán', '🎉👩‍👩‍👧‍👦 Party 🎂']

function Page({ state, changed = false, pending = false, count = 3, from = 0, unsaved, reachable = true, titles = [], endsWithPage = false }: { state: Leaving['state']; changed?: boolean; pending?: boolean; endsWithPage?: boolean; count?: number; from?: number; unsaved?: Leaving['left']; reachable?: boolean; titles?: string[] }) {
  useState(() => {
    const issues = Array.from({ length: 40 }, (_, i) => ({ id: `ADV-${i + 11}`, title: titles[i] ?? (i ? `Prepare statement ${i + 1}` : 'Draft the pricing copy for April') }))
    update({ documents: [{ id: 'doc-1', title: 'Offer for the spring campaign' }], issues, projects: [], composerDrafts: { 'comment:ADV-11': 'A note' } } as unknown as Partial<AppState>)
    const left = unsaved ?? [
      { collection: 'documents', id: 'doc-1', stuck: false },
      { collection: 'issues', id: 'ADV-11', stuck: false },
      { collection: 'messages', id: 'ses-1', stuck: true },
      ...issues.slice(1).map(issue => ({ collection: 'issues', id: issue.id, stuck: false })),
    ].slice(from, count)
    update({ leaving: { state, reachable, left, changed, pending, ...(endsWithPage && { endsWithPage }) } })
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

export const ChangedDraft: Story = {
  render: () => <Page state="asking" changed unsaved={[{ collection: 'unsent', id: 'comment:ADV-12', stuck: true }]} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '1 draft isn’t sent yet' })
    await waitFor(() => expect(within(dialog).getByText(/Some of your text changed/)).toBeVisible())
    await expect(within(dialog).getByText(/Some of your text changed/).closest('[aria-live]')).toHaveAttribute('aria-live', 'polite')
    await expect(within(dialog).getByRole('button', { name: 'Log out and lose it' })).toBeVisible()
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
  render: () => <Page state="asking" reachable={false} unsaved={[{ collection: 'issues', id: 'ADV-11', stuck: false }, { collection: 'storeOrder', id: 'issues', stuck: false }, { collection: 'activity', id: 'ADV-11', stuck: false, history: true }, { collection: 'comments', id: 'ADV-11', stuck: false }, { collection: 'unsent', id: 'comment:ADV-11', stuck: true }]} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '3 changes aren’t saved yet' })
    await waitFor(() => expect(dialog).toBeVisible())
    await expect(within(dialog).getAllByRole('listitem').map(item => item.textContent)).toEqual(['ADV-11 Draft the pricing copy for April', 'A comment on ADV-11', 'An unfinished comment on ADV-11'])
  },
}

const begun = (id: string, title?: string, more: object = {}) => ({ collection: 'started', id, stuck: true, ...(title && { title }), ...more })
const linesIn = (dialog: HTMLElement) => within(dialog).getAllByRole('listitem').map(item => item.textContent)

export const AStartedIssue: Story = {
  render: () => <Page state="asking" unsaved={[begun('adv', 'New pricing')]} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '1 new item isn’t created yet' })
    await waitFor(() => expect(within(dialog).getByText('New issue “New pricing”')).toBeVisible())
    await expect(within(dialog).getByText('Stay logged in to finish it.')).toBeVisible()
    await expect(within(dialog).getByRole('button', { name: 'Log out and lose it' })).toBeVisible()
  },
}

export const StartedRecordsOfSeveralKinds: Story = {
  render: () => <Page state="asking" unsaved={[begun('adv', 'New pricing'), ...[begun('factory:new:requirement:p', 'Export every row'), begun('factory:new:workOrder:p'), begun('factory:new:feedback:p')].map(item => ({ ...item, app: 'factory', where: 'the Factory' }))]} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '4 new items aren’t created yet' })
    await waitFor(() => expect(dialog).toBeVisible())
    await expect(linesIn(dialog)).toEqual(['New issue “New pricing”', 'New requirement “Export every row” in the Factory', 'A new work order in the Factory', 'New feedback in the Factory'])
    await expect(within(dialog).getByText('Stay logged in to finish them.')).toBeVisible()
  },
}

export const AStartedIssueWithFilesBesideAComment: Story = {
  render: () => <Page state="asking" unsaved={[begun('adv'), { collection: 'unsent', id: 'issue:adv', stuck: true }, { collection: 'unsent', id: 'comment:ADV-12', stuck: true }]} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '2 drafts aren’t finished yet' })
    await waitFor(() => expect(dialog).toBeVisible())
    await expect(linesIn(dialog)).toEqual(['A new issue', 'An unfinished comment on ADV-12'])
  },
}

export const AnOwedStopAndAStartedIssue: Story = {
  render: () => <Page state="asking" unsaved={[{ collection: 'stops', id: 'ses-1', stuck: false }, begun('adv', 'New pricing')]} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '2 changes aren’t saved yet' })
    await waitFor(() => expect(dialog).toBeVisible())
    await expect(linesIn(dialog)).toEqual(['A stop for a run', 'New issue “New pricing”'])
    await expect(within(dialog).getByText('Stay logged in to finish them.')).toBeVisible()
  },
}

export const TwoStartedIssuesAtTwoAddresses: Story = {
  render: () => <Page state="asking" unsaved={[begun('adv'), begun('adv', undefined, { at: 'https://old.example.com' })]} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '2 new items aren’t created yet' })
    await waitFor(() => expect(dialog).toBeVisible())
    await expect(linesIn(dialog)).toEqual(['A new issue', 'A new issue at old.example.com'])
  },
}

export const StartedRecordsWithTitlesOfAnyLengthAndLanguage: Story = {
  render: () => <Page state="asking" unsaved={[...ANY_LANGUAGE, 'Order cups\nand plates\u2029for Friday', `${LONG}. `.repeat(20)].map((title, i) => begun(`adv:${i + 1}`, title))} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '8 new items aren’t created yet' })
    await waitFor(() => expect(dialog).toBeVisible())
    await expect(linesIn(dialog)).toContain(`New issue “\u2068${HEBREW}\u2069”`)
    await expect(linesIn(dialog)).toContain('New issue “Order cups and plates for Friday”')
    for (const item of within(dialog).getAllByRole('listitem')) await expect(item.scrollWidth, item.textContent!).toBeLessThanOrEqual(item.clientWidth)
    const stay = within(dialog).getByRole('button', { name: 'Stay logged in' })
    await waitFor(() => expect(stay).toHaveFocus())
    await expect(stay.getBoundingClientRect().bottom, 'the buttons stay in view').toBeLessThanOrEqual(window.innerHeight)
  },
}

export const AskingAboutMany: Story = {
  render: () => <Page state="asking" count={40} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '40 changes aren’t saved yet' })
    await waitFor(() => expect(dialog).toBeVisible())
    await expect(within(dialog).getAllByRole('listitem')).toHaveLength(40)
    const list = within(dialog).getByRole('list', { name: 'What you’d lose' })
    await expect(list.scrollHeight, 'the list scrolls, not the whole dialog').toBeGreaterThan(list.clientHeight)
    const stay = within(dialog).getByRole('button', { name: 'Stay logged in' })
    await waitFor(() => expect(stay).toHaveFocus())
    await expect(stay.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight)
    await userEvent.tab()
    await userEvent.tab()
    await expect(list, 'the keyboard reaches the list').toHaveFocus()
    await userEvent.tab()
    await expect(within(dialog).getByRole('button', { name: 'Log out and lose them' })).toHaveFocus()
  },
}

export const NamesOfAnyLengthAndLanguage: Story = {
  render: () => <Page state="asking" titles={ANY_LANGUAGE} unsaved={ANY_LANGUAGE.map((_, i) => ({ collection: 'issues', id: `ADV-${i + 11}`, stuck: false }))} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '6 changes aren’t saved yet' })
    await waitFor(() => expect(dialog).toBeVisible())
    const items = within(dialog).getAllByRole('listitem')
    await expect(items.map(item => item.textContent)).toEqual(ANY_LANGUAGE.map((title, i) => `ADV-${i + 11} ${title === HEBREW ? `\u2068${title}\u2069` : title}`))
    for (const item of items) await expect(item.scrollWidth, item.textContent!).toBeLessThanOrEqual(item.clientWidth)
  },
}

export const ChangesWithoutANameAreCounted: Story = {
  render: () => <Page state="asking" unsaved={[{ collection: 'issues', id: 'ADV-11', stuck: false }, ...['settings', 'teams', 'people'].map(collection => ({ collection, id: collection, stuck: false }))]} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '4 changes aren’t saved yet' })
    await waitFor(() => expect(dialog).toBeVisible())
    await expect(within(dialog).getAllByRole('listitem').map(item => item.textContent)).toEqual(['ADV-11 Draft the pricing copy for April', '3 other changes'])
  },
}

export const OnlyChangesWithoutAName: Story = {
  render: () => <Page state="asking" unsaved={['settings', 'teams'].map(collection => ({ collection, id: collection, stuck: false }))} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('alertdialog', { name: '2 changes aren’t saved yet' })
    await waitFor(() => expect(within(dialog).getByText('Other changes')).toBeVisible())
    await expect(within(dialog).getByRole('button', { name: 'Log out and lose them' })).toBeVisible()
  },
}

const waitingForAnswer = (endsWithPage: boolean): Story => ({
  render: () => <Page state="offline" pending endsWithPage={endsWithPage} />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('dialog', { name: 'Legan can’t tell if you’re logged out' })
    await waitFor(() => expect(within(dialog).getByText(/the text you agreed to lose is deleted/)).toBeVisible())
    await expect(dialog).toHaveTextContent(endsWithPage ? 'Keep this tab open' : 'If you change it before then, it stays.')
    await expect(within(dialog).getByRole('button', { name: 'OK' })).toBeVisible()
  },
})

export const WaitingForLogoutAnswer = waitingForAnswer(false)
export const WaitingForLogoutAnswerWithChangesInThisTab = waitingForAnswer(true)

export const Offline: Story = {
  render: () => <Page state="offline" />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('dialog', { name: 'Legan can’t tell if you’re logged out' })
    await waitFor(() => expect(dialog).toBeVisible())
    await hidden(canvasElement)
    await expect(within(dialog).queryByRole('button', { name: /Log out and lose/ })).toBeNull()
  },
}

export const OfflineWithAChangeInThisTabOnly: Story = {
  render: () => <Page state="offline" endsWithPage />,
  play: async ({ canvasElement }) => {
    const dialog = await page(canvasElement).findByRole('dialog', { name: 'Legan can’t tell if you’re logged out' })
    await waitFor(() => expect(within(dialog).getByText('Keep this tab open until you’re online again. Some of your changes aren’t kept on this device.')).toBeVisible())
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
