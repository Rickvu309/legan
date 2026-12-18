import { expect, screen, within } from 'storybook/test'
import { update } from '../../../lib/store.js'
import { page, pageParameters } from '../../StoryPage.jsx'

const PROJECT = 'Northwind Holdings quarterly compliance review'
const TITLE = 'Reconcile the March supplier invoices before the audit'

const withLongId = () => {
  update(s => {
    const base = s.issues.find(i => i.project && i.assignee === s.session.me && !['done', 'canceled'].includes(i.status))
    return {
      issues: s.issues.map(i => (i === base ? { ...i, id: 'ACCC40C-1', title: TITLE } : i)),
      projects: s.projects.map(p => (p.id === base.project ? { ...p, name: PROJECT } : p)),
    }
  })
  setTimeout(() => document.querySelector('button[aria-label="Issue"]')?.click(), 600)
  return '/workbench'
}

const parts = async () => {
  const menu = within(await screen.findByRole('menu', { name: 'Issue' }))
  const row = await menu.findByRole('menuitemradio', { name: /^ACCC40C-1 / })
  const label = row.getElementsByClassName('menu-item-label')[0].getBoundingClientRect()
  const name = row.getElementsByClassName('as-issue-name')[0].getBoundingClientRect()
  const project = row.getElementsByClassName('as-issue-project')[0]
  return { title: Math.min(name.right, label.right) - name.left, project }
}

export default {
  title: 'Pages/Work issue picker',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const IssuePickerTitleWins = {
  ...page('/workbench', { setup: withLongId }),
  name: 'Issue picker, the title wins',
  play: async () => {
    const { title, project } = await parts()
    const room = project.checkVisibility() ? project.getBoundingClientRect().width : 0
    await expect(title).toBeGreaterThanOrEqual(Math.max(2 * room, 150))
  },
}

export const IssuePickerTitleWinsDark = { ...IssuePickerTitleWins, name: 'Issue picker, the title wins, dark', globals: { theme: 'dark' } }
