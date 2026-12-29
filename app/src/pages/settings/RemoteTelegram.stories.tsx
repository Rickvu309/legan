import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, pageParameters } from '../StoryPage.tsx'
import { OverlayHost } from '../../design-system/index.ts'
import { atClock, STORY_NOW } from '../../design-system/testing/clock.ts'
import { reset } from '../../lib/store.ts'
import { standInChannels } from '../../lib/remote/testing/channels.ts'
import { RemoteTelegram } from './remoteChannelPages.tsx'
import './icons.ts'
import './settings.css'

const meta = {
  title: 'Pages/Settings remote Telegram',
  id: 'pages-remote-telegram',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const START_URL = 'https://t.me/northwind_requests_bot?start=example'
const WAITING_BOT = { username: 'northwind_requests_bot', connectedAt: '2026-12-17T08:00:00.000Z', linked: null, startUrl: START_URL }

const stepsPage = (bot: object | null): Story => ({
  beforeEach: [atClock(STORY_NOW), () => {
    reset()
    return standInChannels({ address: 'requests@in.example.test', telegram: { available: true, bot } })
  }],
  render: () => <OverlayHost><div className="s-panel" style={{ height: '100dvh', overflow: 'auto' }}><RemoteTelegram /></div></OverlayHost>,
})

const copiesLink = (step: string, opens: string, link: string): NonNullable<Story['play']> => async ({ canvasElement }) => {
  const page = within(canvasElement)
  const row = (await page.findByText(step)).closest<HTMLElement>('.setlist-row')!
  await expect(within(row).getByRole('link', { name: opens })).toHaveAttribute('href', link)
  await expect(page.getAllByRole('button', { name: 'Copy link' }), 'one link to copy at a time').toHaveLength(1)
  const copied: string[] = []
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { copied.push(text) } }, configurable: true })
  try {
    await userEvent.click(within(row).getByRole('button', { name: 'Copy link' }))
    await waitFor(() => expect(copied).toEqual([link]))
    await waitFor(() => expect(screen.getByText('Link copied')).toBeVisible())
  } finally {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
}

export const MakeBotStill: Story = { ...stepsPage(null), name: 'Telegram, no bot yet' }

export const MakeBotCopy: Story = {
  ...MakeBotStill,
  name: 'Telegram, the link to BotFather can be copied for the phone',
  play: copiesLink('1. Make a bot', 'Open BotFather', 'https://t.me/BotFather'),
}

export const StartChatStill: Story = { ...stepsPage(WAITING_BOT), name: 'Telegram, waiting for Start' }

export const StartChatCopy: Story = {
  ...StartChatStill,
  name: 'Telegram, the link that starts the chat can be copied for the phone',
  play: copiesLink('3. Start the chat', 'Start in Telegram', START_URL),
}

const fitsAt320 = (id: string, step: string, opens: string): Story => ({
  ...inFrame(id, 320, 'Telegram steps at 320'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, found => [...found.querySelectorAll('.setlist-label')].some(label => label.textContent === step))
    await doc.fonts.ready
    const row = [...doc.querySelectorAll('.setlist-label')].find(label => label.textContent === step)!.closest<HTMLElement>('.setlist-row')!
    const edge = row.getBoundingClientRect().right
    for (const part of [within(row).getByRole('link', { name: opens }), within(row).getByRole('button', { name: 'Copy link' })]) await expect(part.getBoundingClientRect().right, `${part.textContent} stays inside its row`).toBeLessThanOrEqual(edge)
    await expect(doc.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
})

export const MakeBotPhone: Story = { ...fitsAt320('pages-remote-telegram--make-bot-still', '1. Make a bot', 'Open BotFather'), name: 'Telegram, no bot yet, 320 px' }
export const StartChatPhone: Story = { ...fitsAt320('pages-remote-telegram--start-chat-still', '3. Start the chat', 'Start in Telegram'), name: 'Telegram, waiting for Start, 320 px' }
