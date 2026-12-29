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
import { NOW, scripted } from './testing/day.ts'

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

const server = { isBusy: false }

function Shown({ given }: { given: (source: Source) => Partial<Source> }) {
  const [source] = useState(() => {
    reset()
    update(s => ({ session: { ...s.session, signedIn: true } }))
    navigate('/bot', { replace: true })
    server.isBusy = true
    const from = scripted()
    return { ...from, ...given(from) }
  })
  return <OverlayHost><WorkspaceFrame area="home" sidebar={<HomeSidebar />}><Bot source={source} /></WorkspaceFrame></OverlayHost>
}

const ready = (canvasElement: HTMLElement) => waitFor(() => expect(canvasElement.querySelectorAll('.as-msg')).toHaveLength(40), { timeout: 8000 })
const openSettings = async (canvasElement: HTMLElement) => userEvent.click(await within(canvasElement).findByRole('button', { name: 'Bot settings' }))

export const SearchBusy: Story = {
  render: () => <Shown given={({ search }) => ({ search: (words, before) => (server.isBusy ? Promise.reject(busy()) : search(words, before)) })} />,
  name: 'Search, while Legan is slow to answer',
  play: async ({ canvasElement }) => {
    await ready(canvasElement)
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Search messages' }))
    await userEvent.type(await canvas.findByRole('searchbox', { name: 'Search messages' }), 'caterer')
    const alert = await canvas.findByRole('alert')
    await expect(alert).toHaveTextContent(BUSY)
    await expect(alert).not.toHaveTextContent('connection')
    server.isBusy = false
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    await expect(await canvas.findByRole('list', { name: 'Messages found' })).toBeVisible()
  },
}

export const SettingsBusy: Story = {
  render: () => <Shown given={({ notices }) => ({ notices: () => (server.isBusy ? Promise.reject(busy()) : notices()) })} />,
  name: 'Bot settings, while Legan is slow to answer',
  play: async ({ canvasElement }) => {
    await openSettings(canvasElement)
    const canvas = within(canvasElement)
    const alert = await canvas.findByRole('alert')
    await expect(alert).toHaveTextContent('Couldn’t load Bot settings')
    await expect(alert).toHaveTextContent(BUSY)
    await expect(alert).not.toHaveTextContent('connection')
    server.isBusy = false
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(canvas.getByRole('heading', { name: 'Notices' })).toBeVisible())
  },
}

export const SettingNotSaved: Story = {
  render: () => <Shown given={() => ({ changeNotices: () => Promise.reject(broke()) })} />,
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
  render: () => <Shown given={() => ({ day: () => Promise.reject(broke()) })} />,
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
