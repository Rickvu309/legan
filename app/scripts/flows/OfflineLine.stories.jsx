import { expect, userEvent, waitFor, within } from 'storybook/test'
import { update } from '../../src/lib/store.js'
import { fakeSaveState, showSaveState } from '../../src/lib/remote/testing/saveState.js'
import { page } from '../../src/pages/StoryPage.jsx'

export default { title: 'Checks/Offline line', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

let current = null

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
    await expect(fits()).toBe(true)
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
