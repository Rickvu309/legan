import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import type { BotNoticesChange } from '../../../../shared/index.ts'
import { OverlayHost } from '../../design-system/index.ts'
import { atClock } from '../../design-system/testing/clock.ts'
import { reset, update, type AppState } from '../../lib/store.ts'
import { navigate } from '../../lib/router.ts'
import { HomeSidebar, WorkspaceFrame } from '../../shell/Shell.tsx'
import { inFrame, pageParameters } from '../StoryPage.tsx'
import { Bot } from './Bot.tsx'
import { guess } from './controls.ts'
import type { Source } from './conversation.ts'
import { day, entry, facts, issueOf, LONG_TEXT, LONG_TITLE, mails, need, needs, notices, NOW, scripted, sessionOf, talk, WORK } from './testing/day.ts'
import type { WorkState } from './work.ts'

type Made = (typeof WORK)[number]

type Shown = { work?: Made[]; telegram?: boolean; unsent?: object; drafts?: AppState['composerDrafts']; to?: string }

function InApp({ source, work = WORK, telegram = false, unsent, drafts, to = '/bot' }: { source: Source } & Shown) {
  useState(() => {
    reset()
    update((state: AppState) => ({
      session: { ...state.session, signedIn: true },
      composerDrafts: { ...drafts, ...(unsent && { 'bot:msg-old': JSON.stringify(unsent) }) },
      issues: [...work.map(issueOf), ...state.issues],
      agentSessions: work.map(sessionOf),
      channels: { ...state.channels, telegram: { ...state.channels.telegram, status: telegram ? 'connected' as const : 'not_connected' as const } },
    }))
    navigate(to, { replace: true })
  })
  return <OverlayHost><WorkspaceFrame area="home" sidebar={<HomeSidebar />}><Bot source={source} /></WorkspaceFrame></OverlayHost>
}

const show = (source: () => Source, more: Shown = {}) => ({
  render: function Shown() {
    const [from] = useState(source)
    return <InApp source={from} {...more} />
  },
})

const at = (hour: number, minute: number) => new Date(2026, 4, 21, hour, minute)
const bodyOf = (canvasElement: HTMLElement) => canvasElement.querySelector<HTMLElement>('.bot-body')!
const never = () => new Promise<never>(() => {})
const messages = (canvasElement: HTMLElement) => canvasElement.querySelectorAll('.as-msg')
const ready = (canvasElement: HTMLElement, count: number) => waitFor(() => expect(messages(canvasElement)).toHaveLength(count), { timeout: 8000 })

export default {
  title: 'Pages/Bot',
  tags: ['!autodocs'],
  parameters: pageParameters,
  beforeEach: atClock(NOW.toISOString()),
  ...show(() => scripted()),
} satisfies Meta

type Story = StoryObj

export const OrdinaryDay: Story = {
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 40)
    await expect(within(canvasElement).getByRole('region', { name: 'Now' }).querySelector('a')).toHaveAttribute('href', expect.stringMatching(/\/issue\/EVT-128$/))
    await expect(within(canvasElement).getByRole('textbox', { name: 'Message Legan' })).toBeEnabled()
  },
}
export const Phone: Story = inFrame('pages-bot--ordinary-day', 390, 'Bot on a phone')
export const NarrowPhone: Story = inFrame('pages-bot--ordinary-day', 320, 'Bot on a small phone')
export const Dark: Story = { globals: { theme: 'dark' } }

export const OlderMessages: Story = {
  ...show(() => scripted({ entries: talk(5000, at(10, 0)), size: 50 })),
  name: 'Older messages keep the place',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 50)
    const pane = canvasElement.querySelector<HTMLElement>('.bot-scroll')!
    for (let count = 100; count <= 250; count += 50) {
      const line = messages(canvasElement)[2] as HTMLElement
      pane.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }))
      const place = () => line.getBoundingClientRect().top - pane.getBoundingClientRect().top
      pane.scrollTop = count % 100 ? 0 : pane.scrollTop + place() - 20
      const before = place()
      await ready(canvasElement, count)
      await expect(Math.abs(place() - before)).toBeLessThanOrEqual(1)
    }
  },
}

export const OlderFailed: Story = {
  ...show(() => {
    const source = scripted({ entries: talk(60, at(10, 0)) })
    return { ...source, page: before => (before ? Promise.reject(new TypeError('offline')) : source.page(null)) }
  }),
  name: 'Older messages did not load',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 40)
    const pane = canvasElement.querySelector<HTMLElement>('.bot-scroll')!
    pane.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }))
    pane.scrollTop = 0
    await expect(await within(canvasElement).findByText('Couldn’t load earlier messages.')).toBeVisible()
  },
}

export const FirstVisit: Story = {
  ...show(() => scripted({ entries: [], work: [] })),
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByRole('button', { name: 'Connect Telegram' })).toBeVisible() },
}
export const FirstVisitWithTelegram: Story = show(() => scripted({ entries: [], work: [] }), { telegram: true })
export const EmptyNow: Story = show(() => scripted({ entries: [entry({ at: at(9, 24), text: 'You’re all caught up. What would you like to do next?' })], work: [] }))

export const NewAlone: Story = {
  ...show(() => scripted({ entries: [
    ...talk(4),
    entry({ at: at(10, 30), author: 'person', text: '/new' }),
    entry({ at: at(10, 30), text: 'Send your request in the next message and Legan starts a new issue.' }),
  ] })),
  name: 'The answer to /new',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 6)
    await expect(within(canvasElement).getByText('Send your request in the next message and Legan starts a new issue.')).toBeVisible()
  },
}

export const LongText: Story = {
  ...show(() => scripted({
    entries: [...talk(6), entry({ at: at(10, 30), text: LONG_TEXT }), entry({ at: at(10, 32), kind: 'notice', subkind: 'needs_you', itemId: 'EVT-130', text: 'Which time should I put in the invite?' })],
    work: [need('EVT-130', LONG_TITLE, 'waiting')],
  }), { work: [{ id: 'EVT-130', title: LONG_TITLE, state: 'Needs you' }] }),
  name: 'Long text and a 500-character title',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 8)
    await expect(canvasElement.querySelector('.as-prose a, .as-prose img')).toBeNull()
    await expect(canvasElement.querySelector('.as-thread')).toHaveTextContent('https://maps.example.com')
  },
}

const TITLES = ['Approve the catering quote', 'Choose a cover for the handout', 'Confirm the recording policy', 'Check dietary requests', 'Book the projector', 'Prepare the welcome slides']

export const ThirtyRows: Story = {
  ...show(() => scripted({ work: Array.from({ length: 30 }, (_, i) => need(`EVT-${200 + i}`, TITLES[i % TITLES.length]!, i < 4 ? 'waiting' : i < 11 ? 'working' : 'finished', i > 8 ? 'Starting' : '')) })),
  name: '30 rows in Now',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /Show all 30|4 need you/ }))
    await expect(await within(canvasElement).findByRole('region', { name: 'Done lately' })).toBeInTheDocument()
  },
}

const STATES: { state: WorkState; title: string; text: string }[] = [
  { state: 'Queued', title: 'Print the agenda', text: 'I’ll start after the registration links.' },
  { state: 'Working', title: 'Check the registration links', text: 'I’m trying the sign-up form and the link in the confirmation email.' },
  { state: 'Needs you', title: 'Order lunch from Green Table', text: 'When should lunch arrive? The demo ends at noon.' },
  { state: 'Finished', title: 'Remove duplicate guests', text: 'I removed 3 people who were on the list twice.' },
  { state: 'Failed', title: 'Update the workshop brief', text: 'I couldn’t open the brief. Share it with me, then try again.' },
  { state: 'Stopped', title: 'Compare printing quotes', text: 'You stopped this. I didn’t contact any printers.' },
]

export const EveryState: Story = show(
  () => scripted({ entries: STATES.map(({ text }, i) => entry({ at: at(10, 20 + i), text, itemId: `EVT-${140 + i}` })) }),
  { work: STATES.map(({ state, title }, i) => ({ id: `EVT-${140 + i}`, title, state })) },
)

const search = async (canvasElement: HTMLElement, words: string) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Search messages' }))
  const box = await within(canvasElement).findByRole('searchbox', { name: 'Search messages' })
  await userEvent.type(box, words)
  return box
}
const inView = (node: Element, pane: Element) => {
  const [at, around] = [node.getBoundingClientRect(), pane.getBoundingClientRect()]
  return at.top >= around.top && at.bottom <= around.bottom
}

export const Search: Story = {
  ...show(() => scripted({ entries: [...talk(200, new Date(2026, 2, 3, 12, 0)), entry({ at: new Date(2026, 2, 3, 12, 5), author: 'person', channel: 'telegram', text: 'Hẹn Mira ở quán cà phê gần ga lúc 9 giờ.' }), ...talk(5000, at(10, 0))], size: 50 })),
  name: 'Search finds a message 5,000 back',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 50)
    await search(canvasElement, 'quan ca phe')
    const hit = await within(canvasElement).findByRole('button', { name: /Hẹn Mira/ })
    await userEvent.click(hit)
    const pane = canvasElement.querySelector('.bot-scroll')!
    const found = await waitFor(() => {
      const node = pane.querySelector<HTMLElement>('[data-found]')
      if (!node) throw new Error('not there yet')
      return node
    })
    await expect(found).toHaveTextContent('Hẹn Mira ở quán cà phê')
    await waitFor(() => expect(inView(found, pane)).toBe(true))
    await expect(found).toHaveFocus()
    if (hit.isConnected) await expect(hit).toHaveAttribute('aria-current', 'true')
    await new Promise(done => { setTimeout(done, 300) })
    await expect(inView(found, pane)).toBe(true)
    await expect(messages(canvasElement)).toHaveLength(50)
  },
}
export const SearchDark: Story = { ...Search, globals: { theme: 'dark' } }
export const SearchPhone: Story = inFrame('pages-bot--search', 390, 'A message found on a phone')

export const SearchThenLatest: Story = {
  ...show(() => scripted({ entries: [entry({ at: new Date(2026, 2, 3, 12, 5), author: 'person', text: 'Book the garden room.' }), ...talk(300, at(10, 0))], size: 50 })),
  name: 'Back from an old message to the latest one',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 50)
    await search(canvasElement, 'garden room')
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /Book the garden room/ }))
    await waitFor(() => expect(canvasElement.querySelector('[data-found]')).toHaveTextContent('Book the garden room.'))
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Latest' }))
    await waitFor(() => expect(canvasElement.querySelector('[data-found]')).toBeNull())
    const pane = canvasElement.querySelector('.bot-scroll')!
    await waitFor(() => expect(pane.scrollHeight - pane.scrollTop - pane.clientHeight).toBeLessThanOrEqual(4), { timeout: 4000 })
  },
}

export const SearchResults: Story = {
  ...show(() => scripted({ entries: [...talk(300, at(10, 0)), entry({ at: at(10, 5), text: LONG_TEXT.replaceAll('\n', ' ') })], size: 50 })),
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 50)
    await search(canvasElement, 'studio')
    const list = await within(canvasElement).findByRole('list', { name: 'Messages found' })
    await waitFor(() => expect(within(list).getAllByRole('listitem').length).toBeGreaterThan(10))
    const starts = [...list.querySelectorAll('.bot-hit-text')].map(line => Math.round(line.getBoundingClientRect().left))
    await expect(new Set(starts).size).toBe(1)
  },
}
export const SearchResultsPhone: Story = inFrame('pages-bot--search-results', 390, 'Messages found, on a phone')

export const SearchNothing: Story = {
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 40)
    const box = await search(canvasElement, 'submarine')
    await expect(await within(canvasElement).findByText('No messages match “submarine”')).toBeVisible()
    await userEvent.click(within(canvasElement).getAllByRole('button', { name: 'Clear search' }).at(-1)!)
    await expect(box).toHaveValue('')
    await expect(box).toHaveFocus()
  },
}

let searches = 0

export const SearchByKey: Story = {
  name: 'The / key searches the conversation',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 40)
    await userEvent.keyboard('/')
    const box = await within(canvasElement).findByRole('searchbox', { name: 'Search messages' })
    await waitFor(() => expect(box).toHaveFocus())
    await expect(box).toHaveValue('')
  },
}

export const SearchFailed: Story = {
  ...show(() => {
    const source = scripted()
    searches = 0
    return { ...source, search: (words, before) => (searches++ ? source.search(words, before) : Promise.reject(new TypeError('offline'))) }
  }),
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 40)
    await search(canvasElement, 'caterer')
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent('Couldn’t search')
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Try again' }))
    await within(canvasElement).findByRole('list', { name: 'Messages found' })
  },
}

export const SearchDeleted: Story = {
  ...show(() => ({ ...scripted(), search: () => Promise.resolve({ hits: [{ id: 'gone', at: at(9, 0).toISOString(), kind: 'message', subkind: null, author: 'person', origin: 'own', channel: 'app', itemId: null, text: 'Ask the florist.' }], before: null }) })),
  name: 'A message found was deleted since',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 40)
    await search(canvasElement, 'florist')
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /Ask the florist/ }))
    await expect(await screen.findByText('This message is deleted')).toBeInTheDocument()
  },
}

const asked: string[] = []
const midnight = () => {
  const source = scripted({ entries: [
    entry({ at: new Date(2026, 4, 19, 23, 59, 59), author: 'person', text: 'Before midnight' }),
    entry({ at: new Date(2026, 4, 20, 0, 0, 0), author: 'person', text: 'After midnight' }),
  ] })
  asked.length = 0
  return {
    ...source,
    day: (day: string, zone: string) => { asked.push(`look ${day} ${zone}`); return source.day(day, zone) },
    removeDay: (shown: Parameters<Source['removeDay']>[0]) => { asked.push(`delete ${shown.day} ${shown.zone}`); return source.removeDay(shown) },
  }
}
const deleteDay = async (canvasElement: HTMLElement, day: string) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: `Day actions, ${day}` }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete this day…' }))
}

export const DeleteDay: Story = {
  ...show(midnight),
  play: async ({ canvasElement }) => {
    await deleteDay(canvasElement, 'Tuesday')
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete May 19?' })
    await expect(dialog).toHaveTextContent('You can’t recover these messages. This deletes 1 messages (my replies included) from 2026-05-19.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete day' }))
    await ready(canvasElement, 1)
    await expect(canvasElement.querySelector('.as-msg')).toHaveTextContent('After midnight')
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
    await expect(asked).toEqual([`look 2026-05-19 ${timeZone}`, `delete 2026-05-19 ${timeZone}`])
  },
}

export const DeleteDayOpen: Story = {
  ...show(() => ({ ...scripted({ entries: day() }), day: (one, zone) => Promise.resolve({ day: one, zone, messages: 6, seen: 'a', said: 'This deletes 6 messages (my replies included) and 1 thing I remember from Monday, 18 May 2026. Work that has already started stays, and so do mails and Telegram messages that were already sent.' }) })),
  name: 'Delete a day, asking first',
  play: async ({ canvasElement }) => {
    await deleteDay(canvasElement, 'Monday')
    await waitFor(() => expect(screen.getByRole('alertdialog', { name: 'Delete May 18?' })).toBeVisible())
  },
}

export const DeleteDayChanged: Story = {
  ...show(() => {
    const source = midnight()
    let tries = 0
    return { ...source, removeDay: shown => (tries++ ? source.removeDay(shown) : Promise.reject(Object.assign(new Error('changed'), { status: 409, code: 'day_changed' }))) }
  }),
  name: 'A day that changed is asked about again',
  play: async ({ canvasElement }) => {
    await deleteDay(canvasElement, 'Tuesday')
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete day' }))
    await expect(await screen.findByText(/^This day has changed, so nothing was deleted\./)).toBeInTheDocument()
    await ready(canvasElement, 2)
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete day' }))
    await ready(canvasElement, 1)
  },
}

export const Mail: Story = show(() => scripted({ entries: mails() }))

export const NoticesAndQuestions: Story = {
  ...show(() => scripted({ entries: [
    entry({ at: at(9, 0), kind: 'question', text: 'When should lunch arrive?', content: { answers: [{ id: 'a', label: '12:00 PM' }, { id: 'b', label: '12:30 PM' }] }, answer: 'b', answeredAt: at(9, 2).toISOString() }),
    entry({ at: at(9, 15), kind: 'notice', subkind: 'due', channel: 'telegram', heldBack: 'quiet_hours', text: 'Mira needs the final headcount tomorrow morning.' }),
    entry({ at: at(10, 0), kind: 'notice', subkind: 'failed', itemId: 'EVT-129', text: 'I couldn’t open the sign-up form.' }),
  ] }), { work: WORK.map(one => (one.id === 'EVT-129' ? { ...one, state: 'Failed' as const } : one)) }),
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 3)
    await expect(canvasElement).toHaveTextContent('You answered: 12:30 PM')
    await expect(canvasElement).toHaveTextContent('Not sent to Telegram: quiet hours.')
  },
}

export const AddressOff: Story = {
  ...show(() => scripted({ entries: day(), state: { account: 'story', on: true, until: 'you turn on the AI address on Office Mac in Router', answering: null } })),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('I’ll answer when you turn on the AI address on Office Mac in Router.')).toBeVisible()
  },
}

export const AddressOffDark: Story = { ...AddressOff, globals: { theme: 'dark' } }

export const ComputerOff: Story = show(() => scripted({ entries: day(), state: { account: 'story', on: true, until: 'Office Mac is on', answering: null } }))

export const NoticesOnly: Story = {
  ...show(() => scripted({ entries: day().filter(one => one.kind === 'notice'), state: { account: 'story', on: false, until: null, answering: null } })),
  name: 'Account without the conversation',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Show' }))
    await waitFor(() => expect(canvasElement.querySelector('.bot-settings')).toBeNull())
    await expect(within(bodyOf(canvasElement)).getByRole('region', { name: 'Notices' })).toBeVisible()
    await expect(within(canvasElement).queryByRole('textbox')).toBeNull()
  },
}

const OFF = { account: 'story', on: false, until: null, answering: null }

export const SettingsFirst: Story = {
  ...show(() => scripted({ entries: day().filter(one => one.kind === 'notice'), state: OFF })),
  name: 'Bot opens its settings without the conversation',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: 'Show' })).toBeVisible()
    await expect(within(canvasElement).getByRole('button', { name: 'Bot settings' })).toHaveAttribute('aria-expanded', 'true')
  },
}
export const SettingsFirstPhone: Story = inFrame('pages-bot--settings-first', 390, 'Bot opens its settings on a phone')

export const OwnAddressKept: Story = {
  ...show(() => scripted({ entries: day().filter(one => one.kind === 'notice'), state: OFF }), { to: '/bot?open=work' }),
  name: 'All work stays open without the conversation',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('The conversation is off for this account. Notices still arrive here.')).toBeVisible()
    await expect(within(canvasElement).getByRole('heading', { name: 'All work' })).toBeVisible()
    await expect(canvasElement.querySelector('.bot-settings')).toBeNull()
  },
}

export const LeftBehind: Story = {
  ...show(() => scripted({ entries: day().filter(one => one.kind === 'notice'), state: OFF }), {
    unsent: { text: 'Send Mira the floor plan.', files: [{ fileId: 'f1', name: 'Floor plan.pdf' }], seen: null, at: at(9, 20).toISOString() },
    drafts: { bot: 'Ask Jo whether the projector', 'bot:files:unsent': JSON.stringify([{ key: 'k1', name: 'Guests.csv', state: 'failed', error: 'Didn’t finish uploading. Attach it again.' }]) },
  }),
  name: 'Text left when the conversation was turned off',
  play: async ({ canvasElement }) => {
    const left = within(await within(canvasElement).findByRole('region', { name: 'Not sent' }))
    await expect(left.getByText('Send Mira the floor plan.')).toBeVisible()
    await expect(left.getByText('Floor plan.pdf')).toBeVisible()
    await expect(left.getByText('Ask Jo whether the projector')).toBeVisible()
    await expect(canvasElement).toHaveTextContent('The conversation is off for this account. Notices still arrive here.')
    await userEvent.click(left.getAllByRole('button', { name: 'Delete this text' })[0]!)
    await waitFor(() => expect(left.queryByText('Send Mira the floor plan.')).toBeNull())
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await expect(await left.findByText('Floor plan.pdf')).toBeVisible()
    await userEvent.click(left.getAllByRole('button', { name: 'Delete this text' })[1]!)
    await waitFor(() => expect(left.queryByText('Ask Jo whether the projector')).toBeNull())
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await userEvent.click(left.getByRole('button', { name: 'Remove Guests.csv' }))
    await waitFor(() => expect(left.queryByText('Guests.csv')).toBeNull())
    await expect(left.getByText('Ask Jo whether the projector')).toBeVisible()
    await expect(within(bodyOf(canvasElement)).queryByRole('textbox')).toBeNull()
  },
}

export const ArrivedBeforeOff: Story = {
  ...show(() => scripted({ entries: [entry({ at: at(9, 20), author: 'person', text: 'Send Mira the floor plan.', content: { sent: 'msg-old' } })], state: OFF }), {
    unsent: { text: 'Send Mira the floor plan.', files: [], seen: null, at: at(9, 20).toISOString() },
    drafts: { bot: 'Ask Jo whether the projector' },
  }),
  name: 'A message that did arrive is not among the unsent ones',
  play: async ({ canvasElement }) => {
    const left = within(await within(canvasElement).findByRole('region', { name: 'Not sent' }))
    await waitFor(() => expect(left.getByText('Ask Jo whether the projector')).toBeVisible())
    await ready(canvasElement, 1)
    await expect(left.queryByText('Send Mira the floor plan.')).toBeNull()
  },
}

export const DeleteWhileOff: Story = {
  ...show(() => scripted({ entries: day(), state: OFF })),
  name: 'Delete the conversation while it is off',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Delete…' }))
    await waitFor(() => expect(screen.getByRole('alertdialog', { name: 'Delete conversation?' })).toBeVisible())
  },
}

const access = (lastAt: string | null): Story => ({
  ...show(() => ({ ...scripted(), notices: () => Promise.resolve(notices({ reads: { on: true, lastAt } })) })),
  play: async ({ canvasElement }) => {
    const pane = within(await openSettings(canvasElement))
    const line = pane.getByText(lastAt ? /^Your issues, projects and documents, except private issues \(last looked up / : 'Your issues, projects and documents, except private issues')
    line.scrollIntoView({ block: 'center' })
    await waitFor(() => expect(line).toBeVisible())
  },
})
export const LastRead: Story = { ...access(at(9, 24).toISOString()), name: 'When Legan last read the workspace' }
export const NeverRead: Story = { ...access(null), name: 'Legan has never read the workspace' }

const answering = { turn: 'turn-1', run: 'run-1' }
const ON = { account: 'story', on: true, until: null, answering: null }

export const Sending: Story = {
  ...show(() => ({ ...scripted(), send: never })),
  name: 'A message on its way',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 40)
    const box = within(canvasElement).getByRole('textbox', { name: 'Message Legan' })
    await userEvent.type(box, 'Book the garden room for Friday, please.{Enter}')
    await ready(canvasElement, 41)
    await expect(box).toHaveValue('')
    await userEvent.type(box, 'And ask Mira')
    await expect(box).toHaveValue('And ask Mira')
  },
}

export const NotSent: Story = {
  ...show(() => ({ ...scripted(), send: () => Promise.reject(Object.assign(new Error('One of the files is gone. Attach it again.'), { status: 404 })) })),
  name: 'A message that was not sent',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 40)
    await userEvent.type(within(canvasElement).getByRole('textbox', { name: 'Message Legan' }), 'Send Mira the floor plan.{Enter}')
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent('Not sent. One of the files is gone. Attach it again.')
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Delete this message' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Edit this message' }))
    await expect(within(canvasElement).getByRole('textbox', { name: 'Message Legan' })).toHaveValue('Send Mira the floor plan.')
    await ready(canvasElement, 40)
  },
}

export const NotSentOffline: Story = {
  ...show(() => scripted(), { unsent: { text: 'Send Mira the floor plan.', files: [], seen: null, at: at(9, 20).toISOString() } }),
  name: 'An older message that was not sent',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 41)
    await expect(within(canvasElement).getByRole('button', { name: 'Send this message' })).toBeVisible()
  },
}

export const Writing: Story = {
  ...show(() => ({
    ...scripted({ state: { ...ON, answering } }),
    write: (_, hear) => {
      hear('Pine Street Kitchen can deliver at **11:30**. I’m checking the [menu](https://example.com/menu) for')
      return () => {}
    },
  })),
  name: 'An answer being written',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 41)
    await expect(within(canvasElement).getByText('Writing…')).toBeInTheDocument()
    await expect(within(canvasElement).getByRole('button', { name: 'Stop answer' })).toBeVisible()
    await expect(canvasElement.querySelector('.as-prose a')).toBeNull()
  },
}

const asks = (text: string, answers: [string, string], more: object = {}) => entry({
  at: at(10, 30), kind: 'question', reason: 'step', text, content: { answers: [{ id: 'yes', label: answers[0] }, { id: 'no', label: answers[1] }] }, expiresAt: new Date(2026, 4, 22, 10, 30).toISOString(), ...more,
})

export const AsksFirst: Story = {
  ...show(() => ({ ...scripted({ entries: [
    asks('Still want these answered? Answer yes or no.', ['Yes', 'No'], { at: at(8, 0), reason: 'still_wanted', expiresAt: at(9, 0).toISOString() }),
    asks('Still want these answered? Answer yes or no.', ['Yes', 'No'], { at: at(8, 30), reason: 'still_wanted', answer: 'e-other-words', answeredAt: at(8, 40).toISOString() }),
    entry({ at: at(10, 29), author: 'person', text: 'Read Mira’s mail and add what she asks for to the agenda.' }),
    asks('Start “Read Mira’s mail and add what she asks for to the agenda.”?\n\nI ask because I read text from someone else first. Answer yes or no.', ['Do it', 'Leave it']),
    entry({ at: at(10, 31), kind: 'notice', subkind: 'finished', text: 'The name tags are ready.' }),
  ] }), send: never })),
  name: 'Legan asks before it starts',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 5)
    await expect(within(canvasElement).queryByRole('button', { name: 'Yes' })).toBeNull()
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Do it' }))
    await ready(canvasElement, 6)
    await expect(within(canvasElement).queryByRole('button', { name: 'Leave it' })).toBeNull()
  },
}

export const AsksFirstOpen: Story = {
  ...show(() => scripted({ entries: [
    entry({ at: at(10, 29), author: 'person', text: 'Read Mira’s mail and add what she asks for to the agenda.' }),
    asks('Start “Read Mira’s mail and add what she asks for to the agenda.”?\n\nI ask because I read text from someone else first. Answer yes or no.', ['Do it', 'Leave it']),
  ], work: [] })),
  name: 'Legan asks before it starts, not answered yet',
}

export const DeleteMessage: Story = {
  ...show(() => {
    const entries = day()
    return { ...scripted({ entries }), remove: id => Promise.resolve([id, entries.at(-1)!.id]) }
  }),
  play: async ({ canvasElement }) => {
    await ready(canvasElement, day().length)
    const actions = within(canvasElement).getAllByRole('button', { name: /^Message actions/ }).at(-2)!
    actions.focus()
    await userEvent.click(actions)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete message' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete message?' })
    await expect(dialog).toHaveTextContent('My replies to it and anything I remembered from it are deleted too. Copies in Telegram or a mailbox stay.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete message' }))
    await ready(canvasElement, day().length - 2)
    await expect(within(canvasElement).queryByText('No, but the studio includes coffee with the room.')).toBeNull()
  },
}

const openSettings = async (canvasElement: HTMLElement) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Bot settings' }))
  const heading = await within(canvasElement).findByRole('heading', { name: 'Notices' })
  await waitFor(() => expect(heading).toBeVisible())
  return heading.closest<HTMLElement>('.bot-settings')!
}

export const DeleteConversation: Story = {
  ...show(() => ({ ...scripted(), facts: () => Promise.resolve(facts()) })),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(await openSettings(canvasElement)).getByRole('button', { name: 'Delete…' }))
    await expect(await screen.findByRole('alertdialog', { name: 'Delete conversation?' })).toHaveTextContent('The 3 things you asked me to remember are deleted too. Issues stay, with the text you sent. Copies in Telegram or a mailbox stay too.')
  },
}

export const DeleteMessageWithIssue: Story = {
  ...show(() => scripted({ entries: day() })),
  name: 'Delete a message that started an issue',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, day().length)
    const actions = within(within(canvasElement).getByText('Please check that the registration links work.').closest<HTMLElement>('article')!).getByRole('button', { name: /^Message actions/ })
    actions.focus()
    await userEvent.click(actions)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete message' }))
    await expect(await screen.findByRole('alertdialog', { name: 'Delete message?' })).toHaveTextContent('Its issue stays, with this message’s text in it, and so do notices that show its title. Copies in Telegram or a mailbox stay too.')
  },
}

export const BotSettings: Story = {
  ...show(() => {
    let now = notices()
    return { ...scripted(), notices: () => Promise.resolve(now), changeNotices: wanted => Promise.resolve(now = guess(wanted, now)) }
  }),
  play: async ({ canvasElement }) => {
    const pane = within(await openSettings(canvasElement))
    await userEvent.click(pane.getByRole('button', { name: 'Finished: At once' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'In the morning' }))
    await expect(pane.getByRole('button', { name: 'Finished: In the morning' })).toBeVisible()
    const limit = pane.getByRole('spinbutton', { name: 'Daily limit' })
    await userEvent.clear(limit)
    await expect(pane.getByRole('alert')).toHaveTextContent('Enter a whole number from 1 to 100.')
    await userEvent.type(limit, '10')
    await userEvent.tab()
    await expect(limit).toHaveValue(10)
  },
}

export const DailyNote: Story = {
  ...show(() => {
    let now = notices()
    return { ...scripted(), notices: () => Promise.resolve(now), changeNotices: wanted => Promise.resolve(now = { ...guess(wanted, now), noteTakesOver: wanted.note === '08:00' }) }
  }),
  play: async ({ canvasElement }) => {
    const pane = within(await openSettings(canvasElement))
    await expect(pane.queryByLabelText('Daily note time')).toBeNull()
    await userEvent.click(pane.getByRole('switch', { name: 'Daily note' }))
    const time = await pane.findByLabelText('Daily note time')
    await expect(time).toHaveValue('08:00')
    await waitFor(() => expect(pane.getByRole('button', { name: 'Due: In the daily note' })).toBeVisible())
    await expect(pane.getByText('Notices wait for the daily note.')).toBeInTheDocument()
    time.focus()
    fireEvent.change(time, { target: { value: '17:00' } })
    pane.getByRole('switch', { name: 'Daily note' }).focus()
    await waitFor(() => expect(pane.getByRole('button', { name: 'Due: In the morning' })).toBeVisible())
    await expect(pane.getByLabelText('Daily note time')).toHaveValue('17:00')
  },
}
export const DailyNotePhone: Story = inFrame('pages-bot--daily-note', 390, 'The daily note on a phone')

const switching = () => {
  let now = notices({ reads: { on: true, lastAt: at(10, 20).toISOString() } })
  return { ...scripted({ entries: day() }), notices: () => Promise.resolve(now), changeNotices: (wanted: BotNoticesChange) => Promise.resolve(now = guess(wanted, now)) }
}

const readingSwitch = async (canvasElement: HTMLElement) => {
  const pane = within(await openSettings(canvasElement))
  pane.getByRole('heading', { name: 'May read' }).scrollIntoView({ block: 'center' })
  return pane.getByRole('switch', { name: 'Read your workspace' })
}

export const ReadingOn: Story = {
  ...show(switching),
  name: 'Legan may read the workspace',
  play: async ({ canvasElement }) => {
    await expect(await readingSwitch(canvasElement)).toBeChecked()
    await waitFor(() => expect(within(canvasElement).getByText(/^Your issues, projects and documents, except private issues \(last looked up today, 10:20 AM\)$/)).toBeVisible())
  },
}

export const ReadingOff: Story = {
  ...show(switching),
  name: 'Legan may not read the workspace',
  play: async ({ canvasElement }) => {
    const reads = await readingSwitch(canvasElement)
    await userEvent.click(reads)
    await expect(reads).not.toBeChecked()
    await waitFor(() => expect(within(canvasElement).getByText(/no longer look back at my own earlier answers/)).toBeVisible())
    await expect(within(canvasElement).queryByText(/^Your issues, projects and documents/)).toBeNull()
  },
}

export const LessWhileOpen: Story = {
  ...show(() => {
    let now = notices()
    let notice = entry({ at: at(10, 0), kind: 'notice', subkind: 'finished', text: 'The guest list is ready.' })
    return {
      ...scripted(),
      page: () => Promise.resolve({ entries: [notice], before: null }),
      notices: () => Promise.resolve(now),
      less: () => {
        now = guess({ kinds: { finished: 'morning' } }, now)
        notice = { ...notice, content: { less: 'morning' } }
        return Promise.resolve()
      },
    }
  }),
  name: 'Less of this while Bot settings is open',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 1)
    const pane = within(await openSettings(canvasElement))
    await expect(pane.getByRole('button', { name: 'Finished: At once' })).toBeInTheDocument()
    await userEvent.click(within(canvasElement).getByRole('button', { name: /^Message actions/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Less of this' }))
    await expect(await pane.findByRole('button', { name: 'Finished: In the morning' })).toBeInTheDocument()
    await userEvent.click(pane.getByRole('button', { name: 'Where notices go: Telegram' }))
    await expect(await screen.findByRole('menuitemradio', { name: 'Email (can’t send notices yet)' })).toHaveAttribute('aria-disabled', 'true')
  },
}

export const WhatIRemember: Story = {
  ...show(() => {
    let kept = facts()
    return { ...scripted(), facts: () => Promise.resolve(kept), forgetFact: id => Promise.resolve(kept = { ...kept, facts: kept.facts.filter(one => one.id !== id) }) }
  }),
  play: async ({ canvasElement }) => {
    const pane = within(await openSettings(canvasElement))
    const remove = await pane.findByRole('button', { name: 'Delete “Mira books the caterer.”' })
    remove.scrollIntoView({ block: 'center' })
    await userEvent.click(remove)
    await userEvent.click(within(await screen.findByRole('alertdialog', { name: 'Delete what I remember?' })).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(pane.queryByText('Mira books the caterer.')).toBeNull())
    await expect(pane.getByText('The studio closes at 8 PM on Fridays.')).toBeInTheDocument()
  },
}

export const ThirtyFacts: Story = {
  ...show(() => ({ ...scripted(), facts: () => Promise.resolve(facts({ facts: Array.from({ length: 30 }, (_, i) => ({ id: `f-${i}`, text: `Fact number ${i + 1}`, savedAt: at(9, i).toISOString() })) })) })),
  play: async ({ canvasElement }) => {
    const pane = within(await openSettings(canvasElement))
    await userEvent.click(await pane.findByRole('button', { name: 'Show all 30' }))
    await expect(pane.getByText('Fact number 1')).toBeInTheDocument()
  },
}

const MIRA = 'Mira books the caterer.'

const remembering = (meanwhile: string | null = null) => () => {
  let kept = facts({ closed: [{ id: 'fact-old', text: 'The studio closes at 6 PM on Fridays.', savedAt: new Date(2026, 4, 12).toISOString(), closedAt: at(9, 0).toISOString(), replacedBy: 'fact-0' }] })
  const correct = (old: string, id: string, text: string) => {
    const from = kept.facts.find(one => one.id === old)
    if (!from) throw Object.assign(new Error('This was corrected already. Press Cancel to see what I remember now.'), { status: 409, code: 'already_corrected' })
    const fact = { id, text: text.trim(), savedAt: new Date().toISOString() }
    const closed = { ...from, closedAt: fact.savedAt, replacedBy: id }
    kept = { ...kept, facts: [...kept.facts.filter(one => one.id !== old), fact], closed: [closed, ...kept.closed] }
    return { fact, closed }
  }
  return {
    ...scripted(),
    facts: () => Promise.resolve(kept),
    correctFact: async (id: string, wanted: { id: string; text: string }) => {
      if (meanwhile && id === 'fact-1') correct('fact-1', 'fact-elsewhere', meanwhile)
      return correct(id, wanted.id, wanted.text)
    },
  }
}

const correcting = async (canvasElement: HTMLElement, text: string) => {
  const pane = within(await openSettings(canvasElement))
  const start = await pane.findByRole('button', { name: `Correct “${MIRA}”` })
  start.scrollIntoView({ block: 'center' })
  await userEvent.click(start)
  const field = pane.getByRole('textbox', { name: 'What to remember' })
  await expect(field).toHaveFocus()
  await userEvent.clear(field)
  await userEvent.type(field, text)
  await userEvent.click(pane.getByRole('button', { name: 'Save' }))
  return pane
}

export const UnfinishedCorrection: Story = {
  ...show(remembering()),
  name: 'An unfinished correction is still there when Bot settings reopen',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const pane = within(await openSettings(canvasElement))
    await userEvent.click(await pane.findByRole('button', { name: `Correct “${MIRA}”` }))
    const field = pane.getByRole('textbox', { name: 'What to remember' })
    const typed = 'Jo books the caterer on'
    await userEvent.clear(field)
    await userEvent.type(field, typed)
    const settings = canvas.getByRole('complementary', { name: 'Bot settings' })
    await userEvent.click(within(settings).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(field).not.toBeInTheDocument())
    const reopened = within(await openSettings(canvasElement))
    const correction = await reopened.findByRole('textbox', { name: 'What to remember' })
    await expect(correction).toHaveValue(typed)
    await expect(correction).not.toHaveFocus()
    correction.scrollIntoView({ block: 'center' })
  },
}

export const CorrectedFact: Story = {
  ...show(remembering()),
  play: async ({ canvasElement }) => {
    const pane = await correcting(canvasElement, 'Jo books the caterer.')
    await waitFor(() => expect(pane.getByRole('button', { name: 'Correct “Jo books the caterer.”' })).toHaveFocus())
    const texts = [...canvasElement.querySelectorAll('.bot-fact .setlist-label')].map(one => one.textContent)
    await expect(texts.indexOf('Jo books the caterer.')).toBe(1)
    const row = within(pane.getByText('Jo books the caterer.').closest<HTMLElement>('.bot-fact')!)
    const older = row.getByRole('button', { name: 'Older version' })
    await expect(older).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(older)
    await expect(older).toHaveAttribute('aria-expanded', 'true')
    await expect(row.getByText('Closed today')).toBeInTheDocument()
  },
}

export const CorrectedTooLate: Story = {
  ...show(remembering('Ana books the caterer.')),
  play: async ({ canvasElement }) => {
    const pane = await correcting(canvasElement, 'Jo books the caterer.')
    await expect(await pane.findByText('This was changed somewhere else. It now says: “Ana books the caterer.”')).toBeInTheDocument()
    await expect(pane.getByRole('textbox', { name: 'What to remember' })).toHaveValue('Jo books the caterer.')
  },
}

export const CorrectingBesideNew: Story = {
  ...show(() => {
    let kept = facts()
    let entries = [...talk(4), ...day()]
    return {
      ...scripted(),
      page: () => Promise.resolve({ entries: entries.toReversed(), before: null }),
      facts: () => Promise.resolve(kept),
      follow: (_account, { read }) => {
        const changed = () => {
          kept = facts({ facts: [...kept.facts.filter(one => one.text !== MIRA), { id: 'fact-new', text: 'The garden house opens at 7.', savedAt: at(11, 0).toISOString() }] })
          entries = [...entries, entry({ at: at(11, 0), author: 'person', text: 'Remember: the garden house opens at 7.' })]
          read()
        }
        window.addEventListener('story:changed', changed)
        return () => window.removeEventListener('story:changed', changed)
      },
      correctFact: () => Promise.reject(Object.assign(new Error('I don’t remember this any more. To have me remember it again, write “Remember:” and the text in the conversation.'), { status: 404, code: 'not_found' })),
    }
  }),
  name: 'A fact that is being corrected, beside a new one',
  play: async ({ canvasElement }) => {
    const pane = within(await openSettings(canvasElement))
    await userEvent.click(await pane.findByRole('button', { name: `Correct “${MIRA}”` }))
    const field = pane.getByRole('textbox', { name: 'What to remember' })
    await userEvent.clear(field)
    await userEvent.type(field, 'Jo books the caterer.')
    window.dispatchEvent(new Event('story:changed'))
    await expect(await pane.findByText('The garden house opens at 7.')).toBeInTheDocument()
    await expect(field).toBeInTheDocument()
    await userEvent.click(pane.getByRole('button', { name: 'Save' }))
    await expect(await pane.findByRole('alert')).toHaveTextContent('I don’t remember this any more. To have me remember it again, write “Remember:” and the text in the conversation.')
    await expect(field).toHaveValue('Jo books the caterer.')
    field.scrollIntoView({ block: 'center' })
  },
}

export const CorrectionNotSaved: Story = {
  ...show(() => ({ ...scripted(), facts: () => Promise.resolve(facts()) })),
  name: 'A correction that can’t be saved',
  play: async ({ canvasElement }) => {
    const pane = await correcting(canvasElement, 'Jo books the caterer.')
    await expect(await pane.findByRole('alert')).toHaveTextContent('Couldn’t save this. Check your connection and try again.')
    await expect(pane.getByRole('textbox', { name: 'What to remember' })).toHaveValue('Jo books the caterer.')
    await userEvent.click(pane.getByRole('button', { name: 'Cancel' }))
    await expect(pane.queryByRole('textbox', { name: 'What to remember' })).toBeNull()
  },
}

export const CorrectedTooLatePhone: Story = inFrame('pages-bot--corrected-too-late', 390, 'A correction that comes too late, on a phone')

export const DeletedTooLate: Story = {
  ...show(() => {
    let kept = facts()
    return {
      ...scripted(),
      facts: () => Promise.resolve(kept),
      forgetFact: id => {
        kept = facts({ facts: [...kept.facts.filter(one => one.id !== id), { id: 'fact-elsewhere', text: 'Ana books the caterer.', savedAt: at(11, 0).toISOString() }] })
        return Promise.resolve()
      },
    }
  }),
  name: 'A fact deleted here after it was corrected somewhere else',
  play: async ({ canvasElement }) => {
    const pane = within(await openSettings(canvasElement))
    const remove = await pane.findByRole('button', { name: `Delete “${MIRA}”` })
    remove.scrollIntoView({ block: 'center' })
    await userEvent.click(remove)
    await userEvent.click(within(await screen.findByRole('alertdialog', { name: 'Delete what I remember?' })).getByRole('button', { name: 'Delete' }))
    await expect(await pane.findByText('Ana books the caterer.')).toBeInTheDocument()
    await expect(pane.queryByText(MIRA)).toBeNull()
  },
}

export const RememberingPaused: Story = {
  ...show(remembering()),
  play: async ({ canvasElement }) => {
    const pane = within(await openSettings(canvasElement))
    const pause = await pane.findByRole('switch', { name: 'Pause remembering' })
    pause.scrollIntoView({ block: 'center' })
    await userEvent.click(pause)
    await expect(await pane.findByText(/^Paused since .+ I still use this list, but you can’t add or correct anything\.$/)).toBeInTheDocument()
    await expect(pane.queryByRole('button', { name: /^Correct “/ })).toBeNull()
    await userEvent.click(pause)
    await expect(await pane.findAllByRole('button', { name: /^Correct “/ })).toHaveLength(3)
    await userEvent.click(pause)
    await waitFor(() => expect(pane.queryByRole('button', { name: /^Correct “/ })).toBeNull())
  },
}

export const NothingRemembered: Story = {
  ...show(() => scripted()),
  play: async ({ canvasElement }) => {
    const pane = within(await openSettings(canvasElement))
    const line = await pane.findByText(/^Nothing yet\. Start a message with/)
    line.scrollIntoView({ block: 'center' })
  },
}

export const FactsFailed: Story = {
  ...show(() => ({ ...scripted(), facts: () => Promise.reject(new TypeError('offline')) })),
  play: async ({ canvasElement }) => {
    const pane = within(await openSettings(canvasElement))
    const again = await pane.findByRole('button', { name: 'Try again' })
    again.scrollIntoView({ block: 'center' })
  },
}

const failedWork = (more: object = {}) => entry({ at: at(10, 0), kind: 'notice', subkind: 'failed', itemId: 'EVT-127', text: 'EVT-127 Make the name tags did not finish: The printer is offline.', content: { retry: 'run-EVT-127' }, ...more })

export const TryAgain: Story = {
  ...show(() => {
    let notice = failedWork()
    return {
      ...scripted(),
      page: () => Promise.resolve({ entries: [notice], before: null }),
      again: async () => {
        await new Promise(done => setTimeout(done, 50))
        notice = { ...notice, content: {} }
        return { said: 'All right, I’ll try again.' }
      },
    }
  }),
  name: 'Try again on failed work',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 1)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(within(canvasElement).getByText('All right, I’ll try again.')).toHaveFocus())
    await waitFor(() => expect(within(canvasElement).queryByRole('button', { name: 'Try again' })).toBeNull())
  },
}

export const FailedWork: Story = {
  ...show(() => scripted({ entries: [failedWork({ at: new Date(at(10, 0).getTime() - 8 * 24 * 60 * 60_000), text: 'EVT-125 Order the chairs did not finish: The shop is closed.', itemId: 'EVT-125' }), failedWork()] })),
  name: 'Failed work can be tried again for a week',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 2)
    await expect(within(canvasElement).getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
  },
}

const PICKED = 'I’ll add the vegetarian lunch to EVT-128 Draft the workshop invite.'
const picked = () => entry({ at: at(10, 0), text: PICKED, content: { undo: true } })

export const NotThis: Story = {
  ...show(() => {
    let entries = [picked()]
    return {
      ...scripted(),
      page: () => Promise.resolve({ entries: [...entries].reverse(), before: null }),
      undo: () => {
        entries = [{ ...entries[0]!, content: {} }, entry({ at: at(10, 1), text: 'Stopping: EVT-128 Draft the workshop invite. I took your message off it again. Send it again the way you meant it.' })]
        return Promise.resolve({ said: 'All right.' })
      },
    }
  }),
  name: 'Not this, on what Legan picked',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 1)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Not this' }))
    await waitFor(() => expect(within(canvasElement).getByText(/^Stopping: EVT-128/)).toBeVisible())
    await expect(within(canvasElement).getByText('All right.')).toBeVisible()
    await expect(within(canvasElement).queryByRole('button', { name: 'Not this' })).toBeNull()
  },
}

export const NotThisStays: Story = {
  ...show(() => ({ ...scripted({ entries: [picked()] }), undo: () => Promise.resolve({ said: 'Other messages of yours are in this work too, so I didn’t stop it. Send /stop to stop everything.' }) })),
  name: 'Not this, when other messages are in the same work',
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 1)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Not this' }))
    await waitFor(() => expect(within(canvasElement).getByText(/^Other messages of yours/)).toBeVisible())
    await expect(within(canvasElement).getByRole('button', { name: 'Not this' })).toBeVisible()
  },
}
export const NotThisPhone: Story = inFrame('pages-bot--not-this-stays', 390, 'Not this on a phone')

export const NotThisFailed: Story = {
  ...show(() => ({ ...scripted({ entries: [picked()] }), undo: () => Promise.reject(Object.assign(new Error('Nothing is here.'), { status: 404, code: 'not_found' })) })),
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 1)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Not this' }))
    await expect(await screen.findByText('Couldn’t stop the work')).toBeInTheDocument()
    await expect(within(canvasElement).getByRole('button', { name: 'Not this' })).toBeInTheDocument()
  },
}

export const NoticeMenu: Story = {
  ...show(() => ({ ...scripted({ entries: [entry({ at: at(10, 0), kind: 'notice', subkind: 'finished', text: 'The guest list is ready.' })] }), less: () => Promise.reject(new TypeError('offline')) })),
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 1)
    const menu = () => within(canvasElement).getByRole('button', { name: /^Message actions/ })
    await userEvent.click(menu())
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Less of this' }))
    await expect(await screen.findByText('Couldn’t change these notices')).toBeInTheDocument()
    await userEvent.click(menu())
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Bot settings' }))
    await expect(await within(canvasElement).findByRole('button', { name: 'Finished: At once' })).toBeInTheDocument()
  },
}

export const BotSettingsPaused: Story = {
  ...show(() => ({ ...scripted({ state: { ...ON, on: false } }), notices: () => Promise.resolve(notices({ pause: { since: at(9, 0).toISOString(), until: new Date(2026, 4, 28, 9, 0).toISOString() }, destination: 'app', connected: { email: false, telegram: false } })) })),
  name: 'Bot settings, paused, nothing connected',
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByRole('heading', { name: 'Notices' })).toBeVisible() },
}

export const BotSettingsNotSaved: Story = {
  ...show(() => ({ ...scripted(), changeNotices: () => Promise.reject(new TypeError('offline')) })),
  name: 'A setting that could not be saved',
  play: async ({ canvasElement }) => {
    const pane = within(await openSettings(canvasElement))
    await userEvent.click(pane.getByRole('button', { name: 'Failed: At once' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Off' }))
    await expect(await screen.findByText('Couldn’t save this setting')).toBeInTheDocument()
    await expect(pane.getByRole('button', { name: 'Failed: At once' })).toBeVisible()
  },
}

export const DeletedMessage: Story = show(() => scripted({ entries: [...day().slice(0, 4), entry({ at: at(9, 5), kind: 'card', subkind: 'deleted', itemId: 'EVT-129' })] }))

export const Loading: Story = show(() => ({ ...scripted(), page: never }))
export const LoadFailed: Story = {
  ...show(() => ({ ...scripted(), page: () => Promise.reject(new TypeError('offline')) })),
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByRole('button', { name: 'Try again' })).toBeVisible() },
}
export const NowFailed: Story = show(() => ({ ...scripted({ work: needs() }), needs: () => Promise.reject(new TypeError('offline')) }))

export const AnswerFile: Story = {
  ...show(() => scripted({ entries: [
    entry({ at: at(9, 10), text: 'Here is the plan.', content: { files: [{ name: 'Plan.pdf', fileId: 'plan' }] } }),
    entry({ at: at(9, 11), author: 'person', text: 'Thank you.' }),
  ] })),
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 2)
    const file = within(canvasElement).getByRole('button', { name: 'Plan.pdf' })
    await userEvent.pointer([{ keys: '[TouchA]', target: file }])
    await screen.findByRole('dialog', { name: 'Plan.pdf' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(file).toHaveFocus())
    await expect(file.closest('article')).not.toHaveAttribute('data-shown')
  },
}

export const SharedAnswerFile: Story = {
  name: 'A shared file opens only from the answer whose issue remains',
  ...show(() => scripted({ entries: [
    entry({ at: at(9, 10), itemId: 'EVT-130', text: 'Here is the workshop plan.', content: { files: [{ name: 'Plan.docx' }] } }),
    entry({ at: at(9, 15), itemId: 'EVT-131', text: 'I attached the same plan to the invitation.', content: { files: [{ name: 'Plan.docx', fileId: 'plan' }] } }),
  ] }), { work: [{ id: 'EVT-131', title: 'Prepare the workshop invitation', state: 'Finished' }] }),
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 2)
    const canvas = within(canvasElement)
    const answers = canvas.getAllByRole('article', { name: 'Legan' })
    await expect(within(answers[0]!).getByText('Plan.docx').closest('button, a')).toBeNull()
    const file = canvas.getByRole('button', { name: 'Plan.docx' })
    await expect(answers[1]).toContainElement(file)
  },
}

export const SameNameFiles: Story = {
  ...show(() => scripted({ entries: [
    entry({ at: at(9, 10), author: 'person', text: 'Compare these.', content: { files: ['one', 'two'].map(fileId => ({ fileId, name: 'Plan.pdf' })) } }),
  ] })),
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 1)
    const files = within(canvasElement).getAllByRole('button', { name: 'Plan.pdf' })
    await expect(files).toHaveLength(2)
    files[0]!.focus()
    for (const [i, key] of ['{Enter}', ' '].entries()) {
      if (i) await userEvent.tab()
      await expect(files[i]).toHaveFocus()
      await userEvent.keyboard(key)
      const dialog = await screen.findByRole('dialog', { name: 'Plan.pdf' })
      await expect(dialog.querySelector('#file-view-text-' + ['one', 'two'][i])).toBeInTheDocument()
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(files[i]).toHaveFocus())
    }
  },
}

export const NamesOnly: Story = {
  ...show(() => scripted({ entries: [
    entry({ at: at(9, 10), content: { files: [{ name: 'Photo.jpg' }] } }),
    entry({ at: at(9, 11), kind: 'card', subkind: 'mail', channel: 'email', content: { subject: 'Plan', files: ['Plan.pdf', { name: 'Notes.txt' }] } }),
  ] })),
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 2)
    for (const name of ['Photo.jpg', 'Plan.pdf', 'Notes.txt']) await expect(within(canvasElement).getByText(name).closest('button, a')).toBeNull()
  },
}

export const SentMailFile: Story = {
  ...show(() => scripted({ entries: [
    entry({ at: at(9, 10), kind: 'card', subkind: 'mail', channel: 'email', content: { subject: 'Plan', files: [{ name: 'Plan.pdf', fileId: 'plan' }] } }),
  ] })),
  play: async ({ canvasElement }) => {
    await ready(canvasElement, 1)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Plan.pdf' }))
    await screen.findByRole('dialog', { name: 'Plan.pdf' })
    await userEvent.keyboard('{Escape}')
  },
}
