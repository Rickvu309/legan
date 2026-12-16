import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { copyWithToast, Textarea, Avatar, Button, EmptyState, Icon, IconButton, StatusIcon, Menu, Popover, toast, useHotkey, usePopover, Panel, Crumbs, WorkspaceAvatar } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { getState, patch, insert, update, useStore } from '../../../lib/store.js'
import { actions } from '../../../shell/actions.js'
import { AgentButton } from '../../../shell/AgentButton.jsx'
import { availableTeam } from '../../org/teamState.js'
import { NoAccess } from '../../org/NoAccess.jsx'
import { Editor, newBlock } from './Editor.jsx'
import { DocLayout, DocRail, rememberPosition, restorePosition } from './DocViews.jsx'
import { documentContent } from './documentPages.js'
import { addDocumentPage, cloneBlocks, documentPlace, moveItems, setDocumentOwner, touch, useDocumentActions } from './DocumentActions.jsx'
import { DocHistory } from './DocHistory.jsx'
import { SharePopover } from './DocShare.jsx'
import { canEditDocument, deleteSnapshot, documentLocationChange, documentRole, documentScope, documentTeam, restoreSnapshot } from './documentState.js'
import { saveWord } from './documentWord.js'
import { DeckBody, DeckHistory, DeckSaveState, Presenter, openSaveVersion } from './DeckDoc.jsx'
import { isDeck, isDirty } from './deckModel.js'
import { templateOf } from './documentWork.js'
import { AskLeganButton, TemplateFields, exportTemplated } from './TemplateDoc.jsx'
import { PickButton, dayOf, docUrl, longDate, nowTime, TODAY_SHORT } from '../common.jsx'

// Turn unsaved edits into the next revision.
export function commitRevision(id) {
  const d = getState().documents.find(x => x.id === id)
  if (!d?.revisions?.length) return
  if (bodyKey(d.body) === bodyKey(d.revisions[0].body)) return
  const n = d.revisions[0].n + 1
  const state = getState()
  if (!canEditDocument(d, state.session.me)) return
  const previous = state.settings.features?.documents?.history === false ? [] : d.revisions
  patch('documents', id, { revision: n, revisions: [{ n, who: state.session.me, date: longDate(TODAY_SHORT), time: d.saved || nowTime(), body: cloneBlocks(d.body) }, ...previous] })
}
const bodyKey = bl => JSON.stringify(bl.map(({ id, ...rest }) => rest))

// Escape returns to the list a document was opened from: the last route that was not a document.
let cameFrom = null
if (typeof window !== 'undefined') addEventListener('hashchange', e => {
  const from = new URL(e.oldURL).hash.slice(1) || '/'
  if (location.hash.startsWith('#/document/') && !from.startsWith('/document/')) cameFrom = from
})

// "Updated 4min ago" in the header, like Linear. Older edits count days from the story's today.
function updatedAgo(doc) {
  if (doc.touched) {
    const minutes = Math.floor((Date.now() - doc.touched) / 60000)
    return minutes < 1 ? 'just now' : minutes < 60 ? minutes + 'min ago' : Math.floor(minutes / 60) + 'h ago'
  }
  const days = dayOf(TODAY_SHORT) - dayOf(doc.updated)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 7 ? days + ' days ago' : days < 14 ? '1 week ago'
    : days < 30 ? Math.floor(days / 7) + ' weeks ago' : days < 60 ? '1 month ago' : Math.floor(days / 30) + ' months ago'
}

function useMinuteClock() {
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick(n => n + 1), 30000)
    return () => clearInterval(timer)
  }, [])
}

// The metadata pill under the title opens owner and last edit, as in Linear. Last edit opens the history.
function DocMeta({ doc, readOnly, issue, onHistory }) {
  const pop = usePopover()
  const people = useStore(s => s.people)
  useMinuteClock()
  const owner = people.find(p => p.id === doc.owner)
  const last = doc.revisions?.[0]
  const editorId = doc.touched ? doc.editor || doc.owner : last?.who || doc.owner
  const editor = people.find(p => p.id === editorId)
  const editedAt = doc.touched ? `${TODAY_SHORT}, ${doc.saved || nowTime()}` : last ? last.date.replace(/, \d{4}$/, '') + (last.time ? ', ' + last.time : '') : doc.updated
  const when = updatedAgo(doc)
  return (
    <>
      <button ref={pop.ref} type="button" className="ws-doc-meta" aria-haspopup="dialog" aria-expanded={pop.open} onClick={pop.toggle}
        aria-label={`Document metadata; Updated ${when}; Owned by ${owner?.name || 'a former member'}`}>
        {doc.draft ? <Icon name="shield" /> : <Avatar person={editor} size={14} />}
        <span>{doc.draft ? `Private draft, updated ${when}` : `Updated ${when}`}</span>
      </button>
      {pop.open && (
        <Popover anchor={pop.anchor} onClose={pop.close} className="ws-metapop" label="Document metadata">
          <div className="ws-mp-row">
            <span className="ws-mp-k">Owned by</span>
            {readOnly
              ? <span className="ws-mp-v"><Avatar person={owner} size={14} /><b>{owner?.name}</b></span>
              : <PickButton className="ws-mp-v" items={ownerItems(doc)} search placeholder="Change owner…" width={220} label="Owned by:">
                <Avatar person={owner} size={14} /><b>{owner?.name}</b><Icon name="chevronDown" />
              </PickButton>}
          </div>
          <div className="ws-mp-row">
            <span className="ws-mp-k">Last edit by</span>
            <button type="button" className="ws-mp-v" disabled={!onHistory} onClick={() => { pop.close(); onHistory() }}
              aria-label={`Last edit by ${editor?.name || 'a former member'}, ${editedAt}.${onHistory ? ' Open document history' : ''}`}>
              <Avatar person={editor} size={14} /><b>{editor?.name || 'Former member'}</b><small>{editedAt}</small>
            </button>
          </div>
          {issue && (
            <div className="ws-mp-row">
              <span className="ws-mp-k">Linked issue</span>
              <a className="ws-mp-v" href={'#/issue/' + issue.id} onClick={pop.close}><StatusIcon status={issue.status} /><b>{issue.id}</b><small>{issue.title}</small></a>
            </div>
          )}
        </Popover>
      )}
    </>
  )
}

const ownerItems = doc => getState().people.map(p => ({
  id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: doc.owner === p.id, onSelect: () => setDocumentOwner(doc, p.id),
}))

/* ---------- page ---------- */

function ScopeChip({ icon, label, items, readOnly, className = '' }) {
  if (readOnly) return <span className="ws-chip"><Icon name={icon} />{label}</span>
  return (
    <PickButton className={'ws-chip ' + className} items={items} width={216} search placeholder="Search…">
      <Icon name={icon} />{label}
    </PickButton>
  )
}

export function DocPage({ params, query, documentId }) {
  const isNew = !params.id || params.id === 'new'
  const [newId, setNewId] = useState(null)
  const id = isNew ? newId : params.id
  const doc = useStore(s => s.documents.find(d => d.id === id))
  const documents = useStore(s => s.documents)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams).filter(availableTeam)
  const issues = useStore(s => s.issues)
  const me = useStore(s => s.session.me)
  const workspace = useStore(s => s.workspace)
  const preferences = useStore(s => s.settings.features?.documents)
  const scope = documentScope(query, teams, preferences?.access)
  const initialTeam = isNew ? teams.find(t => t.id === scope.team) : null
  const role = doc && documentRole(doc, me)
  const [title, setTitle] = useState(doc?.title || '')
  const idRef = useRef(id)
  idRef.current = id
  const titleRef = useRef(title)
  const titleField = useRef(null)
  const pending = useRef(null)
  const timer = useRef(0)
  const first = useRef(null)
  const more = usePopover()
  const share = usePopover()
  const docRoot = useRef(null)
  const position = useRef(null)
  const controls = useRef(null)
  const [print, setPrint] = useState(false)
  const [slide, setSlide] = useState(null)
  const [presenting, setPresenting] = useState(false)
  const [flagged, setFlagged] = useState(false)
  const templates = useStore(s => s.documentTemplates)
  const view = query.view === 'layout' ? 'layout' : 'reading'
  useLayoutEffect(() => {
    if (view === 'reading' && docRoot.current) restorePosition(docRoot.current, position)
  }, [view])

  useEffect(() => {
    if (isNew && newId) navigate('/document/' + newId, { replace: true })
  }, [isNew, newId])
  useEffect(() => { titleRef.current = title }, [title])
  useEffect(() => { if (!isNew && role) patch('documents', params.id, { viewed: Date.now() }) }, [params.id, role]) // eslint-disable-line

  const ensure = (t, body) => {
    if (idRef.current) return idRef.current
    const nid = documentId
    insert('documents', { id: nid, title: t.trim() || 'Untitled', owner: getState().session.me, pinned: false, revision: 1, ...scope, body, revisions: [{ n: 1, who: getState().session.me, date: longDate(TODAY_SHORT), time: nowTime(), body: cloneBlocks(body) }], ...touch() }, true)
    idRef.current = nid
    setNewId(nid)
    return nid
  }
  const flush = () => {
    clearTimeout(timer.current)
    if (!pending.current) return
    const body = pending.current
    pending.current = null
    const empty = body.every(b => b.type === 'p' && !b.text)
    if (!idRef.current && empty && !titleRef.current.trim()) return
    const nid = ensure(titleRef.current, body)
    patch('documents', nid, { body, ...touch() })
  }
  const onBody = body => { pending.current = body; clearTimeout(timer.current); timer.current = setTimeout(flush, 350) }
  useEffect(() => () => { flush(); if (idRef.current) commitRevision(idRef.current) }, []) // eslint-disable-line

  const onTitle = v => {
    setTitle(v)
    titleRef.current = v
    if (idRef.current) patch('documents', idRef.current, { title: v.trim() || 'Untitled', ...(isDeck(doc) && { autoTitle: false }), ...touch() })
    else if (v.trim()) { ensure(v, pending.current || [newBlock()]); }
  }

  const askLegan = () => {
    const prompt = `Draft the body of "${titleRef.current.trim() || 'this document'}"`
    if (actions.askLegan) actions.askLegan(prompt, { type: 'document', id: idRef.current })
    else navigate('/workbench')
  }

  const deck = isDeck(doc)
  const history = preferences?.history !== false && query.v === 'history' && doc
  const team = doc ? teams.find(t => t.id === documentTeam(doc, projects)) : initialTeam
  const workspaceDoc = doc ? doc.visibility === 'Workspace' && !doc.draft : query.scope === 'workspace'
  const documentsPath = team ? '/team/' + team.id + '/documents' : workspaceDoc ? '/workspace?tab=documents' : '/documents'
  const canHistory = preferences?.history !== false && !!doc?.revisions?.length && !deck
  const openHistory = () => { flush(); commitRevision(id); navigate(`/document/${id}?v=history`, { replace: true }) }
  const closeHistory = () => navigate('/document/' + id, { replace: true })
  const actionItems = useDocumentActions(() => ({ doc: getState().documents.find(d => d.id === idRef.current), anchor: more.ref.current }), undefined, {
    flush,
    place: changes => ensureAndPatch(changes),
    addPage: () => addPage(),
    rename: () => { titleField.current?.focus(); titleField.current?.select() },
    share: () => share.show(),
    history: canHistory ? openHistory : undefined,
    delete: () => del(),
    download: deck ? undefined : [
      { id: 'word', label: 'Download as Word', icon: 'docRow', onSelect: () => download() },
      { id: 'pdf', label: 'Download as PDF', icon: 'docPrint', onSelect: () => { setView('layout'); setPrint(true) } },
    ],
  })
  useHotkey('escape', () => navigate(cameFrom || documentsPath), { enabled: !!doc && !history && !presenting })

  if (!isNew && !doc) {
    return <Panel title={<Crumbs items={[{ label: 'Documents', to: '/documents' }, { label: 'Not found' }]} />}><EmptyState title="Document not found" text="It may have been deleted."><Button kind="primary" onClick={() => navigate('/documents')}>Back to documents</Button></EmptyState></Panel>
  }

  if (doc && !role) return <NoAccess docId={doc.id} docTitle={doc.title} owner={doc.owner} team={teams.find(t => t.id === doc.team)?.name} />

  const readOnly = role === 'Can view'
  const project = doc && projects.find(p => p.id === doc.project)
  const issue = doc?.issue && issues.find(i => i.id === doc.issue)
  const parent = doc?.parent && documents.find(d => d.id === doc.parent && documentRole(d, me))
  const template = templateOf(doc, { documentTemplates: templates })
  const docIcon = deck ? 'dkDeck' : 'docRow'
  const name = (doc?.title || title).trim() || 'New document'
  // Linear's crumb is the project, else the team, else the workspace, each with its 16px icon.
  const place = doc ? documentPlace(doc, { projects, teams, workspace })
    : team ? { kind: 'team', label: team.name, icon: team.id === 'fin' ? 'finance' : team.icon || 'teamClient', to: '/team/' + team.id } : { kind: 'workspace' }
  const placeCrumb = place.kind === 'project' || place.kind === 'team'
    ? { label: <span className="ws-crumb"><Icon name={place.icon} size={16} className={place.kind === 'project' ? 'ws-pjicon' : ''} />{place.label}</span>, to: place.to }
    : { label: <span className="ws-crumb"><WorkspaceAvatar size={16} label={workspace.initials} />{workspace.name}</span>, to: '/workspace' }
  const docLabel = <span className="ws-crumb"><Icon name={docIcon} size={16} /><span className="ws-crumb-title" title={name}>{name}</span></span>
  const deckHistory = history && deck
  const crumbs = [
    placeCrumb,
    ...(parent ? [{ label: <span className="ws-crumb"><Icon name="docRow" size={16} />{parent.title}</span>, to: '/document/' + parent.id }] : []),
    deckHistory ? { label: docLabel, to: '/document/' + doc.id } : { label: docLabel },
    ...(deckHistory ? [{ label: 'Version history' }] : []),
  ]
  function addPage() {
    flush()
    addDocumentPage(ensure(titleRef.current, pending.current || [newBlock()]))
  }
  const children = id ? documents.filter(d => d.parent === id && documentRole(d, me)) : []
  function del() {
    flush()
    deleteDocument(id)
    navigate(documentsPath)
  }

  const moreItems = doc ? actionItems.itemsFor(doc) : [
    { id: 'move', label: 'Move to', icon: 'docMove', submenu: moveItems({ id: null, ...scope, team: initialTeam?.id }, ensureAndPatch), submenuWidth: 264, submenuSearch: true },
    { separator: true },
    { id: 'ask', label: 'Ask Legan to draft', icon: 'vessel', onSelect: askLegan },
  ]

  function setView(v) {
    if (v === view) return
    flush()
    position.current = rememberPosition(docRoot.current)
    navigate(`/document/${isNew ? 'new' : id}${v === 'layout' ? '?view=layout' : ''}`, { replace: true })
  }
  async function download() {
    flush()
    if (template) return exportTemplated(id, { onFill: () => setFlagged(true) })
    const state = getState()
    try {
      await saveWord(documentContent(state.documents.find(d => d.id === id), state))
    } catch {
      toast('Could not download this document. Try again.', { tone: 'error' })
    }
  }
  // Linear's document header: breadcrumb with star and more, then Share, copy link and notifications on the right.
  const titleNode = (
    <Crumbs items={crumbs} after={
      <span className="ws-crumb-acts">
        <IconButton icon="star" label={doc?.starred ? 'Remove from favorites' : 'Favorite document'} keys="⌥ F" pressed={!!doc?.starred} disabled={!doc} onClick={() => patch('documents', id, { starred: !doc.starred })} />
        <IconButton ref={more.ref} icon="more" label="Document options" aria-expanded={more.open} onClick={more.toggle} />
        {more.open && <Menu anchor={more.anchor} onClose={more.close} items={moreItems} width={224} />}
        {actionItems.reminder}
      </span>
    } />
  )
  const actionsRight = (
    <>
      {doc && !readOnly && <Button ref={share.ref} kind="ghost" icon="building" className="ws-share-btn" aria-haspopup="dialog" aria-expanded={share.open} onClick={share.toggle}>Share</Button>}
      {share.open && doc && <SharePopover id={id} anchor={share.anchor} onClose={share.close} />}
      <IconButton icon="link" label="Copy link" disabled={!doc} onClick={() => copyWithToast(docUrl(id), 'Link copied')} />
      <IconButton icon="bell" label={doc?.unsubscribed ? 'Subscribe to notifications' : 'Unsubscribe from notifications'} disabled={!doc}
        onClick={() => { patch('documents', id, { unsubscribed: !doc.unsubscribed }); toast(doc.unsubscribed ? 'Subscribed' : 'Unsubscribed') }} />
    </>
  )
  const toolbar = (
    <>
      <div className="spacer" />
      {deck && !history && (
        <>
          <DeckSaveState doc={doc} />
          {!readOnly && <Button kind="ghost" size="sm" disabled={!isDirty(doc)} onClick={() => openSaveVersion(id)}>Save version</Button>}
          <IconButton icon="clock" kind="secondary" label="Version history" onClick={() => navigate(`/document/${id}?v=history`)} />
          <Button kind="primary" icon="dkPresent" onClick={() => setPresenting(true)}>Present</Button>
        </>
      )}
      {doc && !deck && (
        <>
          {view === 'layout' && <div className="dl-slot" ref={controls} />}
          {/* Legan's print layout stays one click away; data-id names the view it switches to. */}
          <IconButton icon="docLayout" kind="secondary" className="ws-doc-view" label={view === 'layout' ? 'Back to reading view' : 'Print layout'}
            pressed={view === 'layout'} data-id={view === 'layout' ? 'reading' : 'layout'} onClick={() => setView(view === 'layout' ? 'reading' : 'layout')} />
        </>
      )}
      {(deck || template) && !readOnly ? <AskLeganButton doc={doc} /> : <AgentButton className="ws-agent" onOpen={askLegan} />}
    </>
  )

  if (deckHistory) {
    return <Panel className="ws-doc-panel" title={titleNode} actions={actionsRight} toolbar={toolbar}><DeckHistory key={doc.versions[0]?.n} doc={doc} readOnly={readOnly} /></Panel>
  }

  const projectItems = [
    { id: 'none', label: 'No project', checked: !doc?.project, onSelect: () => ensureAndPatch({ project: undefined }) },
    ...projects.map(p => ({ id: p.id, label: p.name, icon: 'projects', checked: doc?.project === p.id, onSelect: () => ensureAndPatch({ project: p.id, team: p.team, draft: false, visibility: teams.find(t => t.id === p.team)?.name || 'Restricted' }) })),
  ]
  function ensureAndPatch(changes) {
    const nid = ensure(titleRef.current, pending.current || [newBlock()])
    patch('documents', nid, current => documentLocationChange(current, changes, projects))
  }
  const teamItems = [
    { id: 'none', label: 'No team', checked: !team, onSelect: () => ensureAndPatch({ team: undefined, project: undefined, visibility: 'Restricted', draft: !doc?.access }) },
    ...teams.map(t => ({ id: t.id, label: t.name, icon: t.icon, checked: team?.id === t.id, onSelect: () => ensureAndPatch({ team: t.id, project: project?.team === t.id ? project.id : undefined, draft: false, visibility: t.name }) })),
  ]

  if (deck) {
    const chips = (
      <div className="ws-doc-chips">
        <ScopeChip readOnly={readOnly} icon="projects" label={project?.name || 'Add project'} items={projectItems} className={project ? '' : 'noval'} />
        {(team || !readOnly) && <ScopeChip readOnly={readOnly} icon={team?.id === 'fin' ? 'finance' : team?.icon || 'teamClient'} label={team?.name || 'Add team'} items={teamItems} className={team ? '' : 'noval'} />}
        {issue && <a className="ws-chip" href={'#/issue/' + issue.id}><StatusIcon status={issue.status} />{issue.id}</a>}
      </div>
    )
    return (
      <Panel className="ws-doc-panel" title={titleNode} actions={actionsRight} toolbar={toolbar} bodyClassName="dk-doc-body">
        <DeckBody doc={doc} readOnly={readOnly} selected={slide} onSelect={setSlide} head={
          <div className="dk-head">
            <Textarea ref={titleField} bare autoSize data-block="title" rows={1} className="ws-doc-title type-title" value={title} placeholder="Untitled deck" aria-label="Title" readOnly={readOnly}
              onChange={e => onTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
            {chips}
          </div>
        } />
        {presenting && <Presenter slides={doc.slides} start={Math.max(0, doc.slides.findIndex(s => s.id === slide))} onClose={() => setPresenting(false)} />}
      </Panel>
    )
  }

  const historyDialog = history && <DocHistory key={doc.revision} doc={doc} readOnly={readOnly} onClose={closeHistory} />

  if (view === 'layout' && doc) {
    return (
      <Panel className="ws-doc-panel" title={titleNode} actions={actionsRight} toolbar={toolbar} bodyClassName="ws-layout-body">
        <DocLayout doc={doc} controls={controls} root={docRoot} position={position} print={print} onPrinted={() => setPrint(false)} />
        {historyDialog}
      </Panel>
    )
  }

  // A first Escape leaves the title or body, a second returns to the list.
  const leaveField = e => {
    if (e.key !== 'Escape' || e.defaultPrevented || !(e.target.isContentEditable || e.target.matches('textarea, input'))) return
    e.preventDefault()
    e.target.blur()
  }
  return (
    <Panel className="ws-doc-panel" title={titleNode} actions={actionsRight} toolbar={toolbar}>
      {doc && <DocRail key={doc.id} blocks={doc.body || []} root={docRoot} />}
      <div className="ws-doc" ref={docRoot} onKeyDown={leaveField}>
        <div className="ws-doc-col">
          <span className="ws-doc-icon" aria-hidden="true"><Icon name="docRow" size={24} /></span>
          <div className="ws-doc-titlerow">
            <Textarea ref={titleField} bare autoSize data-block="title" rows={1} className="ws-doc-title type-title" value={title} placeholder="Untitled" aria-label="Title" readOnly={readOnly} autoFocus={isNew && !doc}
              onChange={e => onTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); first.current?.querySelector('[contenteditable]')?.focus() } }} />
            {!readOnly && <Button kind="ghost" icon="plus" className="ws-addpage" onClick={addPage}>Add page</Button>}
          </div>
          <div className="ws-doc-metarow">
            {doc ? <DocMeta doc={doc} readOnly={readOnly} issue={issue} onHistory={canHistory ? openHistory : undefined} />
              : <span className="ws-doc-meta wx-static"><Icon name={place.kind === 'team' ? place.icon : scope.visibility === 'Workspace' ? 'building' : 'shield'} />
                {initialTeam?.name || (scope.visibility === 'Workspace' ? workspace.name : 'Private draft')}</span>}
          </div>
          {!!children.length && (
            <div className="ws-doc-pages" aria-label="Pages">
              {children.map(d => <a key={d.id} className="ws-doc-page" href={'#/document/' + d.id}><Icon name="docRow" />{d.title}</a>)}
            </div>
          )}
          {template && <div className="ws-doc-chips"><span className="ws-chip ws-tchip" title={template.standard}><Icon name="libTemplate" />{template.name}</span></div>}
          {template && <TemplateFields doc={doc} template={template} readOnly={readOnly} flagged={flagged} />}
          <div className="ws-doc-body" ref={first}>
            <Editor key={documentId + ':' + (doc?.restoredAt || 0)} initial={doc?.body || []} onChange={onBody} onAskLegan={askLegan} readOnly={readOnly} />
          </div>
        </div>
      </div>
      {historyDialog}
    </Panel>
  )
}

export function deleteDocument(id) {
  const entry = deleteSnapshot(getState(), id)
  if (!entry) return
  update(s => ({
    deletedDocuments: entry.personal ? [entry, ...s.deletedDocuments] : s.deletedDocuments,
    documents: s.documents.filter(d => d.id !== id).map(d => d.parent === id ? { ...d, parent: undefined } : d),
    pins: s.pins.filter(x => x !== id),
    library: s.library.filter(row => row.doc !== id),
    projects: s.projects.map(p => entry.projects.includes(p.id) ? { ...p, resources: p.resources.filter(x => x !== id) } : p),
  }))
  toast('Document deleted', { replaceKey: entry, action: 'Undo', onAction: () => restoreDocument(entry) })
}

export function restoreDocument(entry) {
  const changes = restoreSnapshot(getState(), entry)
  if (!changes) return false
  update(changes)
  return true
}
