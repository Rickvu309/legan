import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, Computer, RunState, WaitingAnswer, WaitingItem, WaitingText } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { scriptWillRun } from './workTarget.ts'
import { scriptRuns } from './replies.ts'

const meta = { title: 'Pages/Work, messages that wait in line', id: 'pages-waiting-line', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Message = Partial<WaitingItem> & { text: string; files?: string[]; model?: string }
type Options = { choices?: boolean; checks?: () => Promise<unknown>; goesTo?: string; end?: string; others?: boolean; holds?: boolean; edited?: boolean; remove?: 'started' | 'fails'; unread?: boolean; before?: string; answer?: Partial<WaitingItem> }

const ID = 'ses-trip'
const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 9, minute)).toISOString()
const TRAIN = 'Ưu tiên khách sạn gần ga, và đừng chọn chuyến bay trước bảy giờ sáng.'
const PRICE = 'Add the price of breakfast to the table.'
const LINE: Message[] = [{ text: TRAIN }, { text: PRICE, files: ['offers.xlsx'] }]

const EDITED = 'You already changed this message in another window. This text wasn’t sent.'

const itemOf = ({ text: _text, files: _files, model: _model, ...more }: Message, i: number): WaitingItem => ({ id: `wait-${i}`, requestId: `req-${i}`, at: at(3 + i), state: 'waiting', ...more })

let asked: [what: string, id: string][] = []
const DESK: Computer = { id: 'mach_desk', name: 'Desktop', os: 'Ubuntu 24.04', status: 'online', lastSeenAt: at(12), runnerVersion: '0.3.0', updateAvailable: false, agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }] }
const OPUS = { agent: 'claude', machine: DESK.id, source: 'claude/mark/studio', model: 'opus' } as const
let seen: WaitingItem | undefined
let reads = 0
let sent: { message: string; insteadOf?: string[]; waits?: boolean }[] = []

const change = (line: (before: WaitingItem[]) => WaitingItem[], runs?: (before: AgentSession['runs']) => AgentSession['runs']) =>
  update(s => ({ agentSessions: s.agentSessions.map(one => (one.id === ID ? { ...one, line: line(one.line ?? []), ...(runs && { runs: runs(one.runs) }) } : one)) }))

function open(state: RunState, messages: readonly Message[] = LINE, { choices, checks, goesTo, end, others = false, holds = false, edited = false, remove, unread = false, before: first, answer }: Options = {}) {
  const line = messages.map(itemOf)
  const textOf = (id: string): WaitingText => {
    const i = line.findIndex(one => one.id === id)
    return { id, requestId: line[i]!.requestId, state: line[i]!.state, text: messages[i]!.text, sent: { ...(choices && { pick: { ...OPUS, model: messages[i]!.model ?? OPUS.model }, agent: OPUS.agent, model: messages[i]!.model ?? OPUS.model, machineId: DESK.id }), files: (messages[i]!.files ?? []).map(name => ({ fileId: `file-${name}`, name, size: 2048 })) } }
  }
  return page('/work', {
    beforeEach: () => {
      asked = []
      sent = []
      reads = 0
      seen = undefined
      if (choices) scriptWillRun(async ({ pick }) => {
        if (pick) await checks?.()
        const changed = pick?.model === 'haiku' || !!goesTo
        return { chosen: pick ? { ...OPUS, model: pick.model ?? null, source: changed ? 'claude/mark/office' : OPUS.source, label: changed ? 'Office' : 'Studio', account: null, reason: 'picked', because: 'picked' } : null, waiting: null, refused: null }
      })
      const start = async (input: { requestId: string; message: string; insteadOf?: string[]; waits?: boolean }) => {
        sent.push(input)
        if (holds) await new Promise(() => {})
        if (edited && input.insteadOf) throw Object.assign(new Error(EDITED), { status: 409, code: 'edited_elsewhere' })
        const waiting: WaitingAnswer = { id: `wait-${input.requestId}`, requestId: input.requestId, state: 'waiting' }
        change(before => [...before, { ...waiting, state: 'waiting', at: at(10) }])
        return { waiting }
      }
      const waiting = {
        read: async (id: string) => {
          if (unread) throw new Error('offline')
          return { ...textOf(id), ...(first && reads++ === 0 && { text: first }) }
        },
        send: async (id: string, shown: WaitingItem): Promise<WaitingAnswer> => {
          seen = shown
          asked.push(['send', id])
          if (answer) {
            change(before => before.map(one => (one.id === id ? { ...one, ...answer } : one)))
            return { ...textOf(id), ...answer }
          }
          change(before => before.map(one => (one.id === id ? { id, requestId: one.requestId, at: one.at, state: 'waiting' } : one)))
          return { ...textOf(id), state: 'waiting' }
        },
        remove: async (id: string): Promise<WaitingText> => {
          asked.push(['remove', id])
          if (remove === 'fails') throw new Error('offline')
          if (remove === 'started') return { ...textOf(id), state: 'started', run: 'run-2' }
          change(before => before.filter(one => one.id !== id))
          return { ...textOf(id), state: 'removed' }
        },
      }
      scriptRuns({ start, stop: start, answer: start, rerun: start, waiting } as unknown as Parameters<typeof scriptRuns>[0])
      return () => { scriptRuns(null); if (choices) scriptWillRun(null) }
    },
    setup: () => {
      update(s => ({
        ...(choices && { computers: [DESK], agentAccounts: ['studio', 'office'].map(id => ({ id, machine: DESK.id, agent: 'claude' as const, method: 'claude.ai', plan: 'max', label: id, source: `claude/mark/${id}`, state: 'ready' as const, connectedAt: at(0), checkedAt: at(0), expiresAt: null })) }),
        linesUp: true, waitingTexts: {}, takenBack: [], composerDrafts: {}, ...(others && { workspace: { ...s.workspace, isShared: true } }),
        agentSessions: [{
          id: ID, title: 'Lên kế hoạch cho chuyến công tác tại Đà Nẵng', issue: null, document: null, project: null, creator: s.session.me, createdAt: at(0), seenAt: at(50), agent: 'claude', sessionId: ID, plan: null, folder: 'work-trip', line,
          runs: [{ id: 'run-1', state, startedAt: at(0), claimedAt: at(0), ...(state !== 'running' && { endedAt: at(9) }), agent: 'claude', model: 'sonnet' }],
          activities: [
            { id: 'ask', runId: 'run-1', at: at(0), type: 'prompt', body: 'Plan the trip and compare the three hotel offers.' },
            { id: 'step', runId: 'run-1', at: at(1), type: 'action', action: { tool: 'Read', label: 'Read offers.pdf', detail: '', state: 'done' } },
            ...(end ? [{ id: 'end', runId: 'run-1', at: at(9), type: state === 'waiting_input' ? 'elicitation' as const : 'response' as const, body: end, ...(state === 'stopped' && { signal: 'stop' as const }) }] : []),
          ],
        }],
      }))
      return '/work/' + ID
    },
  })
}

const list = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('list', { name: 'Messages that wait' }))
const box = (canvasElement: HTMLElement) => within(canvasElement).findByRole('textbox', { name: 'Reply' })
const button = (c: Awaited<ReturnType<typeof list>>, what: string, about: string) => c.findByRole('button', { name: `${what}: ${about}` })

export const Waits: Story = {
  ...open('running'),
  name: 'Messages written while Legan works wait below the work',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(await c.findByText(TRAIN)).toBeVisible()
    await expect(await c.findByText(PRICE)).toBeVisible()
    await expect(c.getAllByText('Waits until Legan is done.')).toHaveLength(2)
    await expect(c.queryByRole('button', { name: /^Send/ })).toBeNull()
  },
}

export const Still: Story = { ...open('running'), name: 'Messages that wait, still' }

export const Dark: Story = { ...open('running'), name: 'Messages that wait, dark', globals: { theme: 'dark' } }

export const AtOnce: Story = {
  ...open('running', [], { holds: true }),
  name: 'A message stands in the chat at once, also before the server answers',
  play: async ({ canvasElement }) => {
    await userEvent.type(await box(canvasElement), 'By train{Enter}')
    const c = await list(canvasElement)
    await expect(c.getByText('By train')).toBeVisible()
    await expect(c.getByText('Sending…')).toBeVisible()
    await expect(await box(canvasElement)).toHaveValue('')
    await userEvent.type(await box(canvasElement), 'And by bus{Enter}')
    await expect(await c.findByText('And by bus')).toBeVisible()
    await waitFor(() => expect(sent.map(({ message, waits }) => [message, waits])).toEqual([['By train', true]]))
  },
}

export const Sends: Story = {
  ...open('running', []),
  name: 'A message goes into the line and stays there once',
  play: async ({ canvasElement }) => {
    await userEvent.type(await box(canvasElement), 'By train{Enter}')
    const c = await list(canvasElement)
    await expect(await c.findByText('Waits until Legan is done.')).toBeVisible()
    await expect(c.getAllByText('By train')).toHaveLength(1)
    await expect(await box(canvasElement)).toHaveFocus()
  },
}

export const Edits: Story = {
  ...open('running', LINE, { choices: true }),
  name: 'Edit puts a message back into the box, and sending it names what it replaces',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await userEvent.click(await button(c, 'Edit', PRICE))
    await waitFor(async () => expect(await box(canvasElement)).toHaveValue(PRICE))
    await expect(await box(canvasElement)).toHaveFocus()
    await expect(within(canvasElement).getByText('offers.xlsx')).toBeVisible()
    await expect(c.queryByText(PRICE)).toBeNull()
    const view = within(canvasElement)
    await expect(await view.findByText('Uses Studio on Desktop')).toBeVisible()
    await userEvent.click(await view.findByRole('button', { name: 'Model: Opus' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Haiku' }))
    await expect(await view.findByText('Uses Office on Desktop')).toBeVisible()
    await userEvent.type(await box(canvasElement), ' In euros.{Enter}')
    await waitFor(() => expect(sent.map(({ message, insteadOf }) => [message, insteadOf])).toEqual([[`${PRICE} In euros.`, ['req-1']]]))
    await expect(sent[0]).toMatchObject({ pick: { model: 'haiku', source: 'claude/mark/office', machine: DESK.id }, model: 'haiku', machineId: DESK.id })
    await expect(await view.findByRole('button', { name: 'Model: Sonnet' })).toBeVisible()
    await expect(view.queryByText('Uses Office on Desktop')).toBeNull()
  },
}

export const EditKeepsDraft: Story = {
  ...open('running', [{ text: PRICE }], { remove: 'fails' }),
  name: 'Edit saves the draft before taking the message back',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await userEvent.click(await button(c, 'Edit', PRICE))
    await waitFor(() => expect(screen.getByText('Your draft is saved. Check the chat to see if the message still waits.')).toBeVisible())
    await expect(await box(canvasElement)).toHaveValue(PRICE)
    await expect(c.getByText(PRICE)).toBeVisible()
  },
}

export const EditedElsewhere: Story = {
  ...open('running', [{ text: PRICE }], { edited: true }),
  name: 'An edit that another window made first stays in the box, and Send sends it as a new message',
  play: async ({ canvasElement }) => {
    await userEvent.click(await button(await list(canvasElement), 'Edit', PRICE))
    await waitFor(async () => expect(await box(canvasElement)).toHaveValue(PRICE))
    await userEvent.type(await box(canvasElement), '{Enter}')
    await waitFor(() => expect(screen.getByText(EDITED)).toBeVisible())
    await expect(await box(canvasElement)).toHaveValue(PRICE)
    await userEvent.type(await box(canvasElement), '{Enter}')
    await waitFor(() => expect(sent.map(({ insteadOf }) => insteadOf)).toEqual([['req-0'], undefined]))
    await expect(await (await list(canvasElement)).findByText(PRICE)).toBeVisible()
  },
}

export const SentAfterStop: Story = {
  ...open('stopping', [{ text: TRAIN, state: 'paused', reason: 'stopped' }, { text: PRICE }]),
  name: 'What is sent after Stop starts by itself, and what waited before stays for the person',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(await button(c, 'Send', TRAIN)).toBeVisible()
    await expect(c.getByText('Waits, because you stopped Legan.')).toBeVisible()
    await expect(c.getByText('Waits until Legan is done.')).toBeVisible()
    await expect(c.getAllByRole('button', { name: /^Send:/ })).toHaveLength(1)
  },
}

export const RemovesByKeyboard: Story = {
  ...open('running', [{ text: TRAIN }], { choices: true }),
  name: 'Remove by keyboard takes a message away at once, and Edit in the notice brings its words back',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement);
    (await button(c, 'Remove', TRAIN)).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(within(canvasElement).queryByRole('list', { name: 'Messages that wait' })).toBeNull())
    await waitFor(async () => expect(await box(canvasElement)).toHaveFocus())
    await waitFor(() => expect(screen.getByText('Message removed')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await waitFor(async () => expect(await box(canvasElement)).toHaveValue(TRAIN))
    await expect(await within(canvasElement).findByText('Uses Studio on Desktop')).toBeVisible()
    await expect(await within(canvasElement).findByRole('button', { name: 'Model: Opus' })).toBeVisible()
  },
}

export const RemovedTooLate: Story = {
  ...open('running', LINE, { remove: 'started' }),
  name: 'A message that has just started can’t be removed, and the chat says so',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await userEvent.click(await button(c, 'Remove', TRAIN))
    await waitFor(() => expect(screen.getByText('Legan has already started this message.')).toBeVisible())
  },
}

export const RemoveFails: Story = {
  ...open('running', LINE, { remove: 'fails' }),
  name: 'A message that could not be removed is there again',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await userEvent.click(await button(c, 'Remove', TRAIN))
    await waitFor(() => expect(screen.getByText('Legan can’t be reached. Check your connection and try again.')).toBeVisible())
    await expect(await c.findByText(TRAIN)).toBeVisible()
  },
}

export const AfterStop: Story = {
  ...open('stopped', LINE.map(one => ({ ...one, state: 'paused' as const, reason: 'stopped' })), { end: 'Stopped.' }),
  name: 'After Stop the messages wait for the person, and Send starts one',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(c.getAllByText('Waits, because you stopped Legan.')).toHaveLength(2)
    await userEvent.click(await button(c, 'Send', TRAIN))
    await waitFor(() => expect(asked).toEqual([['send', 'wait-0']]))
  },
}

export const AfterAWhileAway: Story = {
  ...open('done', LINE.map(one => ({ ...one, state: 'paused' as const, reason: 'away', revision: '17' }))),
  name: 'After Legan was away for a while the messages wait for the person, and Send starts one',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(c.getAllByText('Waits, because more than an hour passed. Press Send to start it.')).toHaveLength(2)
    await userEvent.click(await button(c, 'Send', TRAIN))
    await waitFor(() => expect(asked).toEqual([['send', 'wait-0']]))
    await expect(seen).toMatchObject({ state: 'paused', reason: 'away', revision: '17' })
  },
}

export const AfterAFailure: Story = {
  ...open('failed', LINE),
  name: 'After failed work one Send lets the whole line go on, from its first message',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(c.getAllByText('Waits, because the work before it failed.')).toHaveLength(2)
    await button(c, 'Send', TRAIN)
    await expect(c.getAllByRole('button', { name: /^Send/ })).toHaveLength(1)
  },
}

export const StoppedAloud: Story = {
  ...open('running'),
  name: 'After Stop the status of the chat says once why the messages wait',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await c.findByText(PRICE)
    const status = canvasElement.querySelector<HTMLElement>('.ses-thread > [role="status"]')!
    const said: string[] = []
    const listen = new MutationObserver(() => said.push(status.textContent))
    listen.observe(status, { childList: true, subtree: true, characterData: true })
    change(before => before.map(one => ({ ...one, state: 'paused', reason: 'stopped' })), runs => runs.map(run => ({ ...run, state: 'stopped', endedAt: at(9) })))
    await expect(await c.findAllByText('Waits, because you stopped Legan.')).toHaveLength(2)
    await waitFor(() => expect(status).toHaveTextContent('Your messages wait, because you stopped Legan.'))
    listen.disconnect()
    await expect(said.join(' ').match(/because you stopped Legan/g)).toHaveLength(1)
    await expect(canvasElement.querySelector('.ses-line [aria-live], .ses-line [role="status"]')).toBeNull()
  },
}

export const QuoteClosed: Story = {
  ...open('running', [{ text: 'Compare this offer with the others.' }], { before: '> **Offer**\n> The secret price\n\nCompare this offer with the others.' }),
  name: 'When a quoted source closes, its words leave the open page',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(await c.findByText(/The secret price/)).toBeVisible()
    change(before => before.map(one => ({ ...one, state: 'refused', reason: 'quote_closed', says: 'What you quoted is no longer open to Legan, so this wasn’t sent.' })))
    await waitFor(() => expect(c.queryByText(/The secret price/)).toBeNull())
    await expect(await c.findByText('Compare this offer with the others.')).toBeVisible()
  },
}

export const NotSent: Story = {
  ...open('done', [{ text: TRAIN, state: 'refused', reason: 'file_not_found', says: 'One of the files is gone. Attach it again.' }, { text: PRICE, state: 'paused', reason: 'earlier_refused' }], { end: 'The plan is ready. The second hotel is the best offer.' }),
  name: 'A message that could not start says why, and the next one waits behind it',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(c.getByText('Not sent. One of the files is gone. Attach it again.')).toBeVisible()
    await expect(c.getByText('Waits, because a message before it wasn’t sent.')).toBeVisible()
  },
}

const GONE = 'One of the files is gone. Attach it again.'
const COSTS = 'This account now costs money for each use. Press Send to use it.'

export const RefusedAgain: Story = {
  ...open('done', [{ text: TRAIN, state: 'refused', reason: 'file_not_found', says: GONE, revision: '17' }], { answer: { state: 'refused', reason: 'file_not_found', says: GONE, revision: '18' } }),
  name: 'Send says the reason again when it is still the same',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await userEvent.click(await button(c, 'Send', TRAIN))
    await waitFor(() => expect(screen.getByText(GONE)).toBeVisible())
    await expect(c.getByText(`Not sent. ${GONE}`)).toBeVisible()
  },
}

export const CostsNow: Story = {
  ...open('done', [{ text: TRAIN, state: 'paused', reason: 'stopped' }], { answer: { state: 'refused', reason: 'costs_now', says: COSTS, revision: '18' } }),
  name: 'Send says it when the account now costs money',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await userEvent.click(await button(c, 'Send', TRAIN))
    await waitFor(() => expect(screen.getByText(COSTS)).toBeVisible())
    await expect(c.getByText(`Not sent. ${COSTS}`)).toBeVisible()
  },
}

export const DuringAQuestion: Story = {
  ...open('waiting_input', [{ text: TRAIN }], { end: 'Should the hotel be near the station or near the beach?' }),
  name: 'While Legan asks something, a message waits for the answer',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(c.getByText('Waits until you answer.')).toBeVisible()
    await expect(c.queryByRole('button', { name: /^Send/ })).toBeNull()
  },
}

export const EditedDuringAQuestion: Story = {
  ...open('waiting_input', [{ text: TRAIN }], { choices: true, end: 'Which day do you want to travel?' }),
  name: 'Edit while Legan asks something says that the words go as the answer',
  play: async ({ canvasElement }) => {
    await userEvent.click(await button(await list(canvasElement), 'Edit', TRAIN))
    await waitFor(async () => expect(await box(canvasElement)).toHaveValue(TRAIN))
    await expect(await within(canvasElement).findByText('Legan asked you a question. Your edited message goes to Legan as the answer.')).toBeVisible()
    await expect(await within(canvasElement).findByText('Uses Studio on Desktop')).toBeVisible()
  },
}

export const EditedAnswerLeaves: Story = {
  ...open('waiting_input', [{ text: TRAIN }], { choices: true, end: 'Which day do you want to travel?' }),
  name: 'An edited message sent as the answer takes the place of the old one',
  play: async ({ canvasElement }) => {
    await userEvent.click(await button(await list(canvasElement), 'Edit', TRAIN))
    await waitFor(async () => expect(await box(canvasElement)).toHaveValue(TRAIN))
    await userEvent.type(await box(canvasElement), '{Enter}')
    await waitFor(() => expect(sent.map(({ message, insteadOf }) => [message, insteadOf])).toEqual([[TRAIN, ['req-0']]]))
    await waitFor(() => expect(within(canvasElement).queryByText(/goes to Legan as the answer/)).toBeNull())
  },
}

export const TwoEdits: Story = {
  ...open('running', [{ text: TRAIN }, { text: PRICE, files: ['offers.xlsx'], model: 'haiku' }], { choices: true }),
  name: 'A second edit joins the first, and the AI that the box shows stays',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await userEvent.click(await button(c, 'Edit', TRAIN))
    await waitFor(async () => expect(await box(canvasElement)).toHaveValue(TRAIN))
    await userEvent.click(await button(c, 'Edit', PRICE))
    await waitFor(async () => expect(await box(canvasElement)).toHaveValue(`${PRICE}\n\n${TRAIN}`))
    await waitFor(() => expect(screen.getByText('Both messages are in the reply box now. They go together, with the AI that the box shows.')).toBeVisible())
    await expect(within(canvasElement).getByText('offers.xlsx')).toBeVisible()
    await expect(await within(canvasElement).findByRole('button', { name: 'Model: Opus' })).toBeVisible()
  },
}

let checked = Promise.withResolvers<void>()

export const SendsWhenChecked: Story = {
  ...open('running', [{ text: TRAIN }], { choices: true, checks: () => checked.promise }),
  name: 'Send right after Edit goes by itself once the account is known',
  play: async ({ canvasElement }) => {
    checked = Promise.withResolvers()
    await userEvent.click(await button(await list(canvasElement), 'Edit', TRAIN))
    await waitFor(async () => expect(await box(canvasElement)).toHaveValue(TRAIN))
    await userEvent.type(await box(canvasElement), '{Enter}')
    await waitFor(() => expect(screen.getByText('Legan is checking which account to use. Your message goes as soon as that is done.')).toBeVisible(), { timeout: 3000 })
    await expect(sent).toEqual([])
    checked.resolve()
    await waitFor(() => expect(sent.map(({ message, insteadOf }) => [message, insteadOf])).toEqual([[TRAIN, ['req-0']]]))
    await expect(await box(canvasElement)).toHaveValue('')
  },
}

export const AsksBeforeAnotherAccount: Story = {
  ...open('running', [{ text: TRAIN }], { choices: true, goesTo: 'claude/mark/office', checks: () => checked.promise }),
  name: 'Send right after Edit stays when the message would go with another account',
  play: async ({ canvasElement }) => {
    checked = Promise.withResolvers()
    await userEvent.click(await button(await list(canvasElement), 'Edit', TRAIN))
    await waitFor(async () => expect(await box(canvasElement)).toHaveValue(TRAIN))
    await userEvent.type(await box(canvasElement), '{Enter}')
    checked.resolve()
    await waitFor(() => expect(screen.getByText('This message would now go to Claude Code, Opus with Office on Desktop. Press Send if that is right.')).toBeVisible())
    await expect(await within(canvasElement).findByText('Uses Office on Desktop')).toBeVisible()
    await expect([sent, await box(canvasElement)]).toEqual([[], expect.objectContaining({ value: TRAIN })])
    await userEvent.type(await box(canvasElement), '{Enter}')
    await waitFor(() => expect(sent.map(({ message }) => message)).toEqual([TRAIN]))
  },
}

export const NotLoaded: Story = {
  ...open('running', [{ text: TRAIN }], { unread: true }),
  name: 'A message whose words did not load can be loaded again or removed',
  play: async ({ canvasElement }) => {
    const c = await list(canvasElement)
    await expect(await c.findByText('Legan couldn’t load this message.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(await button(c, 'Remove', 'message')).toBeVisible()
  },
}

export const OfAnother: Story = {
  ...open('running', LINE, { others: true }),
  name: 'In a shared workspace others see only that messages wait',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('2 messages wait.')).toBeVisible()
    await expect(within(canvasElement).queryByText(TRAIN)).toBeNull()
  },
}

export const OnAPhone: Story = {
  ...inFrame('pages-waiting-line--dark', 320, 'Messages that wait on a phone'),
  name: 'On a phone each line and its buttons can be read whole',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-waiting-line--dark', found => found.querySelector('.ses-waits button'))
    for (const part of doc.querySelectorAll<HTMLElement>('.ses-waits .ses-prompt-note > *')) await expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
  },
}
