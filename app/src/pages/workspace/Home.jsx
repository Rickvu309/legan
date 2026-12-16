import { Avatar, AvatarStack, Button, Icon, IconButton, Menu, Textarea, usePopover } from '../../design-system'
import { useDisplayPeople } from '../../lib/presentation.js'
import { navigate } from '../../lib/router.js'
import { update, useStore } from '../../lib/store.js'
import { availableTeam } from '../org/teamState.js'
import { Health, dv } from './common.jsx'
import { HomePage } from './home/HomePage.jsx'
import { HomeSection } from './home/Section.jsx'
import { openSwitchWorkspace } from './WorkspaceMenu.jsx'

function ProjectUpdates() {
  const projects = useStore(s => s.projects)
  const updates = useStore(s => s.updates)
  const people = useDisplayPeople()
  const latest = new Map()
  for (const entry of updates) {
    if (entry.kind !== 'project') continue
    const previous = latest.get(entry.target)
    if (!previous || dv(entry.date) > dv(previous.date)) latest.set(entry.target, entry)
  }
  const feed = projects.filter(p => latest.has(p.id)).map(project => ({ project, post: latest.get(project.id) }))
    .sort((a, b) => dv(b.post.date) - dv(a.post.date)).slice(0, 5)
  if (!feed.length) return null
  return (
    <HomeSection title="Project updates" actions={<Button kind="ghost" href="#/projects">All projects</Button>}>
      <ul className="home-updates">
        {feed.map(({ project, post }) => (
          <li key={post.id}>
            <a href={'#/project/' + project.id + '?tab=activity'}>
              <strong>{project.name}</strong>
              <Health value={post.health} gap={6} />
              <span className="home-author"><Avatar id={post.who} size={16} /><span>{people.find(p => p.id === post.who)?.name}</span></span>
              <span className="home-date">{post.date}</span>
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
  const people = useDisplayPeople()
  const teams = useStore(s => s.teams).filter(availableTeam)
  const admin = useStore(s => s.people.find(p => p.id === s.session.me)?.role === 'Admin')
  const menu = usePopover()
  const options = (
    <>
      <IconButton ref={menu.ref} icon="more" label="Workspace options" size="sm"
        aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} width={232} items={[
        { id: 'settings', label: 'Workspace settings', icon: 'railSettings', onSelect: () => navigate('/settings/workspace') },
        { id: 'members', label: 'Invite and manage members', icon: 'members', onSelect: () => navigate('/settings/members') },
        { id: 'switch', label: 'Switch workspace', onSelect: openSwitchWorkspace },
      ]} />}
    </>
  )
  const description = admin
    ? <Textarea bare autoSize rows={1} className="home-description" value={ws.description || ''} placeholder="Add a description…"
        aria-label="Description" onChange={e => update(s => ({ workspace: { ...s.workspace, description: e.target.value } }))} />
    : ws.description && <p className="home-description">{ws.description}</p>
  const details = <>
    <a href="#/teams"><Icon name="teams" />{teams.length} {teams.length === 1 ? 'team' : 'teams'}</a>
    <a href="#/members">
      <span aria-hidden="true"><AvatarStack people={people.slice(0, 3)} size={16} /></span>
      {people.length} {people.length === 1 ? 'member' : 'members'}
    </a>
  </>
  return (
    <HomePage tab={query.tab === 'documents' ? 'documents' : 'overview'} options={options} description={description} details={details}>
      <ProjectUpdates />
    </HomePage>
  )
}
