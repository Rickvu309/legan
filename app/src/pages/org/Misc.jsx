import { ShortcutSheet, openDialog, Button, EmptyState, Panel, Crumbs } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'

const GROUPS = [
  { title: 'Navigate', items: [
    ['Command menu', ['⌘', 'K']], ['Search', ['/']], ['Go to Inbox', ['G', 'then', 'I']],
    ['Go to workspace home', ['G', 'then', 'H']], ['Go to My issues', ['G', 'then', 'M']], ['Go to Reviews', ['G', 'then', 'R']], ['Show shortcuts', ['?']],
  ] },
  { title: 'Issues', items: [
    ['New issue', ['C']], ['Change status', ['S']], ['Assign owner', ['A']],
    ['Set due date', ['⇧', 'D']], ['Move to project', ['⇧', 'P']], ['Filter', ['F']], ['Select row', ['X']],
  ] },
  // C opens New task only on the Tasks list. Elsewhere it opens New issue.
  { title: 'Tasks', items: [
    ['New task, from the Tasks list', ['C']], ['Send a message to Legan', ['↵']], ['New line in a message', ['⇧', '↵']],
  ] },
  { title: 'Reviews', items: [
    ['Open review', ['↵']], ['Edit draft', ['E']], ['Ask for changes', ['R']],
    ['Ask Legan', ['J']], ['Next review', ['↓']], ['Previous review', ['↑']],
  ] },
].map(group => ({ ...group, items: group.items.map(([label, keys]) => ({ label, keys })) }))

let shortcutsOpen = false
export function showShortcuts() {
  if (shortcutsOpen) return
  shortcutsOpen = true
  openDialog(close => (
    <ShortcutSheet open groups={GROUPS} footer="No shortcut sends mail. Choose Approve and send."
      onClose={() => { shortcutsOpen = false; close() }} />
  ))
}

const issueRe = /^\/issue\/([A-Za-z]+)-(\d+)$/

export function NotFound({ path = '' }) {
  const teams = useStore(s => s.teams)
  const m = issueRe.exec(path)
  const team = m && teams.find(t => t.key === m[1].toUpperCase())
  const ref = m ? `${m[1].toUpperCase()}-${m[2]}` : path.replace(/^\//, '') || 'this page'
  const workspace = useStore(s => s.workspace)
  const crumbs = m
    ? [{ label: team?.name || 'Issues', to: team ? '/team/' + team.id : '/issues' }, { label: ref }]
    : [{ label: 'Home', to: '/workspace' }, { label: ref }]
  return (
    <Panel title={<Crumbs items={crumbs} />}>
      <EmptyState icon="search" title={m ? 'Issue not found' : 'Page not found'} text={`Check the link for ${ref} or search ${workspace.name}.`}>
        <Button kind="primary" onClick={() => navigate('/search')}>Search issues</Button>
        <Button onClick={() => navigate('/issues')}>Go to My issues</Button>
      </EmptyState>
    </Panel>
  )
}
