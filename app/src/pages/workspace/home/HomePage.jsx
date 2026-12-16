import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, Collection, DocumentCard, DocumentCardGrid, EmptyChord, Icon, IconButton, Text, WorkspaceAvatar, copyWithToast, usePopover } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { update, useStore } from '../../../lib/store.js'
import { actions } from '../../../shell/actions.js'
import { AgentButton } from '../../../shell/AgentButton.jsx'
import { pageLink } from '../../pageLink.js'
import { DocumentPinPicker } from '../documents/DocumentPins.jsx'
import { canEditDocument, documentRole, documentsForTab, canLinkFromHome } from '../documents/documentState.js'
import { recentlyEdited } from '../documents/documentDates.js'
import { NoDocuments, RecentDocuments, useHomeDocuments } from '../documents/HomeDocuments.jsx'
import { homeResources } from './Resources.jsx'
import { HomeSection } from './Section.jsx'
import './HomePage.css'

function Pin({ doc, me }) {
  const readable = documentRole(doc, me)
  const preview = readable && doc.body?.find(block => block.type === 'p' && block.text)?.text
  return (
    <DocumentCard href={'#/document/' + doc.id} title={doc.title} icon="docRow"
      subtitle={readable ? 'Updated ' + doc.updated : undefined}
      badge={readable ? null : { icon: 'shield', label: 'Restricted' }}
      preview={preview || undefined} />
  )
}

function Pins({ team, documents, me, create }) {
  const pins = useStore(s => s.pins)
  const all = useStore(s => s.documents)
  const edit = usePopover()
  const pinned = team ? documents.filter(d => d.pinnedToTeam === team.id)
    : pins.map(id => all.find(d => d.id === id && canLinkFromHome(d))).filter(Boolean)
  // Keep the trigger in place when the first pin is added or the last is removed.
  const [startedEmpty, setStartedEmpty] = useState(false)
  const choosing = edit.open ? startedEmpty : !pinned.length
  const suggestions = recentlyEdited(documents).filter(d => team || canEditDocument(d, me)).slice(0, 3)
  const recent = () => {
    const ids = suggestions.map(d => d.id)
    if (team) update(s => ({ documents: s.documents.map(d => ids.includes(d.id) ? { ...d, pinnedToTeam: team.id } : d) }))
    else update({ pins: ids })
  }
  // Before there is anything to pin, the well offers the document that fills it.
  const blank = !documents.length && !pinned.length && !edit.open
  const audience = team ? 'your team' : 'everyone'
  return (
    <div className={'home-well' + (choosing ? '' : ' has-pins')}>
      <div className={choosing ? 'home-choose' : 'home-pins-head'}>
        {choosing && <Icon name="pinnedDocument" />}
        <h2>Pinned documents</h2>
        {choosing && <p>{blank ? `Create a document, then pin the ones ${audience} uses most.` : `Keep the documents ${audience} uses most at the top.`}</p>}
        <div className="home-pin-actions">
          {blank ? <Button kind="secondary" onClick={create}>Create document<EmptyChord kind="" keys={['N', 'D']} /></Button> : <>
          {choosing && suggestions.length > 0 && <Button onClick={recent} title={suggestions.map(d => d.title).join(', ')}>Pin most recent</Button>}
          <Button ref={edit.ref} kind={choosing ? 'secondary' : 'ghost'} aria-haspopup="menu"
            aria-expanded={edit.open} onClick={() => { setStartedEmpty(!pinned.length); edit.toggle() }}>
            {choosing ? 'Choose documents' : 'Edit pins'}
          </Button>
          {edit.open && <DocumentPinPicker home align={choosing ? 'center' : 'end'} team={team} candidates={team ? documents : undefined}
            anchor={edit.anchor} onClose={edit.close} />}
          </>}
        </div>
      </div>
      {!choosing && <DocumentCardGrid plain label="Pinned documents" className="home-pins">
        {pinned.map(doc => <Pin key={doc.id} doc={doc} me={me} />)}
      </DocumentCardGrid>}
    </div>
  )
}

const homeTabs = [{ id: 'overview', label: 'Overview' }, { id: 'documents', label: 'Documents' }]

// Tabs share a scroll container. A long overview must not open the next tab
// at the bottom of its list, or lose the reader's place on the way back.
function useTabScroll(tab) {
  const results = useRef(null)
  const offsets = useRef({})
  useLayoutEffect(() => {
    const node = results.current
    node.scrollTop = offsets.current[tab] || 0
    const remember = () => { offsets.current[tab] = node.scrollTop }
    node.addEventListener('scroll', remember)
    return () => node.removeEventListener('scroll', remember)
  }, [tab])
  return results
}

// A team's canonical documents URL and the original ?tab=documents link open
// the same collection. Both tabs keep their toolbar and keyboard focus in place.
export function HomePage({ team, tab, options, description, details, automations, canAutomate, children }) {
  const workspace = useStore(s => s.workspace)
  const all = useStore(s => s.documents)
  const projects = useStore(s => s.projects)
  const me = useStore(s => s.session.me)
  const docs = useMemo(() => documentsForTab({ documents: all, projects, me }, team ? 'team' : 'workspace', team?.id),
    [all, projects, me, team?.id])
  const { tools, filters, list } = useHomeDocuments(docs, team, tab === 'documents')
  const results = useTabScroll(tab)
  const name = (team || workspace).name
  const base = team ? '/team/' + team.id : '/workspace'
  const routes = {
    overview: base,
    documents: base + (team ? '/documents' : '?tab=documents'),
    automations: base + '?tab=automations',
  }
  const create = () => actions.newDocument()
  const resources = homeResources({ workspace, team, documents: docs, create })
  const mark = size => team ? <Icon name={team.icon} size={size} /> : <WorkspaceAvatar label={workspace.initials} size={size} />
  const title = <>
    {mark(16)}<Text tone="inherit" truncate title={name}>{name}</Text>
    {options}
  </>
  const tabs = automations ? [...homeTabs, { id: 'automations', label: 'Automations' }] : homeTabs
  const overview = tab === 'overview'
  const documents = tab === 'documents'
  const copy = () => copyWithToast(pageLink(), 'Link copied')
  return (
    <Collection className="home-panel" title={title} label={name} tabs={tabs} value={tab} resultsRef={results} onChange={key => navigate(routes[key])}
      actions={overview && <IconButton icon="link" label={team ? 'Copy team URL' : 'Copy workspace URL'} onClick={copy} />}
      create={documents ? { label: 'New document', onClick: create } : !overview && canAutomate && { label: 'New automation', onClick: () => navigate('/automation/new?team=' + team.id) }}
      filters={documents && filters}
      tools={overview ? <>
        {resources.add}
        <AgentButton onOpen={() => team ? actions.askLegan?.(`What is happening in ${name}?`, { team: team.id }) : actions.askLegan?.(`Summarize ${name}`)} />
      </> : documents && tools}>
      {overview ? (
        <div className="home-content">
          <header className="home-identity">
            <span className="home-mark" aria-hidden="true">{mark(24)}</span>
            <Text as="h1" variant="title" tone="heading">{name}</Text>
            {description}
            <div className="home-details">{details}</div>
          </header>
          <Pins team={team} documents={docs} me={me} create={create} />
          {resources.groups}
          {docs.length > 0 && (
            <HomeSection title="Recently updated" actions={<>
              <Button kind="ghost" href={'#' + routes.documents}>View all</Button>
              <IconButton icon="plus" size="sm" label="New document" onClick={create} />
            </>}>
              <RecentDocuments documents={docs} />
            </HomeSection>
          )}
          {children}
        </div>
      ) : documents ? (docs.length ? list : <NoDocuments team={team} create={create} />) : automations}
    </Collection>
  )
}
