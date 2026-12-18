import { expect, waitFor, within } from 'storybook/test'
import { getState, update } from '../../src/lib/store.js'
import { page } from '../../src/pages/StoryPage.jsx'

export default { title: 'Checks/Inbox threads', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const asked = {
  id: 'n-asked', issue: 'MKT-1', session: 'brief', who: 'legan', kind: 'agent', line: 'Legan needs your input', at: new Date().toISOString(),
  read: false, archived: false, snoozed: null,
}

export const OneRowPerIssue = {
  ...page('/inbox', { setup: () => update(s => ({ inbox: [asked, ...s.inbox] })) }),
  play: async ({ canvasElement }) => {
    const list = within(await within(canvasElement).findByRole('listbox', { name: 'Notifications' }))
    const live = getState().inbox.filter(n => !n.archived)
    const issues = new Set(live.filter(n => n.issue).map(n => n.issue))
    const loose = live.filter(n => !n.issue).length
    await waitFor(() => expect(list.getAllByRole('option')).toHaveLength(issues.size + loose))
    const mkt = list.getAllByRole('option').filter(row => row.textContent.includes('MKT-1'))
    await expect(mkt).toHaveLength(1)
    await expect(mkt[0].textContent).toContain('Legan needs your input')
  },
}

export const AnOpenedNoticeLeadsWithItsEvents = {
  ...page('/inbox/n1', { setup: () => update(s => ({ inbox: [asked, ...s.inbox] })) }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const events = within(await c.findByRole('list', { name: 'Notifications for this issue' }))
    const rows = events.getAllByRole('listitem')
    const mkt = getState().inbox.filter(n => n.issue === 'MKT-1' && !n.archived)
    await expect(rows).toHaveLength(mkt.length)
    await expect(rows.map(row => row.textContent)).toEqual(mkt.map(n => expect.stringContaining(n.line)))
    const open = within(rows[0]).getByRole('link', { name: 'Open chat' })
    await expect(open.getAttribute('href')).toContain('/workbench/brief')
    for (const row of rows) await expect(within(row).queryAllByRole('link').length).toBeLessThanOrEqual(1)
    const head = canvasElement.querySelector('.in-issue .panel-head')
    await expect(head.querySelector('[aria-label="Follow"], [aria-label="Unfollow"]')).toBeNull()
  },
}
