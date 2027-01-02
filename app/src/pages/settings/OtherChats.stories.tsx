import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, within } from 'storybook/test'
import type { OtherChats } from '../../../../shared/index.ts'
import { getState, update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'

const meta = { title: 'Pages/Other chats setting', id: 'pages-other-chats-setting', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const SETTINGS = '/settings/agents'
const LABEL = 'Your other chats that agents may use'
const set = (otherChats: string | undefined, here = true, on = true) => ({ setup: () => update(s => ({ subagentsHere: here, computer: { ...s.computer, subagents: { on }, otherChats: otherChats as OtherChats | undefined } })) })
const choice = (canvasElement: HTMLElement, value: string) => within(canvasElement).findByRole('button', { name: `${LABEL}: ${value}` })
const choose = async (canvasElement: HTMLElement, from: string, to: string) => {
  await userEvent.click(await choice(canvasElement, from))
  await userEvent.click(await screen.findByRole('menuitemradio', { name: to }))
}

export const Any: Story = {
  ...page(SETTINGS, set(undefined)),
  name: 'Any chat until the person chooses, and back again',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await choose(canvasElement, 'Any of my chats', 'Only chats I name')
    await expect(getState().computer.otherChats).toBe('named')
    await expect(c.getByText(/^An agent uses only the chats that you name with @/)).toBeVisible()
    await choose(canvasElement, 'Only chats I name', 'Any of my chats')
    await expect(getState().computer.otherChats).toBeUndefined()
    await expect(c.getByText(/^When your request needs it, an agent reads your other chats, asks them questions/)).toBeVisible()
  },
}

export const ReadingOnly: Story = {
  ...page(SETTINGS, set(undefined, true, false)),
  name: 'Any of my chats with sub-agents off',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/^When your request needs it, an agent reads your other chats\. What it reads/)).toBeVisible()
  },
}

export const AskReadingOnly: Story = {
  ...page(SETTINGS, set('ask', true, false)),
  name: 'Ask me first with sub-agents off',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/^Legan asks you before an agent reads another chat\. Until you say yes/)).toBeVisible()
  },
}

export const Named: Story = {
  ...page(SETTINGS, set('named')),
  name: 'Only chats that the person names',
  play: async ({ canvasElement }) => { await expect(await choice(canvasElement, 'Only chats I name')).toBeVisible() },
}

export const AskFirst: Story = {
  ...page(SETTINGS, set(undefined)),
  name: 'Ask me first says what needs a question and what doesn’t',
  play: async ({ canvasElement }) => {
    await choose(canvasElement, 'Any of my chats', 'Ask me first')
    await expect(getState().computer.otherChats).toBe('ask')
    await expect(within(canvasElement).getByText(/^Legan asks you before an agent reads another chat, asks it a question or gives it work/)).toBeVisible()
  },
}

export const AskFirstStill: Story = { ...page(SETTINGS, set('ask')), name: 'Ask me first, still' }

export const AskFirstDark: Story = { ...page(SETTINGS, set('ask')), name: 'Ask me first, dark', globals: { theme: 'dark' } }

export const OfALaterLegan: Story = {
  ...page(SETTINGS, set('later')),
  name: 'A value that this Legan does not know shows as only named chats, and stays',
  play: async ({ canvasElement }) => {
    await expect(await choice(canvasElement, 'Only chats I name')).toBeVisible()
    await expect(getState().computer.otherChats).toBe('later')
  },
}

export const NotHere: Story = {
  ...page(SETTINGS, set(undefined, false)),
  name: 'A workspace whose agents have no other chats shows nothing',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('heading', { level: 1, name: 'AI & agents' })).toBeVisible()
    await expect(c.queryByText('Your other chats')).toBeNull()
  },
}
