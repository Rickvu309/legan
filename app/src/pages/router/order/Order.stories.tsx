import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AccountOrder, OrderAccount, OrderEntry } from '../../../../../shared/index.ts'
import { atClock } from '../../../design-system/testing/clock.ts'
import { orderServer } from '../../../lib/order/testing/orderServer.ts'
import { inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { CHATGPT, CLAUDE, DEEPSEEK, NOW, at, dayOf, held, hubOf, left, words, type Shows } from '../hubTable/testing/hubDay.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-order', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const one = (source: string, label: string, more: Partial<OrderAccount> = {}): OrderAccount => ({ source, agent: 'claude', label, computers: ['Desktop'], state: 'ready', costs: false, restsUntil: null, ...more })
const HOME = one(CLAUDE.source!, 'Claude')
const WORK = one('claude/mark/work', 'Claude (work)', { computers: ['Laptop', 'Studio'] })
const KEY = one('claude/hub/desktop', 'DeepSeek', { account: 'deepseek', costs: true, rev: 1 })
const LOCAL = one('claude/hub/desktop', 'Qwen on Studio', { account: 'qwen' })
const ACCOUNTS = [HOME, WORK, KEY, one(CHATGPT.source!, 'ChatGPT', { agent: 'codex' })]
const PAID: OrderEntry = { source: KEY.source, account: 'deepseek', paid: { at: at(1), rev: 1 } }
const THREE: AccountOrder = { claude: [{ source: HOME.source }, { source: WORK.source }, PAID] }
const RESTS = { restsUntil: at(18, 16) }

let server = orderServer()
const shows = (given: Parameters<typeof orderServer>[0] = {}, day: Shows = {}) => {
  const [path, { setup, beforeEach }] = dayOf({ path: '/router', ...day })
  return page(path, {
    setup, now: atClock(NOW),
    beforeEach: [beforeEach, () => {
      server = orderServer({ accounts: ACCOUNTS, ...given })
      return server.install()
    }],
  })
}

const TITLE = 'Order of accounts for Claude Code'
async function opened(canvasElement: HTMLElement) {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Change order: Claude Code' }))
  const box = await screen.findByRole('dialog', { name: TITLE })
  const dialog = within(box)
  await dialog.findByText(/^Running work, work you sent/)
  const names = () => [...dialog.queryByRole('list', { name: 'In the order' })?.querySelectorAll('b') ?? []].map(words)
  return { ...dialog, box, names }
}
const sources = (order: AccountOrder) => order.claude?.map(({ source }) => source)

export const Rows: Story = {
  ...shows({ order: THREE }),
  name: 'What goes where has a row for the order of each program with two accounts',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Claude, then Claude (work), then DeepSeek.')).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Change order: Codex' })).toBeNull()
  },
}

export const Moving: Story = {
  ...shows({ order: THREE }),
  name: 'An account moves with its buttons and with Alt and an arrow, and keeps the focus also at the ends',
  play: async ({ canvasElement }) => {
    const d = await opened(canvasElement)
    await expect(d.names()).toEqual(['Claude', 'Claude (work)', 'DeepSeek'])
    const up = () => d.getByRole('button', { name: 'Move DeepSeek up' })
    up().focus()
    await userEvent.keyboard('{Enter}')
    await expect(await d.findByText('DeepSeek is now 2 of 3.')).toBeInTheDocument()
    await waitFor(() => expect(up()).toHaveFocus())
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    await expect(d.names()).toEqual(['DeepSeek', 'Claude', 'Claude (work)'])
    await waitFor(() => expect(up()).toHaveFocus())
    await userEvent.keyboard('{Enter}')
    await expect(up()).toHaveFocus()
    await expect(d.getByText(/^DeepSeek has no limit that Legan knows of/)).toBeVisible()
    await waitFor(() => expect(sources(server.saved())).toEqual([KEY.source, HOME.source, WORK.source]))
    await userEvent.click(d.getByRole('button', { name: 'Remove DeepSeek from the order' }))
    await waitFor(() => expect(d.names()).toEqual(['Claude', 'Claude (work)']))
    await waitFor(() => expect(d.box.contains(document.activeElement)).toBe(true))
  },
}

export const Adding: Story = {
  ...shows({ accounts: [HOME, KEY, { ...KEY, account: 'openrouter', label: 'OpenRouter' }, LOCAL], order: {} }),
  name: 'An account that costs money goes in after its own yes, and the yes counts for no other account',
  play: async ({ canvasElement }) => {
    const d = await opened(canvasElement)
    await expect(d.getByText('No account is in the order yet, so new work waits when its account has reached its limit.')).toBeVisible()
    await userEvent.click(d.getByRole('button', { name: 'Add Claude' }))
    await waitFor(() => expect(server.saved()).toEqual({ claude: [{ source: HOME.source }] }))
    await userEvent.click(d.getByRole('button', { name: 'Add DeepSeek' }))
    const asks = within(await screen.findByRole('dialog', { name: 'Use DeepSeek when others are at their limit?' }))
    await waitFor(() => expect(asks.getByText('DeepSeek costs money for each use. Legan uses it without asking again when the accounts before it have reached their limits.')).toBeVisible())
    await userEvent.click(asks.getByRole('button', { name: 'Cancel' }))
    await expect(server.sent).toHaveLength(1)
    await userEvent.click(d.getByRole('button', { name: 'Add DeepSeek' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Use DeepSeek when others are at their limit?' })).getByRole('button', { name: 'Add DeepSeek' }))
    await waitFor(() => expect(d.names()).toEqual(['Claude', 'DeepSeek']))
    await expect(server.saved().claude![1]).toMatchObject({ source: KEY.source, account: 'deepseek', paid: { rev: 1 } })
    await userEvent.click(d.getByRole('button', { name: 'Add OpenRouter' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Use OpenRouter when others are at their limit?' })).toBeVisible())
    await expect(server.sent).toHaveLength(2)
  },
}

export const KeyChanged: Story = {
  ...shows({ accounts: [HOME, WORK, { ...KEY, rev: 2 }], order: THREE }),
  name: 'A key that was changed is skipped until the person says yes again',
  play: async ({ canvasElement }) => {
    const d = await opened(canvasElement)
    await expect(d.getByText('The key was changed. Legan skips it until you say yes to the cost again.')).toBeVisible()
    await userEvent.click(d.getByRole('button', { name: 'Allow the cost of DeepSeek' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Use DeepSeek when others are at their limit?' })).getByRole('button', { name: 'Allow DeepSeek' }))
    await waitFor(() => expect(server.saved().claude![2]!.paid?.rev).toBe(2))
    await waitFor(() => expect(d.queryByText(/^The key was changed/)).toBeNull())
    await expect(d.names()).toEqual(['Claude', 'Claude (work)', 'DeepSeek'])
  },
}

export const TwoTabs: Story = {
  ...shows({ order: THREE }),
  name: 'When another tab saves, the open dialog shows the new order',
  play: async ({ canvasElement }) => {
    const d = await opened(canvasElement)
    server.otherTab({ claude: [{ source: WORK.source }, { source: HOME.source }] })
    await waitFor(() => expect(d.names()).toEqual(['Claude (work)', 'Claude']))
    await expect(server.sent).toEqual([])
    await userEvent.click(d.getByRole('button', { name: 'Move Claude up' }))
    await waitFor(() => expect(sources(server.saved())).toEqual([HOME.source, WORK.source]))
  },
}

export const TwoTabsBehind: Story = {
  ...shows({ order: THREE, hears: false }),
  name: 'A change over an order that another tab changed is not saved, and the dialog says so',
  play: async ({ canvasElement }) => {
    const d = await opened(canvasElement)
    server.otherTab({ claude: [{ source: WORK.source }] })
    await userEvent.click(d.getByRole('button', { name: 'Move DeepSeek up' }))
    await expect(await d.findByText('The order was changed in another tab or on another device. This is the newest one. Make your change again if you still want it.')).toBeVisible()
    await expect(d.names()).toEqual(['Claude (work)'])
    await expect(server.saved()).toEqual({ claude: [{ source: WORK.source }] })
  },
}

export const NotSaved: Story = {
  ...shows({ order: THREE, fails: true }),
  name: 'A change that couldn’t be saved is taken back',
  play: async ({ canvasElement }) => {
    const d = await opened(canvasElement)
    await userEvent.click(d.getByRole('button', { name: 'Move Claude down' }))
    await expect(await d.findByText('Legan couldn’t save this change. Check your connection, then try again.')).toBeVisible()
    await expect(d.names()).toEqual(['Claude', 'Claude (work)', 'DeepSeek'])
  },
}

const view = { play: async ({ canvasElement }: { canvasElement: HTMLElement }) => { await opened(canvasElement) } }
const SHOWN = { accounts: [{ ...HOME, ...RESTS }, { ...WORK, state: 'offline' as const }, KEY, LOCAL], order: THREE }
export const DialogView: Story = { ...shows(SHOWN), ...view, name: 'The order of accounts' }
export const DialogDark: Story = { ...shows(SHOWN), ...view, name: 'The order of accounts, dark', globals: { theme: 'dark' } }
export const DialogPhone: Story = { ...inFrame('pages-router-order--dialog-view', 390, 'The order of accounts on a phone'), name: 'The order of accounts on a phone' }
const LONG_NAME = 'ProductionAndPublishingAccountWithALongUnbrokenNameAndNoSpaces'
export const LongNames: Story = {
  ...shows({ accounts: [{ ...HOME, ...RESTS, label: LONG_NAME, computers: ['Design team laptop for the winter catalogue and the spring collection', 'Desktop'] }, WORK, { ...KEY, rev: 2, label: `${LONG_NAME}2` }], order: THREE }), ...view,
  name: 'The order of accounts with long names',
}
export const LongNamesPhone: Story = { ...inFrame('pages-router-order--long-names', 320, 'Long names in the order on a phone'), name: 'The order of accounts with long names on a phone' }

const REACHED = { ...CLAUDE, state: 'limit' as const, windows: [left('five_hour', 0, at(18, 16)), left('seven_day', 71, at(21, 9))] }
const HUB = { path: '/router/hub/desktop?open=account%3Aclaude', accounts: [REACHED, CHATGPT, DEEPSEEK] }
export const PaneAtLimit: Story = {
  ...shows({ accounts: [{ ...HOME, ...RESTS }, KEY], order: { claude: [{ source: HOME.source }, PAID] } }, HUB),
  name: 'An account at its limit says where new work goes, and so does the hub',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('New work for Claude Code goes to DeepSeek until Claude is back.')).toBeVisible()
    await expect(await c.findByText('Claude’s five-hour limit is used up. New work for Claude Code goes to DeepSeek until 4:00 PM.')).toBeVisible()
    await opened(canvasElement)
  },
}
const OPENAI = one('codex/hub/desktop', 'OpenAI key', { agent: 'codex', account: 'openai', costs: true, rev: 1 })
export const PaneOfCodex: Story = {
  ...shows({ accounts: [...ACCOUNTS, OPENAI], order: { codex: [{ source: CHATGPT.source! }, { source: OPENAI.source, account: 'openai', paid: { at: at(1), rev: 1 } }] } }, {
    path: '/router/hub/desktop?open=account%3Aopenai', accounts: [CHATGPT, held('openai', 'OpenAI key', { kind: 'key', agent: null, who: null, plan: null, source: null })],
    hubs: [hubOf('desktop', undefined, { accounts: [{ id: 'openai', label: 'OpenAI key', kind: 'key', form: 'responses', on: true }] })],
  }),
  name: 'A key of the hub that works with Codex says what happens at its limit, and opens the order for Codex',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('OpenAI key is used when the accounts before it in your order have reached their limits.')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Change order: Codex' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Order of accounts for Codex' })).toBeVisible())
  },
}
export const PaneNextAway: Story = {
  ...shows({ accounts: [{ ...HOME, ...RESTS }, { ...WORK, state: 'offline' }, KEY], order: THREE }, HUB),
  name: 'When the next account can’t work now, the account and the hub say that work waits there',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('New work for Claude Code goes to Claude (work) until Claude is back. The computer of Claude (work) is offline, so work waits there until it’s on again.')).toBeVisible()
    await expect(await c.findByText('Claude’s five-hour limit is used up. New work for Claude Code goes to Claude (work) until 4:00 PM. The computer of Claude (work) is offline, so work waits there until it’s on again.')).toBeVisible()
  },
}
export const RowsSkipped: Story = {
  ...shows({ accounts: [HOME, WORK, { ...KEY, rev: 2 }], order: THREE }),
  name: 'What goes where doesn’t say that a skipped key is used',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Claude, then Claude (work). Legan skips DeepSeek until you say yes to the cost.')).toBeVisible()
  },
}
export const PaneOfMember: Story = {
  ...shows({ accounts: [{ ...HOME, ...RESTS }, KEY], member: true }, HUB),
  name: 'Where a person can’t save the order, nothing about it shows',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText(/^Claude’s five-hour limit is used up/)).toBeVisible()
    await expect(c.queryByText('At its limit')).toBeNull()
    await expect(c.queryByRole('button', { name: 'Change order: Claude Code' })).toBeNull()
  },
}
export const PaneNoOrder: Story = {
  ...shows({ accounts: [{ ...HOME, ...RESTS }, KEY] }, HUB),
  name: 'Without an order, an account at its limit says that new work waits',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('New work waits until Claude is back.')).toBeVisible()
    await expect(c.queryByText(/goes to DeepSeek/)).toBeNull()
  },
}
