import type { Meta, StoryObj } from '@storybook/react-vite'
import { useEffect } from 'react'
import type { ChannelMessage, Issue as IssueRecord, IssueListPrefs, SavedIssueView } from '../../../../shared/index.ts'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { insert, update, type AppState } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { triageTeam } from '../../lib/triage.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { receiveMessage } from './triageActions.ts'
import { getState } from '../../lib/store.ts'
import { navigate } from '../../lib/router.ts'
import { listedView, setFilters, setPrefs } from './model.ts'
import { assemble } from '../../lib/remote/testing/records.ts'
import { STATE_LABEL } from '../../lib/agent/agentSession.ts'
import { narrowToolbar } from '../../design-system/testing/toolbar.ts'
import { Button, EmptyState } from '../../design-system/index.ts'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'

const meta = {
  title: 'Pages/Issues',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const IssuesHeaderNarrow: Story = {
  ...page('/issues'),
  name: 'My issues, the header holds one row at 320',
  play: async ({ canvasElement }) => { await narrowToolbar(canvasElement, 320) },
}
export const MyIssues: Story = { ...page('/issues'), name: 'My issues' }
export const MarketingIssues: Story = { ...page('/team/mkt/issues'), name: 'Team issues' }
export const BulkShortcutAfterScroll: Story = {
  ...page('/team/mkt/issues?tab=all', { setup: () => {
    const issue: IssueRecord = { id: 'CL-1', team: 'cl', title: 'Draft', status: 'todo', priority: 'none', assignee: null, creator: 'mv', labels: [] }
    update({ issues: [issue, ...Array.from({ length: 240 }, (_, i) => ({ ...issue, team: 'mkt', id: 'ADV-' + i, title: 'Draft ' + i }))] })
  } }),
  name: 'Bulk shortcuts still work when the first selected row scrolls out of the list',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.il-row')).toBeTruthy())
    const first = canvasElement.querySelector('.il-row')!
    const list = first.closest('.collection-results')!
    list.scrollTop = list.scrollHeight
    await waitFor(() => expect(first).not.toBeInTheDocument())
    await userEvent.keyboard('{Control>}a{/Control}')
    await waitFor(() => expect(within(canvasElement).getByText('240 selected')).toBeVisible())
    await userEvent.keyboard('p')
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Urgent/ }))
    await waitFor(() => expect(getState().issues.filter(i => i.priority === 'urgent')).toHaveLength(240))
    await expect(getState().issues.find(i => i.id === 'CL-1')?.priority).toBe('none')
  },
}
const DUE_ROWS = ['ADV-401', 'ADV-402', 'ADV-403']
const dueRows = (root: ParentNode) => DUE_ROWS.map(id => root.querySelector<HTMLElement>(`.issue-row[data-id="${id}"]`)!)
const spread = (edges: number[]) => Math.max(...edges) - Math.min(...edges)

const dueColumns = async (rows: HTMLElement[], at: string) => {
  const dates = rows.map(row => row.querySelector('.issue-due .date')!)
  const owners = rows.map(row => row.querySelector('.issue-owner')!)
  for (const [i, row] of rows.entries()) {
    const text = document.createRange()
    text.selectNodeContents(dates[i]!)
    await expect(text.getClientRects(), at + ', the date stands on one line').toHaveLength(1)
    const date = text.getBoundingClientRect()
    await expect(date.top, at + ', the date starts inside the row').toBeGreaterThanOrEqual(box(row).top)
    await expect(date.bottom, at + ', the date ends inside the row').toBeLessThanOrEqual(box(row).bottom)
    await expect(date.right, at + ', the date stays inside the row').toBeLessThanOrEqual(box(row).right)
    await expect(date.left, at + ', the date leaves the owner free').toBeGreaterThanOrEqual(box(owners[i]!).right)
    await expect(box(row.querySelector('.title')!).width, at + ', the title keeps room').toBeGreaterThanOrEqual(120)
  }
  await expect(spread(dates.map(el => box(el).right)), at + ', the dates end under each other').toBeLessThanOrEqual(1)
  await expect(spread(owners.map(el => box(el).left)), at + ', the owners stand under each other').toBeLessThanOrEqual(1)
}

export const DueDateOfLastYearStill: Story = {
  ...page('/team/mkt/issues', { setup: () => {
    const issue: IssueRecord = { id: 'ADV-401', team: 'mkt', title: 'Send the lease to the landlord', status: 'todo', priority: 'none', assignee: 'mv', creator: 'mv', labels: [], due: 'Dec 30', dueSort: -2, dueDate: '2026-12-30' }
    update({ issues: [
      issue,
      { ...issue, id: 'ADV-402', title: 'Book the meeting room', due: 'Jan 15', dueSort: 15, dueDate: '2027-01-15' },
      { ...issue, id: 'ADV-403', title: 'Ask the building manager for the plan of every floor, the keys to the storage room and the times at which the loading dock is open', due: 'May 24', dueSort: 144, dueDate: '2028-05-24' },
    ] })
  } }),
  name: 'Team issues, due dates with and without a year',
}

export const DueDateOfLastYear: Story = {
  ...DueDateOfLastYearStill,
  name: 'Team issues, a due date of last year shows its year',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(dueRows(canvasElement).map(row => row.querySelector('.issue-due')!.textContent)).toEqual(['Due date Dec 30, 2026', 'Due date Jan 15', 'Due date May 24, 2028']))
    await document.fonts.ready
    const rows = dueRows(canvasElement)
    await dueColumns(rows, 'the width of the page')
    try {
      for (const row of rows) row.style.width = '640px'
      await dueColumns(rows, '640 px')
    } finally {
      for (const row of rows) row.style.width = ''
    }
  },
}

export const DueDateOfLastYearPhone: Story = {
  ...inFrame('pages--due-date-of-last-year-still', 360, 'Due dates with and without a year'),
  name: 'Team issues, due dates with and without a year, 360 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--due-date-of-last-year-still', found => dueRows(found).every(Boolean))
    for (const row of dueRows(doc)) for (const part of row.children) await expect(box(part).right, 'nothing leaves the row').toBeLessThanOrEqual(box(row).right)
    await expect(doc.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
}

export const ChildrenAcrossGroups: Story = {
  ...page('/team/mkt/issues'),
  name: 'Team issues, children in other groups',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.issue-row[data-id="ADV-91"]')).not.toBeNull())
    const rows = [...canvasElement.querySelectorAll<HTMLElement>('.issue-row[data-id]')]
    const ids = rows.map(row => row.dataset['id'])
    await expect(ids.length).toBe(new Set(ids).size)
    const issues = getState().issues
    const parentOf = (id: string | undefined) => issues.find(i => i.id === issues.find(x => x.id === id)?.parent)
    for (const list of canvasElement.querySelectorAll('[role="list"]')) {
      const inList = new Set([...list.querySelectorAll<HTMLElement>('.issue-row[data-id]')].map(row => row.dataset['id']))
      for (const id of inList) {
        const parent = parentOf(id)
        if (!parent || inList.has(parent.id)) continue
        const prefix = list.querySelector(`.issue-row[data-id="${id}"] .issue-parent`)
        await expect(prefix).toHaveTextContent(parent.title)
      }
    }
  },
}
export const IssueRangeKeys: Story = {
  ...page('/team/mkt/issues?tab=all&view=list'),
  name: 'Team issues, extend the selection to either end',
  play: async ({ canvasElement }) => {
    const rows = () => [...canvasElement.querySelectorAll('.il-row')]
    const selected = () => rows().filter(row => row.classList.contains('selected'))
    await waitFor(() => expect(rows().length).toBeGreaterThan(3))
    await userEvent.keyboard('{Shift>}{End}{/Shift}')
    await expect(selected()).toHaveLength(0)
    await userEvent.keyboard('jj{Shift>}{End}{/Shift}')
    await waitFor(() => expect(selected()).toEqual(rows().slice(1)))
    await expect(rows().at(-1)).toHaveClass('focused')
    await userEvent.keyboard('{Shift>}{ArrowUp}{/Shift}')
    await waitFor(() => expect(selected()).toEqual(rows().slice(1, -1)))
    await userEvent.keyboard('{Shift>}{Home}{/Shift}')
    await waitFor(() => expect(selected()).toEqual(rows().slice(0, 2)))
    await expect(rows()[0]).toHaveClass('focused')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(selected()).toHaveLength(0))
    await userEvent.click(within(rows()[2] as HTMLElement).getByRole('checkbox'))
    await userEvent.keyboard('{Shift>}{End}{/Shift}')
    await waitFor(() => expect(selected(), 'the keys still work after a click on a checkbox').toEqual(rows().slice(2)))
  },
}
export const ListHeaderOrder: Story = {
  ...page('/workspace'),
  name: 'List headers, one control order',
  play: async ({ canvasElement }) => {
    const pages = ['/issues', '/views', '/team/mkt/issues', '/initiatives', '/projects', '/documents']
    for (const path of pages) {
      canvasElement.querySelector('.collection-tools')?.setAttribute('data-checked', '')
      navigate(path)
      const names = await waitFor(() => {
        const tools = canvasElement.querySelector('.collection-tools:not([data-checked])')
        expect(tools).not.toBeNull()
        const found = [...tools!.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || b.textContent!.trim())
        expect(found).toContain('Agent')
        return found
      })
      const display = names.findIndex(n => n.startsWith('Display options'))
      await expect(display, path).toBeGreaterThanOrEqual(0)
      if (names.includes('Filter')) await expect(names.indexOf('Filter'), path).toBe(display - 1)
      else await expect(display, path).toBe(0)
      await expect(names.at(-1), path).toBe('Agent')
    }
  },
}
export const SaveListAsView: Story = {
  ...page('/team/mkt/issues'),
  name: 'Team issues, save as view beside the tabs',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const save = await c.findByRole('button', { name: 'Save as view' })
    const tabs = c.getByRole('tablist').getBoundingClientRect()
    await expect(save.getBoundingClientRect().left - tabs.right).toBeLessThan(16)
    await userEvent.click(save)
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'New view' })).toBeVisible())
  },
}
export const TeamCrumbIcon: Story = {
  ...page('/team/mkt/issues'),
  name: 'Team issues, the breadcrumb shows the team icon',
  play: async ({ canvasElement }) => {
    const crumb = await within(canvasElement).findByRole('link', { name: getState().teams.find(t => t.id === 'mkt')!.name })
    await waitFor(() => expect(canvasElement.querySelector('.crumb .ico')).not.toBeNull())
    await expect(getComputedStyle(canvasElement.querySelector('.crumb .ico')!).color).not.toBe(getComputedStyle(crumb).color)
    await expect(crumb).toBeInTheDocument()
  },
}
export const MyIssuesByTeam: Story = {
  ...page('/issues'),
  name: 'My issues, filter by team',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.issue-row[data-id^="FIN-"]')).not.toBeNull())
    await userEvent.click(c.getByRole('button', { name: 'Filter' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Team' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: new RegExp('^' + getState().teams.find(t => t.id === 'mkt')!.name) }))
    await waitFor(() => expect(canvasElement.querySelector('.issue-row[data-id^="FIN-"]')).toBeNull())
    const ids = [...canvasElement.querySelectorAll<HTMLElement>('.issue-row[data-id]')].map(r => r.dataset['id']!)
    await expect(ids.length).toBeGreaterThan(0)
    await expect(ids.every(id => getState().issues.find(i => i.id === id)?.team === 'mkt')).toBe(true)
  },
}
export const MyIssuesByArchivedTeam: Story = {
  ...page('/issues', { setup: () => update(s => ({ teams: s.teams.map(t => t.id === 'mkt' ? t : { ...t, archived: true }) })) }),
  name: 'My issues, filter by a team that is archived',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.issue-row[data-id^="FIN-"]')).not.toBeNull())
    await userEvent.click(c.getByRole('button', { name: 'Filter' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Team' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: new RegExp('^' + getState().teams.find(t => t.id === 'fin')!.name) }))
    await waitFor(() => expect([...canvasElement.querySelectorAll<HTMLElement>('.issue-row[data-id]')].every(r => r.dataset['id']!.startsWith('FIN-'))).toBe(true))
    await expect(canvasElement.querySelector('.issue-row[data-id]')).not.toBeNull()
  },
}
const copyRows = (path: string, name: string): Story => ({
  ...page(path),
  name,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelectorAll('.il-row').length).toBeGreaterThan(2))
    const copied: string[] = []
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { copied.push(text) } }, configurable: true })
    try {
      const focused = () => canvasElement.querySelector<HTMLElement>('.il-row.focused')!.dataset['id']!
      await userEvent.keyboard('j')
      const first = focused()
      await userEvent.keyboard('{Control>}.{/Control}')
      await expect(copied).toEqual([first])
      await userEvent.keyboard('xj')
      const second = focused()
      await userEvent.keyboard('xj{Control>}.{/Control}')
      await expect(copied[1]).toBe(first + ', ' + second)
      await userEvent.keyboard('{Control>}{Shift>}<{/Shift}{/Control}')
      await expect(copied[2]!.split('\n').map(link => link.split('/').at(-1))).toEqual([first, second])
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
      else delete (navigator as { clipboard?: Clipboard }).clipboard
    }
  },
})
export const CopyIssueRows = copyRows('/team/mkt/issues?tab=all', 'Copy shortcuts prefer selected issues over the focused row')
export const CopyProjectIssueRows = copyRows('/project/q1-launch?tab=issues', 'Copy shortcuts work in the issue list of a project')
export const CommandMenuToSearch: Story = {
  ...page('/issues'),
  name: 'Command menu, no match goes to Search',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.issue-row')).not.toBeNull())
    await userEvent.keyboard('{Control>}k{/Control}')
    await userEvent.type(await screen.findByRole('combobox', { name: /Type a command/ }), 'zzqqxx')
    await expect(await screen.findByRole('option', { name: /Go to Search/ })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Enter}')
    await expect(await within(canvasElement).findByRole('combobox', { name: 'Search' })).toHaveValue('zzqqxx')
  },
}
export const CommandMenuIssueKey: Story = {
  ...page('/issues'),
  name: 'Command menu opens a matching issue key directly',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.issue-row')).not.toBeNull())
    await userEvent.keyboard('{Control>}k{/Control}')
    const query = await screen.findByRole('combobox', { name: /Type a command/ })
    await userEvent.type(query, 'ADV-999999')
    await waitFor(() => expect(screen.getByRole('option', { name: /Go to Search/ })).toBeVisible())
    await userEvent.clear(query)
    await userEvent.type(query, 'adv1')
    const title = getState().issues.find(i => i.id === 'ADV-1')!.title
    const result = await screen.findByRole('option', { name: /ADV-1/ })
    await expect(result).toHaveTextContent(title)
    await expect(result).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Enter}')
    await expect(await within(canvasElement).findByRole('textbox', { name: 'Title' })).toHaveValue(title)
  },
}
export const CommandMenuIssueKeyStill: Story = {
  ...page('/issues'),
  name: 'Command menu with an exact issue key typed, still',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.issue-row')).not.toBeNull())
    await userEvent.keyboard('{Control>}k{/Control}')
    await userEvent.type(await screen.findByRole('combobox', { name: /Type a command/ }), 'ADV-1')
  },
}
export const CommandMenuIssuePrefix: Story = {
  ...page('/issue/ADV-1056', { setup: () => {
    insert('issues', { id: 'ADV-1056', title: 'Meeting summary', team: 'mkt', status: 'todo', priority: 'none', assignee: null, creator: 'mv', labels: [] })
  } }),
  name: 'An exact issue key comes before actions for a longer key',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('textbox', { name: 'Title' })).toHaveValue('Meeting summary')
    await userEvent.keyboard('{Control>}k{/Control}')
    await expect(await screen.findByRole('option', { name: /Ask Legan about ADV-1056/ })).toHaveTextContent(/(Ctrl|⌘)\s?J$/)
    await userEvent.type(await screen.findByRole('combobox', { name: /Type a command/ }), 'ADV-1')
    const title = getState().issues.find(i => i.id === 'ADV-1')!.title
    await expect(await screen.findByRole('option', { name: 'ADV-1 ' + title })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Title' })).toHaveValue(title))
  },
}
export const CommandMenuFocusedRow: Story = {
  ...page('/issues'),
  name: 'Command menu shows no key to ask about a focused row',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.issue-row')).not.toBeNull())
    await userEvent.keyboard('j')
    await waitFor(() => expect(canvasElement.querySelector('.il-row.focused')).not.toBeNull())
    const id = canvasElement.querySelector<HTMLElement>('.il-row.focused')!.dataset['id']!
    await userEvent.keyboard('{Control>}k{/Control}')
    const ask = await screen.findByRole('option', { name: new RegExp('Ask Legan about ' + id) })
    await expect(ask, 'there the key asks about the list').toHaveTextContent(new RegExp('about ' + id + '$'))
  },
}
export const MarketingBoard: Story = { ...page('/team/mkt/issues?view=board'), name: 'Board' }
export const BoardRelationships: Story = {
  ...page('/team/mkt/issues?view=board&tab=active', { setup: () => {
    const card: IssueRecord = { id: 'ADV-2', title: 'Publish', team: 'mkt', status: 'todo', parent: 'ADV-1', priority: 'none', assignee: null, creator: 'mv', labels: ['report', 'missing', 'brief'] }
    const parent = { ...card, id: 'ADV-1', parent: null, status: 'done', title: 'Quarterly report' }
    update({ issues: [
      parent, card, { ...parent, title: 'Later duplicate' },
      { ...parent, id: 'ADV-3', parent: card.id, title: 'Proofread' },
      { ...parent, id: 'ADV-4', parent: card.id, title: 'Schedule', status: 'backlog' },
    ] })
  } }),
  name: 'Board cards include parents and progress outside the active tab',
  play: async ({ canvasElement }) => {
    const card = await within(canvasElement).findByRole('article')
    await expect(card.querySelector('.board-card-parent')).toHaveTextContent('Quarterly report')
    await expect(card.querySelector('.board-card-chips')).toHaveTextContent(/Report.*Brief/)
    await expect(within(card).getByRole('progressbar', { name: '1 of 2 done' })).toBeVisible()
    update(s => ({ issues: s.issues.map(i => i.id === 'ADV-4' ? { ...i, status: 'done' } : i) }))
    await within(card).findByRole('progressbar', { name: '2 of 2 done' })
  },
}
export const BoardCardProperties: Story = {
  ...page('/team/mkt/issues?view=board'),
  name: 'Board cards, empty properties hidden',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.il-drag[data-id]')).not.toBeNull())
    const issues = getState().issues
    const cards = () => [...canvasElement.querySelectorAll<HTMLElement>('.il-drag[data-id]')]
    for (const card of cards()) {
      const issue = issues.find(i => i.id === card.dataset['id'])!
      const empty = !issue.priority || issue.priority === 'none'
      await expect(!!card.querySelector('[aria-label="Priority"]'), issue.id).toBe(!empty)
      await expect(card.textContent, issue.id).not.toMatch(/Created /)
    }
    await userEvent.click(c.getByRole('button', { name: 'Display options' }))
    const display = within(await screen.findByRole('dialog', { name: 'Display options' }))
    await userEvent.click(within(display.getByRole('group', { name: 'Display properties' })).getByRole('button', { name: 'Created' }))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(cards().filter(card => /Created /.test(card.textContent!)).length).toBeGreaterThan(0))
  },
}
const syncedDates = () => {
  const issue = (id: string, title: string, dates: Pick<IssueRecord, 'createdAt'>): IssueRecord => ({
    id, title, team: 'mkt', status: 'todo', parent: null, priority: 'none', assignee: 'mv', creator: 'mv', labels: [], ...dates,
  })
  update(s => ({
    issues: [
      issue('ADV-301', 'Check the new tax rates', { createdAt: '2026-12-16T03:00:00.000Z' }),
      issue('ADV-302', 'Write the letter to clients', { createdAt: '2026-12-08T03:00:00.000Z' }),
      issue('ADV-303', 'Call the printer', {}),
    ],
    activity: { 'ADV-302': [{ id: 'act-302', kind: 'comment', who: 'ln', text: 'The first page is ready.', at: '2026-12-17T03:00:00.000Z' }] },
    issuesList: { ...s.issuesList, prefs: { ...s.issuesList.prefs, 'team:mkt': { ...s.issuesList.prefs['team:mkt'], props: { ...s.issuesList.prefs['team:mkt']?.props, id: true, created: true } } as IssueListPrefs } },
  }))
}

export const BoardCardCreated: Story = {
  ...page('/team/mkt/issues?view=board', { now: atClock(STORY_NOW), setup: syncedDates }),
  name: 'Board cards, Created shows the day an issue was created',
  play: async ({ canvasElement }) => {
    const card = (id: string) => canvasElement.querySelector(`.il-drag[data-id="${id}"]`)
    await waitFor(() => expect(card('ADV-301')).toHaveTextContent('Created Dec 16'))
    await expect(card('ADV-302')).toHaveTextContent('Created Dec 8')
    await expect(card('ADV-303')).not.toHaveTextContent('Created')
  },
}

export const MyActivityDates: Story = {
  ...page('/issues?tab=activity', { now: atClock(STORY_NOW), setup: syncedDates }),
  name: 'My issues, Activity puts an issue without a date last',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.issue-row[data-id="ADV-303"]')).not.toBeNull())
    const rows = [...canvasElement.querySelectorAll<HTMLElement>('.issue-row[data-id]')].map(row => row.dataset['id'])
    await expect(rows).toEqual(['ADV-302', 'ADV-301', 'ADV-303'])
    await expect(within(canvasElement).getByText('No date')).toBeVisible()
  },
}
const longTodo = () => update(s => ({ issues: [...s.issues, ...Array.from({ length: 1200 }, (_, n): IssueRecord => ({
  id: 'ADV-' + (5000 + n), title: 'Call client ' + (n + 1), team: 'mkt', status: 'todo', parent: null, priority: n % 3 ? 'none' : 'high', assignee: null, creator: 'mv',
  labels: n % 4 ? [] : ['report', 'brief'],
}))] }))

export const BoardLongColumn: Story = {
  ...page('/team/mkt/issues?view=board&tab=all', { setup: longTodo }),
  name: 'Board, a long column draws the cards near its viewport',
  play: async ({ canvasElement }) => {
    const todo = await within(canvasElement).findByRole('region', { name: 'Todo' })
    const next = within(canvasElement).getByRole('region', { name: 'In Progress' })
    const scroller = todo.querySelector<HTMLElement>('.board-col-cards')!
    const cards = () => within(todo).getAllByRole('article')
    const total = getState().issues.filter(i => i.team === 'mkt' && i.status === 'todo').length
    const inView = (card: HTMLElement) => {
      const box = scroller.getBoundingClientRect(), rect = card.getBoundingClientRect()
      expect(rect.top).toBeGreaterThanOrEqual(box.top - 1)
      expect(rect.bottom).toBeLessThanOrEqual(box.bottom + 1)
    }
    await waitFor(() => expect(cards().length).toBeGreaterThan(0))
    await expect(cards().length).toBeLessThan(80)
    await expect(todo.querySelector('.board-col-count')).toHaveTextContent(total.toLocaleString('en'))
    await expect(cards()[0]).toHaveAttribute('aria-setsize', String(total))
    await expect(cards()[0]).toHaveAttribute('aria-posinset', '1')
    await userEvent.hover(within(next).getAllByRole('article')[0]!)
    await userEvent.keyboard('k')
    const last = await waitFor(() => {
      const card = todo.querySelector<HTMLElement>('.il-focused')
      expect(card).not.toBeNull()
      return card!
    })
    await expect(last).toHaveAttribute('aria-posinset', String(total))
    await waitFor(() => inView(last))
    await expect(cards().length).toBeLessThan(80)
    await userEvent.keyboard('j')
    await waitFor(() => expect(next.querySelector('.il-focused')).toHaveAttribute('aria-posinset', '1'))
    await userEvent.keyboard('{Escape}')
    const moving = cards().at(-1)!.closest<HTMLElement>('.il-drag')!
    const data = new DataTransfer()
    await fireEvent.dragStart(moving, { dataTransfer: data })
    scroller.scrollTop = 0
    await waitFor(() => expect(cards()[0]).toHaveAttribute('aria-posinset', '1'))
    await expect(moving.isConnected).toBe(true)
    await fireEvent.dragOver(next, { dataTransfer: data })
    await fireEvent.drop(next, { dataTransfer: data })
    await waitFor(() => expect(todo.querySelector('.board-col-count')).toHaveTextContent((total - 1).toLocaleString('en')))
    await expect(getState().issues.find(i => i.id === moving.dataset['id'])!.status).toBe('in-progress')
    await expect(scroller.scrollTop).toBe(0)
  },
}

export const BoardMovesSelection: Story = {
  ...page('/team/mkt/issues?view=board&tab=all'),
  name: 'Board, dragging one of several selected cards moves them all',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const ids = ['ADV-84', 'ADV-93']
    const statuses = () => ids.map(id => getState().issues.find(i => i.id === id)!.status)
    const card = (id: string) => c.getByRole('button', { name: new RegExp(`^${id} `) })
    await waitFor(() => { for (const id of ids) expect(card(id)).toBeVisible() })
    await expect(statuses()).toEqual(['todo', 'todo'])
    for (const id of ids) {
      fireEvent.click(card(id), { ctrlKey: true })
      await waitFor(() => expect(card(id)).toHaveAccessibleDescription('Selected'))
    }
    const drag = async (id: string, column: string) => {
      const target = c.getByRole('region', { name: column })
      const data = new DataTransfer()
      await fireEvent.dragStart(card(id).closest('.il-drag')!, { dataTransfer: data })
      await fireEvent.dragOver(target, { dataTransfer: data })
      await fireEvent.drop(target, { dataTransfer: data })
    }
    await drag('ADV-84', 'In Progress')
    await waitFor(() => expect(statuses()).toEqual(['in-progress', 'in-progress']))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(statuses()).toEqual(['todo', 'todo']))
    fireEvent.click(card('ADV-93'), { ctrlKey: true })
    await waitFor(() => expect(card('ADV-93')).not.toHaveAccessibleDescription('Selected'))
    await drag('ADV-93', 'In Progress')
    await waitFor(() => expect(statuses()).toEqual(['todo', 'in-progress']))
  },
}

const LONG_CHIP = 'Kế hoạch mở rộng thị trường Đông Nam Á cho khách hàng doanh nghiệp'
const longChips = () => update(s => ({
  projects: s.projects.map(p => ({ ...p, name: LONG_CHIP + ', dự án' })),
  labels: s.labels.map(l => ({ ...l, name: LONG_CHIP + ', nhãn' })),
}))

export const BoardCardLongChips: Story = {
  ...page('/team/mkt/issues?view=board', { setup: longChips }),
  name: 'Board cards, a long project and a long label show their names in one tooltip',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    for (const name of [LONG_CHIP + ', dự án', LONG_CHIP + ', nhãn']) {
      const [chip] = await c.findAllByRole('button', { name })
      const text = within(chip!).getByText(name)
      await expect(text.scrollWidth, name + ' is cut short').toBeGreaterThan(text.clientWidth)
      await expect(chip!.getBoundingClientRect().right, name + ' ends inside its card').toBeLessThanOrEqual(chip!.closest('article')!.getBoundingClientRect().right)
      await userEvent.hover(chip!)
      await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(name), { timeout: 3000 })
      await userEvent.unhover(chip!)
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    }
  },
}
export const NoOneTabBars: Story = {
  ...page('/workspace'),
  name: 'List pages, no one-tab tab bars',
  play: async ({ canvasElement }) => {
    for (const path of ['/projects', '/issues', '/team/mkt/projects', '/initiatives', '/team/mkt/issues', '/views']) {
      canvasElement.querySelector('.collection')?.setAttribute('data-checked', '')
      navigate(path)
      await waitFor(() => expect(canvasElement.querySelector('.collection:not([data-checked])')).not.toBeNull())
      for (const bar of canvasElement.querySelectorAll<HTMLElement>('[role="tablist"]')) {
        await expect(within(bar).getAllByRole('tab').length, path).toBeGreaterThan(1)
      }
    }
  },
}
export const InitiativeProjectsProgress: Story = {
  ...page('/initiative/q1-growth'),
  name: 'Initiative projects, progress column',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const table = await c.findByRole('table', { name: 'Projects' })
    const heads = within(table).getAllByRole('columnheader').map(h => h.textContent!.trim())
    await expect(heads).toContain('Progress')
    await expect(heads).not.toContain('Status')
  },
}
export const InitiativeHealthOnce: Story = {
  ...page('/initiative/q1-growth'),
  name: 'Initiative health, said once above the rows',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('table', { name: 'Projects' })
    await waitFor(() => expect(canvasElement.querySelector('.ws-latest')).not.toBeNull())
    const health = getState().initiatives.find(i => i.id === 'q1-growth')!.health
    const outside = c.getAllByText(health).filter(el => !el.closest('table'))
    await expect(outside).toHaveLength(1)
    const update = getState().updates.find(u => u.kind === 'project')
    navigate('/project/' + update!.target)
    await waitFor(() => expect(canvasElement.querySelector('.ws-latest .wx-hl')).not.toBeNull())
  },
}
export const InsightsPicks: Story = {
  ...page('/team/mkt/issues'),
  name: 'Insights, every pick shows its value',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Insights' }))
    const panel = await c.findByRole('complementary', { name: 'Insights' })
    const labels = [...panel.querySelectorAll<HTMLElement>('.il-pick .sel-label')]
    await expect(labels.length).toBe(3)
    for (const label of labels) {
      await expect(label.clientWidth).toBeGreaterThan(0)
      await expect(label.scrollWidth, label.textContent).toBeLessThanOrEqual(label.clientWidth)
    }
    await userEvent.click(c.getByRole('button', { name: 'Insights' }))
    await waitFor(() => expect(c.queryByRole('complementary', { name: 'Insights' })).toBeNull())
  },
}
export const InsightsSegments: Story = {
  ...page('/team/mkt/issues', { setup: () => {
    const issue: IssueRecord = { id: 'ADV-1', title: 'Draft', team: 'mkt', status: 'todo', priority: 'high', assignee: 'former', creator: 'mv', labels: [] }
    update({ issues: [
      issue,
      { ...issue, id: 'ADV-2', title: 'Proofread', assignee: null },
      { ...issue, id: 'ADV-3', title: 'Schedule', assignee: null },
      { ...issue, id: 'ADV-4', title: 'Publish', status: 'done' },
    ] })
  } }),
  name: 'Insights, sparse bars follow the assignee legend',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Insights' }))
    const panel = await c.findByRole('complementary', { name: 'Insights' })
    await userEvent.click(within(panel).getByRole('button', { name: /^Segment:/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Assignee' }))
    const bars = () => [...panel.querySelectorAll<HTMLElement>('.il-bar i')].map(el => el.title)
    await waitFor(() => expect(bars()).toEqual(['Unassigned: 2', 'former: 1', 'former: 1']))
    update(s => ({ issues: s.issues.map(i => i.id === 'ADV-1' ? { ...i, status: 'done' } : i) }))
    await waitFor(() => expect(bars()).toEqual(['Unassigned: 2', 'former: 2']))
  },
}
export const Issue: Story = { ...page('/issue/ADV-1'), name: 'Issue detail' }

export const IssueReactions: Story = {
  ...page('/issue/ADV-1'),
  name: 'Issue reactions and comment options',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const [issueReact] = await c.findAllByRole('button', { name: 'Add reaction' })
    await userEvent.click(issueReact!)
    await userEvent.click(await screen.findByRole('button', { name: 'React with 🎉' }))
    const chip = await c.findByRole('button', { name: /^🎉 1/ })
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    const comment = within(c.getByRole('article', { name: 'Comment by Lan Nguyễn' }))
    await userEvent.click(comment.getByRole('button', { name: 'Comment options' }))
    const fromComment = await screen.findByRole('menuitem', { name: 'New issue from comment…' })
    await waitFor(() => expect(fromComment).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}

export const IssueFromMailComment: Story = {
  ...page('/issue/ADV-1', { setup: () => {
    update(s => ({ activity: { ...s.activity, 'ADV-1': (s.activity['ADV-1'] ?? []).map(a => a.kind === 'comment' ? { ...a, source: { kind: 'email', from: 'ana@example.com', name: 'Ana' } } : a) } }))
    return '/issue/ADV-1'
  } }),
  name: 'New issue from a mailed comment keeps where it came from',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const [options] = await c.findAllByRole('button', { name: 'Comment options' })
    await userEvent.click(options!)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'New issue from comment…' }))
    const dialog = within(await screen.findByRole('dialog'))
    await userEvent.type(dialog.getByRole('textbox', { name: /title/i }), 'From the mail')
    await userEvent.click(dialog.getByRole('button', { name: /^Create issue/ }))
    await waitFor(() => expect(getState().issues.find(i => i.title === 'From the mail')?.outside).toBe(true))
  },
}

export const IssueFromList: Story = {
  ...page('/team/mkt/issues'),
  name: 'Issue opened from a list',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Review the client FAQ' }))
    const pager = () => c.getByRole('group', { name: 'Issues in this list' })
    await waitFor(() => expect(pager()).toHaveTextContent(/^\d+ \/ \d+/))
    const at = Number(pager().textContent!.split(' / ')[0])
    await userEvent.keyboard('j')
    await waitFor(() => expect(pager()).toHaveTextContent(new RegExp(`^${at + 1} / \\d+`)))
    const id = canvasElement.ownerDocument.location.hash.split('/').at(-1)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(canvasElement.ownerDocument.location.hash).toBe('#/team/mkt/issues'))
    await waitFor(() => expect(canvasElement.querySelector('.il-row.focused')).toHaveAttribute('data-id', id))
    await userEvent.keyboard('k')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(pager()).toHaveTextContent(new RegExp(`^${at} / \\d+`)))
  },
}
export const IssueClosedByMouse: Story = {
  ...page('/team/mkt/issues'),
  name: 'After a return by mouse, keys act on the row under the pointer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Review the client FAQ' }))
    await c.findByRole('group', { name: 'Issues in this list' })
    await userEvent.click(within(canvasElement.querySelector<HTMLElement>('.crumb')!).getByRole('link', { name: 'Issues' }))
    const closed = (await c.findByRole('button', { name: 'Review the client FAQ' })).closest('.il-row')
    await expect(canvasElement.querySelector('.il-row.focused')).toBeNull()
    const other = [...canvasElement.querySelectorAll<HTMLElement>('.il-row')].find(row => row !== closed)!
    await userEvent.hover(other)
    await userEvent.keyboard('x')
    await waitFor(() => expect([...canvasElement.querySelectorAll('.il-row.selected')]).toEqual([other]))
  },
}
export const IssueFromBoard: Story = {
  ...page('/team/mkt/issues?view=board'),
  name: 'Issue closed by keyboard is highlighted on the board',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /Review the client FAQ$/ }))
    await c.findByRole('group', { name: 'Issues in this list' })
    await userEvent.keyboard('{Escape}')
    const card = (await c.findByRole('button', { name: /Review the client FAQ$/ })).closest<HTMLElement>('.board-card')!
    const other = [...canvasElement.querySelectorAll<HTMLElement>('.il-drag .board-card')].find(el => el !== card)!
    await waitFor(() => expect(card).toHaveClass('il-focused'))
    await waitFor(() => expect(getComputedStyle(card).boxShadow).not.toBe(getComputedStyle(other).boxShadow))
  },
}
export const EmptyWorkspace: Story = {
  ...page('/issues', { fresh: true }),
  name: 'Empty list',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('heading', { name: 'Create your first issue' })).toBeVisible()
    await expect(c.getByRole('button', { name: /Create new issue/ })).toBeVisible()
  },
}

const request = (channel: ChannelMessage['channel'], fields: { subject?: string; text: string }) => {
  const s = getState()
  const me = s.people.find(p => p.id === s.session.me)
  const from = channel === 'email' ? s.channels.email.allowedSenders[0]! : '@' + s.channels.telegram.username
  return receiveMessage({ id: 'msg-story-' + channel, channel, from, fromName: me?.name as string, attachments: [], receivedAt: new Date().toISOString(), ...fields }).issue
}
const emailRequest = () => request('email', {
  subject: 'Soạn thư chào mừng khách hàng mới',
  text: 'Legan ơi,\n\nSoạn giúp mình một thư ngắn chào mừng khách hàng mới của công ty, khoảng 5 câu, giọng trang trọng. Lưu thành thu-chao-mung.md.',
})
const telegramRequest = () => request('telegram', { text: '/new Viết 3 gạch đầu dòng về lợi ích của việc giao việc cho Legan\nLưu thành loi-ich.md' })
const twoRequests = () => { emailRequest(); telegramRequest() }
export const TriageView: Story = {
  ...page('/team/cl/triage', { setup: twoRequests }),
  name: 'Triage',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const list = await c.findByRole('list', { name: 'Triage' })
    const [first] = await within(list).findAllByRole('listitem')
    await waitFor(() => expect(first).toHaveAttribute('aria-current', 'true'))
    await expect(c.getByRole('button', { name: /^Filter/ })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Display options' })).toBeVisible()
  },
}
export const TriageEmpty: Story = {
  ...page('/issues', { fresh: true, setup: () => `/team/${getState().teams[0]!.id}/triage` }),
  name: 'Triage, empty',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('heading', { name: 'No requests yet' })).toBeVisible()
    await expect(c.getByRole('button', { name: /^Filter/ })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Display options' })).toBeVisible()
    await expect(await c.findByRole('button', { name: 'Connect Email' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Connect Telegram' })).toBeVisible()
  },
}
export const IssueInTriage: Story = { ...page('/issues', { setup: () => '/issue/' + emailRequest()!.id }), name: 'Issue in Triage' }

const memo = { kind: 'memo', from: 'kim@example.com', name: 'Kim Bell' }
function memoRequest() {
  const at = new Date().toISOString()
  const records = [
    {
      collection: 'issues', id: 'CL-90', data: {
        team: 'cl', title: 'Draft the offsite agenda', description: 'Two days, keep the mornings free.', status: 'triage', priority: 'none', assignee: null, creator: null,
        labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null, parent: null, subscribed: true, createdAt: at, source: { ...memo, message: 'in_story_memo', at },
      },
    },
    { collection: 'activity', id: 'act-in_story_memo', data: { issue: 'CL-90', kind: 'event', who: null, text: 'created the issue from a Memo message', at, attach: [], source: memo } },
    { collection: 'activity', id: 'act-in_story_memo_2', data: { issue: 'CL-90', kind: 'comment', who: null, text: 'Add a dinner on day one.', at, replies: [], attach: [], source: memo } },
  ]
  const synced = (key: 'issues' | 'activity') => assemble(key, records.filter(r => r.collection === key), undefined)
  update(s => ({ issues: [...synced('issues') as IssueRecord[], ...s.issues], activity: { ...s.activity, ...synced('activity') as AppState['activity'] } }))
}

export const TriageUnknownChannel: Story = {
  ...page('/team/cl/triage', { setup: memoRequest }),
  name: 'Triage, request from a channel this build does not know',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const list = await c.findByRole('list', { name: 'Triage' })
    const row = within(list).getAllByRole('listitem')[0]!
    await expect(row).toHaveTextContent('Memo from Kim Bell')
    await userEvent.click(c.getByRole('button', { name: 'Filter' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Source' }))
    const option = await screen.findByRole('menuitemcheckbox', { name: 'Memo' })
    await waitFor(() => expect(option).toBeVisible())
    await userEvent.keyboard('{Escape}{Escape}')
    await userEvent.click(within(row).getByRole('button', { name: /Draft the offsite agenda/ }))
    await expect(await c.findByRole('group', { name: 'Source' })).toHaveTextContent('Memo from Kim Bell (kim@example.com)')
    const created = (await c.findByText('created the issue from a Memo message')).closest('li')!
    await expect(within(created).getByText('Kim Bell')).toBeInTheDocument()
    const later = c.getByRole('article', { name: 'Comment by Kim Bell' })
    await expect(within(later).getByText('on Memo')).toBeInTheDocument()
  },
}

export const AcceptFromTriage: Story = {
  ...page('/bot/email', { fresh: true }),
  name: 'Accept a request from Triage',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Connect' }))
    await userEvent.click(await c.findByRole('button', { name: 'Send test message' }))
    await c.findByText(/^Arrived as/)
    navigate(`/team/${triageTeam(getState().channels.email, getState().teams)!.id}/triage`)
    const list = await c.findByRole('list', { name: 'Triage' })
    const row = within(list).getAllByRole('listitem')[0]!
    await expect(row).toHaveTextContent('Soạn thư chào mừng khách hàng mới')
    await expect(row).toHaveTextContent('Email')
    await userEvent.click(within(row).getByRole('button', { name: /Soạn thư chào mừng/ }))
    const bar = await c.findByRole('group', { name: 'Triage' })
    await expect(c.getByLabelText('Source')).toHaveTextContent(/Email from/)
    await userEvent.click(within(bar).getByRole('button', { name: /Accept/ }))
    await waitFor(() => expect(c.queryByRole('group', { name: 'Triage' })).toBeNull())
    await expect(within(list).queryAllByRole('listitem')).toHaveLength(0)
    await userEvent.click(await screen.findByRole('button', { name: 'View' }))
    await c.findByText(/accepted the issue and moved it to Backlog/)
    await userEvent.click(c.getByRole('link', { name: /.+ Issues$/ }))
    await c.findByText('Soạn thư chào mừng khách hàng mới')
  },
}

export const DeclineFromTriage: Story = {
  ...page('/team/cl/triage', { setup: twoRequests }),
  name: 'Decline a request from Triage',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const list = await c.findByRole('list', { name: 'Triage' })
    await expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    await userEvent.keyboard('j2')
    const dialog = within(await screen.findByRole('dialog'))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Reason' }), 'Not for this team')
    await userEvent.click(dialog.getByRole('button', { name: 'Decline' }))
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2))
  },
}

export const IssueSession: Story = {
  ...page('/issue/ADV-84', { setup: () => { actions.startWork!({ issue: 'ADV-84' }) } }),
  name: 'Issue delegated to Legan',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = within(await c.findByRole('article', { name: 'Comment by Legan' }))
    await waitFor(() => expect(card.getByText('finished')).toBeVisible(), { timeout: 15000 })
    await expect(card.getByRole('region', { name: 'Plan' })).toBeVisible()
    await expect(c.getAllByText('In Progress').length).toBeGreaterThan(0)
    await userEvent.click(card.getByRole('button', { name: /^draft\.md/ }))
    const file = within(await screen.findByRole('dialog', { name: 'draft.md' }))
    await waitFor(() => expect(file.getByRole('heading', { name: 'Tóm tắt' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await userEvent.click(card.getByRole('button', { name: 'More for this chat' }))
    const again = await screen.findByRole('menuitem', { name: 'Run again' })
    await waitFor(() => expect(again).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}

export const IssueMention: Story = {
  ...page('/issue/ADV-84', {
    setup: () => {
      const ask = { id: 'act-ask', kind: 'comment' as const, who: 'mv', text: '@Legan draft five survey questions', time: '9:00 AM', replies: [] }
      update(s => ({ activity: { ...s.activity, 'ADV-84': [...(s.activity['ADV-84'] || []), ask] } }))
      actions.startWork!({ issue: 'ADV-84', prompt: 'draft five survey questions' })
    },
  }),
  name: 'Issue asked @Legan in a comment',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const thread = within(await c.findByRole('article', { name: /^Comment by Tuấn/ }))
    await waitFor(() => expect(thread.getByText('finished')).toBeVisible(), { timeout: 15000 })
    await expect(c.queryByRole('article', { name: 'Comment by Legan' })).toBeNull()
    await expect(thread.getAllByText(/draft five survey questions/)).toHaveLength(1)
    await expect(thread.getByRole('textbox', { name: 'Leave a reply…' })).toBeEnabled()
  },
}

export const IssueNoAgent: Story = {
  ...page('/issue/CL-1', {
    fresh: true,
    setup: () => {
      update(s => ({ computer: { ...s.computer, enabled: { claude: false, codex: false } } }))
      const team = getState().teams[0]!
      const id = team.key + '-1'
      insert('issues', { id, team: team.id, title: 'Viết tóm tắt 5 dòng về Nghị định 13/2023, lưu vào tom-tat.md', description: '', status: 'todo', priority: 'none', assignee: null, creator: 'mv', labels: [], project: null, subscribed: true })
      actions.startWork!({ issue: id })
      return '/issue/' + id
    },
  }),
  name: 'Issue delegated with every agent off',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = within(await c.findByRole('article', { name: 'Comment by Legan' }))
    await expect(await card.findByText('needs your input')).toBeVisible()
    await userEvent.click(card.getByRole('button', { name: 'Open Router' }))
    await waitFor(() => expect(canvasElement.ownerDocument.location.hash).toBe('#/router'))
  },
}

const askedOnSurvey = () => {
  const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60000).toISOString()
  update(s => ({ agentSessions: [...s.agentSessions, {
    id: 'survey-ask', issue: 'ADV-84', document: null, project: 'q1-launch', title: 'Clean up the client mailing list', creator: 'mv', agent: 'claude', sessionId: null, plan: null, createdAt: at(10),
    runs: [{ id: 'run-survey', state: 'done', startedAt: at(10), endedAt: at(8), agent: 'claude' }],
    activities: [
      { id: 'run-survey-ask', runId: 'run-survey', at: at(10), type: 'prompt', body: 'Draft five survey questions.' },
      { id: 'run-survey-end', runId: 'run-survey', at: at(8), type: 'elicitation', body: 'Should the survey cover pricing too?' },
    ],
  }] }))
  insert('savedViews', {
    id: 'todo-work', name: 'Todo work', kind: 'issues', team: 'mkt', tab: 'all', owner: 'mv', shared: 'Only me', favorite: false,
    filters: ['Status is Todo'], spec: [{ field: 'status', values: ['todo'] }], prefs: { view: 'list' },
  } as SavedIssueView, true)
}

export const NeedsInputProjectIssues: Story = { ...page('/project/q1-launch?tab=issues', { setup: askedOnSurvey }), name: 'Needs input on a project issue' }
export const NeedsInputBoard: Story = { ...page('/team/mkt/issues?view=board', { setup: askedOnSurvey }), name: 'Needs input on a board card' }
export const NeedsInputEverywhere: Story = {
  ...page('/inbox', { setup: askedOnSurvey }),
  name: 'Needs input everywhere',
  play: async ({ canvasElement }) => {
    const items = () => [...canvasElement.querySelectorAll<HTMLElement>('.issue-row[data-id], .il-drag[data-id]')]
    const pages = ['/project/q1-launch?tab=issues', '/team/mkt/issues', '/issues', '/view/todo-work', '/team/mkt/issues?view=board']
    for (const path of pages) {
      navigate('/inbox')
      await waitFor(() => expect(items()).toHaveLength(0))
      navigate(path)
      const asked = await waitFor(() => {
        const found = items().find(el => el.dataset['id'] === 'ADV-84')
        expect(found, path).toBeTruthy()
        return found
      })
      await expect(await within(asked!).findByText(STATE_LABEL.awaitingInput), path).toBeVisible()
      await expect(asked!.querySelector('.il-needs-input .wsess-item-lead .wsess-dot.is-input'), path + ' session mark').toBeTruthy()
      const others = items().filter(el => el.dataset['id'] !== 'ADV-84')
      await expect(others.length, path).toBeGreaterThan(0)
      for (const el of others) await expect(within(el).queryByText(STATE_LABEL.awaitingInput), path + ' ' + el.dataset['id']).toBeNull()
      const owner = (el: HTMLElement) => el.querySelector('.issue-owner')?.getBoundingClientRect().right
      const column = others.map(owner).find(Boolean)
      if (owner(asked!) && column) await expect(Math.abs(owner(asked!)! - column), path + ' owner column').toBeLessThanOrEqual(1)
    }
  },
}

const urgentView = () => {
  insert('savedViews', {
    id: 'urgent-work', name: 'Urgent work', kind: 'issues', team: 'mkt', tab: 'all', owner: 'mv', shared: 'Only me', favorite: false,
    filters: ['Priority is Urgent'], spec: [{ field: 'priority', values: ['urgent'] }], prefs: { view: 'list' },
  } as SavedIssueView, true)
  return '/view/urgent-work'
}
const urgentRecord = () => getState().savedViews.find(v => v.id === 'urgent-work') as SavedIssueView | undefined

export const SavedViewEdited: Story = {
  ...page('/views', { setup: urgentView }),
  name: 'Saved view with unsaved changes',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.queryByText('Unsaved changes')).not.toBeInTheDocument()
    await userEvent.click(await c.findByRole('button', { name: 'Display options' }))
    const options = within(await screen.findByRole('dialog', { name: 'Display options' }))
    await userEvent.click(options.getByRole('radio', { name: 'Board' }))
    await userEvent.keyboard('{Escape}')
    await expect(await c.findByText('Unsaved changes')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Reset' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Save as new view' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Save view' }))
    await waitFor(() => expect(c.queryByText('Unsaved changes')).not.toBeInTheDocument())
    await expect(c.queryByRole('button', { name: /^Save/ })).toBeNull()
    await expect(urgentRecord()!.prefs.view).toBe('board')
    await expect(getState().issuesList.prefs['view:urgent-work']).toBeUndefined()
  },
}

export const SavedViewChanged: Story = {
  ...page('/views', { setup: () => {
    const path = urgentView()
    update(s => ({ issuesList: { ...s.issuesList, filters: { ...s.issuesList?.filters, 'view:urgent-work': [{ field: 'priority', values: ['urgent', 'none'] }] } } }))
    return path
  } }),
  name: 'Saved view with a changed filter',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('button', { name: 'Save view' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Save as new view' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Reset' })).toBeVisible()
    await expect(c.queryByRole('tablist')).toBeNull()
    await expect(c.queryByText('No matching issues')).toBeNull()
  },
}

export const SavedViewReset: Story = {
  ...page('/views', { setup: urgentView }),
  name: 'Saved view reset',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('button', { name: 'Display options' })
    update(s => ({ issuesList: { ...s.issuesList, filters: { ...s.issuesList.filters, 'view:urgent-work': [{ field: 'priority', values: ['urgent', 'high'] }] } } }))
    await expect(await c.findByText('Unsaved changes')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Reset' }))
    await waitFor(() => expect(c.queryByText('Unsaved changes')).not.toBeInTheDocument())
    await expect(urgentRecord()!.spec).toEqual([{ field: 'priority', values: ['urgent'] }])
  },
}


export const SavedViewFrame: Story = {
  ...page('/views'),
  name: 'Saved views use the list frame',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const views = getState().orgViews.filter(v => v.kind === 'issues')
    await expect(views.length).toBeGreaterThan(0)
    for (const view of views) {
      canvasElement.querySelector('.collection-tools')?.setAttribute('data-checked', '')
      navigate('/view/' + view.id)
      const tools = await waitFor(() => {
        const found = canvasElement.querySelector<HTMLElement>('.collection-tools:not([data-checked])')
        expect(found).not.toBeNull()
        return within(found!)
      })
      await expect(tools.getByRole('button', { name: /^Filter/ })).toBeVisible()
      await expect(tools.getByRole('button', { name: 'Display options' })).toBeVisible()
      await expect(c.getByRole('button', { name: 'Clear filters' })).toBeVisible()
      await expect(c.queryByRole('button', { name: /^Save/ }), view.id).toBeNull()
      await expect(c.queryByRole('tablist'), view.id).toBeNull()
      await expect(c.getByText('Shared with ' + view.shared)).toBeVisible()
    }
    const last = views.at(-1)!
    setFilters('view:' + last.id, cur => [...cur, { field: 'text', values: ['no issue has this'] }])
    await c.findByText('No matching issues')
    await expect(c.queryAllByRole('button', { name: /^Clear/ })).toHaveLength(1)
    const spec = listedView(last, getState().session?.me)!.spec!
    await expect(spec.length).toBeGreaterThan(0)
    setFilters('view:' + last.id, spec)
    await waitFor(() => expect(c.queryByText('No matching issues')).toBeNull())
    await expect(c.queryByRole('button', { name: /^Save/ })).toBeNull()
    setFilters('view:' + last.id, spec.slice(1))
    await expect(await c.findByRole('button', { name: 'Save view' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Save as new view' })).toBeVisible()
  },
}
export const EmptyStatesOneLine: Story = {
  ...page('/workspace', { fresh: true }),
  name: 'Empty lists, one line and one action',
  play: async ({ canvasElement }) => {
    const team = getState().teams[0]!.id
    const paths = ['/issues', '/issues?tab=created', '/issues?tab=subscribed', `/team/${team}/issues`, `/team/${team}/issues?tab=active`,
      `/team/${team}/issues?tab=backlog`, '/initiatives', '/projects', `/team/${team}/projects`, '/views']
    for (const path of paths) {
      navigate('/settings/account')
      await waitFor(() => expect(canvasElement.querySelector('.empty')).toBeNull())
      navigate(path)
      const empty = await waitFor(() => {
        const found = canvasElement.querySelector('.empty')
        expect(found, path).not.toBeNull()
        return found
      })
      const lines = [...empty!.querySelectorAll('.empty-text, .empty-caption')]
      await expect(lines.length, path).toBe(0)
      await expect(empty!.querySelectorAll('.empty-title').length, path).toBe(1)
      await expect(empty!.querySelectorAll('.empty-acts button').length, path).toBe(1)
    }
  },
}
export const InitiativeDescriptionFits: Story = {
  ...page('/initiative/q1-growth'),
  name: 'Initiative description, no empty lines below',
  play: async ({ canvasElement }) => {
    const box = await waitFor(() => {
      const found = canvasElement.querySelector('.ws-pdesc2')
      expect(found?.textContent!.trim()).toBeTruthy()
      return found
    })
    const range = canvasElement.ownerDocument.createRange()
    range.selectNodeContents(box!)
    const text = range.getBoundingClientRect()
    await expect(box!.getBoundingClientRect().bottom - text.bottom).toBeLessThanOrEqual(8)
    const section = box!.closest('section')!
    const before = section.getBoundingClientRect().top - canvasElement.querySelector('.ws-pupdate')!.getBoundingClientRect().bottom
    range.selectNodeContents([...box!.querySelectorAll('.ws-b')].at(-1)!)
    const after = section.nextElementSibling!.getBoundingClientRect().top - range.getBoundingClientRect().bottom
    await expect(Math.abs(after - before)).toBeLessThanOrEqual(12)
  },
}

const viewDialog = async (open: HTMLElement, { show }: { show: boolean }) => {
  await userEvent.click(open)
  const box = await screen.findByRole('dialog', { name: 'New view' })
  const dialog = within(box)
  const bar = within(dialog.getByRole('toolbar', { name: 'Filters' }))
  await waitFor(() => expect(bar.getByRole('button', { name: /^(Add filter|Filter)$/ })).toBeVisible())
  await expect(box.querySelectorAll('[aria-pressed]')).toHaveLength(0)
  if (show) await waitFor(() => expect(dialog.getByRole('radiogroup', { name: 'Show' })).toBeVisible())
  else await expect(dialog.queryByRole('radiogroup')).toBeNull()
  return { dialog, bar }
}
const pickFilter = async (bar: ReturnType<typeof within>, field: string, value: RegExp) => {
  await userEvent.click(bar.getByRole('button', { name: /^(Add filter|Filter)$/ }))
  await userEvent.type(await screen.findByRole('textbox', { name: 'Filter…' }), field + '{Enter}')
  await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: value }))
  await waitFor(() => expect(screen.queryByRole('menuitemcheckbox', { name: value })).toBeNull())
}
const savedNamed = (name: string) => getState().savedViews.find(v => v.name === name) as Partial<SavedIssueView> | undefined

export const OneViewDialog: Story = {
  ...page('/views'),
  name: 'New view and Save view open one dialog',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const issues = await viewDialog(await c.findByRole('button', { name: 'New view' }), { show: true })
    await expect(issues.dialog.getByRole('button', { name: 'Save view' })).toBeDisabled()
    await userEvent.type(issues.dialog.getByRole('textbox', { name: /Name/ }), 'Launch work')
    await pickFilter(issues.bar, 'Project', /^Tax alert/)
    await waitFor(() => expect(issues.dialog.getByRole('group', { name: 'Project filter' })).toBeVisible())
    await userEvent.click(issues.dialog.getByRole('button', { name: 'Save view' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New view' })).toBeNull())
    await expect(savedNamed('Launch work')).toMatchObject({ kind: 'issues', team: null, spec: [{ field: 'project', values: ['q1-launch'] }] })

    const projects = await viewDialog(c.getByRole('button', { name: 'New view' }), { show: true })
    await userEvent.click(projects.dialog.getByRole('radio', { name: 'Projects' }))
    await userEvent.type(projects.dialog.getByRole('textbox', { name: /Name/ }), 'Planned work')
    await pickFilter(projects.bar, 'Status', /^Planned/)
    await userEvent.click(projects.dialog.getByRole('button', { name: 'Save view' }))
    await waitFor(() => expect(savedNamed('Planned work')).toMatchObject({ kind: 'projects', rules: ['status:planned'], filters: ['Status is Planned'] }))
    await expect(savedNamed('Planned work')!.spec).toBeUndefined()
    navigate('/view/' + savedNamed('Planned work')!.id)
    const detail = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>('.oview-detail')
      expect(found).not.toBeNull()
      return within(found!)
    })
    await waitFor(() => expect(detail.getByText('Status is Planned')).toBeVisible())

    setFilters('team:mkt', [{ field: 'priority', values: ['urgent'] }])
    navigate('/team/mkt/issues')
    const list = await viewDialog(await c.findByRole('button', { name: 'Save view' }), { show: false })
    await expect(list.dialog.getByRole('textbox', { name: /Name/ })).toHaveValue('Urgent')
    await waitFor(() => expect(list.dialog.getByRole('group', { name: 'Priority filter' })).toBeVisible())
    await userEvent.click(list.dialog.getByRole('button', { name: 'Save view' }))
    await waitFor(() => expect(savedNamed('Urgent')).toMatchObject({ kind: 'issues', team: 'mkt', spec: [{ field: 'priority', values: ['urgent'] }] }))
  },
}
export const InitiativeProjectsNarrow: Story = {
  ...page('/initiative/q1-growth'),
  name: 'Initiative projects, names keep their room when narrow',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const table = await c.findByRole('table', { name: 'Projects' })
    table.closest('section')!.style.maxWidth = '520px'
    await waitFor(() => {
      const names = [...table.querySelectorAll<HTMLElement>('.ws-lname b')]
      expect(names.length).toBeGreaterThan(0)
      for (const name of names) expect(name.scrollWidth, name.textContent).toBeLessThanOrEqual(name.clientWidth)
    })
    await expect(within(table).getAllByRole('img', { name: 'Health: On track' }).length).toBeGreaterThan(0)
  },
}
export const NewInitiativeNameRequired: Story = {
  ...page('/initiatives'),
  name: 'New initiative, name marked required',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'New initiative' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New initiative' }))
    const name = dialog.getByRole('textbox', { name: /Name/ })
    await expect(name).toBeRequired()
    await userEvent.click(dialog.getByRole('button', { name: 'Create initiative' }))
    const alert = await dialog.findByRole('alert')
    await expect(alert).toHaveTextContent('Enter a name for the initiative.')
    await expect(name).toHaveAccessibleDescription('Enter a name for the initiative.')
    await expect(name).toBeInvalid()
    await waitFor(() => expect(alert).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}
function InsightsOpen() {
  useEffect(() => {
    const open = setInterval(() => {
      const button = document.querySelector<HTMLButtonElement>('button[aria-label="Insights"]')
      if (!button) return
      clearInterval(open)
      if (button.getAttribute('aria-pressed') !== 'true') button.click()
    }, 20)
    return () => clearInterval(open)
  }, [])
  return page('/team/mkt/issues').render()
}

export const InsightsNarrow: Story = {
  render: () => <InsightsOpen />,
  name: 'Insights fits a 320px page',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const page = await waitFor(() => {
      const el = canvasElement.querySelector<HTMLElement>('.collection')
      expect(el).toBeTruthy()
      return el!
    })
    page.style.maxWidth = '320px'
    const side = await c.findByRole('complementary', { name: 'Insights' })
    await expect(c.getByRole('button', { name: 'Insights' })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => {
      const room = page.getBoundingClientRect()
      const box = side.getBoundingClientRect()
      expect(box.left).toBeGreaterThanOrEqual(room.left)
      expect(box.right).toBeLessThanOrEqual(room.right)
      expect(side.scrollWidth).toBeLessThanOrEqual(side.clientWidth)
    })
    for (const name of ['Measure', 'Slice', 'Segment']) {
      const pick = within(side).getByRole('button', { name: new RegExp('^' + name + ':') })
      expect(pick.getBoundingClientRect().right).toBeLessThanOrEqual(side.getBoundingClientRect().right)
      const value = pick.querySelector('.sel-label')!
      expect(value.scrollWidth, name).toBeLessThanOrEqual(value.clientWidth)
    }
    const more = within(side).getByRole('button', { name: 'More' })
    expect(more.getBoundingClientRect().right).toBeLessThanOrEqual(side.getBoundingClientRect().right)
    await userEvent.click(c.getByRole('button', { name: 'Insights' }))
    await waitFor(() => expect(c.queryByRole('complementary', { name: 'Insights' })).toBeNull())
    await expect(c.getByText('Review the client FAQ')).toBeVisible()
  },
}
const hideCompleted = () => update(s => ({ issuesList: { ...s.issuesList, prefs: { ...s.issuesList?.prefs, 'team:mkt': { ...s.issuesList?.prefs?.['team:mkt'], completed: 'none' } as IssueListPrefs } } }))

export const HiddenCountOnDisplay: Story = {
  ...page('/team/mkt/issues', { setup: hideCompleted }),
  name: 'Hidden count on the Display button',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const display = await c.findByRole('button', { name: 'Display options, 2 hidden' })
    await expect(display.querySelector('.icon-btn-count')).toHaveTextContent('2')
    await expect(c.queryByText(/hidden by display options/)).toBeNull()
    await userEvent.hover(display)
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('2 issues hidden by display options')
    await userEvent.unhover(display)
    update(st => ({ issues: st.issues.map(i => i.id === 'ADV-84' ? { ...i, status: 'done' } : i) }))
    await c.findByRole('button', { name: 'Display options, 3 hidden' })
    await userEvent.click(c.getByRole('button', { name: 'Display options, 3 hidden' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Display options' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}

export const HiddenCountOnBoard: Story = {
  ...page('/team/mkt/issues?view=board', { setup: hideCompleted }),
  name: 'Hidden count on the Display button, board',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('button', { name: 'Display options, 2 hidden' })
    await expect(c.queryByText(/hidden by display options/)).toBeNull()
  },
}

const hideTodoColumn = () => {
  hideCompleted()
  update(s => ({ issuesList: { ...s.issuesList, prefs: { ...s.issuesList.prefs, 'team:mkt': { ...s.issuesList.prefs['team:mkt'], boardHide: ['status:todo'] } as IssueListPrefs } } }))
}

export const HiddenCountWithHiddenColumn: Story = {
  ...page('/team/mkt/issues?view=board', { setup: hideTodoColumn }),
  name: 'Hidden count includes a hidden board column',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const display = await c.findByRole('button', { name: 'Display options, 5 hidden' })
    await userEvent.hover(display)
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('5 issues hidden by display options')
    await userEvent.unhover(display)
  },
}

export const FinishedInPastWeekStill: Story = {
  ...page('/team/mkt/issues', { now: atClock('2027-01-15T10:30:00+07:00'), setup: () => {
    const issue: IssueRecord = { id: 'ADV-501', team: 'mkt', title: 'Book the meeting room', status: 'todo', priority: 'none', assignee: 'mv', creator: 'mv', labels: [] }
    update({ issues: [
      issue,
      { ...issue, id: 'ADV-502', title: 'Send the lease to the landlord', status: 'done', due: 'Jan 4', dueSort: 4, dueDate: '2027-01-04', finishedAt: '2027-01-14T09:00:00+07:00' },
      { ...issue, id: 'ADV-503', title: 'Order the desks', status: 'done', due: 'Jan 15', dueSort: 15, dueDate: '2027-01-15', finishedAt: '2026-12-05T09:00:00+07:00' },
      { ...issue, id: 'ADV-504', title: 'Choose the paint', status: 'done' },
    ] })
    setPrefs('team:mkt', { completed: 'week' })
  } }),
  name: 'Team issues, the issues finished in the past week',
}

export const FinishedInPastWeek: Story = {
  ...FinishedInPastWeekStill,
  name: 'Team issues, Past week goes by the day an issue was finished',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Send the lease to the landlord'), 'finished yesterday, due earlier').toBeVisible()
    await expect(c.getByText('Choose the paint'), 'finished, and nobody knows when').toBeVisible()
    await expect(c.queryByText('Order the desks'), 'finished in December, due today').toBeNull()
  },
}

const LONG = 'Đối chiếu công nợ quý một với toàn bộ khách hàng doanh nghiệp miền Trung và Tây Nguyên trước ngày nộp tờ khai'
const LONG_LABEL = LONG + ', nhãn'
const LONG_PROJECT = LONG + ', dự án'
const LIST = '/team/mkt/issues?view=list'
const TEAM = 'team:mkt'

const longNames = () => update(s => ({
  labels: s.labels.map(l => ({ ...l, name: LONG_LABEL })),
  projects: s.projects.map(p => ({ ...p, name: LONG_PROJECT })),
}))
const change = (id: string, fields: Partial<IssueRecord>) => update(s => ({ issues: s.issues.map(i => i.id === id ? { ...i, ...fields } : i) }))
const many = (count: number, fields: Partial<IssueRecord>) => update({ issues: Array.from({ length: count }, (_, n): IssueRecord => ({
  id: 'ADV-' + (n + 1), team: 'mkt', title: 'Draft ' + (n + 1), status: 'todo', priority: 'none', assignee: null, creator: 'mv', labels: [], ...fields,
})) })

const found = (root: ParentNode, selector: string) => waitFor(() => {
  const el = root.querySelector<HTMLElement>(selector)
  expect(el, selector).not.toBeNull()
  return el!
})
const isCut = (el: Element) => el.scrollWidth > el.clientWidth
const box = (el: Element) => el.getBoundingClientRect()
async function phoneWide(canvasElement: HTMLElement) {
  const panel = await found(canvasElement, '.panel')
  Object.assign(panel.style, { flex: 'none', width: '360px' })
  await waitFor(() => expect(box(panel).width).toBe(360))
  return panel
}
async function tipSays(el: HTMLElement, text: string) {
  await userEvent.hover(el)
  await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(text), { timeout: 3000 })
  await userEvent.unhover(el)
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
}

const longView = () => update(s => ({
  orgViews: s.orgViews.map((v, n) => n ? v : { ...v, name: LONG + '. ' + LONG, favorite: true }),
  viewsView: { ordering: 'name', dir: 'asc', props: { updated: true, owner: true }, mine: false },
}))

export const SavedViewsPhone: Story = {
  ...page('/views', { setup: longView }),
  name: 'Saved views on a phone, every name has room above its owner and date',
  play: async ({ canvasElement }) => {
    const panel = await phoneWide(canvasElement)
    await found(panel, '.oview-text')
    for (const name of panel.querySelectorAll<HTMLElement>('.oview-text')) await expect(box(name.closest('td')!).right - box(name).left, 'the room for ' + name.textContent).toBeGreaterThanOrEqual(160)
    const table = panel.querySelector('.dtable')!
    await expect(table.scrollWidth, 'the table does not scroll sideways').toBeLessThanOrEqual(table.clientWidth)
  },
}
export const SavedViewLongName: Story = {
  ...page('/views', { setup: longView }),
  name: 'Saved views, a long favorite shows its full name and its star',
  play: async ({ canvasElement }) => {
    const name = await within(await found(canvasElement, '.org-views')).findByText(LONG + '. ' + LONG)
    const row = name.closest('tr')!
    const cell = name.closest('td')!
    await expect(box(row.querySelector('.oview-star')!).right, 'the star stays in the name’s column').toBeLessThanOrEqual(box(cell).right)
    await tipSays(name, LONG + '. ' + LONG)
  },
}
export const SavedViewFavoriteSaid: Story = {
  ...page('/views', { setup: longView }),
  name: 'Saved views, a favorite is said in words',
  play: async ({ canvasElement }) => {
    const row = (await found(canvasElement, '.oview-star')).closest('tr')!
    await expect(within(row).getByText('Favorite')).toBeInTheDocument()
  },
}

export const BoardCardLongTitle: Story = {
  ...page('/team/mkt/issues?view=board', { setup: () => {
    change('ADV-1', { title: LONG_PROJECT })
    change('ADV-84', { title: LONG, parent: 'ADV-1' })
  } }),
  name: 'Board cards, a long title and a long parent show in a tooltip',
  play: async ({ canvasElement }) => {
    const card = await found(canvasElement, '.il-drag[data-id="ADV-84"]')
    card.scrollIntoView({ block: 'nearest' })
    for (const text of [LONG, LONG_PROJECT]) {
      const el = within(card).getByText(text)
      await expect(isCut(el), text + ' is cut short').toBe(true)
      await tipSays(el, text)
    }
  },
}

export const RowLongLabels: Story = {
  ...page(LIST, { setup: () => {
    longNames()
    change('ADV-84', { labels: getState().labels.slice(0, 3).map(l => l.id) })
    setPrefs(TEAM, cur => ({ props: { ...cur.props, project: true } }))
  } }),
  name: 'Issue rows, long labels and a long project leave room for the title and the owner',
  play: async ({ canvasElement }) => {
    const row = await found(canvasElement, '.issue-row[data-id="ADV-84"]')
    await expect(row.clientWidth, 'the row is a wide one').toBeGreaterThan(780)
    await expect(box(row.querySelector('.title')!).width, 'the title keeps room').toBeGreaterThanOrEqual(120)
    await expect(box(row.querySelector('.issue-owner')!).right, 'the owner ends inside the row').toBeLessThanOrEqual(box(row).right)
  },
}

const asksOnListing = () => update(s => {
  const at = new Date().toISOString()
  return { agentSessions: [...s.agentSessions, {
    id: 'difficult-ask', issue: 'ADV-84', document: null, project: 'q1-launch', title: 'Clean up the client mailing list', creator: 'mv', agent: 'claude', sessionId: null, plan: null, createdAt: at,
    runs: [{ id: 'run-ask', state: 'done', startedAt: at, endedAt: at, agent: 'claude' }],
    activities: [
      { id: 'run-ask-1', runId: 'run-ask', at, type: 'prompt', body: 'Draft five survey questions.' },
      { id: 'run-ask-2', runId: 'run-ask', at, type: 'elicitation', body: 'Should the survey cover pricing too?' },
    ],
  }] }
})
export const NeedsInputPhone: Story = {
  ...page(LIST, { setup: asksOnListing }),
  name: 'Issue rows on a phone still say that an issue needs input',
  play: async ({ canvasElement }) => {
    const panel = await phoneWide(canvasElement)
    const row = await found(panel, '.issue-row[data-id="ADV-84"]')
    const note = await found(row, '.il-needs-input')
    await waitFor(() => expect(note).toBeVisible())
    await expect(box(note).right).toBeLessThanOrEqual(box(row).right)
    await expect(box(row.querySelector('.title')!).width, 'the title keeps room').toBeGreaterThanOrEqual(80)
  },
}

export const ProjectFilterPhone: Story = {
  ...page('/project/q1-launch?tab=issues', { setup: () => {
    longNames()
    setFilters('project:q1-launch', [{ field: 'labels', values: [getState().labels[0]!.id] }])
  } }),
  name: 'A project’s issues on a phone, a long filter can still be removed',
  play: async ({ canvasElement }) => {
    const panel = await phoneWide(canvasElement)
    const remove = await within(panel).findByRole('button', { name: 'Remove Labels filter' })
    await expect(box(remove).right, 'the remove button ends inside the page').toBeLessThanOrEqual(box(panel).right)
  },
}
const twoFilters = () => {
  longNames()
  setFilters(TEAM, [{ field: 'labels', values: [getState().labels[0]!.id] }, { field: 'priority', values: ['none'] }])
}
export const FilterLongValue: Story = {
  ...page(LIST, { setup: twoFilters }),
  name: 'A long filter value shows in a tooltip',
  play: async ({ canvasElement }) => {
    const panel = await phoneWide(canvasElement)
    const value = within(await within(panel).findByRole('group', { name: 'Labels filter' })).getByText(LONG_LABEL)
    await expect(isCut(value), 'the value has too little room').toBe(true)
    await tipSays(value, LONG_LABEL)
  },
}
export const TriageNoMatchPhone: Story = {
  ...page('/team/cl/triage', { setup: () => { receiveMessage({
    id: 'msg-difficult', channel: 'email', from: getState().channels.email.allowedSenders[0]!, fromName: 'Mai', attachments: [], receivedAt: new Date().toISOString(),
    subject: 'Soạn thư chào mừng khách hàng mới', text: 'Khoảng 5 câu, giọng trang trọng.',
  }) } }),
  name: 'Triage on a phone says when no request matches the filter',
  play: async ({ canvasElement }) => {
    const panel = await phoneWide(canvasElement)
    await userEvent.click(within(panel).getByRole('button', { name: 'Filter' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Source' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Telegram' }))
    await waitFor(() => expect(within(panel).queryAllByRole('listitem')).toHaveLength(0))
    await waitFor(() => expect(within(panel).getByText('No matching issues')).toBeVisible())
  },
}

export const HiddenNotePhone: Story = {
  ...page(LIST, { setup: () => {
    many(12, { status: 'done' })
    setPrefs(TEAM, { completed: 'none' })
  } }),
  name: 'An empty list on a phone says in full how many issues are hidden',
  play: async ({ canvasElement }) => {
    const panel = await phoneWide(canvasElement)
    const text = await found(panel, '.il-hidden-text')
    const note = text.closest('.il-hidden-note')!
    await expect(text).toHaveTextContent('12 issues hidden by display options')
    await expect(isCut(text), 'the sentence is cut short').toBe(false)
    await expect(box(text).bottom, 'the sentence ends inside its note').toBeLessThanOrEqual(box(note).bottom)
  },
}
export const EmptyLowWindow: Story = {
  name: 'An empty state taller than its window starts at the top',
  render: () => (
    <div data-testid="window" style={{ height: 160, overflow: 'auto' }}>
      <EmptyState illustration="issues" variant="feature" title="No issues yet" text="Issues you create show up here." action={<Button>Create new issue</Button>} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const room = within(canvasElement).getByTestId('window')
    await expect(room.scrollHeight, 'the message is taller than its window').toBeGreaterThan(room.clientHeight)
    room.scrollTop = 0
    await expect(box(room.querySelector('.empty-art')!).top, 'the picture can be scrolled to').toBeGreaterThanOrEqual(box(room).top)
  },
}

export const InsightsCopyQuoted: Story = {
  ...page(LIST, { setup: () => {
    update(s => ({ projects: s.projects.map(p => ({ ...p, name: 'Tax, audit and “2026”: the "short" list' })) }))
    many(1, { project: 'q1-launch' })
  } }),
  name: 'Insights copied as CSV keep a name with a comma and quotes in one column',
  play: async ({ canvasElement }) => {
    const copied: string[] = []
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { copied.push(text) } }, configurable: true })
    try {
      const c = within(canvasElement)
      await userEvent.click(await c.findByRole('button', { name: 'Insights' }))
      const side = within(await c.findByRole('complementary', { name: 'Insights' }))
      await userEvent.click(side.getByRole('button', { name: /^Slice:/ }))
      await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Project' }))
      await userEvent.click(side.getByRole('button', { name: 'More' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Copy as CSV' }))
      await waitFor(() => expect(copied).toHaveLength(1))
      await expect(copied[0]!.split('\n')[1]).toBe('"Tax, audit and “2026”: the ""short"" list",1')
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  },
}
