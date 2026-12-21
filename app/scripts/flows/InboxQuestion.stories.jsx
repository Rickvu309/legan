import { expect, waitFor, within } from 'storybook/test'
import { getState, update } from '../../src/lib/store.ts'
import { page } from '../../src/pages/StoryPage.tsx'

export default { title: 'Checks/Inbox question', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const at = new Date().toISOString()
const question = { id: 'n-question', issue: 'MKT-1', session: 'brief', who: 'legan', kind: 'agent', outcome: 'waiting_input', line: 'Legan needs your input', at, read: false, archived: false, snoozed: null }
const finished = { id: 'n-finished', issue: 'MKT-1', session: 'brief', who: 'legan', kind: 'agent', outcome: 'finished', line: 'Legan finished', at, read: false, archived: false, snoozed: null }
const unread = id => getState().inbox.find(n => n.id === id)?.read === false

export const AQuestionStaysUnreadWhenSeen = {
  ...page('/inbox/n-question', { setup: () => update(s => ({ inbox: [question, ...s.inbox] })) }),
  play: async ({ canvasElement }) => {
    const list = within(await within(canvasElement).findByRole('listbox', { name: 'Notifications' }))
    await waitFor(() => expect(list.getAllByRole('option').some(row => row.getAttribute('aria-selected') === 'true')).toBe(true))
    await new Promise(resolve => setTimeout(resolve, 300))
    await expect(unread('n-question')).toBe(true)
  },
}

export const AFinishedNoticeIsReadWhenSeen = {
  ...page('/inbox/n-finished', { setup: () => update(s => ({ inbox: [finished, ...s.inbox] })) }),
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('listbox', { name: 'Notifications' })
    await waitFor(() => expect(unread('n-finished')).toBe(false))
  },
}
