import { expect, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../src/lib/store.ts'
import { isUnread } from '../../src/lib/agent/agentSession.ts'
import { page } from '../../src/pages/StoryPage.tsx'

export default { title: 'Checks/Inbox', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const notice = {
  id: 'n-brief', issue: 'ADV-1', session: 'brief', who: 'legan', kind: 'agent', line: 'Legan asked a question', at: new Date().toISOString(), time: 'now', read: false, archived: false, snoozed: null,
  body: { time: '9:02 AM', text: 'Keep the send on Jan 15, or move it to Jan 19 with the briefing?', actions: ['issue'], reply: 'Reply to Legan…' },
}
const brief = () => getState().agentSessions.find(s => s.id === 'brief')

export const OpeningAnIssueNoticeMarksItsSessionSeen = {
  ...page('/inbox/n-brief', { setup: () => update(s => ({ inbox: [notice, ...s.inbox] })) }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const list = within(await c.findByRole('listbox', { name: 'Notifications' }))
    await waitFor(() => expect(list.getByRole('option', { name: /Legan asked a question/ })).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(isUnread(brief())).toBe(false))
  },
}

export const KeysMoveThroughNotices = {
  ...page('/inbox'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const list = within(await c.findByRole('listbox', { name: 'Notifications' }))
    const options = list.getAllByRole('option')
    const selected = () => list.getAllByRole('option').findIndex(o => o.getAttribute('aria-selected') === 'true')
    await userEvent.keyboard('j')
    await waitFor(() => expect(selected()).toBe(0))
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(selected()).toBe(1))
    await userEvent.keyboard('k')
    await waitFor(() => expect(selected()).toBe(0))
    await userEvent.keyboard('{ArrowUp}')
    await expect(selected()).toBe(0)
    await expect(options.length).toBeGreaterThan(1)
  },
}
