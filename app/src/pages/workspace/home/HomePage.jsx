import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, Collection, DocumentCard, DocumentCardGrid, EmptyChord, Icon, IconButton, Menu, Text, WorkspaceAvatar, copyWithToast, registerIcons, usePopover } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { update, useStore } from '../../../lib/store.js'
import { actions } from '../../../shell/actions.js'
import { AgentButton } from '../../../shell/AgentButton.jsx'
import { pageLink } from '../../pageLink.js'
import { DocumentPinPicker, PinWell } from '../documents/DocumentPins.jsx'
import { canEditDocument, documentRole, documentsForTab, canLinkFromHome } from '../documents/documentState.js'
import { recentlyEdited } from '../documents/documentDates.js'
import { NoDocuments, RecentDocuments, useDocumentView, useHomeDocuments } from '../documents/HomeDocuments.jsx'
import { homeResources } from './Resources.jsx'
import { HomeSection } from './Section.jsx'
import './HomePage.css'

registerIcons({
  homeHide: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5.6 3.1A5.6 5.6 0 0 1 7 3c2.9 0 4.8 2.5 5.4 3.6a.8.8 0 0 1 0 .8 8.4 8.4 0 0 1-1.3 1.7M3.8 4.2A8.2 8.2 0 0 0 1.6 6.6a.8.8 0 0 0 0 .8C2.2 8.5 4.1 11 7 11c1.1 0 2.1-.3 2.9-.9"/><path d="M5.8 5.9a1.7 1.7 0 0 0 2.4 2.4M2 2l10 10"/></g></svg>',
})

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

function Pins({ team, documents, me, create, dismissed, onDismiss }) {
  const pins = useStore(s => s.pins)
  const all = useStore(s => s.documents)
  const edit = usePopover()
  const pinned = team ? documents.filter(d => d.pinnedToTeam === team.id)
    : pins.map(id => all.find(d => d.id === id && canLinkFromHome(d))).filter(Boolean)
  // Keep the trigger in place when the first pin is added or the last is removed.
  const [startedEmpty, setStartedEmpty] = useState(false)
  const choosing = edit.open ? startedEmpty : !pinned.length
  if (choosing && dismissed && !edit.open) return null
  const suggestions = recentlyEdited(documents).filter(d => canEditDocument(d, me)).slice(0, 3)
  const recent = () => update({ pins: suggestions.map(d => d.id) })
  // Before there is anything to pin, the well offers the document that fills it.
  const blank = !documents.length && !pinned.length && !edit.open
  const audience = team ? 'your team' : 'everyone'
  // The card and the pinned grid draw different buttons, so focus follows to the one that is left.
  const closeEdit = () => {
    edit.close()
    requestAnimationFrame(() => { if (document.activeElement === document.body) edit.ref.current?.focus({ preventScroll: true }) })
  }
  const choose = <>
    <Button ref={edit.ref} kind={choosing ? 'secondary' : 'ghost'} aria-haspopup="menu"
      aria-expanded={edit.open} onClick={() => { setStartedEmpty(!pinned.length); edit.toggle() }}>
      {choosing ? 'Choose documents' : 'Edit pins'}
    </Button>
    {edit.open && <DocumentPinPicker home align={choosing ? 'center' : 'end'} team={team} candidates={team ? documents : undefined}
      anchor={edit.anchor} onClose={closeEdit} />}
  </>
  // Linear offers the most recent documents on the workspace home only. A team picks its own.
  if (choosing) return (
    <PinWell className="home-pin-well" onDismiss={onDismiss}
      text={blank ? `Create a document, then pin the ones ${audience} uses most` : `Keep the documents ${audience} uses most at the top`}>
      {blank ? <Button kind="secondary" onClick={create}>Create document<EmptyChord kind="" keys={['N', 'D']} /></Button> : <>
        {!team && suggestions.length > 0 && <Button onClick={recent} title={suggestions.map(d => d.title).join(', ')}>Pin most recent</Button>}
        {choose}
      </>}
    </PinWell>
  )
  return (
    <div className="home-well">
      <div className="home-pins-head">
        <h2>Pinned documents</h2>
        <div className="home-pin-actions">{choose}</div>
      </div>
      <DocumentCardGrid plain label="Pinned documents" className="home-pins">
        {pinned.map(doc => <Pin key={doc.id} doc={doc} me={me} />)}
      </DocumentCardGrid>
    </div>
  )
}

function SectionMenu({ onHide }) {
  const menu = usePopover()
  return <>
    <IconButton ref={menu.ref} icon="more" label="Open menu" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
    {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={180}
      items={[{ id: 'hide', label: 'Hide section', icon: 'homeHide', onSelect: onHide }]} />}
  </>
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
  // Dismissing the pins card or hiding a section only changes this person's view.
  const [home, setHome] = useDocumentView(team ? 'home:team:' + team.id : 'home:workspace', { pinsDismissed: false, recentHidden: false })
  const restore = [
    ...(home.pinsDismissed ? [{ id: 'show-pins', icon: 'pinnedDocument', label: 'Show pinned documents', onSelect: () => setHome({ pinsDismissed: false }) }] : []),
    ...(home.recentHidden && docs.length ? [{ id: 'show-recent', icon: 'docRow', label: 'Show recently updated', onSelect: () => setHome({ recentHidden: false }) }] : []),
  ]
  const resources = homeResources({ workspace, team, documents: docs, create, restore })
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
            {details && <div className="home-details">{details}</div>}
          </header>
          <Pins team={team} documents={docs} me={me} create={create} dismissed={home.pinsDismissed} onDismiss={() => setHome({ pinsDismissed: true })} />
          {resources.groups}
          {docs.length > 0 && !home.recentHidden && (
            <HomeSection title="Recently updated" actions={<>
              <Button kind="ghost" href={'#' + routes.documents}>View all</Button>
              <IconButton icon="plus" label="New document" onClick={create} />
              <SectionMenu onHide={() => setHome({ recentHidden: true })} />
            </>}>
              <RecentDocuments documents={docs} team={team} />
            </HomeSection>
          )}
          {children}
        </div>
      ) : documents ? (docs.length ? list : <NoDocuments team={team} create={create} />) : automations}
    </Collection>
  )
}
