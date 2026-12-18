import { useEffect, useState } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { EmptyState, Frame, Panel } from './design-system'
import { fakeSaveState, showSaveState } from './lib/remote/testing/saveState.js'
import { update } from './lib/store.js'
import { page } from './pages/StoryPage.jsx'
import { BACK_ONLINE_TEXT, OFFLINE_TEXT, OfflineLine } from './OfflineLine.jsx'

const navigation = { current: 'home', items: [{ id: 'home', icon: 'railHome', label: 'Home' }, { id: 'inbox', icon: 'railInbox', label: 'Inbox' }] }

function Page({ online, grace = 0, onReady }) {
  const [fake] = useState(() => {
    const made = fakeSaveState({ online, waiting: online ? 0 : 2 })
    showSaveState(made)
    return made
  })
  useEffect(() => {
    onReady?.(fake)
    return () => showSaveState(null)
  }, [fake, onReady])
  return (
    <>
      <OfflineLine grace={grace} />
      <Frame style={{ height: 'min(100dvh - var(--offline-line-height), 640px)' }} navigation={navigation}>
        <Panel title="My issues"><EmptyState title="No issues assigned to you" /></Panel>
      </Frame>
    </>
  )
}

let current = null
const keep = fake => { current = fake }

export default {
  title: 'App/Offline line',
  component: OfflineLine,
  parameters: { layout: 'fullscreen', docs: { description: { component: 'One quiet line across the top of every page when Legan has been offline for a few seconds. The page moves down by its height, so it covers no control, and it leaves when the connection is back.' } } },
}

export const Offline = {
  render: () => <Page online={false} />,
  play: async ({ canvasElement }) => {
    const status = within(canvasElement.ownerDocument.body).getByRole('status')
    await waitFor(() => expect(status).toHaveTextContent(OFFLINE_TEXT))
    await waitFor(() => expect(document.documentElement).toHaveAttribute('data-offline'))
  },
}

export const Online = {
  render: () => <Page online />,
  play: async ({ canvasElement }) => {
    const status = within(canvasElement.ownerDocument.body).getByRole('status')
    await expect(status).toHaveTextContent('')
    await expect(document.documentElement).not.toHaveAttribute('data-offline')
  },
}

export const ArrivesAndLeaves = {
  render: () => <Page online grace={300} onReady={keep} />,
  play: async ({ canvasElement, step }) => {
    const status = within(canvasElement.ownerDocument.body).getByRole('status')
    await step('a short drop shows nothing', async () => {
      current.set({ online: false })
      await new Promise(resolve => setTimeout(resolve, 100))
      current.set({ online: true })
      await new Promise(resolve => setTimeout(resolve, 400))
      await expect(status).toHaveTextContent('')
    })
    await step('a drop past the grace period shows the line and moves the page down', async () => {
      current.set({ online: false, waiting: 1 })
      await waitFor(() => expect(status).toHaveTextContent(OFFLINE_TEXT))
      await waitFor(() => expect(document.documentElement).toHaveAttribute('data-offline'))
    })
    await step('the line clears when the connection is back, and says so once', async () => {
      current.set({ online: true, waiting: 0 })
      await waitFor(() => expect(status).toHaveTextContent(BACK_ONLINE_TEXT), { timeout: 2000 })
      await waitFor(() => expect(document.documentElement).not.toHaveAttribute('data-offline'))
      await expect(getComputedStyle(canvasElement.ownerDocument.querySelector('.offline-line')).transform).not.toBe('none')
    })
  },
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const THREAD = 'story-offline'

function workThread() {
  current = fakeSaveState({ online: true })
  showSaveState(current)
  const at = new Date(Date.now() - 60_000).toISOString()
  update(s => ({
    agentSessions: [{
      id: THREAD, issue: null, document: null, project: null, title: 'Sum the budget', creator: s.session.me, createdAt: at, seenAt: at,
      agent: 'claude', sessionId: null, plan: null, folder: 'work-story-offline',
      activities: [{ id: 'req-offline', requestId: 'req-offline', runId: 'run-offline', at, type: 'prompt', body: 'Sum the budget and tell me the total.' }],
      runs: [{ id: 'run-offline', state: 'done', startedAt: at, endedAt: at, agent: 'claude', model: 'sonnet' }],
    }, ...s.agentSessions],
  }))
  return '/workbench/' + THREAD
}

export const OnWorkWithAReplyHalfTyped = {
  ...page('/workbench', { setup: workThread }),
  parameters: { layout: 'fullscreen' },
  play: async ({ canvasElement, step }) => {
    const view = canvasElement.ownerDocument.defaultView
    const reply = await within(canvasElement).findByPlaceholderText('Reply…')
    await userEvent.click(reply)
    await userEvent.type(reply, 'The total looks right, but check the travel')
    const before = reply.getBoundingClientRect().top
    const fits = () => {
      const root = canvasElement.ownerDocument.scrollingElement
      return root.scrollHeight <= view.innerHeight && reply.getBoundingClientRect().bottom <= view.innerHeight
    }
    await step('offline: the line arrives after the grace period and the reply box moves down by its height only', async () => {
      current.set({ online: false, waiting: 1 })
      await pause(3600)
      await waitFor(() => expect(document.documentElement).toHaveAttribute('data-offline'))
      await pause(400)
      await expect(reply).toHaveFocus()
      await expect(reply).toHaveValue('The total looks right, but check the travel')
      await expect(Math.round(reply.getBoundingClientRect().top - before)).toBeLessThanOrEqual(28)
      await expect(fits()).toBe(true)
    })
    await step('online: the line leaves, the reply box returns and focus stays', async () => {
      current.set({ online: true, waiting: 0 })
      await waitFor(() => expect(document.documentElement).not.toHaveAttribute('data-offline'), { timeout: 2000 })
      await pause(400)
      await expect(reply).toHaveFocus()
      await expect(Math.round(Math.abs(reply.getBoundingClientRect().top - before))).toBeLessThanOrEqual(1)
      await expect(fits()).toBe(true)
    })
  },
}
