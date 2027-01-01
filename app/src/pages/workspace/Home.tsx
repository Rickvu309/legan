import { useRef } from 'react'
import { ActionMenu, Avatar, Button, EmptyChord, EmptyState, Textarea } from '../../design-system/index.ts'
import { AgentMark, Byline } from '../../lib/byline/byline.tsx'
import { useDisplayPeople } from '../../lib/presentation.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { besideOthers, may } from '../../lib/rights/rights.ts'
import { getState, update, useStore } from '../../lib/store.ts'
import { available, factoryOn } from '../../lib/available.ts'
import { DefaultOffer } from '../../lib/defaultAgent/DefaultOffer.tsx'
import { Health } from './common.tsx'
import { HomePage } from './home/HomePage.tsx'
import { HomeSection } from './home/Section.tsx'
import { Start, useStart } from './home/Start.tsx'
import { Today } from './home/Today.tsx'
import { useNeeds } from './home/useNeeds.ts'
import { actions } from '../../shell/actions.ts'
import { canSwitchWorkspace, openSwitchWorkspace } from './WorkspaceMenu.tsx'
import { newestFirst } from '../../lib/newest/newest.ts'
import { whenText } from '../../lib/when.ts'

function ProjectUpdates() {
  const projects = useStore(s => s.projects)
  const updates = useStore(s => s.updates)
  const people = useDisplayPeople()
  const waiting = new Map(projects.map(project => [project.id, project]))
  const feed = newestFirst(updates.filter(({ kind }) => kind === 'project')).flatMap(post => {
    const project = waiting.get(post.target)
    waiting.delete(post.target)
    return project ? [{ project, post }] : []
  }).slice(0, 5)
  const nameOf = (id: string) => people.find(p => p.id === id)?.name
  if (!feed.length) return (
    <HomeSection title="Project updates">
      <EmptyState variant="inline" title="No project updates yet"
        action={!projects.length ? <Button kind="secondary" onClick={() => actions.newProject?.()}>New project<EmptyChord kind="" keys={['N', 'P']} /></Button> : undefined} />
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
              <span className="home-author">{post.agent?.id === 'x' ? <><AgentMark size={16} /><span><Byline person={nameOf(post.who) ?? 'someone'} agent={post.agent} /></span></> : <><Avatar id={post.who} size={16} /><span>{nameOf(post.who)}</span></>}</span>
              <span className="home-date">{whenText(post.date, { day: true })}</span>
              <span className="home-summary">{post.summary}</span>
            </a>
          </li>
        ))}
      </ul>
    </HomeSection>
  )
}

const NONE: never[] = []
const FACTORY_SHOWN = 5

function FactoryProjects() {
  const projects = useStore(s => s.projects)
  const requirements = useStore(s => s.requirements) ?? NONE
  const orders = useStore(s => s.workOrders) ?? NONE
  const newest = new Map<string, string>()
  for (const { project, updatedAt, createdAt } of [...requirements, ...orders]) {
    const at = updatedAt ?? createdAt
    if (at > (newest.get(project) ?? '')) newest.set(project, at)
  }
  const shown = projects.filter(p => newest.has(p.id)).toSorted((a, b) => newest.get(b.id)!.localeCompare(newest.get(a.id)!)).slice(0, FACTORY_SHOWN)
  const open = <Button kind={shown.length ? 'ghost' : 'secondary'} href={hrefTo('/factory')}>Open Factory</Button>
  if (!shown.length) return <HomeSection title="Software factory"><EmptyState variant="inline" title="Write what a project should do, and agents build it" action={open} /></HomeSection>
  return (
    <HomeSection title="Software factory" actions={open}>
      <ul className="home-updates home-factory">
        {shown.map(p => <li key={p.id}><a href={hrefTo('/factory/' + p.id)}><strong>{p.name}</strong><span className="home-date">{whenText(newest.get(p.id), { day: true })}</span></a></li>)}
      </ul>
    </HomeSection>
  )
}

function PersonalToday({ starting, heading }: { starting: boolean; heading: React.RefObject<HTMLButtonElement | null> }) {
  const needs = useNeeds()
  if (starting && needs.status !== 'error' && !needs.needs.some(one => one.reason !== 'working')) return null
  return <Today {...needs} heading={heading} />
}

export function WorkspaceHome({ query }: { query: { tab?: string } }) {
  const ws = useStore(s => s.workspace)
  const factory = useStore(factoryOn)
  const personal = useStore(s => available('personalWorkspace', s))
  const start = useStart()
  const today = useRef<HTMLButtonElement>(null)
  const beside = useStore(besideOthers)
  const owner = useStore(s => may('workspace', 'change', s))
  const admin = useStore(s => s.people.find(p => p.id === s.session.me)?.role === 'Admin')
  const options = (
    <ActionMenu label="Workspace options" align="start" width={232} items={() => [
        { id: 'settings', label: 'Workspace settings', icon: 'railSettings', onSelect: () => navigate('/settings/workspace') },
        { id: 'members', label: available('invites', getState()) ? 'Invite and manage members' : 'Members', icon: 'members', onSelect: () => navigate('/settings/members') },
      ...(canSwitchWorkspace(getState()) ? [{ id: 'switch', label: 'Switch workspace', onSelect: openSwitchWorkspace }] : []),
    ]} />
  )
  const description = beside && !owner ? null : beside || admin
    ? <Textarea bare autoSize rows={1} className="home-description" value={ws.description || ''} placeholder="Add a description…"
        aria-label="Description" onChange={e => update(s => ({ workspace: { ...s.workspace, description: e.target.value } }))} />
    : ws.description && <p className="home-description">{ws.description}</p>
  return (
    <HomePage tab={query.tab === 'documents' ? 'documents' : 'overview'} options={options} description={description}
      restore={start.hidden ? [{ id: 'show-start', icon: 'home', label: 'Show get started', onSelect: start.show }] : []}
      first={<>{personal && <PersonalToday starting={start.showing} heading={today} />}{start.showing ? <Start onHide={start.hide} /> : <DefaultOffer focusAfter={today} />}</>}>
      <ProjectUpdates />
      {factory && <FactoryProjects />}
    </HomePage>
  )
}
