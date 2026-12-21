import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../src/lib/store.ts'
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
    const head = canvasElement.querySelector('.in-issue .panel-head')
    const latest = within(await c.findByRole('group', { name: 'Latest notification' }))
    await expect(head.contains(latest.getByText('Legan needs your input'))).toBe(true)
    await expect(latest.getByRole('link', { name: 'Open chat' }).getAttribute('href')).toContain('/workbench/brief')
    await expect(head.querySelector('[aria-label="Follow"], [aria-label="Unfollow"]')).toBeNull()
    const mkt = getState().inbox.filter(n => n.issue === 'MKT-1' && !n.archived)
    await userEvent.click(latest.getByRole('button', { name: `${mkt.length - 1} earlier` }))
    const dialog = await screen.findByRole('dialog', { name: 'Notifications for this issue' })
    await waitFor(() => expect(dialog).toBeVisible())
    const rows = within(dialog).getAllByRole('listitem')
    await expect(rows.map(row => row.textContent)).toEqual(mkt.map(n => expect.stringContaining(n.line)))
    for (const row of rows) await expect(within(row).queryAllByRole('link').length).toBeLessThanOrEqual(1)
  },
}

export const EarlierReadsAsSomethingToOpen = {
  ...page('/inbox/n1', { setup: () => update(s => ({ inbox: [asked, ...s.inbox] })) }),
  play: async ({ canvasElement }) => {
    const latest = within(await within(canvasElement).findByRole('group', { name: 'Latest notification' }))
    const earlier = latest.getByRole('button', { name: /earlier$/ })
    await expect(earlier.querySelector('svg')).not.toBeNull()
    const rest = getComputedStyle(earlier).backgroundColor
    await userEvent.click(earlier)
    await screen.findByRole('dialog', { name: 'Notifications for this issue' })
    await waitFor(() => expect(getComputedStyle(earlier).backgroundColor).not.toBe(rest))
  },
}
