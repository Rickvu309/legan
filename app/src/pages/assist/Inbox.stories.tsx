import type { Meta, StoryObj } from '@storybook/react-vite'
import type { AppState } from '../../lib/store.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../lib/store.ts'
import { navigate } from '../../lib/router.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

export default {
  title: 'Pages/Inbox',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Note = AppState['inbox'][number]
type Session = AppState['agentSessions'][number]
type Run = Session['runs'][number]
type Activity = Session['activities'][number]
type Outcome = [string, string, string, string, (run: Run, ask: Activity) => Partial<Session>]

const notice = (id: string, extra: Partial<Record<keyof Note, unknown>>) => ({ id, issue: 'ADV-1', who: 'legan', kind: 'agent', at: new Date().toISOString(), read: false, archived: false, snoozed: null, ...extra }) as Note
const prepend = (...notes: Note[]) => () => update(s => ({ inbox: [...notes, ...s.inbox] }))

export const Inbox: Story = { ...page('/inbox'), name: 'Notifications' }
export const InboxUnreadOrder: Story = {
  ...page('/inbox', { setup: () => update(s => ({
    inboxView: { ...s.inboxView, unreadFirst: true },
    inboxUnread: 3,
    inbox: [
      notice('past', { line: 'Already read', read: true }),
      notice('first', { line: 'First update', issue: 'ADV-79' }),
      notice('second', { line: 'Second update', issue: 'ADV-81' }),
      notice('waiting', { line: 'Needs a reply', issue: 'FIN-32', outcome: 'waiting_input' }),
    ].map((n, i) => ({ ...n, at: new Date(Date.now() - i * 60e3).toISOString() })),
  })) }),
  name: 'Unread first keeps the reading order until you return to the list',
  play: async ({ canvasElement }) => {
    const list = await within(canvasElement).findByRole('listbox', { name: 'Notifications' })
    const open = async (key: string, id: string, unread: number) => {
      await userEvent.keyboard(key)
      await waitFor(() => {
        expect(list.querySelector('[aria-selected=true]')).toHaveAttribute('data-id', id)
        expect(list.querySelectorAll('.as-unread')).toHaveLength(unread)
      })
    }
    await open('j', 'first', 2)
    await open('{ArrowDown}', 'second', 1)
    await open('k', 'first', 1)
    await open('e', 'second', 1)
    await open('j', 'waiting', 1)
    const order = () => [...list.querySelectorAll('.in-row')].map(row => row.getAttribute('data-id'))
    await expect(order()).toEqual(['second', 'waiting', 'past'])
    update(s => ({ inbox: s.inbox.map(n => n.id === 'waiting' ? { ...n, read: true } : n) }))
    await waitFor(() => expect(list.querySelectorAll('.as-unread')).toHaveLength(0))
    await expect(order(), 'a notification you answer while it is open keeps its place').toEqual(['second', 'waiting', 'past'])
    await userEvent.keyboard('u')
    await waitFor(() => expect(list.querySelectorAll('.as-unread')).toHaveLength(1))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(list.querySelector('.in-row')).toHaveAttribute('data-id', 'waiting'))
  },
}
export const InboxByAgent: Story = {
  ...page('/inbox', { setup: prepend(
    notice('by-agent', { issue: 'ADV-79', who: 'hp', kind: 'assigned', line: 'Assigned to you', agent: { id: 'grant-1', name: 'Claude' } }),
    notice('by-person', { issue: 'ADV-81', who: 'hp', kind: 'assigned', line: 'Assigned to you' }),
  ) }),
  name: 'Inbox, a notification caused by an agent names the agent and the person',
  play: async ({ canvasElement }) => {
    const list = await within(canvasElement).findByRole('listbox', { name: 'Notifications' })
    const row = (id: string) => list.querySelector<HTMLElement>(`[data-id=${id}]`)!
    const person = getState().people.find(p => p.id === 'hp')!.name
    await expect(row('by-agent')).toHaveTextContent(`Claude for ${person}: Assigned to you`)
    await expect(row('by-agent').querySelector('.avatar')).toBeNull()
    await expect(row('by-person')).not.toHaveTextContent('Claude')
    await expect(row('by-person').querySelector('.avatar')).toBeVisible()
  },
}
export const InboxProjectFilter: Story = {
  ...page('/inbox', { setup: prepend(notice('archived', { issue: 'ADV-85', archived: true })) }),
  name: 'Inbox, project filters follow the notifications and stay current',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Filter' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Project' }))
    const alert = await screen.findByRole('menuitemcheckbox', { name: 'Tax alert' })
    await expect(screen.queryByRole('menuitemcheckbox', { name: 'Client tax briefing' })).toBeNull()
    await userEvent.click(alert)
    await waitFor(() => expect(canvasElement.querySelectorAll('.in-row')).toHaveLength(1))
    await expect(c.getByRole('group', { name: 'Project filter' })).toHaveTextContent('Tax alert')
    await userEvent.click(c.getByRole('button', { name: 'Filter' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Project' }))
    await expect(await screen.findByRole('menuitemcheckbox', { name: 'Tax alert' })).toHaveAttribute('aria-checked', 'true')
    update(s => ({ projects: s.projects.map(p => p.id === 'q1-launch' ? { ...p, name: 'Updated tax alert' } : p) }))
    await expect(await screen.findByRole('menuitemcheckbox', { name: 'Updated tax alert' })).toHaveAttribute('aria-checked', 'true')
  },
}
export const InboxArchiveRead: Story = {
  ...page('/inbox', { setup: prepend(notice('n-read', { issue: 'ADV-85', read: true }), notice('n-before', { issue: 'ADV-85', read: true, archived: true })) }),
  name: 'Inbox, Archive read can be undone',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const archived = () => getState().inbox.filter(n => n.archived).map(n => n.id)
    const archiveRead = async () => {
      await userEvent.click(await c.findByRole('button', { name: 'Inbox options' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Archive read' }))
      await expect(archived()).toContain('n-read')
    }
    await c.findByRole('button', { name: 'Inbox options' })
    const before = archived()
    await expect(before).toContain('n-before')
    await archiveRead()
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await expect(archived()).toEqual(before)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull())
    await archiveRead()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible())
  },
}
export const InboxIssue: Story = { ...page('/inbox/n1'), name: 'Inbox issue' }
export const InboxIssueChat: Story = {
  ...page('/inbox/n-asked', { setup: prepend(notice('n-asked', { session: 'brief', line: 'Legan needs your input' })) }),
  name: 'Inbox issue with a chat',
}
export const InboxIssueOneEvent: Story = { ...page('/inbox/n3'), name: 'Inbox issue with one event' }
export const InboxLongEvent: Story = {
  ...page('/inbox/n-long', { setup: prepend(notice('n-long', {
    who: 'ln', kind: 'mention', line: 'Lan Nguyễn mentioned you in a reply on the alert thread',
    body: { text: '@Tuấn could you check whether the second paragraph still promises the Jan 15 date, since the briefing moved to Jan 19 and the client list was refreshed this morning?' },
  })) }),
  name: 'Inbox long event',
}

const LONG_THREAD = Array.from({ length: 14 }, (_, i): AppState['activity'][string][number] => ({
  id: 'talk-' + i, kind: 'comment', who: i % 2 ? 'mv' : 'ln', text: `Client group ${i + 1} is checked against the list.`, at: new Date(Date.UTC(2026, 11, 1, 8, i)).toISOString(),
}))
const withMention = () => update(s => ({
  activity: { ...s.activity, 'ADV-1': [...(s.activity['ADV-1'] ?? []), ...LONG_THREAD] },
  inbox: [
    notice('n-comment', { who: 'ln', kind: 'mention', line: 'Lan mentioned you', comment: 'talk-6', body: { text: 'Client group 7 is checked against the list.' } }),
    ...s.inbox.filter(n => n.issue !== 'ADV-1'),
  ],
}))
const commentWith = (doc: Document, text: string) => [...doc.querySelectorAll<HTMLElement>('.iss-activity article')].find(one => one.textContent.includes(text))
const inPane = (el: Element) => {
  const [box, pane] = [el, el.closest('.iss-body')!].map(one => one.getBoundingClientRect()) as [DOMRect, DOMRect]
  return box.top >= pane.top - 1 && box.bottom <= pane.bottom + 1
}
const atMention = async (doc: Document) => {
  const comment = await waitFor(() => {
    const found = commentWith(doc, 'Client group 7 ')
    expect(found, 'the comment is in the issue').toBeTruthy()
    return found!
  }, { timeout: 5000 })
  await waitFor(() => expect(inPane(comment), 'the comment is in sight').toBe(true))
  return comment
}

export const InboxMention: Story = {
  ...page('/inbox/n-comment', { setup: withMention }),
  name: 'Inbox mention opens at its comment',
  play: async ({ canvasElement }) => {
    const doc = canvasElement.ownerDocument
    const comment = await atMention(doc)
    await waitFor(() => expect(doc.activeElement).toBe(comment))
  },
}
export const InboxMentionAt320: Story = {
  ...inFrame('pages--inbox-mention', 320, 'Inbox mention at 320px'),
  name: 'Inbox mention opens at its comment at 320px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--inbox-mention', (found: Document) => !!commentWith(found, 'Client group 7 '))
    const comment = await atMention(doc)
    await waitFor(() => expect(doc.activeElement).toBe(comment))
  },
}
export const InboxMentionEarlier: Story = {
  ...page('/inbox/n-later', { setup: () => {
    withMention()
    prepend(notice('n-later', { who: 'ln', kind: 'mention', line: 'Lan replied', comment: 'talk-1', body: { text: 'Client group 2 is checked against the list.' } }))()
    update(s => ({ inbox: s.inbox.map(n => n.id === 'n-comment' ? { ...n, at: new Date(Date.now() - 3_600_000).toISOString() } : n) }))
  } }),
  name: 'Open comment on an earlier notice closes the notices and leads to its comment',
  play: async ({ canvasElement }) => {
    const doc = canvasElement.ownerDocument
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /1 earlier/ }))
    const notices = await screen.findByRole('dialog', { name: 'Notifications for this issue' })
    await userEvent.click(within(notices).getByRole('link', { name: 'Open comment' }))
    const comment = await atMention(doc)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notifications for this issue' })).toBeNull())
    await waitFor(() => expect(doc.activeElement).toBe(comment))
  },
}
export const InboxMentionStepping: Story = {
  ...page('/inbox', { setup: withMention }),
  name: 'Stepping through the Inbox keeps the focus in the list',
  play: async ({ canvasElement }) => {
    const doc = canvasElement.ownerDocument
    const row = await waitFor(() => {
      const found = rowOf(doc, 'Lan mentioned you')
      expect(found).toBeTruthy()
      return found!
    })
    row.focus()
    await userEvent.keyboard('j')
    const comment = await atMention(doc)
    await expect(doc.activeElement).toBe(rowOf(doc, 'Lan mentioned you'))
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(doc.activeElement).toBe(comment))
    await userEvent.keyboard('j')
    await waitFor(() => expect(doc.activeElement).toBe(rowOf(doc, 'Follow up on invoice')))
  },
}

export const InboxPhone: Story = {
  ...page('/inbox', { setup: prepend(notice('n-phone-chat', { issue: null, session: 'email', line: 'Legan needs your input' })) }),
  name: 'Inbox at phone width',
}

const rowOf = (doc: Document, text: string) => [...doc.querySelectorAll<HTMLElement>('.in-row')].find(row => row.textContent.includes(text))
const shown = (el: Element | null | undefined) => !!el && el.checkVisibility()
const backOf = (doc: Document) => [...doc.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Back to inbox' && shown(b))

const atPhone = (width: number): Story => ({
  ...inFrame('pages--inbox-phone', width, 'Inbox at ' + width + 'px'),
  name: 'Inbox at ' + width + 'px: the list is the page, an item opens full width, Back returns to its row',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--inbox-phone', (found: Document) => !!found.querySelector('.app .panel'))
    const list = await waitFor(() => {
      const found = doc.querySelector('[role=listbox][aria-label=Notifications]')
      expect(shown(found), 'the notification list is on the page').toBe(true)
      return found
    }, { timeout: 3000 })
    await expect(shown(doc.querySelector('.in-row .as-unread'))).toBe(true)
    await expect(shown(doc.querySelector('.in-detail-empty'))).toBe(false)
    for (const [text, page] of [['Follow up on invoice', '.in-issue'], ['Draft the client tax alert', '.as-sess']] as const) {
      const row = rowOf(doc, text)
      await expect(shown(row), text).toBe(true)
      row!.click()
      const back = await waitFor(() => {
        const found = backOf(doc)
        expect(found, text + ' back').toBeTruthy()
        return found
      })
      await expect(shown(doc.querySelector(page)), text + ' page').toBe(true)
      await expect(shown(list), text + ' list hidden').toBe(false)
      await expect(doc.querySelector(page)!.getBoundingClientRect().width).toBeGreaterThan(width * 0.8)
      back!.click()
      await waitFor(() => expect(shown(list)).toBe(true))
      await waitFor(() => expect(doc.activeElement, text + ' focus').toBe(rowOf(doc, text)))
    }
    rowOf(doc, 'Follow up on invoice')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await waitFor(() => expect(backOf(doc)).toBeTruthy())
  },
})

export const InboxNothingYet: Story = { ...page('/inbox', { fresh: true }), name: 'Inbox with nothing yet' }
export const InboxNothingYetAt390: Story = {
  ...inFrame('pages--inbox-nothing-yet', 390, 'Empty inbox at 390px'),
  name: 'Inbox with nothing yet at 390px: the tray and one message',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--inbox-nothing-yet', (found: Document) => !!found.querySelector('.in-none-yet'))
    const trays = [...doc.querySelectorAll('[aria-label="Empty inbox tray"]')].filter(shown)
    await expect(trays).toHaveLength(1)
  },
}
export const InboxAt320 = atPhone(320)
export const InboxAt390 = atPhone(390)

const chatMenu = async (doc: Document) => {
  const options = await waitFor(() => {
    const found = doc.querySelector<HTMLElement>('.as-sess button[aria-label="Chat options"]')
    expect(shown(found), 'the chat is open').toBe(true)
    return found!
  })
  options.click()
  const item = (label: RegExp) => [...doc.querySelectorAll<HTMLElement>('[role=menuitem]')].find(el => label.test(el.textContent.trim()) && shown(el))
  await waitFor(() => expect(item(/^Rename/), 'the menu of the chat is open').toBeTruthy())
  return item
}
const chatAtPhone = (width: number): Story => ({
  ...inFrame('pages--inbox-phone', width, `A chat notification at ${width}px`),
  name: `Inbox at ${width}px: the menu of a chat puts its notification away`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--inbox-phone', (found: Document) => !!rowOf(found, 'Draft the client tax alert'))
    rowOf(doc, 'Draft the client tax alert')!.click()
    const item = await chatMenu(doc)
    await expect(!!item(/^Mark as done/), 'Mark as done').toBe(true)
    await expect(!!item(/^Snooze/), 'Snooze').toBe(true)
    await expect(doc.querySelector('.menu-label')?.textContent, 'what the two act on').toBe('Notification')
    for (const label of [/^Mark as done/, /^Snooze/]) {
      const { left, right } = item(label)!.getBoundingClientRect()
      await expect(left >= 0 && right <= width, `${label} is on the screen`).toBe(true)
    }
  },
})
export const InboxChatToolsAt390 = chatAtPhone(390)
export const InboxChatToolsAt360 = chatAtPhone(360)

export const InboxChatPutAway: Story = {
  ...page('/inbox/n-chat', { setup: () => update({ inbox: [
    notice('n-chat', { issue: null, session: 'email', line: 'Legan finished working on this' }),
    notice('n-next', { line: 'The next one' }),
  ] }) }),
  name: 'Mark as done and Snooze in the menu of a chat act on its notification, as E and H do',
  play: async ({ canvasElement }) => {
    const doc = canvasElement.ownerDocument
    const chat = () => getState().inbox.find(n => n.id === 'n-chat')!
    const opened = (id: string) => waitFor(() => expect(doc.querySelector('.in-row[aria-selected=true]')?.getAttribute('data-id')).toBe(id))
    const undo = async (says: RegExp) => {
      const said = await waitFor(() => {
        const found = [...doc.querySelectorAll<HTMLElement>('.toast')].find(el => says.test(el.textContent))
        expect(found, String(says)).toBeTruthy()
        return found!
      })
      await userEvent.click(within(said).getByRole('button', { name: 'Undo' }))
    }
    const before = JSON.stringify(getState().agentSessions.find(x => x.id === 'email'))
    const item = await chatMenu(doc)
    const sign = (label: RegExp) => item(label)!.querySelector('svg')!.innerHTML
    await expect(sign(/^Mark as done/), 'a sign of its own beside Archive').not.toBe(sign(/^Archive/))
    item(/^Mark as done/)!.click()
    await waitFor(() => expect(chat().archived, 'the notification is put away').toBe(true))
    await opened('n-next')
    await undo(/^Archived/)
    await waitFor(() => expect(chat().archived).toBe(false))
    await opened('n-chat')
    await userEvent.keyboard('h')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tomorrow' }))
    await waitFor(() => expect(chat().snoozed, 'the notification is snoozed').toBeTruthy())
    await opened('n-next')
    await undo(/^Snoozed/)
    await waitFor(() => expect(chat().snoozed).toBeNull())
    const { archivedAt, doneAt, snooze } = getState().agentSessions.find(x => x.id === 'email')!
    const was = JSON.parse(before)
    await expect([archivedAt ?? null, doneAt ?? null, snooze ?? null], 'the chat itself is as it was').toEqual([was.archivedAt ?? null, was.doneAt ?? null, was.snooze ?? null])
  },
}

export const ChatToolsFromWork: Story = {
  ...page('/work/email'),
  name: 'The menu of a chat opened from Work has no Mark as done and no Snooze',
  play: async ({ canvasElement }) => {
    const item = await chatMenu(canvasElement.ownerDocument)
    await expect([item(/^Mark as done/), item(/^Snooze/)]).toEqual([undefined, undefined])
    await expect(canvasElement.ownerDocument.querySelector('.menu-label')).toBeNull()
  },
}

const OUTCOMES: Outcome[] = [
  ['waiting_input', 'om-asked', 'Pick the briefing list', 'Legan needs your input', (run, ask) => ({ runs: [run], activities: [ask, { id: 'om-asked-q', runId: run.id, at: run.endedAt!, type: 'elicitation', body: 'Which list should get the invite?' }] })],
  ['done', 'om-done', 'Draft the bakery newsletter', 'Legan finished working on this', (run, ask) => ({ runs: [run], doneAt: run.endedAt, activities: [ask, { id: 'om-done-r', runId: run.id, at: run.endedAt!, type: 'response', body: 'The draft is ready.' }] })],
  ['failed', 'om-failed', 'Rebuild the pricing table', 'Legan couldn’t finish', (run, ask) => ({ runs: [run], activities: [ask, { id: 'om-failed-e', runId: run.id, at: run.endedAt!, type: 'error', body: 'The pricing table could not be built.' }] })],
  ['lost', 'om-lost', 'Sort the supplier receipts', 'Legan lost contact with “Studio laptop”', (run, ask) => ({ runs: [{ ...run, state: 'lost' }], activities: [ask] })],
  ['stopped', 'om-stopped', 'Check the lease dates', 'You stopped Legan', (run, ask) => ({ runs: [run], activities: [ask, { id: 'om-stopped-r', runId: run.id, at: run.endedAt!, type: 'response', body: 'Stopped.', signal: 'stop' }] })],
]

const outcomeSession = (s: AppState, [, id, title, , change]: Outcome): Session => {
  const email = s.agentSessions.find(x => x.id === 'email')!
  const run: Run = { ...email.runs.at(-1)!, id: id + '-r' }
  const ask: Activity = { id: id + '-ask', runId: run.id, at: run.startedAt, type: 'prompt', body: title }
  return { ...email, id, title, parent: null, project: null, issue: null, doneAt: null, pinned: false, seenAt: '2999-01-01T00:00:00.000Z', ...change(run, ask) }
}

const withOutcomes = () => update(s => ({
  agentSessions: [...s.agentSessions, ...OUTCOMES.map(o => outcomeSession(s, o))],
  inbox: [
    ...OUTCOMES.map(([outcome, id, , line], i) => notice('n-' + id, { issue: null, session: id, outcome, line, read: outcome === 'stopped', at: new Date(Date.now() - i * 60e3).toISOString() })),
    ...s.inbox,
  ],
}))

const markOf = (lead: Element | null) => {
  const shown = lead?.firstElementChild
  const kind = shown ? shown.getAttribute('class')!.replace(' fade-in', '') : 'none'
  return kind === 'wsess-item-kind' ? 'none' : kind
}

export const InboxOutcomeMarks: Story = { ...page('/inbox', { setup: withOutcomes }), name: 'Inbox outcome marks' }

export const InboxOutcomeMarksMatchWork: Story = {
  ...page('/inbox', { setup: withOutcomes }),
  name: 'Inbox, each outcome wears the Work sidebar’s mark',
  play: async ({ canvasElement }) => {
    const list = within(await within(canvasElement).findByRole('listbox', { name: 'Notifications' }))
    const inbox: Record<string, string> = {}
    for (const [outcome, , title, line] of OUTCOMES) {
      const row = (await list.findByText(title)).closest('.in-row')!
      await expect(row).toHaveTextContent(line)
      await expect(row.querySelector('.in-badge:not(.in-mark)'), outcome + ' sparkle').toBeNull()
      const mark = row.querySelector('.in-mark')
      await expect(mark, outcome + ' mark').not.toBeNull()
      await expect(mark).toHaveAttribute('aria-hidden', 'true')
      inbox[outcome] = markOf(mark!.querySelector('.wsess-item-lead'))
      await expect(!!row.querySelector('.as-unread'), outcome + ' unread dot').toBe(outcome !== 'stopped')
    }
    const plain = ['waiting_input', 'done', 'failed', 'stopped'].map(o => inbox[o])
    await expect(new Set(plain).size, JSON.stringify(inbox)).toBe(plain.length)
    await expect(inbox['lost']).toBe(inbox['failed'])
    navigate('/work/email')
    await within(canvasElement).findByRole('navigation', { name: 'Chats' })
    const work = within(canvasElement)
    for (const [outcome, , title] of OUTCOMES) {
      const lead = (await work.findByRole('link', { name: new RegExp('^' + title) })).closest('.wsess-item')!.querySelector('.wsess-item-lead')
      await waitFor(() => expect(markOf(lead), outcome).toBe(inbox[outcome]))
    }
  },
}

const exposed = (el: Element) => el.checkVisibility({ visibilityProperty: true }) && !el.closest('[aria-hidden=true], [inert]')
const mainsOf = (doc: Document) => [...doc.querySelectorAll('main, [role=main]')].filter(exposed)
const oneMain = async (doc: Document, when: string) => {
  const mains = mainsOf(doc)
  await expect(mains.length, 'exposed main landmarks ' + when).toBe(1)
  return mains[0]!
}

const landmarksAt = (width: number): Story => ({
  ...inFrame('pages--inbox-phone', width, 'Inbox landmarks at ' + width + 'px'),
  name: 'Inbox at ' + width + 'px: the list is the main landmark, and so is the item it opens',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--inbox-phone', (found: Document) => shown(found.querySelector('[role=listbox][aria-label=Notifications]')))
    const list = doc.querySelector('[role=listbox][aria-label=Notifications]')
    await expect((await oneMain(doc, 'on the list')).contains(list), 'main holds the Notifications list').toBe(true)
    for (const [text, page] of [['Follow up on invoice', '.in-issue'], ['Draft the client tax alert', '.as-sess']] as const) {
      rowOf(doc, text)!.click()
      const back = await waitFor(() => {
        const found = backOf(doc)
        expect(found, text + ' back').toBeTruthy()
        return found
      })
      const item = await oneMain(doc, 'on ' + text)
      await expect(item.contains(back!) && !!(item.closest(page) || item.querySelector(page)), 'main holds ' + text).toBe(true)
      await expect(item.contains(list), 'the list is out of main on ' + text).toBe(false)
      back!.click()
      await waitFor(() => expect(shown(list)).toBe(true))
      await expect((await oneMain(doc, 'back from ' + text)).contains(list), 'main holds the list again after ' + text).toBe(true)
    }
  },
})

export const InboxLandmarksAt320 = landmarksAt(320)
export const InboxLandmarksAt390 = landmarksAt(390)
export const InboxLandmarksAt900 = landmarksAt(900)
export const InboxLandmarksAt1000 = landmarksAt(1000)

export const InboxLandmarksWide: Story = {
  ...page('/inbox'),
  name: 'Inbox at full width: the list is a complementary sidebar beside main',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const list = await c.findByRole('listbox', { name: 'Notifications' })
    const side = c.getByRole('complementary', { name: 'Inbox' })
    await expect(side.contains(list)).toBe(true)
    const main = await oneMain(document, 'at full width')
    await expect(main.contains(list)).toBe(false)
    await expect(main.getBoundingClientRect().left).toBeGreaterThanOrEqual(side.getBoundingClientRect().right - 1)
  },
}
