import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, NotNow, RunState, SessionActivity, WaitingAnswer, WaitingItem, WaitingText } from '../../../../shared/index.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { replyDraftKey, scriptRuns } from './replies.ts'

const meta = { title: 'Pages/Work, messages that Legan reads while it works', id: 'pages-messages-now', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Message = Partial<WaitingItem> & { text: string }
type Options = { refused?: boolean; stays?: boolean; read?: boolean; draft?: string; tooLate?: boolean; takes?: boolean; end?: string }
type Sent = { requestId: string; message: string; waits?: true; now?: true }

const ID = 'ses-trip'
const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 9, minute)).toISOString()
const TRAIN = 'Choose hotels near the station.'
const PRICE = 'Add the price of breakfast to the table.'
const HANDED: Message = { text: TRAIN, state: 'handed', run: 'run-1' }
const WHY: [NotNow, string][] = [
  ['file', 'This has a file, so it starts after this work.'],
  ['quote', 'This has a quote, so it starts after this work.'],
  ['document', 'This has a document, so it starts after this work.'],
  ['other_ai', 'This is for another AI, so it starts after this work.'],
  ['costs', 'The AI for this work costs money per use now. This starts after this work only if the AI costs nothing then.'],
  ['stopping', 'This work is about to end. This starts after it.'],
  ['full', 'Legan has many messages to read first. This starts after this work.'],
]

const readNow: SessionActivity = { id: 'read', requestId: 'req-0', runId: 'run-1', at: at(4), type: 'prompt', body: TRAIN, inside: true }

let asked: [what: string, id: string][] = []
let sent: Sent[] = []
let seen: WaitingItem | undefined
let removals = 0

const change = (next: (chat: AgentSession) => Partial<AgentSession>) => update(s => ({ agentSessions: s.agentSessions.map(one => (one.id === ID ? { ...one, ...next(one) } : one)) }))
const isRead = () => change(({ activities }) => ({ line: [], activities: [...activities, readNow] }))

function open(messages: readonly Message[] = [], state: RunState = 'running', { refused = false, stays = false, read = false, draft = '', tooLate = false, takes = true, end = '' }: Options = {}) {
  const line = messages.map(({ text: _text, ...more }, i): WaitingItem => ({ id: `wait-${i}`, requestId: `req-${i}`, at: at(3 + i), state: 'waiting', ...more }))
  const textOf = (id: string): WaitingText => {
    const i = line.findIndex(one => one.id === id)
    return { id, requestId: line[i]!.requestId, state: line[i]!.state, text: messages[i]!.text, sent: {} }
  }
  const step = (id: string, minute: number, label: string, isActive = false): SessionActivity => ({ id, runId: 'run-1', at: at(minute), type: 'action', action: { tool: 'Read', label, detail: '', state: isActive ? 'active' : 'done' } })
  return page('/work', {
    beforeEach: () => {
      asked = []
      sent = []
      seen = undefined
      removals = 0
      const start = async (input: Sent) => {
        sent.push(input)
        const waiting: WaitingAnswer = { id: `wait-${input.requestId}`, requestId: input.requestId, state: input.now ? 'handed' : 'waiting', ...(input.now && { run: 'run-1' }) }
        change(chat => ({ line: [...chat.line ?? [], { ...waiting, state: input.now ? 'handed' : 'waiting', at: at(10) }] }))
        return { waiting }
      }
      const answer = (what: string, state: WaitingAnswer['state']) => async (id: string, shown: WaitingItem): Promise<WaitingAnswer> => {
        seen = shown
        asked.push([what, id])
        change(chat => ({ line: (chat.line ?? []).map(one => (one.id === id ? { id, requestId: one.requestId, at: one.at, state: state as WaitingItem['state'], ...(state === 'handed' && { run: 'run-1' }) } : one)) }))
        return { ...textOf(id), state }
      }
      const remove = async (id: string): Promise<WaitingText> => {
        asked.push(['remove', id])
        if (refused) throw new ApiError({ code: 'already_given', status: 409, message: '' })
        const isHanded = line.find(one => one.id === id)?.state === 'handed'
        if (isHanded && removals++ === 0) {
          change(chat => ({ line: (chat.line ?? []).map(one => (one.id === id ? { ...one, leaving: true as const } : one)) }))
          return { ...textOf(id), leaving: true, text: '' }
        }
        change(chat => ({ line: (chat.line ?? []).filter(one => one.id !== id) }))
        return { ...textOf(id), state: tooLate ? 'read' : 'removed' }
      }
      const waiting = { read: async (id: string) => ({ ...textOf(id), ...(removals < 0 && { state: 'removed' as const }) }), send: answer('send', 'waiting'), now: answer('now', 'handed'), remove }
      scriptRuns({ start, stop: start, answer: start, rerun: start, waiting } as unknown as Parameters<typeof scriptRuns>[0])
      return () => scriptRuns(null)
    },
    setup: () => {
      update(s => ({
        linesUp: true, waitingTexts: {}, takenBack: [], composerDrafts: draft ? { [replyDraftKey(ID)]: draft } : {},
        agentRuns: [...(s.agentRuns ?? []), { id: 'run-1', session: ID, state, agent: 'claude', model: 'sonnet', requestedModel: null, machine: null, requestedMachine: null, queuedReason: null, queuedCause: null, stopRequested: false, interrupted: false, ...(takes && { takesMessages: true }), ...(stays && { messagesStay: true }) } as unknown as NonNullable<typeof s.agentRuns>[number]],
        agentSessions: [{
          id: ID, title: 'Plan the business trip to Đà Nẵng', issue: null, document: null, project: null, creator: s.session.me, createdAt: at(0), seenAt: at(50), agent: 'claude', sessionId: ID, plan: null, folder: 'work-trip', line,
          runs: [{ id: 'run-1', state, startedAt: at(0), claimedAt: at(0), ...(state !== 'running' && { endedAt: at(9) }), ...(state === 'lost' && { lostAt: at(9) }), agent: 'claude', model: 'sonnet' }],
          activities: [
            { id: 'ask', runId: 'run-1', at: at(0), type: 'prompt', body: 'Plan the trip and compare the three hotel offers.' },
            step('offers', 1, 'Read offers.pdf'), step('dates', 2, 'Read dates.xlsx'),
            ...(read ? [readNow, step('map', 5, 'Read map.pdf', state === 'running')] : []),
            ...(end ? [{ id: 'end', runId: 'run-1', at: at(9), type: 'response' as const, body: end }] : []),
          ],
        }],
      }))
      return '/work/' + ID
    },
  })
}

const list = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('list', { name: 'Messages that wait' }))
const box = (canvasElement: HTMLElement) => within(canvasElement).findByRole('textbox', { name: 'Reply' })
const named = (c: Awaited<ReturnType<typeof list>>, name: string) => c.findByRole('button', { name })

export const Waits: Story = {
  ...open([HANDED, { text: PRICE, revision: '41' }]),
  name: 'A message that went in waits for the next step, and another can still be sent now',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(await c.findByText('Waits for Legan’s next step.')).toBeVisible()
    await named(c, `Edit: ${TRAIN}`)
    await named(c, `Remove: ${TRAIN}`)
    const now = await named(c, `Send now: ${PRICE}`)
    now.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(asked).toEqual([['now', 'wait-1']]))
    await expect(seen).toMatchObject({ state: 'waiting', revision: '41' })
    await expect(await c.findAllByText('Waits for Legan’s next step.')).toHaveLength(2)
    await expect(c.queryByRole('button', { name: /^Send/ })).toBeNull()
    await waitFor(async () => expect(await box(canvasElement)).toHaveFocus())
  },
}

export const Still: Story = {
  ...open([HANDED, { text: PRICE }], 'running', { stays: true, draft: 'And leave out the airport hotel.' }), name: 'Messages during the work, still',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await c.findByText(TRAIN)
    await named(c, `Edit: ${PRICE}`)
    await named(c, `Remove: ${PRICE}`)
    await expect(c.queryByRole('button', { name: `Edit: ${TRAIN}` })).toBeNull()
    await expect(c.queryByRole('button', { name: `Remove: ${TRAIN}` })).toBeNull()
  },
}

export const Dark: Story = { ...open([HANDED, { text: PRICE }], 'running', { draft: 'And leave out the airport hotel.' }), name: 'Messages during the work, dark', globals: { theme: 'dark' } }

export const StopKeepsItsPlace: Story = {
  ...open(),
  name: 'Stop keeps its place while text comes and goes, and Enter sends the message now',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const stop = await c.findByRole('button', { name: 'Stop responding' })
    const field = await box(canvasElement)
    const places = () => [stop.getBoundingClientRect(), field.getBoundingClientRect()].map(({ x, y, width }) => [x, y, width])
    const before = places()
    await expect(c.queryByRole('button', { name: 'Send now' })).toBeNull()
    await userEvent.type(field, 'By train')
    await expect(c.getByRole('button', { name: 'Send now' })).toBeEnabled()
    await expect(c.getByRole('button', { name: 'Stop responding' })).toBe(stop)
    await expect(places()).toEqual(before)
    await userEvent.type(field, '{Enter}')
    await waitFor(() => expect(sent.map(({ message, waits, now }) => [message, waits, now])).toEqual([['By train', true, true]]))
    await expect(await (await list(canvasElement)).findByText('Waits for Legan’s next step.')).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Send now' })).toBeNull()
    await expect(field).toHaveFocus()
  },
}

export const SendsAfterThis: Story = {
  ...open(),
  name: 'The menu beside Send lets a message start after this work, also by keyboard',
  play: async ({ canvasElement }) => {
    await userEvent.type(await box(canvasElement), 'By train')
    within(canvasElement).getByRole('button', { name: 'When to send' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Send after this' })).toBeVisible())
    await expect(screen.getByRole('menuitem', { name: 'Send now' })).toBeVisible()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await waitFor(() => expect(sent.map(({ message, waits, now }) => [message, waits, now])).toEqual([['By train', true, undefined]]))
    await named(await list(canvasElement), 'Send now: By train')
  },
}

export const TakesNone: Story = {
  ...open([{ text: PRICE, notNow: 'agent' }], 'running', { takes: false }),
  name: 'Work that takes no messages keeps the box and the line as they were',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(await c.findByText('Waits until Legan is done.')).toBeVisible()
    await expect(c.queryByRole('button', { name: /^Send/ })).toBeNull()
    await userEvent.type(await box(canvasElement), 'By train')
    await expect(within(canvasElement).getByRole('button', { name: 'Send' })).toBeVisible()
    await expect(within(canvasElement).queryByRole('button', { name: 'When to send' })).toBeNull()
    await expect(within(canvasElement).queryByRole('button', { name: 'Stop responding' })).toBeNull()
  },
}

export const WhyNotNow: Story = {
  ...open(WHY.map(([notNow], i) => ({ text: `Message ${i + 1}`, notNow }))),
  name: 'A message that can’t go in says why it starts after this work',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    for (const [, text] of WHY) await expect(await c.findByText(text)).toBeVisible()
    await expect(c.getAllByRole('button', { name: /^Send/ }).map(one => one.getAttribute('aria-label'))).toEqual(['Send now: Message 7'])
  },
}

export const TakenBack: Story = {
  ...open([HANDED]),
  name: 'Remove takes a message back first, and says so only once it is gone',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement);
    (await named(c, `Remove: ${TRAIN}`)).focus()
    await userEvent.keyboard('{Enter}')
    await expect(await c.findByText('Taking it back…')).toBeVisible()
    await expect(c.queryByRole('button')).toBeNull()
    await waitFor(async () => expect(await box(canvasElement)).toHaveFocus())
    await expect(screen.queryByText('Message removed')).toBeNull()
    change(() => ({ line: [] }))
    await waitFor(() => expect(screen.getByText('Message removed')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await waitFor(async () => expect(await box(canvasElement)).toHaveValue(TRAIN))
  },
}

export const Refused: Story = {
  ...open([HANDED], 'running', { refused: true }),
  name: 'The agent has the message when an older page asks to take it back',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await userEvent.click(await named(c, `Remove: ${TRAIN}`))
    await waitFor(() => expect(screen.getByText('Legan’s agent already has this message, so it can’t be taken back.')).toBeVisible())
    await expect(c.getByText(TRAIN)).toBeVisible()
  },
}

export const ReadTooSoon: Story = {
  ...open([HANDED], 'running', { tooLate: true }),
  name: 'A message that was read before it could be taken back stays in the chat',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await userEvent.click(await named(c, `Edit: ${TRAIN}`))
    await expect(await c.findByText('Taking it back…')).toBeVisible()
    isRead()
    await waitFor(() => expect(screen.getByText('Legan has already read this message.')).toBeVisible())
    await expect(within(canvasElement).getAllByText(TRAIN)).toHaveLength(1)
    await expect(await box(canvasElement)).toHaveValue('')
    await expect(await box(canvasElement)).toHaveFocus()
  },
}

export const Lost: Story = {
  ...open([HANDED], 'lost'),
  name: 'When the computer lost contact, nobody knows yet if the message was read',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(await c.findByText('Not known yet if Legan read this, because its computer lost contact.')).toBeVisible()
    await expect(c.getAllByRole('button').map(one => one.textContent)).toEqual(['Remove'])
  },
}

const MAYBE = 'Not known yet if Legan read this, because its computer lost contact. If not, it is taken back.'
const TOO_LATE = 'You took this back, but Legan may have read it first.'
const IS_BACK = 'Your message was taken back. It is in the reply box now.'
const isLost = () => change(({ runs }) => ({ runs: runs.map(run => ({ ...run, state: 'lost', lostAt: at(9) })) }))

const heardIn = (canvasElement: HTMLElement) => {
  const status = canvasElement.querySelector<HTMLElement>('.ses-thread > [role="status"]')!
  const said: string[] = []
  const listen = new MutationObserver(() => said.push(status.textContent))
  listen.observe(status, { childList: true, subtree: true, characterData: true })
  return { status, times: (words: string) => { listen.disconnect(); return said.join('\n').split(words).length - 1 } }
}

export const LostWhileTakenBack: Story = {
  ...open([HANDED]),
  name: 'When the computer is lost before a message came back, the chat says so once, and the text comes into the reply box when it is taken back',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement);
    (await named(c, `Edit: ${TRAIN}`)).focus()
    await userEvent.keyboard('{Enter}')
    await expect(await c.findByText('Taking it back…')).toBeVisible()
    await waitFor(async () => expect(await box(canvasElement)).toHaveFocus())
    const { status, times } = heardIn(canvasElement)
    isLost()
    await expect(await c.findByText(MAYBE)).toBeVisible()
    await expect(c.queryByRole('button')).toBeNull()
    await waitFor(() => expect(status).toHaveTextContent(MAYBE))
    await new Promise(resolve => setTimeout(resolve, 4000))
    await expect(c.getByText(MAYBE)).toBeVisible()
    await expect(await box(canvasElement)).toHaveValue('')
    await expect(await box(canvasElement)).toHaveFocus()
    await expect(times(MAYBE)).toBe(1)
    removals = -1
    change(() => ({ line: [] }))
    await waitFor(async () => expect(await box(canvasElement)).toHaveValue(TRAIN))
    await waitFor(() => expect(screen.getByText(IS_BACK)).toBeVisible())
    await expect(within(canvasElement).queryByText(MAYBE, { selector: 'li *' })).toBeNull()
  },
}

export const EditEndsUnclear: Story = {
  ...open([HANDED]),
  name: 'When nobody can say if a message was read, Edit says so, adds nothing to the reply box and offers only Remove',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await userEvent.click(await named(c, `Edit: ${TRAIN}`))
    await expect(await c.findByText('Taking it back…')).toBeVisible()
    change(chat => ({ line: (chat.line ?? []).map(item => ({ ...item, state: 'unclear' as const })) }))
    await expect(await c.findByText(TOO_LATE)).toBeVisible()
    await expect(c.getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual([`Remove: ${TRAIN}`])
    await expect(await box(canvasElement)).toHaveValue('')
    await expect(await box(canvasElement)).toHaveFocus()
    await userEvent.click(await named(c, `Remove: ${TRAIN}`))
    await waitFor(() => expect(within(canvasElement).queryByRole('list', { name: 'Messages that wait' })).toBeNull())
  },
}

export const RemovedAfterEdit: Story = {
  ...open([HANDED]),
  name: 'When Edit gives up and the person then chooses Remove, the text does not come back',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await userEvent.click(await named(c, `Edit: ${TRAIN}`))
    await expect(await c.findByText('Taking it back…')).toBeVisible()
    change(({ line = [], runs }) => ({ line: line.map(({ leaving: _leaving, ...item }) => item), runs: runs.map(run => ({ ...run, state: 'done', endedAt: at(9) })) }))
    await userEvent.click(await c.findByRole('button', { name: `Remove: ${TRAIN}` }, { timeout: 8000 }))
    await waitFor(() => expect(within(canvasElement).queryByRole('list', { name: 'Messages that wait' })).toBeNull())
    await waitFor(() => expect(screen.getByText('Message removed')).toBeVisible())
    await expect(await box(canvasElement)).toHaveValue('')
  },
}

export const LostAfterAReload: Story = {
  ...open([{ ...HANDED, leaving: true }], 'lost'),
  name: 'After a reload a message that is being taken back from a lost computer says the same',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(await c.findByText(MAYBE)).toBeVisible()
    await expect(c.queryByRole('button')).toBeNull()
    change(chat => ({ line: (chat.line ?? []).map(item => ({ ...item, state: 'unclear' as const })) }))
    await expect(await c.findByText(TOO_LATE)).toBeVisible()
    await named(c, `Remove: ${TRAIN}`)
    await expect(c.queryByRole('button', { name: /^Send/ })).toBeNull()
  },
}

export const Unclear: Story = {
  ...open([{ text: TRAIN, state: 'unclear' }], 'done', { end: 'The plan is ready.' }),
  name: 'A message that may have been read is sent again only when the person says so',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(await c.findByText('Legan may have read this. It is sent again only if you choose to.')).toBeVisible()
    await named(c, `Remove: ${TRAIN}`)
    await expect(asked).toEqual([])
    await userEvent.click(await named(c, `Send again: ${TRAIN}`))
    await waitFor(() => expect(asked).toEqual([['send', 'wait-0']]))
  },
}

const inOrder = async (...parts: HTMLElement[]) => {
  for (const [i, part] of parts.slice(1).entries()) await expect(parts[i]!.compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
}

export const Read: Story = {
  ...open([], 'running', { read: true }),
  name: 'A message that was read stands between the steps',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const status = canvasElement.querySelector<HTMLElement>('.ses-status')!
    await inOrder(await c.findByRole('button', { name: 'Read 2 files' }), c.getByText(TRAIN), c.getByText('Read'), status)
    await expect(status).toHaveTextContent('Read map.pdf')
  },
}

export const ReadAndDone: Story = {
  ...open([], 'done', { read: true, end: 'The plan is ready. All three hotels are near the station.' }),
  name: 'When the work is done, the read message stays in sight between the folded steps',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const folds = await c.findAllByRole('button', { name: /^Worked for/ })
    await expect(folds.map(one => one.textContent)).toEqual(['Worked for 4 minutes', 'Worked for 5 minutes'])
    await inOrder(folds[0]!, c.getByText(TRAIN), folds[1]!, canvasElement.querySelector<HTMLElement>('.ses-response')!)
  },
}

export const Aloud: Story = {
  ...open([HANDED]),
  name: 'The chat says once that a message was read',
  play: async ({ canvasElement }) => {
    await (await list(canvasElement)).findByText(TRAIN)
    const { status, times } = heardIn(canvasElement)
    isRead()
    await waitFor(() => expect(status).toHaveTextContent('Legan read your message.'))
    change(({ activities }) => ({ activities: [...activities, { id: 'map', runId: 'run-1', at: at(6), type: 'action', action: { tool: 'Read', label: 'Read map.pdf', detail: '', state: 'done' } }] }))
    await expect(await within(canvasElement).findByText('Read map.pdf')).toBeVisible()
    await expect(times('Legan read your message.')).toBe(1)
  },
}

export const OnAPhone: Story = {
  ...inFrame('pages-messages-now--dark', 320, 'Messages during the work on a phone'),
  name: 'On a phone Send, its menu and Stop fit beside each other',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-messages-now--dark', found => found.querySelector('.ses-waits button'))
    for (const part of doc.querySelectorAll<HTMLElement>('.ses-waits .ses-prompt-note > *, .as-reply-foot > *')) await expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
    const buttons = ['When to send', 'Send now', 'Stop responding'].map(name => doc.querySelector<HTMLElement>(`.as-reply-foot [aria-label="${name}"]`)!.getBoundingClientRect())
    for (const [i, one] of buttons.slice(1).entries()) await expect(one.left).toBeGreaterThanOrEqual(buttons[i]!.right)
    const middles = buttons.map(({ top, height }) => Math.round(top + height / 2))
    await expect(new Set(middles).size).toBe(1)
    const field = doc.querySelector<HTMLElement>('.as-reply textarea')!.getBoundingClientRect()
    await expect(field.bottom).toBeLessThanOrEqual(buttons[0]!.top + 1)
  },
}
