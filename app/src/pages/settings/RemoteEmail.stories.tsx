import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, pageParameters } from '../StoryPage.tsx'
import { atClock } from '../../design-system/testing/clock.ts'
import { reset, update } from '../../lib/store.ts'
import { standInChannels } from '../../lib/remote/testing/channels.ts'
import { RemoteEmail, RemoteTelegram } from './remoteChannelPages.tsx'
import type { HeldMail as HeldItem } from './remoteChannels.ts'
import './icons.ts'
import './settings.css'

const meta = {
  title: 'Pages/Settings remote email',
  id: 'pages-remote-email',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

type StandInHeld = NonNullable<Parameters<typeof standInChannels>[0]['held']>[number]

type Char = { ch: string; top: number | null; left: number | null }

type Break = { before: string; next: string; left: number }

const asStandIn = (held: HeldItem[]): StandInHeld[] => held as StandInHeld[]

const asText = (node: Node): Text => node as Text

const STRANGER = 'mara@northwind-legal.example'
const HELD_NOW = '2026-12-18T18:00:00+07:00'

const HELD: HeldItem[] = [
  { id: 'held_1', from: { address: STRANGER, name: 'Mara Quill' }, subject: 'Quote for the spring move', at: '2026-12-18T09:40:00.000Z', reason: 'unknown_sender' },
  { id: 'held_2', from: { address: 'ines@birchfield.example', name: 'Ines Varga' }, subject: null, at: '2026-12-18T08:15:00.000Z', reason: 'dmarc' },
  { id: 'held_3', from: null, subject: 'Meeting recap', at: '2026-12-17T16:05:00.000Z', reason: 'malformed' },
  { id: 'held_4', from: { address: 'scans@copyhouse.example', name: null }, subject: 'Signed lease, all pages', at: '2026-12-17T11:30:00.000Z', reason: 'too_large' },
  { id: 'held_5', from: { address: 'billing@paylane.example', name: 'Paylane Billing' }, subject: 'Your invoice is ready', at: '2026-12-16T14:20:00.000Z', reason: 'dmarc' },
  { id: 'held_6', from: { address: 'relay@oddmail.example', name: null }, subject: 'Fwd: notes', at: '2026-12-15T10:00:00.000Z', reason: 'malformed' },
]

function stubChannels(allowed: string[] = []) {
  reset()
  return standInChannels({ address: 'requests@in.example.test', senders: ['ops@harbor-studio.example', ...allowed].map(address => ({ address, status: 'allowed' })), held: asStandIn(HELD) })
}

export const HeldMail: Story = {
  name: 'Held mail, one row per reason',
  beforeEach: [atClock(HELD_NOW), () => stubChannels()],
  render: () => <div className="s-panel" style={{ height: '100dvh', overflow: 'auto' }}><RemoteEmail /></div>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const section = await c.findByRole('region', { name: 'Held mail' })
    await within(section).findByText('Quote for the spring move')
    const rows = [...section.querySelectorAll('.setlist-label')]
    await expect(rows.map(r => r.textContent)).toEqual(['Quote for the spring move', 'No subject', 'Meeting recap', 'Signed lease, all pages', 'Your invoice is ready', 'Fwd: notes'])
    await expect(within(section).getByText(/Unknown sender/)).toBeVisible()
    const ink = (el: Element) => getComputedStyle(el).color
    await expect(ink(within(section).getByText('No subject'))).not.toBe(ink(within(section).getByText('Quote for the spring move')))
    for (const word of ['unknown_sender', 'dmarc', 'too_large', 'malformed']) await expect(section.textContent).not.toContain(word)
    const allow = within(section).getAllByRole('button', { name: 'Allow this sender' })
    await expect(allow).toHaveLength(1)
    const row = allow[0]!.closest<HTMLElement>('.setlist-row')
    await expect(row).toHaveTextContent('Quote for the spring move')
    await userEvent.click(allow[0]!)
    await expect(await within(row!).findByText('Waiting for confirmation')).toBeVisible()
    await expect(within(section).queryByRole('button', { name: 'Allow this sender' })).toBeNull()
    await expect(section.querySelectorAll('.setlist-label')).toHaveLength(6)
  },
}

export const HeldMailToSendAgain: Story = {
  name: 'Held mail, after its sender is allowed',
  beforeEach: [atClock(HELD_NOW), () => stubChannels()],
  render: () => <div className="s-panel" style={{ height: '100dvh', overflow: 'auto' }}><RemoteEmail /></div>,
  play: async ({ canvasElement }) => {
    const section = await within(canvasElement).findByRole('region', { name: 'Held mail' })
    const press = await within(section).findByRole('button', { name: 'Allow this sender' })
    await expect(within(section).queryByText(/send the request again/)).toBeNull()
    await userEvent.click(press)
    const next = await within(section).findByText('Confirm the address, then send the request again. Mail that was held doesn’t start by itself.')
    await expect(next).toBeVisible()
    await expect(next.closest('.setlist-row')).toHaveTextContent('Quote for the spring move')
    await expect(within(section).getAllByText(/send the request again/)).toHaveLength(1)
  },
}

export const HeldMailOfAnAllowedSender: Story = {
  name: 'Held mail, its sender is confirmed',
  beforeEach: [atClock(HELD_NOW), () => stubChannels([STRANGER])],
  render: () => <div className="s-panel" style={{ height: '100dvh', overflow: 'auto' }}><RemoteEmail /></div>,
  play: async ({ canvasElement }) => {
    const section = await within(canvasElement).findByRole('region', { name: 'Held mail' })
    await expect(await within(section).findByText('If you still need this, send the request again. Mail that was held doesn’t start by itself.')).toBeVisible()
    await expect(within(section).queryByRole('button', { name: 'Allow this sender' })).toBeNull()
  },
}

const LINKED_BOT = { username: 'northwind_requests_bot', connectedAt: '2026-12-17T08:00:00.000Z', linked: { username: 'ines_varga', linkedAt: '2026-12-17T08:05:00.000Z' }, startUrl: null }

type Points = NonNullable<Parameters<typeof standInChannels>[0]['points']>

const botPage = (name: string, { bot = LINKED_BOT, points = 'here', conversation = true }: { bot?: object; points?: Points; conversation?: boolean }): Story => ({
  name,
  beforeEach: [atClock(HELD_NOW), () => {
    reset()
    update({ conversation })
    return standInChannels({ address: 'requests@in.example.test', telegram: { available: true, bot }, points })
  }],
  render: () => <div className="s-panel" style={{ height: '100dvh', overflow: 'auto' }}><RemoteTelegram /></div>,
})

const telegramPage = (name: string, conversation: boolean, rule: RegExp): Story => ({
  ...botPage(name, { conversation }),
  play: async ({ canvasElement }) => {
    const label = await within(canvasElement).findByText('Messages')
    await expect(label.closest('.setlist-row')).toHaveTextContent(rule)
  },
})

export const LinkedTelegram: Story = telegramPage('Telegram, linked', false, /Any other message adds to your newest task/)
export const LinkedTelegramConversation: Story = telegramPage('Telegram, linked, with the conversation', true, /Ask a question or send a request\. Reply to a Legan message about an issue to add to it\./)

const AWAY = 'Messages to this bot don’t reach Legan'

export const TelegramElsewhere: Story = {
  ...botPage('Telegram, the bot sends its messages somewhere else, until it is connected again', { points: 'elsewhere' }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement)
    await expect(await page.findByText(AWAY)).toBeVisible()
    await expect(page.getByText('Not receiving messages')).toBeVisible()
    await userEvent.type(page.getByRole('textbox', { name: 'Bot token' }), '7000123456:invented')
    await userEvent.click(page.getByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(page.queryByText(AWAY)).toBeNull())
    await expect(page.getByText('Connected')).toBeVisible()
    await expect(page.queryByRole('textbox', { name: 'Bot token' })).toBeNull()
  },
}

export const TelegramUnknown: Story = {
  ...botPage('Telegram did not say where the bot sends its messages', { points: 'unknown' }),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Connected')).toBeVisible()
    await expect(within(canvasElement).queryByText(AWAY)).toBeNull()
  },
}

export const TelegramLongName: Story = botPage('Telegram, a bot with a long name sends its messages somewhere else', { points: 'elsewhere', bot: { ...LINKED_BOT, username: 'Phong_Hop_Khach_Hang_Quy_Bon_bot', linked: { ...LINKED_BOT.linked, username: 'nguyen_thi_ngoc_huyen_truong_ban' } } })
export const TelegramLongNamePhone: Story = {
  ...inFrame('pages-remote-email--telegram-long-name', 320, 'Telegram, a bot with a long name, on a small phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-remote-email--telegram-long-name', found => found.querySelector('.callout'))
    await doc.fonts.ready
    for (const part of doc.querySelectorAll<HTMLElement>('.callout-body, .setlist-label, .setlist-note, .s-val, .setlist-control > *')) {
      const text = doc.createRange()
      text.selectNodeContents(part)
      const box = part.closest('.callout, .setlist-card')!.getBoundingClientRect()
      await expect(text.getBoundingClientRect().right, part.textContent).toBeLessThanOrEqual(box.right + 1)
    }
  },
}

const LONG_SENDER = 'delivered+northwind-accept1219b@mail.example.dev'
const BEFORE = '+-_./'

const breaksIn = (el: Element) => {
  const doc = el.ownerDocument
  const walker = doc.createTreeWalker(el, 4)
  const chars: Char[] = []
  for (let found = walker.nextNode(); found; found = walker.nextNode()) {
    const node = asText(found)
    for (let i = 0; i < node.length; i++) {
      const range = doc.createRange()
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      const rect = range.getClientRects()[0]
      chars.push({ ch: node.data[i]!, top: rect?.top ?? null, left: rect?.left ?? null })
    }
  }
  const breaks: Break[] = []
  let last: number | null = null
  chars.forEach((c, i) => {
    if (c.top == null) return
    if (last != null && c.top > last + 2) breaks.push({ before: chars.slice(0, i).map(x => x.ch).join(''), next: c.ch, left: c.left! })
    last = c.top
  })
  return breaks
}

export const SenderLongAddress: Story = {
  name: 'An allowed sender with a long address',
  beforeEach: () => {
    reset()
    return standInChannels({ address: 'requests@in.example.test', senders: [{ address: LONG_SENDER, status: 'allowed' }], held: [] })
  },
  render: () => <div className="s-panel" style={{ height: '100dvh', overflow: 'auto' }}><RemoteEmail /></div>,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText((_, el) => !!el?.classList.contains('setlist-label') && el.textContent === LONG_SENDER)
    await expect(within(canvasElement).getByRole('region', { name: 'Allowed senders' })).toHaveTextContent('Add only your own addresses. Work from these runs on your AI plan.')
  },
}

export const SenderLongAddressAt320: Story = {
  ...inFrame('pages-remote-email--sender-long-address', 320, 'A long sender address at 320'),
  name: 'At 320 a long sender address breaks before + - _ . or after its @, keeps its domain whole, beside Allowed and its menu',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-remote-email--sender-long-address', (found: Document) => [...found.querySelectorAll('.setlist-label')].some(el => el.textContent === LONG_SENDER))
    const label = [...doc.querySelectorAll('.setlist-label')].find(el => el.textContent === LONG_SENDER)!
    await expect(label.textContent).toBe(LONG_SENDER)
    const breaks = breaksIn(label)
    await expect(breaks.length, 'the address wraps at 320').toBeGreaterThan(0)
    for (const { before, next, left } of breaks) {
      await expect(before.endsWith('@') || BEFORE.includes(next), `the address breaks after its @ or before a mark, not between "${before.slice(-12)}" and "${next}"`).toBe(true)
      await expect(before.length, 'the domain after the @ stays whole').toBeLessThanOrEqual(LONG_SENDER.indexOf('@') + 1)
      await expect(Math.abs(left - label.getBoundingClientRect().left), `the line after "${before.slice(-12)}" starts at the address's left edge`).toBeLessThanOrEqual(1)
    }
    const row = label.closest<HTMLElement>('.setlist-row')!
    const right = label.getBoundingClientRect().right
    for (const el of [within(row).getByText('Allowed'), within(row).getByRole('button', { name: `Actions for ${LONG_SENDER}` })]) {
      await expect(el.getBoundingClientRect().left, `${el.textContent || el.getAttribute('aria-label')} stays beside the address`).toBeGreaterThanOrEqual(right - 1)
    }
  },
}
