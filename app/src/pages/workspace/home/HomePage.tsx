import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import type { Doc, Team } from '../../../../../shared/index.ts'
import { ActionMenu, Button, Collection, DocumentCardGrid, EmptyChord, EmptyState, Icon, IconButton, Text, WorkspaceAvatar, copyWithToast, registerIcons, usePopover } from '../../../design-system/index.ts'
import { navigate, hrefTo } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { may } from '../../../lib/rights/rights.ts'
import { actions } from '../../../shell/actions.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import { pageLink } from '../../../lib/pageLink.ts'
import { DocumentPinPicker, PinnedCard, documentsForTab, placement, canLinkFromHome, NoDocuments, RecentDocuments, useDocumentView, useHomeDocuments } from '../documents/index.ts'
import { homeResources } from './Resources.tsx'
import { HomeSection } from './Section.tsx'
import './HomePage.css'

registerIcons({
  homeHide: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5.6 3.1A5.6 5.6 0 0 1 7 3c2.9 0 4.8 2.5 5.4 3.6a.8.8 0 0 1 0 .8 8.4 8.4 0 0 1-1.3 1.7M3.8 4.2A8.2 8.2 0 0 0 1.6 6.6a.8.8 0 0 0 0 .8C2.2 8.5 4.1 11 7 11c1.1 0 2.1-.3 2.9-.9"/><path d="M5.8 5.9a1.7 1.7 0 0 0 2.4 2.4M2 2l10 10"/></g></svg>',
})

type PinsProps = { team: Team | undefined; documents: Doc[]; readable: boolean; me: string; create: () => void }

function Pins({ team, documents, readable, me, create }: PinsProps) {
  const pins = useStore(s => s.pins)
  const all = useStore(s => s.documents)
  const edit = usePopover()
  const pinned = team ? documents.filter(d => d.pinnedToTeam === team.id)
    : pins.map(id => all.find(d => d.id === id && canLinkFromHome(d))).filter(Boolean) as Doc[]
  const [startedEmpty, setStartedEmpty] = useState(false)
  const choosing = edit.open ? startedEmpty : !pinned.length
  const blank = !readable && !pinned.length && !edit.open
  const audience = team ? 'your team' : 'everyone'
  const heading = useId()
  const closeEdit = () => {
    edit.close()
    requestAnimationFrame(() => { if (document.activeElement === document.body) edit.ref.current?.focus({ preventScroll: true }) })
  }
  const choose = <>
    <Button ref={edit.ref} kind={choosing ? 'secondary' : 'ghost'} aria-haspopup="menu"
      aria-expanded={edit.open} onClick={() => { setStartedEmpty(!pinned.length); edit.toggle() }}>
      {choosing ? 'Choose documents' : 'Edit pins'}
    </Button>
    {edit.open && <DocumentPinPicker home align={choosing ? 'start' : 'end'} team={team} candidates={team ? documents : undefined}
      anchor={edit.anchor} onClose={closeEdit} />}
  </>
  return (
    <section className={'home-well' + (choosing ? ' home-well-empty' : '')} aria-labelledby={heading}>
      <div className="home-pins-head">
        <h2 id={heading}>Pinned documents</h2>
        {!choosing && <div className="home-pin-actions">{choose}</div>}
      </div>
      {choosing ? (
        <EmptyState variant="inline" title={blank ? `Create a document, then pin the ones ${audience} uses most` : `Pin the documents ${audience} uses most`}
          action={blank ? <Button kind="secondary" onClick={create}>Create document<EmptyChord kind="" keys={['N', 'D']} /></Button> : choose} />
      ) : (
        <DocumentCardGrid plain label="Pinned documents" className="home-pins">
          {pinned.map(doc => <PinnedCard key={doc.id} doc={doc} me={me} />)}
        </DocumentCardGrid>
      )}
    </section>
  )
}

function SectionMenu({ onHide }: { onHide: () => void }) {
  return <ActionMenu label="Open menu" size="md" align="end" width={180}
    items={[{ id: 'hide', label: 'Hide section', icon: 'homeHide', onSelect: onHide }]} />
}

const homeTabs = [{ id: 'overview', label: 'Overview' }, { id: 'documents', label: 'Documents' }]

function useTabScroll(tab: string) {
  const results = useRef<HTMLDivElement>(null)
  const offsets = useRef<Record<string, number>>({})
  useLayoutEffect(() => {
    const node = results.current!
    node.scrollTop = offsets.current[tab] || 0
    const remember = () => { offsets.current[tab] = node.scrollTop }
    node.addEventListener('scroll', remember)
    return () => node.removeEventListener('scroll', remember)
  }, [tab])
  return results
}

type HomePageProps = {
  team?: Team
  tab: string
  options: ReactNode
  description: ReactNode
  details?: ReactNode
  automations?: ReactNode
  canAutomate?: boolean
  children?: ReactNode
  first?: ReactNode
  restore?: { id: string; icon: string; label: string; onSelect: () => void }[]
}

export function HomePage({ team, tab, options, description, details, automations, canAutomate, children, first, restore: more = [] }: HomePageProps) {
  const workspace = useStore(s => s.workspace)
  const all = useStore(s => s.documents)
  const projects = useStore(s => s.projects)
  const me = useStore(s => s.session.me)
  const access = useStore(s => s.settings.features?.documents?.access)
  const docs = useMemo(() => documentsForTab({ documents: all, projects, me, place: placement }, team ? 'team' : 'workspace', team?.id),
    [all, projects, me, access, team?.id])
  const latest = useMemo(() => (team ? docs : documentsForTab({ documents: all, projects, me }, 'recent')).filter(doc => !doc.sample), [team, docs, all, projects, me])
  const { tools, filters, list } = useHomeDocuments(docs, team, tab === 'documents')
  const results = useTabScroll(tab)
  const name = (team || workspace).name
  const base = team ? '/team/' + team.id : '/workspace'
  const routes = {
    overview: base,
    documents: base + (team ? '/documents' : '?tab=documents'),
    automations: base + '?tab=automations',
  }
  const create = () => actions.newDocument!()
  const [home, setHome] = useDocumentView(team ? 'home:team:' + team.id : 'home:workspace', { recentHidden: false })
  const recentHidden = home.recentHidden && latest.length > 0
  const restore = [...more, ...recentHidden ? [{ id: 'show-recent', icon: 'docRow', label: 'Show recently updated', onSelect: () => setHome({ recentHidden: false }) }] : []]
  const arranged = useStore(s => !!team || may('workspace', 'change', s))
  const resources = homeResources({ workspace, team, documents: docs, create, restore, arranged })
  const mark = (size: number) => team ? <Icon name={team.icon} size={size} /> : <WorkspaceAvatar label={workspace.initials} color={workspace.color} size={size} />
  const title = <>
    {mark(16)}<Text tone="inherit" truncate title={name}>{name}</Text>
    {options}
  </>
  const tabs = automations ? [...homeTabs, { id: 'automations', label: 'Automations' }] : homeTabs
  const overview = tab === 'overview'
  const documents = tab === 'documents'
  const copy = () => copyWithToast(pageLink(), 'Link copied')
  return (
    <Collection className="home-panel" title={title} label={name} tabs={tabs} value={tab} resultsRef={results} onChange={key => navigate(routes[key as keyof typeof routes])}
      actions={overview && <IconButton icon="link" label={team ? 'Copy team URL' : 'Copy workspace URL'} onClick={copy} />}
      create={documents ? { label: 'New document', onClick: create } : (!overview && canAutomate && { label: 'New automation', onClick: () => navigate('/automation/new?team=' + team!.id) }) as ComponentProps<typeof Collection>['create']}
      filters={documents && filters}
      tools={overview ? <>
        {resources.add}
        <AgentButton context={team ? { team: team.id } : { type: 'workspace' }} />
      </> : documents && tools}>
      {overview ? (
        <div className="home-content">
          <header className="home-identity">
            <span className="home-mark" aria-hidden="true">{mark(24)}</span>
            <Text as="h1" variant="title" tone="heading">{name}</Text>
            {description}
            {details && <div className="home-details">{details}</div>}
          </header>
          {first}
          {arranged && <Pins team={team} documents={docs} readable={latest.length > 0} me={me} create={create} />}
          {resources.groups}
          {!recentHidden && (
            <HomeSection title="Recently updated" actions={<>
              {latest.length > 0 && <Button kind="ghost" href={hrefTo(team ? routes.documents : '/documents')}>View all</Button>}
              {latest.length > 0 && <IconButton icon="plus" label="New document" onClick={create} />}
              {latest.length > 0 && <SectionMenu onHide={() => setHome({ recentHidden: true })} />}
            </>}>
              {latest.length ? <RecentDocuments documents={latest} team={team} />
                : <EmptyState variant="inline" title="Documents show here as people edit them" />}
            </HomeSection>
          )}
          {children}
        </div>
      ) : documents ? (docs.length ? list : <NoDocuments team={team} create={create} />) : automations}
    </Collection>
  )
}
