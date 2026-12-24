import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import { Frame, OverlayHost } from '../../design-system/index.ts'
import { atClock } from '../../design-system/testing/clock.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { reset, update } from '../../lib/store.ts'
import { frameReady, inFrame, pageParameters } from '../StoryPage.tsx'
import { Bot } from './Bot.tsx'
import { BotSidebar } from './BotSidebar.tsx'
import type { Source } from './conversation.ts'
import { NOW, scripted } from './testing/day.ts'

function InOwnFrame({ source, at }: { source: Source; at: string }) {
  useState(() => {
    reset()
    update(state => ({ session: { ...state.session, signedIn: true } }))
    navigate(at, { replace: true })
  })
  return <OverlayHost><Frame sidebar={<BotSidebar />}><Bot source={source} /></Frame></OverlayHost>
}

const show = (source: () => Source, at = '/bot') => ({
  render: function Shown() {
    const [from] = useState(source)
    return <InOwnFrame source={from} at={at} />
  },
})

const sidebar = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('complementary', { name: 'Bot' }))
const link = async (canvasElement: HTMLElement, name: string) => (await sidebar(canvasElement)).getByRole('link', { name })

export default {
  title: 'Pages/Bot frame',
  tags: ['!autodocs'],
  parameters: pageParameters,
  beforeEach: atClock(NOW.toISOString()),
  ...show(() => scripted()),
} satisfies Meta

type Story = StoryObj

export const OwnFrame: Story = {
  name: 'Bot in its own frame',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('textbox', { name: 'Message Legan' })).toBeEnabled()
    await expect(await link(canvasElement, 'Conversation')).toHaveAttribute('aria-current', 'page')
    await expect(await link(canvasElement, 'Task')).toBeVisible()
    await userEvent.click((await sidebar(canvasElement)).getByRole('button', { name: /^Account: / }))
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /Log out/ })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  },
}

export const Dark: Story = { globals: { theme: 'dark' } }

export const Panes: Story = {
  name: 'All work and Settings open beside the conversation, and Back closes them',
  play: async ({ canvasElement }) => {
    const page = within(canvasElement)
    await userEvent.click(await link(canvasElement, 'All work'))
    await expect(await page.findByRole('complementary', { name: 'All work' })).toBeVisible()
    await expect(await link(canvasElement, 'All work')).toHaveAttribute('aria-current', 'page')
    await userEvent.click(await link(canvasElement, 'Settings'))
    await expect(await page.findByRole('complementary', { name: 'Bot settings' })).toBeVisible()
    await expect(getRoute().query['open']).toBe('settings')
    history.back()
    await expect(await page.findByRole('complementary', { name: 'All work' })).toBeVisible()
    history.back()
    await waitFor(() => expect(page.queryByRole('complementary', { name: 'All work' })).toBeNull())
    await expect(await link(canvasElement, 'Conversation')).toHaveAttribute('aria-current', 'page')
  },
}

export const Reloaded: Story = {
  ...show(() => scripted(), '/bot?open=settings'),
  name: 'An address with Settings open shows them at once',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('complementary', { name: 'Bot settings' })).toBeVisible()
    await expect(await link(canvasElement, 'Settings')).toHaveAttribute('aria-current', 'page')
  },
}

export const Off: Story = {
  ...show(() => scripted({ state: { account: 'story', on: false, until: null, answering: null } })),
  name: 'With the conversation off the frame stays and there is no box to write in',
  play: async ({ canvasElement }) => {
    await expect(await link(canvasElement, 'Settings')).toBeVisible()
    await waitFor(() => expect(canvasElement.querySelector('.bot-body')).not.toHaveTextContent('Loading Bot'))
    await expect(within(canvasElement).queryByRole('textbox')).toBeNull()
  },
}

export const Phone: Story = {
  ...inFrame('pages-bot-frame--own-frame-phone', 390, 'Bot in its own frame on a phone'),
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-bot-frame--own-frame-phone', found => found.querySelector('.side-toggle'))
    win.document.querySelector<HTMLElement>('.side-toggle')!.click()
    const drawer = within(await within(doc.body).findByRole('dialog', { name: 'Bot' }))
    await waitFor(() => expect(drawer.getByRole('button', { name: /^Account: / })).toBeVisible())
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  },
}

export const OwnFramePhone: Story = { name: 'The page inside the phone' }
