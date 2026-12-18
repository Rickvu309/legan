import { ActionMenu, Avatar, Button, EmptyChord, EmptyState, Textarea } from '../../design-system'
import { useDisplayPeople } from '../../lib/presentation.js'
import { navigate, hrefTo } from '../../lib/router.js'
import { getState, update, useStore } from '../../lib/store.js'
import { available } from '../../lib/available.js'
import { Health } from './common.jsx'
import { HomePage } from './home/HomePage.jsx'
import { HomeSection } from './home/Section.jsx'
import { actions } from '../../shell/actions.js'
import { canSwitchWorkspace, openSwitchWorkspace } from './WorkspaceMenu.jsx'
import { whenSort, whenText } from '../../lib/when.js'

function ProjectUpdates() {
  const projects = useStore(s => s.projects)
  const updates = useStore(s => s.updates)
  const people = useDisplayPeople()
  const latest = new Map()
  for (const entry of updates) {
    if (entry.kind !== 'project') continue
    const previous = latest.get(entry.target)
    if (!previous || whenSort(entry.date) > whenSort(previous.date)) latest.set(entry.target, entry)
  }
  const feed = projects.filter(p => latest.has(p.id)).map(project => ({ project, post: latest.get(project.id) }))
    .sort((a, b) => whenSort(b.post.date) - whenSort(a.post.date)).slice(0, 5)
  if (!feed.length) return (
    <HomeSection title="Project updates">
      <EmptyState variant="inline" title="Updates posted on projects show here">
        <Button kind="secondary" onClick={() => actions.newProject?.()}>New project<EmptyChord kind="" keys={['N', 'P']} /></Button>
      </EmptyState>
    </HomeSection>
  )
  return (
    <HomeSection title="Project updates" actions={<Button kind="ghost" href={hrefTo('/projects')}>All projects</Button>}>
      <ul className="home-updates">
        {feed.map(({ project, post }) => (
          <li key={post.id}>
            <a href={hrefTo('/project/' + project.id + '?tab=activity')}>
              <strong>{project.name}</strong>
              <Health value={post.health} gap={6} />
              <span className="home-author"><Avatar id={post.who} size={16} /><span>{people.find(p => p.id === post.who)?.name}</span></span>
              <span className="home-date">{whenText(post.date, { day: true })}</span>
              <span className="home-summary">{post.summary}</span>
            </a>
          </li>
        ))}
      </ul>
    </HomeSection>
  )
}

export function WorkspaceHome({ query }) {
  const ws = useStore(s => s.workspace)
  const admin = useStore(s => s.people.find(p => p.id === s.session.me)?.role === 'Admin')
  const options = (
    <ActionMenu label="Workspace options" align="start" width={232} items={() => [
        { id: 'settings', label: 'Workspace settings', icon: 'railSettings', onSelect: () => navigate('/settings/workspace') },
        { id: 'members', label: available('members') ? 'Invite and manage members' : 'Members', icon: 'members', onSelect: () => navigate('/settings/members') },
      ...(canSwitchWorkspace(getState()) ? [{ id: 'switch', label: 'Switch workspace', onSelect: openSwitchWorkspace }] : []),
    ]} />
  )
  const description = admin
    ? <Textarea bare autoSize rows={1} className="home-description" value={ws.description || ''} placeholder="Add a description…"
        aria-label="Description" onChange={e => update(s => ({ workspace: { ...s.workspace, description: e.target.value } }))} />
    : ws.description && <p className="home-description">{ws.description}</p>
  return (
    <HomePage tab={query.tab === 'documents' ? 'documents' : 'overview'} options={options} description={description}>
      <ProjectUpdates />
    </HomePage>
  )
}
