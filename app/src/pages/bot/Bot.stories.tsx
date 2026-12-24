import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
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

type Shown = { work?: Made[]; telegram?: boolean; unsent?: object }

function InApp({ source, work = WORK, telegram = false, unsent }: { source: Source } & Shown) {
  useState(() => {
    reset()
    update((state: AppState) => ({
      session: { ...state.session, signedIn: true },
      ...(unsent && { composerDrafts: { 'bot:msg-old': JSON.stringify(unsent) } }),
      issues: [...work.map(issueOf), ...state.issues],
      agentSessions: work.map(sessionOf),
      channels: { ...state.channels, telegram: { ...state.channels.telegram, status: telegram ? 'connected' as const : 'not_connected' as const } },
    }))
    navigate('/bot', { replace: true })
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

export const ComputerOff: Story = show(() => scripted({ entries: day(), state: { account: 'story', on: true, until: 'Office Mac is on', answering: null } }))

export const NoticesOnly: Story = {
  ...show(() => scripted({ entries: day().filter(one => one.kind === 'notice'), state: { account: 'story', on: false, until: null, answering: null } })),
  name: 'Account without the conversation',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('region', { name: 'Notices' })).toBeVisible()
    await expect(within(canvasElement).queryByRole('textbox')).toBeNull()
  },
}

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
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Edit this message' }))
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
    asks('Still want these answered?', ['Yes', 'No'], { at: at(8, 0), reason: 'still_wanted', expiresAt: at(9, 0).toISOString() }),
    asks('Still want these answered?', ['Yes', 'No'], { at: at(8, 30), reason: 'still_wanted', answer: 'e-other-words', answeredAt: at(8, 40).toISOString() }),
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

const switching = () => {
  let now = notices({ reads: { on: true, lastAt: at(10, 20).toISOString() } })
  return { ...scripted({ entries: day() }), notices: () => Promise.resolve(now), changeNotices: (wanted: BotNoticesChange) => Promise.resolve(now = guess(wanted, now)) }
}

const readingSwitch = async (canvasElement: HTMLElement) => {
  const found = within(await openSettings(canvasElement)).getByRole('switch', { name: 'Read your workspace' })
  found.scrollIntoView({ block: 'center' })
  return found
}

export const ReadingOn: Story = {
  ...show(switching),
  name: 'Legan may read the workspace',
  play: async ({ canvasElement }) => {
    await expect(await readingSwitch(canvasElement)).toBeChecked()
    await waitFor(() => expect(within(canvasElement).getByText(/^Your issues, projects and documents \(last looked up today, 10:20 AM\)$/)).toBeVisible())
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
    return { ...scripted(), facts: () => Promise.resolve(kept), forgetFact: id => Promise.resolve(kept = kept.filter(one => one.id !== id)) }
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
  ...show(() => ({ ...scripted(), facts: () => Promise.resolve(Array.from({ length: 30 }, (_, i) => ({ id: `f-${i}`, text: `Fact number ${i + 1}`, savedAt: at(9, i).toISOString() }))) })),
  play: async ({ canvasElement }) => {
    const pane = within(await openSettings(canvasElement))
    await userEvent.click(await pane.findByRole('button', { name: 'Show all 30' }))
    await expect(pane.getByText('Fact number 1')).toBeInTheDocument()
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
  play: async ({ canvasElement }) => { await openSettings(canvasElement) },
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
