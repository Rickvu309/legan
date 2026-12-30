import type { ComponentProps } from 'react'
import type { Person, Team } from '../../../../shared/index.ts'
import { ActionMenu, Avatar, AvatarStack, Button, Crumbs, EmptyState, Icon, IconButton, Menu, Panel, StatusIcon, useHotkey, usePopover } from '../../design-system/index.ts'
import { useDisplayPeople, useTime } from '../../lib/presentation.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { actions } from '../../shell/actions.ts'
import { useWait } from '../../shell/wait/useWait.tsx'
import { Health, useProjects } from '../workspace/common.tsx'
import { HomePage } from '../workspace/home/HomePage.tsx'
import { HomeSection } from '../workspace/home/Section.tsx'
import { useMe } from './common.tsx'
import { openInvite } from './Members.tsx'
import { setMembership } from './Teams.tsx'
import { TeamDoor } from './TeamDoor.tsx'
import { canInvite } from './membership.ts'
import { availableTeam, teamRights } from '../../lib/teamState.ts'

type MenuItem = Extract<NonNullable<ComponentProps<typeof ActionMenu>['items']>, unknown[]>[number]

type TeamHomeProps = { params: { id: string }; path: string; query: { tab?: string | undefined } }

const TEAM_MENU_WIDTH = 'max-content' as unknown as number

const orgTeamItems = (team: Team) => actions.teamItems?.(team) as MenuItem[]

function TeamOptions({ team }: { team: Team }) {
  const me = useMe()
  const join = useStore(s => teamRights(team, s.session.me, s.workspace.role).membership(s.session.me))
  const favorite = useStore(s => s.favorites.some(f => f.kind === 'team' && f.id === team.id))
  useHotkey('alt+f', () => actions.toggleTeamFavorite?.(team), { enabled: !!team.joined })
  return <>
    {team.joined ? <IconButton icon="star" className="oicon-btn-star" pressed={favorite} keys="⌥ F"
      label={favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={() => actions.toggleTeamFavorite?.(team)} />
      : join && <Button size="sm" onClick={() => setMembership(team, me, true)}>Join team</Button>}
    <ActionMenu label="Team options" size="md" align="start" width={TEAM_MENU_WIDTH}
      items={() => team.joined && actions.teamItems ? orgTeamItems(team) : [
        { id: 'issues', label: 'Open issues', icon: 'issues', onSelect: () => navigate('/team/' + team.id + '/issues') },
        ...(join ? [{ id: 'join', label: 'Join team', icon: 'plus', onSelect: () => setMembership(team, me, true) }] : []),
      ]} />
  </>
}

function TeamDetails({ team }: { team: Team }) {
  const menu = usePopover<HTMLButtonElement>()
  const people = useDisplayPeople()
  const invite = useStore(s => s.workspaceInvites === undefined && canInvite(s))
  const role = useStore(s => s.workspace.role)
  const me = useStore(s => s.session.me)
  const sharing = useStore(s => available('sharing', s))
  const rights = teamRights(team, me, role)
  if (!team.members) return null
  const members = team.members.map(id => people.find(p => p.id === id)).filter((p): p is Person => !!p)
  return <>
    <button type="button" ref={menu.ref} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>
      <span aria-hidden="true"><AvatarStack people={members.slice(0, 3)} size={16} /></span>
      {members.length} {members.length === 1 ? 'member' : 'members'}
    </button>
    {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} width={240} items={[
      ...members.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />,
        trail: p.id === team.lead ? 'Lead' : undefined, onSelect: () => navigate('/person/' + p.id) })),
      ...(sharing && role && rights.manage ? [{ separator: true }, { id: 'manage', label: 'Manage members', icon: 'members', onSelect: () => navigate('/settings/teams/' + team.id) }] : []),
      ...(invite ? [{ separator: true }, { id: 'invite', label: 'Invite people', icon: 'plus', onSelect: () => openInvite(team.id) }] : []),
    ]} />}
  </>
}

function TeamWork({ team }: { team: Team }) {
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
      <IconButton icon="plus" size="sm" label={'New issue in ' + team.name} onClick={() => actions.newIssue?.({ team: team.id })} />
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
      <IconButton icon="plus" size="sm" label="New project" onClick={() => actions.newProject?.({ team: team.id })} />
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

function TeamAutomations({ team, canCreate }: { team: Team; canCreate: boolean }) {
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

function OpenTeam({ params, path, query }: TeamHomeProps) {
  const team = useStore(s => s.teams.find(t => t.id === params.id && availableTeam(t)))
  const settings = useStore(s => s.settings.features?.automations)
  const me = useMe()
  const wait = useWait(params.id, !!team)
  if (!team) return wait ?? (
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

export const TeamHome = (props: TeamHomeProps) => <TeamDoor id={props.params.id}><OpenTeam {...props} /></TeamDoor>
