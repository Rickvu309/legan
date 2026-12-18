import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ActionMenu, copyWithToast, Textarea, Avatar, Button, EmptyState, Icon, IconButton, StatusIcon, Popover, toast, useHotkey, usePopover, Panel, Crumbs, WorkspaceAvatar } from '../../../design-system'
import { getRoute, hrefTo, navigate, onRoute } from '../../../lib/router.js'
import { getState, patch, insert, subscribe, update, useStore } from '../../../lib/store.js'
import { actions } from '../../../shell/actions.js'
import { AgentButton } from '../../../shell/AgentButton.jsx'
import { availableTeam } from '../../../lib/teamState.js'
import { NoAccess } from '../../org/NoAccess.jsx'
import { Editor, newBlock } from './Editor.jsx'
import { DocLayout, DocRail, rememberPosition, restorePosition } from './DocViews.jsx'
import './DocumentSurface.css'
import { documentContent } from './documentPages.js'
import { addDocumentPage, cloneBlocks, docUrl, documentPlace, moveItems, setDocumentOwner, touch, useDocumentActions } from './DocumentActions.jsx'
import { DocHistory } from './DocHistory.jsx'
import { SharePopover } from './DocShare.jsx'
import { canEditDocument, deleteSnapshot, documentLocationChange, documentRole, documentScope, documentTeam, expiredDeletions, restoreSnapshot } from './documentState.js'
import { fileTitle, saveFile } from './saveFile.js'
import { DeckBody, DeckHistory, DeckSaveControls, Presenter } from './DeckDoc.jsx'
import { isDeck, versionsOf } from './deckModel.js'
import { api, flushDocument, onDocumentSave, remote, same } from '../../../lib/remote/index.js'
import { refusalText } from './versionHistory.js'
import { editorIdOf, ownerIdOf, personOf } from './documentPeople.js'
import { daysSince, editStamp, editedWhen, firstRevision, timeNow, todayLong, updatedDay } from './documentDates.js'
import { templateOf } from './documentWork.js'
import { AskLeganButton, TemplateFields, exportTemplated } from './TemplateDoc.jsx'
import { PickButton } from '../kit/pick.jsx'
import { available } from '../../../lib/available.js'

onDocumentSave(e => {
  if (e.newVersion) return
  const options = { tone: 'error', replaceKey: 'doc-save-' + e.id }
  if (e.status === 'restored') toast(`Restored what you typed in “${e.title || 'Untitled'}” before the page closed. Saving it now.`, { replaceKey: 'doc-save-' + e.id, action: 'Open', onAction: () => navigate('/document/' + e.id) })
  else if (e.status === 'conflict') toast(`Your edits to “${getState().documents.find(d => d.id === e.id)?.title || 'Untitled'}” were kept as version ${e.version.n}`, { ...options, action: 'Open history', onAction: () => navigate(`/document/${e.id}?v=history`) })
  else if (e.status === 'error') toast(refusalText(e.error, 'save'), options)
})

subscribe(() => {
  const state = getState()
  if (!state.deletedDocuments?.length) return
  const expired = expiredDeletions(state)
  if (expired.length) update(s => ({ deletedDocuments: s.deletedDocuments.filter(row => !expired.includes(row)) }))
})

export function commitRevision(id) {
  if (!available('localDocuments')) return
  const d = getState().documents.find(x => x.id === id)
  if (!d?.revisions?.length) return
  if (bodyKey(d.body) === bodyKey(d.revisions[0].body)) return
  const n = d.revisions[0].n + 1
  const state = getState()
  if (!canEditDocument(d, state.session.me)) return
  const previous = state.settings.features?.documents?.history === false ? [] : d.revisions
  patch('documents', id, { revision: n, revisions: [{ n, who: state.session.me, date: todayLong(), time: d.saved || timeNow(), body: cloneBlocks(d.body) }, ...previous] })
}
const bodyKey = bl => JSON.stringify(bl.map(({ id, ...rest }) => rest))

let cameFrom = null
let lastRoute = getRoute().raw
onRoute(() => {
  const { raw } = getRoute()
  if (raw.startsWith('/document/') && !lastRoute.startsWith('/document/')) cameFrom = lastRoute
  lastRoute = raw
})

function updatedAgo(doc) {
  const at = editStamp(doc)
  const minutes = at && Math.floor((Date.now() - at) / 60000)
  if (at && minutes < 24 * 60) return minutes < 1 ? 'just now' : minutes < 60 ? minutes + 'min ago' : Math.floor(minutes / 60) + 'h ago'
  const days = daysSince(updatedDay(doc), at)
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

function DocMeta({ doc, readOnly, issue, onHistory }) {
  const pop = usePopover()
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  useMinuteClock()
  const last = doc.revisions?.[0]
  const { person: owner, name: ownerName } = personOf(ownerIdOf(doc), people, me)
  const { person: editor, name: editorName } = personOf(editorIdOf(doc), people, me)
  const editedAt = doc.touched ? `${updatedDay(doc)}, ${doc.saved || timeNow()}` : last ? last.date.replace(/, \d{4}$/, '') + (last.time ? ', ' + last.time : '') : editedWhen(doc)
  const when = updatedAgo(doc)
  return (
    <>
      {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
      <button ref={pop.ref} type="button" className="ws-doc-meta" aria-haspopup="dialog" aria-expanded={pop.open} onClick={pop.toggle}>
        <span className="ws-doc-meta-face" aria-hidden="true">{doc.draft ? <Icon name="shield" /> : <Avatar person={editor} size={14} />}</span>
        <span className="sr-only">Document metadata; </span>
        <span>{doc.draft ? `Private draft, updated ${when}` : `Updated ${when}`}</span>
        <span className="sr-only">; Owned by {ownerName}</span>
      </button>
      {pop.open && (
        <Popover anchor={pop.anchor} onClose={pop.close} className="ws-metapop" label="Document metadata">
          <div className="ws-mp-row">
            <span className="ws-mp-k">Owned by</span>
            {readOnly
              ? <span className="ws-mp-v"><Avatar person={owner} size={14} /><b>{owner ? ownerName : capital(ownerName)}</b></span>
              : <PickButton className="ws-mp-v" items={ownerItems(doc)} search placeholder="Change owner…" width={220} label="Owned by:">
                <Avatar person={owner} size={14} /><b>{owner ? ownerName : capital(ownerName)}</b><Icon name="chevronDown" />
              </PickButton>}
          </div>
          <div className="ws-mp-row">
            <span className="ws-mp-k">Last edit by</span>
            {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
            <button type="button" className="ws-mp-v" disabled={!onHistory} onClick={() => { pop.close(); onHistory() }}
              aria-label={`Last edit by ${editorName}, ${editedAt}.${onHistory ? ' Open document history' : ''}`}>
              <Avatar person={editor} size={14} /><b>{editor ? editorName : capital(editorName)}</b><small>{editedAt}</small>
            </button>
          </div>
          {issue && (
            <div className="ws-mp-row">
              <span className="ws-mp-k">Linked issue</span>
              <a className="ws-mp-v" href={hrefTo('/issue/' + issue.id)} onClick={pop.close}><StatusIcon status={issue.status} /><b>{issue.id}</b><small>{issue.title}</small></a>
            </div>
          )}
        </Popover>
      )}
    </>
  )
}

const capital = text => text.charAt(0).toUpperCase() + text.slice(1)

const ownerItems = doc => getState().people.map(p => ({
  id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: doc.owner === p.id, onSelect: () => setDocumentOwner(doc, p.id),
}))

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
  const more = useRef(null)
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
  useEffect(() => { if (!isNew && role) patch('documents', params.id, { viewed: Date.now() }) }, [params.id, role]) // eslint-disable-line react-hooks/exhaustive-deps

  const ensure = (t, body) => {
    if (idRef.current) return idRef.current
    const nid = documentId
    const history = firstRevision(getState().session.me, cloneBlocks(body), timeNow())
    insert('documents', { id: nid, title: t.trim() || 'Untitled', owner: getState().session.me, pinned: false, ...scope, body, ...history, ...touch() }, true)
    idRef.current = nid
    setNewId(nid)
    return nid
  }
  const flush = (leaving = false) => {
    clearTimeout(timer.current)
    if (!pending.current) return
    const body = pending.current
    pending.current = null
    const empty = body.every(b => b.type === 'p' && !b.text)
    if (!idRef.current && empty && !titleRef.current.trim()) return
    const nid = ensure(titleRef.current, body)
    patch('documents', nid, leaving ? { body } : { body, ...touch() })
    remote()?.unpin('documents', nid)
  }
  const leave = () => flush(true)
  const shown = useRef(null)
  const [replaced, setReplaced] = useState(0)
  const onBody = body => {
    if (!pending.current && idRef.current) remote()?.pin('documents', idRef.current)
    pending.current = body
    shown.current = body
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, 350)
  }
  useEffect(() => () => {
    flush()
    if (!idRef.current) return
    if (available('localDocuments')) commitRevision(idRef.current)
    else void flushDocument(idRef.current).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (available('localDocuments')) return undefined
    const hidden = () => { if (document.visibilityState === 'hidden') leave() }
    document.addEventListener('visibilitychange', hidden, { capture: true })
    addEventListener('pagehide', leave, { capture: true })
    return () => {
      document.removeEventListener('visibilitychange', hidden, { capture: true })
      removeEventListener('pagehide', leave, { capture: true })
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (available('localDocuments') || !doc || pending.current) return
    if (shown.current === null || same(shown.current, doc.body)) { shown.current = doc.body; return }
    shown.current = doc.body
    setReplaced(n => n + 1)
  }, [doc?.body]) // eslint-disable-line react-hooks/exhaustive-deps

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
  const canHistory = preferences?.history !== false && !deck && (available('localDocuments') ? !!doc?.revisions?.length : !!doc)
  const openHistory = () => {
    flush()
    if (available('localDocuments')) commitRevision(id)
    else void flushDocument(id).catch(() => {})
    navigate(`/document/${id}?v=history`, { replace: true })
  }
  const closeHistory = () => navigate('/document/' + id, { replace: true })
  const actionItems = useDocumentActions(() => ({ doc: getState().documents.find(d => d.id === idRef.current), anchor: more.current }), undefined, {
    flush,
    place: changes => ensureAndPatch(changes),
    addPage: () => addPage(),
    rename: () => { titleField.current?.focus(); titleField.current?.select() },
    share: () => share.show(),
    history: canHistory ? openHistory : undefined,
    delete: () => del(),
    download: !deck ? [
      { id: 'word', label: 'Download as Word', icon: 'docRow', onSelect: () => download() },
      { id: 'pdf', label: 'Print or save as PDF…', icon: 'docPrint', onSelect: () => { setView('layout'); setPrint(true) } },
    ] : !available('localDocuments') ? [
      { id: 'powerpoint', label: 'Download as PowerPoint', icon: 'dkDeck', onSelect: () => download() },
    ] : undefined,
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
      if (available('localDocuments')) return await (await import('./documentWord.js')).saveWord(documentContent(state.documents.find(d => d.id === id), state))
      await flushDocument(id)
      await Promise.race([remote()?.idle(), new Promise(resolve => setTimeout(resolve, 5000))])
      const file = await api().documents.export(id)
      saveFile(file.blob, file.name || fileTitle(getState().documents.find(d => d.id === id)?.title) + (deck ? '.pptx' : '.docx'))
    } catch (error) {
      toast(error?.network ? error.message : `Could not download this ${deck ? 'deck' : 'document'}. Try again.`, { tone: 'error' })
    }
  }
  const titleNode = (
    <Crumbs items={crumbs} after={
      <span className="ws-crumb-acts">
        <IconButton icon="star" label={doc?.starred ? 'Remove from favorites' : 'Favorite document'} keys="⌥ F" pressed={!!doc?.starred} disabled={!doc} onClick={() => patch('documents', id, { starred: !doc.starred })} />
        <ActionMenu ref={more} label="Document options" size="md" align="start" width={224} items={moreItems} />
        {actionItems.reminder}
      </span>
    } />
  )
  const actionsRight = (
    <>
      {doc && !readOnly && <Button ref={share.ref} kind="ghost" icon="building" className="ws-share-btn" aria-haspopup="dialog" aria-expanded={share.open} onClick={share.toggle}>Share</Button>}
      {share.open && doc && <SharePopover id={id} anchor={share.anchor} onClose={share.close} />}
      <IconButton icon="link" label="Copy link" disabled={!doc} onClick={() => copyWithToast(docUrl(id), 'Link copied')} />
      {available('members') && <IconButton icon="bell" label={doc?.unsubscribed ? 'Subscribe to notifications' : 'Unsubscribe from notifications'} disabled={!doc}
        onClick={() => { patch('documents', id, { unsubscribed: !doc.unsubscribed }); toast(doc.unsubscribed ? 'Subscribed' : 'Unsubscribed') }} />}
    </>
  )
  const toolbar = (
    <>
      <div className="spacer" />
      {deck && !history && (
        <>
          <DeckSaveControls doc={doc} readOnly={readOnly} />
          <IconButton icon="clock" kind="secondary" label="Version history" onClick={() => navigate(`/document/${id}?v=history`)} />
          <Button kind="primary" icon="dkPresent" onClick={() => setPresenting(true)}>Present</Button>
        </>
      )}
      {doc && !deck && (
        <>
          {view === 'layout' && <div className="dl-slot" ref={controls} />}
          <IconButton icon="docLayout" kind="secondary" className="ws-doc-view" label={view === 'layout' ? 'Back to reading view' : 'Print layout'}
            pressed={view === 'layout'} data-id={view === 'layout' ? 'reading' : 'layout'} onClick={() => setView(view === 'layout' ? 'reading' : 'layout')} />
        </>
      )}
      {(deck || template) && !readOnly ? <AskLeganButton doc={doc} /> : <AgentButton className="ws-agent" onOpen={askLegan} />}
    </>
  )

  if (deckHistory) {
    return <Panel className="ws-doc-panel" title={titleNode} actions={actionsRight} toolbar={toolbar}><DeckHistory key={versionsOf(doc)[0]?.n} doc={doc} readOnly={readOnly} /></Panel>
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
        {issue && <a className="ws-chip" href={hrefTo('/issue/' + issue.id)}><StatusIcon status={issue.status} />{issue.id}</a>}
      </div>
    )
    return (
      <Panel className="ws-doc-panel" title={titleNode} actions={actionsRight} toolbar={toolbar} bodyClassName="dk-doc-body">
        <DeckBody doc={doc} readOnly={readOnly} selected={slide} onSelect={setSlide} head={
          <div className="dk-head">
            <Textarea ref={titleField} bare autoSize data-block="title" rows={1} className="dk-title type-title" value={title} placeholder="Untitled deck" aria-label="Title" readOnly={readOnly}
              onChange={e => onTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
            {chips}
          </div>
        } />
        {presenting && <Presenter slides={doc.slides} start={Math.max(0, doc.slides.findIndex(s => s.id === slide))} onClose={() => setPresenting(false)} />}
      </Panel>
    )
  }

  const historyDialog = history && (!available('localDocuments') || !!doc.revisions?.length) && <DocHistory key={doc.revision} doc={doc} readOnly={readOnly} onClose={closeHistory} />

  if (view === 'layout' && doc) {
    return (
      <Panel className="ws-doc-panel" title={titleNode} actions={actionsRight} toolbar={toolbar} bodyClassName="ws-layout-body">
        <DocLayout doc={doc} controls={controls} root={docRoot} position={position} print={print} onPrinted={() => setPrint(false)} />
        {historyDialog}
      </Panel>
    )
  }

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
            <div className="ws-doc-pages" role="group" aria-label="Pages">
              {children.map(d => <a key={d.id} className="ws-doc-page" href={hrefTo('/document/' + d.id)}><Icon name="docRow" />{d.title}</a>)}
            </div>
          )}
          {template && <div className="ws-doc-chips"><span className="ws-chip ws-tchip" title={template.standard}><Icon name="libTemplate" />{template.name}</span></div>}
          {template && <TemplateFields doc={doc} template={template} readOnly={readOnly} flagged={flagged} />}
          <div className="ws-doc-body" ref={first}>
            <Editor key={documentId + ':' + (doc?.restoredAt || 0) + ':' + replaced} initial={doc?.body || []} onChange={onBody} onAskLegan={askLegan} readOnly={readOnly} />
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
    deletedDocuments: entry.personal ? [entry, ...s.deletedDocuments.filter(row => row.doc?.id !== id)] : s.deletedDocuments,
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
