import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { OverlayHost } from '../../design-system/index.ts'
import { atClock } from '../../design-system/testing/clock.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { navigate } from '../../lib/router.ts'
import { reset, update } from '../../lib/store.ts'
import { HomeSidebar, WorkspaceFrame } from '../../shell/Shell.tsx'
import { pageParameters } from '../StoryPage.tsx'
import { Bot } from './Bot.tsx'
import type { Source } from './conversation.ts'
import { entry, NOW, scripted, talk } from './testing/day.ts'

export default {
  title: 'Pages/Bot when Legan answers with a failure',
  id: 'pages-bot-refused',
  tags: ['!autodocs'],
  parameters: pageParameters,
  beforeEach: atClock(NOW.toISOString()),
} satisfies Meta

type Story = StoryObj

const BUSY = 'Legan is taking too long to answer. Try again in a minute.'
const BROKE = 'Something went wrong on our side. Try again.'

const busy = () => new ApiError({ code: 'database_busy', message: BUSY, status: 503 })
const broke = () => new ApiError({ code: 'internal', message: BROKE, status: 500 })

function Shown({ given }: { given: Partial<Source> }) {
  const [source] = useState(() => {
    reset()
    update(s => ({ session: { ...s.session, signedIn: true } }))
    navigate('/bot', { replace: true })
    return { ...scripted(), ...given }
  })
  return <OverlayHost><WorkspaceFrame area="home" sidebar={<HomeSidebar />}><Bot source={source} /></WorkspaceFrame></OverlayHost>
}

const ready = (canvasElement: HTMLElement) => waitFor(() => expect(canvasElement.querySelectorAll('.as-msg')).toHaveLength(40), { timeout: 8000 })
const openSettings = async (canvasElement: HTMLElement) => userEvent.click(await within(canvasElement).findByRole('button', { name: 'Bot settings' }))

export const SearchBusy: Story = {
  render: () => <Shown given={{ search: () => Promise.reject(busy()) }} />,
  name: 'Search, while Legan is slow to answer',
  play: async ({ canvasElement }) => {
    await ready(canvasElement)
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Search messages' }))
    await userEvent.type(await canvas.findByRole('searchbox', { name: 'Search messages' }), 'caterer')
    const alert = await canvas.findByRole('alert')
    await expect(alert).toHaveTextContent(BUSY)
    await expect(alert).not.toHaveTextContent('connection')
  },
}

export const SettingsBusy: Story = {
  render: () => <Shown given={{ notices: () => Promise.reject(busy()) }} />,
  name: 'Bot settings, while Legan is slow to answer',
  play: async ({ canvasElement }) => {
    await openSettings(canvasElement)
    const canvas = within(canvasElement)
    const alert = await canvas.findByRole('alert')
    await expect(alert).toHaveTextContent('Couldn’t load Bot settings')
    await expect(alert).toHaveTextContent(BUSY)
    await expect(alert).not.toHaveTextContent('connection')
  },
}

export const SettingNotSaved: Story = {
  render: () => <Shown given={{ changeNotices: () => Promise.reject(broke()) }} />,
  name: 'A setting that Legan could not save says why',
  play: async ({ canvasElement }) => {
    await openSettings(canvasElement)
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Failed: At once' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Off' }))
    await waitFor(() => expect(screen.getByText(`Couldn’t save this setting. ${BROKE}`)).toBeVisible())
    await expect(canvas.getByRole('button', { name: 'Failed: At once' })).toBeVisible()
  },
}

export const DayNotLoaded: Story = {
  render: () => <Shown given={{ day: () => Promise.reject(broke()) }} />,
  name: 'A day that Legan could not look at says why',
  play: async ({ canvasElement }) => {
    await ready(canvasElement)
    await userEvent.click(within(canvasElement).getAllByRole('button', { name: /^Day actions, / }).at(-1)!)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete this day…' }))
    await waitFor(() => expect(screen.getByText(`Couldn’t load this day. ${BROKE}`)).toBeVisible())
    await expect(screen.queryByRole('alertdialog')).toBeNull()
    await expect(canvasElement.querySelectorAll('.as-msg')).toHaveLength(40)
  },
}

let releasePage = () => {}

function laterPage(): Source {
  const source = scripted({ entries: [
    entry({ at: new Date(2026, 2, 3), text: 'Book the garden room.' }),
    ...talk(300),
    entry({ at: NOW, text: 'The booking is confirmed.' }),
  ] })
  return { ...source, newer: async after => {
    await new Promise<void>(resolve => { releasePage = resolve })
    return source.newer(after)
  } }
}

export const LatestWhileLoading: Story = {
  render: () => <Shown given={laterPage()} />,
  name: 'Latest while later messages are loading',
  play: async ({ canvasElement }) => {
    await ready(canvasElement)
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Search messages' }))
    await userEvent.type(await canvas.findByRole('searchbox'), 'garden room')
    await userEvent.click(await canvas.findByRole('button', { name: /Book the garden room/ }))
    const pane = canvas.getByRole('region', { name: 'Conversation' })
    await waitFor(() => expect(pane.querySelector('[data-found]')).toBeVisible())
    pane.scrollTop = pane.scrollHeight
    await canvas.findByLabelText('Loading later messages')
    await userEvent.click(canvas.getByRole('button', { name: 'Latest' }))
    releasePage()
    await expect(await within(pane).findByText('The booking is confirmed.')).toBeVisible()
  },
}

let finishCheck = () => {}
let checking = false

function checkingComputer(): Partial<Source> {
  const source = scripted()
  checking = false
  let checks = 0
  return { state: async () => {
    const check = checking ? ++checks : 0
    if (check === 1) await new Promise<void>(resolve => { finishCheck = resolve })
    return { ...await source.state(), until: check === 2 ? 'your computer is on' : null }
  } }
}

export const ComputerStatus: Story = {
  render: () => <Shown given={checkingComputer()} />,
  name: 'When the computer goes offline',
  play: async ({ canvasElement }) => {
    await ready(canvasElement)
    checking = true
    const check = () => update(s => ({ computers: [...(s.computers ?? [])] }))
    check()
    check()
    const canvas = within(canvasElement)
    const message = 'I’ll answer when your computer is on.'
    await canvas.findByText(message)
    finishCheck()
    await userEvent.click(canvas.getByRole('textbox', { name: 'Message Legan' }))
    await expect(canvas.getByText(message)).toBeVisible()
  },
}
