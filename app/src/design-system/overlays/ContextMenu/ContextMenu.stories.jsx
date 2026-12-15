import { useState } from 'react'
import { expect, fn, fireEvent, userEvent, within, screen } from 'storybook/test'
import { ContextMenu } from './ContextMenu.jsx'
import { StatusIcon, STATUSES } from '../../components/data-display/Status/Status.jsx'
import { PriorityIcon, PRIORITIES } from '../../components/data-display/Priority/Priority.jsx'

const ISSUES = [
  { id: 'MKT-12', title: 'Draft engagement letter for Halcyon', status: 'todo', priority: 'high' },
  { id: 'MKT-14', title: 'Review intake answers from new client', status: 'in-progress', priority: 'medium' },
  { id: 'MKT-17', title: 'Send fee estimate to Northwind', status: 'backlog', priority: 'low' },
]

const actions = (issue, onSelect, setStatus) => [
  { header: issue.id },
  { id: 'status', label: 'Status', icon: 'statusTodo', submenu: STATUSES.map(s => ({ id: s.id, label: s.label, iconNode: <StatusIcon status={s.id} />, checked: s.id === issue.status, onSelect: () => { setStatus(issue.id, s.id); onSelect(`status:${s.id}`) } })) },
  { id: 'priority', label: 'Priority', icon: 'priorityHigh', submenu: PRIORITIES.map(p => ({ id: p.id, label: p.label, iconNode: <PriorityIcon priority={p.id} />, onSelect: () => onSelect(`priority:${p.id}`) })) },
  { id: 'assign', label: 'Assign to…', icon: 'user', shortcut: 'A', onSelect: () => onSelect('assign') },
  { id: 'due', label: 'Set due date…', icon: 'calendar', shortcut: '⇧ D', onSelect: () => onSelect('due') },
  { separator: true },
  { id: 'copy', label: 'Copy link', icon: 'link', shortcut: '⌘ L', onSelect: () => onSelect(`copy:${issue.id}`) },
  { id: 'copy-id', label: 'Copy ID', icon: 'copy', onSelect: () => onSelect(`copy-id:${issue.id}`) },
  { separator: true },
  { id: 'delete', label: 'Delete', icon: 'trash', danger: true, shortcut: '⌘ ⌫', onSelect: () => onSelect(`delete:${issue.id}`) },
]

function IssueRows({ onSelect, ...args }) {
  const [issues, setIssues] = useState(ISSUES)
  const setStatus = (id, status) => setIssues(list => list.map(i => i.id === id ? { ...i, status } : i))
  return (
    <div role="list" aria-label="Issues" style={{ width: 'min(520px, 100%)', borderRadius: 10, boxShadow: 'inset 0 0 0 .5px var(--hairline)', background: 'var(--raised)', overflow: 'hidden' }}>
      {issues.map(issue => (
        <ContextMenu key={issue.id} {...args} items={actions(issue, onSelect, setStatus)}>
          <div role="listitem" tabIndex={0} aria-label={`${issue.id} ${issue.title}`}
            style={{ display: 'flex', alignItems: 'center', gap: 10, height: 40, padding: '0 14px', fontSize: 13, borderTop: '.5px solid var(--separator)', cursor: 'default' }}>
            <PriorityIcon priority={issue.priority} />
            <span style={{ color: 'var(--caption)', width: 52 }}>{issue.id}</span>
            <StatusIcon status={issue.status} />
            <span style={{ color: 'var(--heading)', fontWeight: 500 }}>{issue.title}</span>
          </div>
        </ContextMenu>
      ))}
    </div>
  )
}

export default {
  title: 'Organisms/Overlays/Context menu',
  id: 'overlays-contextmenu',
  component: ContextMenu,
  args: { width: 220, search: false, disabled: false, onSelect: fn() },
  argTypes: {
    items: { control: false, description: 'Menu items, or (event) => items. Same shape as Menu: [{ id, label, icon, shortcut, checked, danger, submenu, onSelect } | { separator } | { header }]' },
    children: { control: false, description: 'The rows or cards that open the menu on right-click.' },
    width: { control: 'number', description: 'Menu width in px.' },
    search: { control: 'boolean', description: 'Adds a type-to-filter field at the top.' },
    disabled: { control: 'boolean', description: 'Leaves the browser’s own menu in place.' },
    onSelect: { description: 'Story helper: receives the chosen action.' },
    className: { table: { disable: true } },
  },
  render: args => <IssueRows {...args} />,
  decorators: [Story => <div style={{ minHeight: 420 }}><Story /></div>],
  parameters: { layout: 'padded', docs: { description: { component: 'Right-click a row or card to open its actions at the cursor, as in Linear. The browser menu is suppressed, Esc or an outside click closes it, shortcuts shown run while it is open. Shift+F10 opens it from the keyboard.' } } },
}

export const Playground = {
  play: async ({ canvasElement, args }) => {
    const row = within(canvasElement).getByRole('listitem', { name: /MKT-14/ })
    const r = row.getBoundingClientRect()
    fireEvent.contextMenu(row, { clientX: r.left + 120, clientY: r.top + 20 })
    await userEvent.click(await screen.findByRole('menuitem', { name: /Copy link/ }))
    await expect(args.onSelect).toHaveBeenCalledWith('copy:MKT-14')
    await expect(screen.queryByRole('menuitem', { name: /Copy link/ })).toBeNull()

    fireEvent.contextMenu(row, { clientX: r.left + 40, clientY: r.top + 20 })
    await screen.findByRole('menuitem', { name: /Copy ID/ })
    await userEvent.keyboard('{Escape}')
    await expect(screen.queryByRole('menuitem', { name: /Copy ID/ })).toBeNull()
  },
}

export const WithSearch = { args: { search: true } }
export const Disabled = { args: { disabled: true } }
