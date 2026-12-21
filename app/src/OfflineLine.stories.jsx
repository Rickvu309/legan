import { useEffect, useState } from 'react'
import { expect, waitFor, within } from 'storybook/test'
import { EmptyState, Frame, Panel } from './design-system'
import { fakeSaveState, showSaveState } from './lib/remote/testing/saveState.ts'
import { BACK_ONLINE_TEXT, OFFLINE_TEXT, OfflineLine } from './OfflineLine.jsx'

const navigation = { current: 'home', items: [{ id: 'home', icon: 'railHome', label: 'Home' }, { id: 'inbox', icon: 'railInbox', label: 'Inbox' }] }

function Page({ online, grace = 0, onReady }) {
  const [fake] = useState(() => {
    const made = fakeSaveState({ online, waiting: online ? 0 : 2 })
    showSaveState(made)
    onReady?.(made)
    return made
  })
  useEffect(() => () => showSaveState(null), [fake])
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
  tags: ['!autodocs'],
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

export const OfflineOnANarrowScreen = {
  render: () => <Page online={false} />,
  play: async ({ canvasElement }) => {
    const line = canvasElement.querySelector('.offline-line')
    await waitFor(() => expect(document.documentElement).toHaveAttribute('data-offline'))
    line.style.width = '200px'
    const text = line.querySelector('.offline-line-text')
    await expect(text).toHaveTextContent(OFFLINE_TEXT)
    await expect(text.getBoundingClientRect().right).toBeLessThanOrEqual(line.getBoundingClientRect().right)
    await expect(text.scrollWidth).toBeGreaterThan(text.clientWidth)
    await expect(getComputedStyle(text).textOverflow).toBe('ellipsis')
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
