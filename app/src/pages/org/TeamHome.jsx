import { Avatar, AvatarStack, Button, Crumbs, EmptyState, Icon, IconButton, Menu, Panel, StatusIcon, useHotkey, usePopover } from '../../design-system'
import { useDisplayPeople, useTime } from '../../lib/presentation.js'
import { navigate, hrefTo } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { available } from '../../lib/available.js'
import { actions } from '../../shell/actions.js'
import { Health, useProjects } from '../workspace/common.jsx'
import { HomePage } from '../workspace/home/HomePage.jsx'
import { HomeSection } from '../workspace/home/Section.jsx'
import { useMe } from './common.jsx'
import { openInvite } from './Members.jsx'
import { setMembership } from './Teams.jsx'
import { availableTeam, canInvite } from '../../lib/teamState.js'

function TeamOptions({ team }) {
  const me = useMe()
  const menu = usePopover()
  const favorite = useStore(s => s.favorites.some(f => f.kind === 'team' && f.id === team.id))
  useHotkey('alt+f', () => actions.toggleTeamFavorite?.(team), { enabled: !!team.joined })
  return <>
    {team.joined ? <IconButton icon="star" className="oicon-btn-star" pressed={favorite} keys="⌥ F"
      label={favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={() => actions.toggleTeamFavorite?.(team)} />
      : <Button size="sm" onClick={() => setMembership(team, me, true)}>Join team</Button>}
    <IconButton ref={menu.ref} icon="more" label="Team options" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
    {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} width="max-content" className="team-menu"
      items={team.joined && actions.teamItems ? actions.teamItems(team) : [
        { id: 'issues', label: 'Open issues', icon: 'issues', onSelect: () => navigate('/team/' + team.id + '/issues') },
        { id: 'join', label: 'Join team', icon: 'plus', onSelect: () => setMembership(team, me, true) },
      ]} />}
  </>
}

function TeamDetails({ team }) {
  const menu = usePopover()
  const people = useDisplayPeople()
  const invite = useStore(canInvite)
  const members = team.members.map(id => people.find(p => p.id === id)).filter(Boolean)
  return <>
    <button type="button" ref={menu.ref} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>
      <span aria-hidden="true"><AvatarStack people={members.slice(0, 3)} size={16} /></span>
      {members.length} {members.length === 1 ? 'member' : 'members'}
    </button>
    {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} width={240} items={[
      ...members.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />,
        trail: p.id === team.lead ? 'Lead' : undefined, onSelect: () => navigate('/person/' + p.id) })),
      ...(invite ? [{ separator: true }, { id: 'invite', label: 'Invite people', icon: 'plus', onSelect: () => openInvite(team.id) }] : []),
    ]} />}
  </>
}

function TeamWork({ team }) {
  const time = useTime()
  const issues = useStore(s => s.issues)
  const people = useDisplayPeople()
  const feed = useStore(s => s.teamActivity?.[team.id]) || []
  const projects = useProjects().filter(p => p.team === team.id)
  const due = issues.filter(i => i.team === team.id && i.due && !['done', 'canceled'].includes(i.status) && !i.parent)
    .sort((a, b) => (a.dueSort ?? Infinity) - (b.dueSort ?? Infinity)).slice(0, 3)
  const base = '/team/' + team.id
  return <>
    <HomeSection title="Coming up" actions={<>
      <Button kind="ghost" href={hrefTo(base + '/issues')}>All issues</Button>
      <IconButton icon="plus" size="sm" label={'New issue in ' + team.name} onClick={() => actions.newIssue({ team: team.id })} />
    </>}>
      {due.length ? <ul className="home-work">
        {due.map(i => (
          <li key={i.id}><a href={hrefTo('/issue/' + i.id)}>
            <StatusIcon status={i.status} /><span>{i.title}</span>
            <span className="home-date">Due {i.due}</span>
            {i.assignee && <Avatar id={i.assignee} size={16} />}
          </a></li>
        ))}
      </ul> : <p className="home-hint">No upcoming deadlines.</p>}
    </HomeSection>
    <HomeSection title="Projects" actions={<>
      <Button kind="ghost" href={hrefTo(base + '/projects')}>All projects</Button>
      <IconButton icon="plus" size="sm" label="New project" onClick={() => actions.newProject({ team: team.id })} />
    </>}>
      {projects.length ? <ul className="home-work">
        {projects.slice(0, 5).map(p => (
          <li key={p.id}><a href={hrefTo('/project/' + p.id)}>
            <Icon name="project" /><span>{p.name}</span><Health value={p.health} gap={6} />
            <span className="home-date">{p.progress}%</span>
          </a></li>
        ))}
      </ul> : <p className="home-hint">No projects yet.</p>}
    </HomeSection>
    {!!feed.length && <HomeSection title="Activity">
      <ul className="home-work">
        {feed.slice(0, 5).map(a => {
          const who = people.find(p => p.id === a.who)
          const Entry = a.to ? 'a' : 'div'
          return (
            <li key={a.id}>
              <Entry href={a.to && hrefTo(a.to)}>
                <Avatar id={a.who} size={20} />
                <span>{who?.name || 'Legan'} {a.text}
                  <span className="home-summary">{[a.sub, a.sub2, a.ref].filter(Boolean).join(', ')}</span>
                </span>
                <span className="home-date">{time(a.time)}</span>
              </Entry>
            </li>
          )
        })}
      </ul>
    </HomeSection>}
  </>
}

function TeamAutomations({ team, canCreate }) {
  const list = useStore(s => s.automations).filter(a => a.team === team.id)
  return (
    <div className="home-content">
      {list.length ? <ul className="home-work">
        {list.map(a => (
          <li key={a.id}><a href={hrefTo('/automation/' + a.id)}>
            <Icon name="orgAuto" />
            <span>{a.name}{a.paused && <span className="opaused">Paused</span>}<span className="home-summary">{a.trigger}</span></span>
            <span className="home-date">{a.lastRun}</span>
          </a></li>
        ))}
      </ul> : (
        <EmptyState title={'No automations for ' + team.name}
          text="An automation runs on a schedule or when an issue changes. Each run ends as a draft that a person approves.">
          {canCreate && <Button kind="primary" onClick={() => navigate('/automation/new?team=' + team.id)}>New automation</Button>}
        </EmptyState>
      )}
    </div>
  )
}

export function TeamHome({ params, path, query }) {
  const team = useStore(s => s.teams.find(t => t.id === params.id && availableTeam(t)))
  const settings = useStore(s => s.settings.features?.automations)
  const me = useMe()
  if (!team) return (
    <Panel title={<Crumbs items={[{ label: 'Teams', to: '/teams' }, { label: 'Not found' }]} />}>
      <EmptyState title="Team not found" text="It may have been deleted.">
        <Button kind="primary" href={hrefTo('/teams')}>Back to Teams</Button>
      </EmptyState>
    </Panel>
  )
  const canAutomate = settings?.who !== 'Admins only' || me.role === 'Admin'
  const automations = settings?.enabled !== false && available('automations') && <TeamAutomations team={team} canCreate={canAutomate} />
  const tab = path.endsWith('/documents') || query.tab === 'documents' ? 'documents'
    : automations && query.tab === 'automations' ? 'automations' : 'overview'
  return (
    <HomePage key={team.id} team={team} tab={tab} options={<TeamOptions team={team} />}
      description={team.description && <p className="home-description">{team.description}</p>}
      details={<TeamDetails team={team} />} automations={automations} canAutomate={canAutomate}>
      <TeamWork team={team} />
    </HomePage>
  )
}
