import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AgentRun, AgentSession, Computer, MoveSuggestion, OrderAccount, RunMove } from '../../../../shared/index.ts'
import { askAccountsAgain, orderCalls } from '../../lib/order/useOrder.ts'
import { orderServer } from '../../lib/order/testing/orderServer.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { subagentCalls } from './subagentsRead.ts'
import { scriptRuns } from './replies.ts'

export default {
  title: 'Pages/Move to another computer',
  id: 'pages-move',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type HostedRuns = NonNullable<Parameters<typeof scriptRuns>[0]>

const ID = 'ses-move'
const RUN = 'run-move'
const NEXT = 'run-next'
const SEEN = '2026-12-18T09:00:00.000Z'
const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const agents = [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }]
const computer = (id: string, name: string, os: string, status: 'online' | 'offline' = 'online') => ({ id, name, os, status, lastSeenAt: SEEN, runnerVersion: '0.2.42', agents }) as unknown as Computer
const OFFICE = computer('mach_office', 'Office desktop', 'Ubuntu 24.04')
const account = (id: string, machine: string, label: string, more: Partial<AgentAccount> = {}) => ({ id, machine, agent: 'claude', method: 'claude.ai', plan: null, label, source: 'claude/mark/one', state: 'ready', connectedAt: SEEN, checkedAt: SEEN, expiresAt: null, ...more }) as AgentAccount
const ACCOUNTS = [
  account('one', 'mach_studio', 'm…v@kestrel.example'),
  account('two', OFFICE.id, 'm…v@kestrel.example'),
  account('three', OFFICE.id, 'm…v@kestrel.example', { agent: 'codex', method: 'chatgpt', source: 'codex/mark/four' }),
]
const move = (state: RunMove['state'], more: Partial<RunMove> = {}): RunMove => ({ state, machine: OFFICE.id, computer: OFFICE.name, agent: 'claude', ...more })

type Scene = { removed?: boolean; model?: string | null; state?: AgentRun['state']; moving?: RunMove; next?: boolean; tool?: string; subagents?: number }

function scene({ removed = false, model = 'sonnet', state = 'running', moving, next = false, tool = 'Read', subagents = 0 }: Scene) {
  const over = state === 'stopped' || state === 'done'
  const run = { id: RUN, state, startedAt: ago(9), claimedAt: ago(9), agent: 'claude', ...(model && { model }), ...(over && { endedAt: ago(4) }), ...(state === 'lost' && { lostAt: ago(4) }), ...(moving && { moving }) }
  const later = { id: NEXT, startedAt: ago(4), ...(removed ? { state: 'failed', reason: 'machine_revoked', error: REMOVED, endedAt: ago(3) } : { state: 'running', claimedAt: ago(3) }), agent: 'claude', model: 'sonnet' }
  const record = { id: RUN, session: ID, state, agent: 'claude', model, requestedModel: model, machine: 'mach_studio', choice: { kind: 'chat', source: 'claude/mark/one', label: 'm…v@kestrel.example', reason: 'default_agent', computer: 'your_default' }, ...(moving && { moving }) }
  update(s => ({
    computers: [computer('mach_studio', 'Studio Mac', 'macOS 16.2', state === 'lost' ? 'offline' : 'online'), OFFICE], agentAccounts: ACCOUNTS, computer: { ...s.computer, agent: 'claude', machine: 'mach_studio' },
    agentRuns: [record, ...(next ? [{ ...record, id: NEXT, state: later.state, machine: OFFICE.id, choice: removed ? { ...record.choice, reason: 'sent_by_hand', computer: 'picked' } : record.choice, moving: undefined }] : [])] as unknown as AgentRun[],
    agentSessions: [...Array.from({ length: subagents }, (_, i) => ({
      id: `${ID}-sub-${i}`, issue: null, document: null, project: null, title: `Read lease draft ${i + 1}`, creator: s.session.me, createdAt: ago(7), seenAt: ago(1), agent: 'claude', sessionId: `${ID}-sub-${i}`, plan: null, folder: `work-sub-${i}`, parent: ID,
      runs: [{ id: `run-sub-${i}`, state: 'running', startedAt: ago(7), claimedAt: ago(7), agent: 'claude', model: 'sonnet' }],
      activities: [{ id: `run-sub-${i}-ask`, runId: `run-sub-${i}`, at: ago(7), type: 'prompt', body: 'List the clauses.', by: { by: 'agent', chat: ID } }],
    }) as unknown as AgentSession), {
      id: ID, issue: null, document: null, project: null, title: 'Compare the two lease drafts', creator: s.session.me, createdAt: ago(9), seenAt: ago(1), agent: 'claude', sessionId: ID, plan: null, folder: 'work-move', runs: [run, ...(next ? [later] : [])],
      activities: [
        { id: RUN + '-ask', runId: RUN, at: ago(9), type: 'prompt', body: 'Compare the two lease drafts and list every clause that changed.' },
        { id: RUN + '-one', runId: RUN, at: ago(8), type: 'action', action: { tool, label: tool === 'Read' ? 'Read lease-draft-2.pdf' : 'Ran a command', detail: '', state: state === 'running' ? 'active' : 'done' } },
        ...(state === 'stopped' ? [{ id: RUN + '-end', runId: RUN, at: ago(4), type: 'response', signal: 'stop', body: 'You stopped Legan.' }] : []),
        ...(removed ? [{ id: NEXT + '-end', runId: NEXT, at: ago(3), type: 'error', reason: 'machine_revoked', body: REMOVED }] : []),
        ...(state === 'done' ? [{ id: RUN + '-end', runId: RUN, at: ago(4), type: 'response', body: 'Three clauses changed.' }] : []),
      ],
    } as unknown as AgentSession, ...s.agentSessions.filter(({ id }) => !id.startsWith(ID))],
  }))
  return '/work/' + ID
}

let sent: unknown[] = []
const taking = (answer: () => Promise<unknown>) => () => {
  sent = []
  scriptRuns({ move: (id: string, pick: unknown) => { sent.push([id, pick]); return answer() }, cancelMove: (id: string, moveId?: string) => { sent.push([id, moveId]); return answer() } } as unknown as HostedRuns)
  return () => scriptRuns(null)
}
const never = () => new Promise(() => {})
const refusing = () => Promise.reject(Object.assign(new Error('“Office desktop” is paused.'), { code: 'paused' }))
const unreached = () => Promise.reject(Object.assign(new Error('Legan can’t be reached right now. Check your connection, then try again.'), { code: 'offline' }))
const threadOf = async (canvasElement: HTMLElement) => within(await waitFor(() => { const el = canvasElement.querySelector<HTMLElement>('.ses-thread')!; expect(el).not.toBeNull(); return el }))
const on = (about: Scene, answer = never) => page('/work', { setup: () => scene(about), beforeEach: taking(answer) })
const MOVE = 'Move to another computer'

async function open(canvasElement: HTMLElement) {
  const t = await threadOf(canvasElement)
  await userEvent.click(await t.findByRole('button', { name: MOVE }))
  const dialog = within(await screen.findByRole('dialog', { name: MOVE }))
  await dialog.findByLabelText('Computer')
  return dialog
}

const SUGGESTED = 'Move to Office desktop…'
let dismissed: string[] = []

function suggested(which: 'open' | 'gone' | 'replaced' | 'confirmed' | 'limited' = 'open') {
  const offer: MoveSuggestion = { id: 'offer-' + which, run: RUN, machine: which === 'gone' ? 'removed' : OFFICE.id, computer: OFFICE.name, source: 'codex/mark/four', agent: 'codex', ...(which === 'limited' && { model: 'gpt-6-luna' }) }
  return page('/work', {
    setup: () => {
      const path = scene({})
      if (which === 'limited') update(s => ({ computers: s.computers!.map(one => one.id === OFFICE.id ? { ...one, agents: one.agents.map(agent => ({ ...agent, models: ['gpt-6-luna'] })) } : one) }))
      update(s => ({ subagentsHere: true, computer: { ...s.computer, subagents: { on: true } }, agentSessions: s.agentSessions.map(one => one.id === ID ? { ...one, moveSuggestion: { id: offer.id, run: offer.run } } : one) }))
      return path
    },
    beforeEach: () => {
      const restore = taking(which === 'confirmed' ? () => Promise.resolve() : never)()
      const reset = which === 'limited' ? orderServer({ accounts: [limit('codex/mark/four', 'codex')] }).install() : null
      const before = { ...subagentCalls }
      dismissed = []
      let reads = 0
      subagentCalls.read = async () => ({ moveSuggestion: which === 'replaced' && reads++ > 0 ? { ...offer, id: 'later' } : offer })
      subagentCalls.dismissMove = async (session, id) => { dismissed.push(session, id); return { dismissed: true } }
      return () => { reset?.(); restore(); Object.assign(subagentCalls, before) }
    },
  })
}

export const MoveOffered: Story = {
  ...suggested(),
  name: 'The agent suggests another computer and work continues',
  play: async ({ canvasElement }) => {
    await expect(await (await threadOf(canvasElement)).findByRole('button', { name: MOVE })).toBeVisible()
    await expect(await within(canvasElement).findByRole('button', { name: SUGGESTED })).toBeVisible()
    await expect(sent).toEqual([])
  },
}

export const SuggestedInDark: Story = { ...suggested(), name: 'A suggested move in the dark', globals: { theme: 'dark' } }

export const SuggestedOnPhone: Story = {
  ...inFrame('pages-move--move-offered', 320, 'A suggested move on a phone'),
  name: 'Both choices fit on a phone',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-move--move-offered', found => found.querySelector('.ses-suggest-move button'))
    for (const button of doc.querySelectorAll('.ses-suggest-move button')) await expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
  },
}

export const SuggestedDialog: Story = {
  ...suggested(),
  name: 'Only confirmation in the existing dialog starts a move',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: SUGGESTED }))
    const dialog = within(await screen.findByRole('dialog', { name: MOVE }))
    await waitFor(() => expect(dialog.getByText('Legan stops this on Studio Mac. Then Codex goes on with it at Office desktop.')).toBeVisible())
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible())
    await expect(sent).toEqual([])
    await userEvent.click(dialog.getByRole('button', { name: 'Move to Office desktop' }))
    await waitFor(() => expect(sent).toEqual([[RUN, { source: 'codex/mark/four', machine: OFFICE.id }]]))
  },
}

export const SuggestedByKeyboard: Story = {
  ...suggested('confirmed'),
  name: 'After confirming a suggested move the keyboard goes back to the reply box',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const button = await canvas.findByRole('button', { name: SUGGESTED })
    button.focus()
    await userEvent.keyboard('{Enter}')
    const dialog = within(await screen.findByRole('dialog', { name: MOVE }))
    const confirm = await dialog.findByRole('button', { name: 'Move to Office desktop' })
    confirm.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(canvas.getByRole('textbox', { name: 'Reply' })).toHaveFocus())
    await expect(canvas.queryByRole('button', { name: SUGGESTED })).toBeNull()
    await expect(sent).toEqual([[RUN, { source: 'codex/mark/four', machine: OFFICE.id }]])
  },
}

export const MoveAccountGone: Story = {
  ...on({}),
  name: 'When the chosen account disappears the person must choose again',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await userEvent.click(dialog.getByLabelText('Agent and account'))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Codex/ }))
    await waitFor(() => expect(dialog.getByLabelText('Agent and account')).toHaveTextContent('Codex'))
    update(() => ({ agentAccounts: ACCOUNTS.filter(one => one.agent !== 'codex') }))
    await waitFor(() => expect(dialog.getByText('Your choice isn’t available any more. Choose where this goes on.')).toBeVisible())
    await expect(dialog.getByRole('button', { name: 'Move' })).toBeDisabled()
    await expect(dialog.getByLabelText('Computer')).toHaveTextContent('Choose a computer')
    await expect(sent).toEqual([])
  },
}

export const SuggestedGone: Story = {
  ...suggested('gone'),
  name: 'A missing destination never selects another computer',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: SUGGESTED }))
    const dialog = within(await screen.findByRole('dialog', { name: MOVE }))
    await waitFor(() => expect(dialog.getByText('What the agent suggested isn’t available now. Choose where this goes on.')).toBeVisible())
    await expect(dialog.getByRole('button', { name: 'Move' })).toBeDisabled()
    await userEvent.click(dialog.getByText('Choose a computer'))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Office desktop' }))
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Move to Office desktop' })).toBeEnabled())
    await expect(sent).toEqual([])
  },
}

export const SuggestedReplaced: Story = {
  ...suggested('replaced'),
  name: 'A stale suggestion explains why it no longer opens',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: SUGGESTED }))
    await waitFor(() => expect(screen.getByText('This suggestion is no longer available.')).toBeVisible())
    await expect(screen.queryByRole('dialog', { name: MOVE })).toBeNull()
    await expect(sent).toEqual([])
  },
}

export const SuggestedDismissed: Story = {
  ...suggested(),
  name: 'Not now dismisses only the suggestion',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: SUGGESTED })
    await userEvent.click(canvas.getByRole('button', { name: 'Not now' }))
    await waitFor(() => expect(canvas.queryByRole('button', { name: SUGGESTED })).toBeNull())
    await expect(dismissed).toEqual([ID, 'offer-open'])
    await expect(sent).toEqual([])
  },
}

export const MoveBackToFirstComputer: Story = {
  ...page('/work', {
    setup: () => {
      const path = scene({})
      const other = computer('other', 'Laptop', 'Ubuntu 24.04')
      const office = { ...OFFICE, agents: OFFICE.agents.map(one => one.id === 'codex' ? { ...one, models: ['gpt-6-luna'] } : one) }
      update(s => ({ computer: { ...s.computer, models: { ...s.computer.models, codex: 'gpt-6-luna' } }, computers: [...(s.computers ?? []).map(one => one.id === OFFICE.id ? office : one), other], agentAccounts: [...ACCOUNTS, account('four', other.id, 'm…v@kestrel.example')] }))
      return path
    },
    beforeEach: taking(never),
  }),
  name: 'Returning to the first computer keeps the account the person chose',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await userEvent.click(dialog.getByLabelText('Agent and account'))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Codex/ }))
    await waitFor(() => expect(dialog.getByLabelText('Model')).toHaveTextContent('Your usual model'))
    await userEvent.click(dialog.getByLabelText('Computer'))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Laptop' }))
    await userEvent.click(dialog.getByLabelText('Computer'))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Office desktop' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Move to Office desktop' }))
    await waitFor(() => expect(sent).toEqual([[RUN, { source: 'codex/mark/four', machine: OFFICE.id }]]))
  },
}

export const MovePaid: Story = {
  ...page('/work', {
    setup: () => {
      const path = scene({})
      update(() => ({
        agentAccounts: ACCOUNTS.filter(one => one.machine !== OFFICE.id),
        aiSources: [{ id: 'gateway', machine: OFFICE.id, agent: 'claude', name: 'My gateway for the whole team across all of the office computers', source: 'asrc_gateway/1', kind: 'key', host: 'gateway.example', state: 'ready', model: 'big-model' }],
      }))
      return path
    },
    beforeEach: taking(never),
  }),
  name: 'The person chooses an address that may be charged per use',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await waitFor(() => expect(dialog.getByLabelText('Agent and account')).toHaveTextContent('Choose an account'))
    await expect(dialog.getByRole('button', { name: 'Move' })).toBeDisabled()
    await userEvent.click(dialog.getByLabelText('Agent and account'))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /My gateway.*\(may be charged per use\)/ }))
    await waitFor(() => expect(dialog.getByLabelText('Agent and account')).toHaveTextContent('(may be charged per use)'))
    await expect(dialog.getByText('May be charged per use.')).toBeVisible()
    await expect(dialog.getByLabelText('Model')).toHaveTextContent('Use the model set for this address')
    await expect(dialog.getByRole('button', { name: 'Move to Office desktop' })).toBeEnabled()
    await expect(sent).toEqual([])
  },
}

export const MoveAtLimit: Story = {
  ...page('/work', {
    setup: () => scene({}),
    beforeEach: [taking(never), () => orderServer({ accounts: [{
      source: 'claude/mark/one', agent: 'claude', label: 'Plan', computers: [OFFICE.name], state: 'ready', costs: false, restsUntil: ago(-10),
    }] }).install()],
  }),
  name: 'Another account is ready while the current plan is at its limit',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await waitFor(() => expect(dialog.getByLabelText('Agent and account')).toHaveTextContent('Codex'))
    await userEvent.click(dialog.getByLabelText('Agent and account'))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /limit until/ }))
    await waitFor(() => expect(dialog.getByLabelText('Agent and account')).toHaveTextContent(/\(limit until .*\d:\d\d [AP]M\)/))
    await expect(dialog.getByRole('button', { name: 'Move to Office desktop' })).toBeEnabled()
    await expect(sent).toEqual([])
  },
}

export const MoveModel: Story = {
  ...on({}),
  name: 'The same agent keeps the current model',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await waitFor(() => expect(dialog.getByLabelText('Model')).toHaveTextContent('Keep the current model'))
  },
}

export const MoveWithoutModel: Story = {
  ...on({ model: null }),
  name: 'Without a requested model the destination account chooses',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await waitFor(() => expect(dialog.getByLabelText('Model')).toHaveTextContent('Use the account’s default model'))
    await userEvent.click(dialog.getByRole('button', { name: 'Move to Office desktop' }))
    await waitFor(() => expect(sent).toEqual([[RUN, { source: 'claude/mark/one', machine: OFFICE.id }]]))
  },
}

export const MoveLacksModel: Story = {
  ...page('/work', {
    setup: () => {
      const path = scene({})
      update(s => ({
        computers: s.computers!.map(one => ({ ...one, agents: one.agents.map(agent => agent.id === 'codex' ? { ...agent, models: one.id === OFFICE.id ? ['gpt-6-astra'] : ['gpt-6-luna', 'gpt-6-astra'] } : agent) })),
        agentRuns: s.agentRuns!.map(one => one.id === RUN ? { ...one, agent: 'codex' as const, model: 'gpt-6-luna', requestedModel: 'gpt-6-luna', choice: { ...one.choice!, source: 'codex/mark/four', modelChosen: true as const } } : one),
      }))
      return path
    },
    beforeEach: taking(never),
  }),
  name: 'An account without the chosen model asks for another model before the move',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await expect(await dialog.findByText('This account doesn’t have GPT-6 Luna. Choose another model.')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Move to Office desktop' })).toBeDisabled()
    await userEvent.click(dialog.getByLabelText('Model'))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'GPT-6 Astra' }))
    await waitFor(() => expect(dialog.getByText('This account doesn’t have GPT-6 Luna.')).toBeVisible())
    await userEvent.click(dialog.getByRole('button', { name: 'Move to Office desktop' }))
    await waitFor(() => expect(sent).toEqual([[RUN, { source: 'codex/mark/four', machine: OFFICE.id, model: 'gpt-6-astra' }]]))
  },
}

export const MoveByKeyboard: Story = {
  ...on({}, () => Promise.resolve()),
  name: 'Reply gets focus when a confirmed move removes its button later',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const button = await canvas.findByRole('button', { name: MOVE })
    button.focus()
    await userEvent.keyboard('{Enter}')
    const dialog = within(await screen.findByRole('dialog', { name: MOVE }))
    const confirm = await dialog.findByRole('button', { name: 'Move to Office desktop' })
    confirm.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(button).toHaveFocus())
    scene({ state: 'stopping', moving: move('stopping') })
    await waitFor(() => expect(canvas.getByRole('textbox', { name: 'Reply' })).toHaveFocus())
  },
}

export const MoveAsked: Story = {
  ...on({}),
  name: 'Before the move the page says where the work goes, what goes along and what stays',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await expect(dialog.getByText('Legan stops this on Studio Mac. Then Claude Code goes on with it at Office desktop.')).toBeVisible()
    await expect(dialog.getByText('Stays on Studio Mac')).toBeVisible()
    await expect(dialog.queryByText('Check what it already did')).toBeNull()
    await userEvent.click(dialog.getByRole('button', { name: 'Move to Office desktop' }))
    await waitFor(() => expect(sent).toEqual([[RUN, expect.objectContaining({ source: 'claude/mark/one', machine: OFFICE.id })]]))
  },
}

export const MoveAskedAfterCommands: Story = {
  ...on({ tool: 'Bash' }),
  name: 'Work that ran commands warns before it moves',
  play: async ({ canvasElement }) => { await expect((await open(canvasElement)).getByText('Check what it already did')).toBeVisible() },
}

export const MoveRefused: Story = {
  ...on({}, refusing),
  name: 'A move that is refused says why, and the work goes on where it is',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await userEvent.click(dialog.getByRole('button', { name: 'Move to Office desktop' }))
    await expect(await dialog.findByRole('alert')).toHaveTextContent('“Office desktop” is paused.')
    await expect(dialog.getByRole('button', { name: 'Move to Office desktop' })).toBeEnabled()
  },
}

export const MoveNotSent: Story = {
  ...on({}, unreached),
  name: 'A move that did not reach Legan says so and can be sent again',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await userEvent.click(dialog.getByRole('button', { name: 'Move to Office desktop' }))
    await expect(await dialog.findByRole('alert')).toHaveTextContent('Legan can’t be reached right now.')
    await expect(dialog.getByRole('button', { name: 'Move to Office desktop' })).toBeEnabled()
  },
}

export const MoveWithSubagents: Story = {
  ...on({ subagents: 2 }),
  name: 'Before the move the page says that sub-agents go on where they are',
  play: async ({ canvasElement }) => { await expect((await open(canvasElement)).getByText('2 sub-agents of this chat still work. They go on where they are, and this chat gets their answers at Office desktop.')).toBeVisible() },
}

export const MoveAfterTheEnd: Story = {
  ...on({}),
  name: 'Work that ends while the dialog is open has nothing to move',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await expect(dialog.queryByText(/still work/)).toBeNull()
    scene({ state: 'done' })
    await expect(await dialog.findByText('This is done, so there is nothing to move.')).toBeVisible()
    await expect(dialog.queryByRole('button', { name: /^Move/ })).toBeNull()
    await expect(dialog.getByText('Close')).toBeVisible()
  },
}

export const MoveCanceled: Story = {
  ...on({ moving: move('canceled') }),
  name: 'After a canceled move the work goes on, and can move again',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await expect(await t.findByRole('button', { name: MOVE })).toBeVisible()
    await expect(t.queryByText(/^Moving to/)).toBeNull()
  },
}

export const Moving: Story = {
  ...on({ state: 'stopping', moving: move('stopping', { id: 'move-one' }) }),
  name: 'Work that moves says where it goes, and can still be canceled',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await expect(await t.findByText('Moving to Office desktop…')).toBeVisible()
    await userEvent.click(t.getByRole('button', { name: 'Cancel the move' }))
    await waitFor(() => expect(sent).toEqual([[RUN, 'move-one']]))
  },
}

export const MovingStopped: Story = {
  ...on({ state: 'stopping', moving: move('starting') }),
  name: 'After the stop, before the start: still moving, and too late to cancel',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await expect(await t.findByText('Moving to Office desktop…')).toBeVisible()
    await expect(t.queryByRole('button', { name: 'Cancel the move' })).toBeNull()
  },
}

export const Moved: Story = {
  ...on({ state: 'stopped', moving: move('moved', { next: NEXT }), next: true }),
  name: 'Work that moved says from where and to where',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await expect(await t.findByText(/^Moved from Studio Mac to Office desktop at /)).toBeVisible()
    await expect(t.queryByText('You stopped Legan.')).toBeNull()
  },
}

const REMOVED = 'The computer you chose was removed, so this didn’t start. Try again to use another computer, or send a message.'

export const MoveDestinationRemoved: Story = {
  ...on({ state: 'stopped', moving: move('moved', { next: NEXT }), next: true, removed: true }),
  name: 'Work stays in the chat when the chosen computer leaves before pickup',
  play: async ({ canvasElement }) => {
    await expect(await (await threadOf(canvasElement)).findByText(REMOVED)).toBeVisible()
    await expect(await (await threadOf(canvasElement)).findByRole('button', { name: 'Try again' })).toBeVisible()
  },
}

export const MoveNotStarted: Story = {
  ...on({ state: 'stopped', moving: move('refused', { text: 'That computer isn’t one of your computers now. Choose another one.' }) }),
  name: 'Work that could not start at the new computer says why, and can go on',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await expect(await t.findByText('This didn’t move to Office desktop, and the work has stopped. That computer isn’t one of your computers now. Choose another one. To go on, send a message, or choose another computer.')).toBeVisible()
    await expect(t.getByRole('button', { name: 'Continue' })).toBeVisible()
  },
}

export const MoveTooLate: Story = {
  ...on({ state: 'stopped', moving: move('refused', { text: 'More than an hour had passed, so Legan didn’t start it there by itself. What it had written is kept.' }) }),
  name: 'Work whose move came more than an hour late says so, and waits for the person',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await expect(await t.findByText('This didn’t move to Office desktop, and the work has stopped. More than an hour had passed, so Legan didn’t start it there by itself. What it had written is kept. To go on, send a message, or choose another computer.')).toBeVisible()
    await expect(t.getByRole('button', { name: 'Continue' })).toBeVisible()
  },
}

export const MoveFromLost: Story = {
  ...on({ state: 'lost' }),
  name: 'Work whose computer is out of reach can move at once',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await expect(dialog.getByText(/If the agent on Studio Mac is still working, Legan doesn’t use what it does/)).toBeVisible()
    await expect(dialog.getByText(/Legan can’t see what it did after contact was lost\./)).toBeVisible()
  },
}

function limit(source = 'claude/mark/one', agent: OrderAccount['agent'] = 'claude'): OrderAccount {
  return { source, agent, label: 'Plan', computers: [OFFICE.name], state: 'ready', costs: false, restsUntil: ago(-60) }
}

export const ReviewSuggestion: Story = {
  ...suggested('limited'),
  name: 'The dialog explains why a suggested account needs a choice',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: SUGGESTED }))
    const dialog = within(await screen.findByRole('dialog', { name: MOVE }))
    await waitFor(() => expect(dialog.getByText(/The agent suggested Codex on Office desktop. Its plan is used up until/)).toBeVisible())
    await expect(dialog.getByRole('button', { name: 'Move' })).toBeDisabled()
  },
}

export const SuggestedAtLimit: Story = {
  ...suggested('limited'),
  name: 'Choosing a suggested account at its limit keeps the suggested model',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: SUGGESTED }))
    const dialog = within(await screen.findByRole('dialog', { name: MOVE }))
    await waitFor(() => expect(dialog.getByLabelText('Agent and account')).toHaveTextContent('Choose an account'))
    await userEvent.click(dialog.getByLabelText('Agent and account'))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Codex/ }))
    await waitFor(() => expect(dialog.getByLabelText('Model')).toHaveTextContent(/Luna/))
    await userEvent.click(dialog.getByRole('button', { name: 'Move to Office desktop' }))
    await waitFor(() => expect(sent).toEqual([[RUN, { source: 'codex/mark/four', machine: OFFICE.id, model: 'gpt-6-luna' }]]))
  },
}

const orders = orderServer()
const readSettings = orders.calls.read
let reply: (rows: OrderAccount[]) => void
const pending = () => {
  orders.calls.read = () => null
  orders.calls.accounts = () => new Promise(resolve => { reply = resolve })
  return orders.install()
}

export const LateAccounts: Story = {
  ...page('/work', { setup: () => scene({}), beforeEach: [taking(never), pending] }),
  name: 'The same dialog opens without settings and asks again if a late answer rules out its choice',
  play: async ({ canvasElement }) => {
    const button = await within(canvasElement).findByRole('button', { name: MOVE })
    button.focus()
    await userEvent.keyboard('{Enter}')
    const frame = await screen.findByRole('dialog', { name: MOVE })
    const dialog = within(frame)
    await expect(await dialog.findByText('Checking accounts…')).toBeVisible()
    await waitFor(() => expect(dialog.getByLabelText('Agent and account')).toHaveTextContent('Claude'), { timeout: 5000 })
    reply([limit()])
    await waitFor(() => expect(dialog.getByLabelText('Agent and account')).toHaveTextContent('Choose an account'))
    await expect(dialog.getByText(/The plan for Claude Code.* is used up until/)).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Move' })).toBeDisabled()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(button).toHaveFocus())
    await userEvent.keyboard('{Enter}')
    const again = within(await screen.findByRole('dialog', { name: MOVE }))
    await expect(await again.findByText('Checking accounts…')).toBeVisible()
    reply([])
    await waitFor(() => expect(again.getByLabelText('Agent and account')).toHaveTextContent('Claude'))
    await userEvent.click(again.getByRole('button', { name: 'Not now' }))
    await waitFor(() => expect(button).toHaveFocus())
  },
}

export const FreshAccounts: Story = {
  ...page('/work', { setup: () => scene({}), beforeEach: [taking(never), () => {
    let reads = 0
    const server = orderServer()
    server.calls.accounts = async () => {
      if (++reads === 1) throw new Error('Unavailable')
      return reads === 2 ? [limit()] : []
    }
    return server.install()
  }] }),
  name: 'Reopening checks the plan again after a failure and after a successful read',
  play: async ({ canvasElement }) => {
    for (const name of ['Claude', 'Codex', 'Claude']) {
      const dialog = await open(canvasElement)
      await expect(dialog.getByLabelText('Agent and account')).toHaveTextContent(name)
      await userEvent.click(dialog.getByRole('button', { name: 'Not now' }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: MOVE })).toBeNull())
    }
  },
}

export const ChosenBeforeLimit: Story = {
  ...page('/work', {
    setup: () => {
      const path = scene({})
      update(s => ({ computers: s.computers!.map(one => ({ ...one, agents: one.agents.map(agent => ({ ...agent, models: ['gpt-6-luna'] })) })) }))
      return path
    },
    beforeEach: [taking(never), pending],
  }),
  name: 'Settings and a new limit leave the person’s account and model in place',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: MOVE }))
    const dialog = within(await screen.findByRole('dialog', { name: MOVE }))
    await expect(await dialog.findByText('Checking accounts…')).toBeVisible()
    reply([])
    await userEvent.click(await dialog.findByLabelText('Agent and account'))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Codex/ }))
    await waitFor(() => expect(dialog.getByLabelText('Agent and account')).toHaveTextContent('Codex'))
    await userEvent.click(dialog.getByLabelText('Model'))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Luna/ }))
    await waitFor(() => expect(dialog.getByLabelText('Model')).toHaveTextContent('Luna'))
    orderCalls.read = readSettings
    orders.otherTab({})
    update(s => ({ computer: { ...s.computer, models: { ...s.computer.models, codex: 'default' } } }))
    askAccountsAgain()
    reply([limit('codex/mark/four', 'codex')])
    await waitFor(() => expect(dialog.getByLabelText('Agent and account')).toHaveTextContent(/Codex.*limit until/))
    await expect(dialog.getByRole('button', { name: 'Move to Office desktop' })).toBeEnabled()
    await expect(dialog.getByLabelText('Model')).toHaveTextContent('Luna')
    await userEvent.click(dialog.getByRole('button', { name: 'Move to Office desktop' }))
    await waitFor(() => expect(sent).toEqual([[RUN, { source: 'codex/mark/four', machine: OFFICE.id, model: 'gpt-6-luna' }]]))
  },
}

export const ChargeOnPhone: Story = {
  ...inFrame('pages-move--move-paid', 320, 'An address with a long name on a phone'),
  name: 'The charge fits below a long account name on a phone',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-move--move-paid', found => found.querySelector('.ses-move-to p'))
    const charge = within(doc.body).getByText('May be charged per use.')
    await expect(charge).toBeVisible()
    await expect(charge.scrollWidth).toBeLessThanOrEqual(charge.clientWidth)
    await expect(charge.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
  },
}

export const KnownCharge: Story = {
  ...page('/work', {
    setup: () => {
      const path = scene({})
      update(() => ({
        agentAccounts: ACCOUNTS.filter(one => one.machine !== OFFICE.id),
        aiSources: [{ id: 'local', machine: OFFICE.id, agent: 'claude', name: 'Local', source: 'asrc_local/1', kind: 'local', host: 'localhost', state: 'ready', model: 'local-model' }],
      }))
      return path
    },
    beforeEach: [taking(never), () => orderServer({ accounts: [{ ...limit('asrc_local/1'), restsUntil: null }] }).install()],
  }),
  name: 'A failed refresh keeps the cost this dialog already knows',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await expect(dialog.getByLabelText('Agent and account')).toHaveTextContent('Local')
    orderCalls.accounts = async () => { throw new Error('Unavailable') }
    askAccountsAgain()
    await userEvent.click(dialog.getByLabelText('Agent and account'))
    await screen.findByRole('menuitemradio', { name: /Local/ })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menuitemradio')).toBeNull())
    await expect(dialog.getByLabelText('Agent and account')).toHaveTextContent('Local')
    await expect(dialog.getByRole('button', { name: 'Move to Office desktop' })).toBeEnabled()
  },
}
