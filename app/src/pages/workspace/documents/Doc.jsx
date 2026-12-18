import { useEffect, useRef, useState } from 'react'
import { ActionMenu, copyWithToast, Button, EmptyState, Icon, IconButton, toast, useHotkey, usePopover, Panel, Crumbs, WorkspaceAvatar } from '../../../design-system'
import { getRoute, navigate, onRoute } from '../../../lib/router.js'
import { getState, patch, insert, subscribe, update, useStore } from '../../../lib/store.js'
import { actions } from '../../../shell/actions.js'
import { availableTeam } from '../../../lib/teamState.js'
import { NoAccess } from '../../org/NoAccess.jsx'
import { newBlock } from './Editor.jsx'
import { documentContent } from './documentPages.js'
import { addDocumentPage, cloneBlocks, docUrl, documentPlace, moveItems, touch, useDocumentActions } from './DocumentActions.jsx'
import { SharePopover } from './DocShare.jsx'
import { deleteSnapshot, documentLocationChange, documentRole, documentScope, documentTeam, expiredDeletions, restoreSnapshot } from './documentState.js'
import { fileTitle, saveFile } from './saveFile.js'
import { isDeck } from './deckModel.js'
import { api, flushDocument, onDocumentSave, remote } from '../../../lib/remote/index.js'
import { refusalText } from './versionHistory.js'
import { firstRevision, timeNow } from './documentDates.js'
import { templateOf } from './documentWork.js'
import { exportTemplated } from './TemplateDoc.jsx'
import { available } from '../../../lib/available.js'
import { DocumentSurface, canShowHistory, settleDocument } from './DocumentSurface.jsx'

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

let cameFrom = null
let lastRoute = getRoute().raw
onRoute(() => {
  const { raw } = getRoute()
  if (raw.startsWith('/document/') && !lastRoute.startsWith('/document/')) cameFrom = lastRoute
  lastRoute = raw
})

export function DocPage({ params, query, documentId }) {
  const isNew = !params.id || params.id === 'new'
  const [newId, setNewId] = useState(null)
  const id = isNew ? newId : params.id
  const idRef = useRef(id)
  if (id) idRef.current = id
  const doc = useStore(s => s.documents.find(d => d.id === id))
  const parent = useStore(s => (doc?.parent ? s.documents.find(d => d.id === doc.parent) : undefined))
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams).filter(availableTeam)
  const me = useStore(s => s.session.me)
  const workspace = useStore(s => s.workspace)
  const preferences = useStore(s => s.settings.features?.documents)
  const scope = documentScope(query, teams, preferences?.access)
  const initialTeam = isNew ? teams.find(t => t.id === scope.team) : null
  const role = doc && documentRole(doc, me)
  const surface = useRef(null)
  const more = useRef(null)
  const share = usePopover()
  const view = query.view === 'layout' ? 'layout' : 'reading'

  useEffect(() => {
    if (isNew && newId) navigate('/document/' + newId, { replace: true })
  }, [isNew, newId])
  useEffect(() => { if (!isNew && role) patch('documents', params.id, { viewed: Date.now() }) }, [params.id, role]) // eslint-disable-line react-hooks/exhaustive-deps

  const create = (t, body) => {
    if (idRef.current) return idRef.current
    const nid = documentId
    const history = firstRevision(getState().session.me, cloneBlocks(body), timeNow())
    insert('documents', { id: nid, title: t.trim() || 'Untitled', owner: getState().session.me, pinned: false, ...scope, body, ...history, ...touch() }, true)
    idRef.current = nid
    setNewId(nid)
    return nid
  }
  const flush = () => surface.current?.flush()
  const ensure = () => {
    flush()
    return idRef.current || create('', [newBlock()])
  }

  const askLegan = ({ title } = {}) => {
    const prompt = `Draft the body of "${title || doc?.title?.trim() || 'this document'}"`
    if (actions.askLegan) actions.askLegan(prompt, { type: 'document', id: idRef.current })
    else navigate('/workbench')
  }

  const deck = isDeck(doc)
  const history = preferences?.history !== false && query.v === 'history' && doc
  const team = doc ? teams.find(t => t.id === documentTeam(doc, projects)) : initialTeam
  const workspaceDoc = doc ? doc.visibility === 'Workspace' && !doc.draft : query.scope === 'workspace'
  const documentsPath = team ? '/team/' + team.id + '/documents' : workspaceDoc ? '/workspace?tab=documents' : '/documents'
  const openHistory = () => {
    flush()
    settleDocument(id)
    navigate(`/document/${id}?v=history`, { replace: !deck })
  }
  const setHistory = open => navigate(`/document/${id}${open ? '?v=history' : ''}`, { replace: !deck })
  const setView = v => navigate(`/document/${isNew ? 'new' : id}${v === 'layout' ? '?view=layout' : ''}`, { replace: true })
  const actionItems = useDocumentActions(() => ({ doc: getState().documents.find(d => d.id === idRef.current), anchor: more.current }), undefined, {
    flush,
    place: changes => ensureAndPatch(changes),
    addPage: () => addDocumentPage(ensure()),
    rename: () => surface.current?.focusTitle(),
    share: () => share.show(),
    history: canShowHistory(doc, preferences) ? openHistory : undefined,
    delete: () => del(),
    download: !deck ? [
      { id: 'word', label: 'Download as Word', icon: 'docRow', onSelect: () => download() },
      { id: 'pdf', label: 'Print or save as PDF…', icon: 'docPrint', onSelect: () => surface.current?.print() },
    ] : !available('localDocuments') ? [
      { id: 'powerpoint', label: 'Download as PowerPoint', icon: 'dkDeck', onSelect: () => download() },
    ] : undefined,
  })
  useHotkey('escape', () => navigate(cameFrom || documentsPath), { enabled: !!doc && !history })

  if (!isNew && !doc) {
    return <Panel title={<Crumbs items={[{ label: 'Documents', to: '/documents' }, { label: 'Not found' }]} />}><EmptyState title="Document not found" text="It may have been deleted."><Button kind="primary" onClick={() => navigate('/documents')}>Back to documents</Button></EmptyState></Panel>
  }

  if (doc && !role) return <NoAccess docId={doc.id} docTitle={doc.title} owner={doc.owner} team={teams.find(t => t.id === doc.team)?.name} />

  const readOnly = role === 'Can view'
  const shownParent = parent && documentRole(parent, me) ? parent : null
  const docIcon = deck ? 'dkDeck' : 'docRow'
  const name = doc?.title?.trim() || 'New document'
  const place = doc ? documentPlace(doc, { projects, teams, workspace })
    : team ? { kind: 'team', label: team.name, icon: team.id === 'fin' ? 'finance' : team.icon || 'teamClient', to: '/team/' + team.id } : { kind: 'workspace' }
  const placeCrumb = place.kind === 'project' || place.kind === 'team'
    ? { label: <span className="ws-crumb"><Icon name={place.icon} size={16} className={place.kind === 'project' ? 'ws-pjicon' : ''} />{place.label}</span>, to: place.to }
    : { label: <span className="ws-crumb"><WorkspaceAvatar size={16} label={workspace.initials} />{workspace.name}</span>, to: '/workspace' }
  const docLabel = <span className="ws-crumb"><Icon name={docIcon} size={16} /><span className="ws-crumb-title" title={name}>{name}</span></span>
  const deckHistory = history && deck
  const crumbs = [
    placeCrumb,
    ...(shownParent ? [{ label: <span className="ws-crumb"><Icon name="docRow" size={16} />{shownParent.title}</span>, to: '/document/' + shownParent.id }] : []),
    deckHistory ? { label: docLabel, to: '/document/' + doc.id } : { label: docLabel },
    ...(deckHistory ? [{ label: 'Version history' }] : []),
  ]
  function del() {
    flush()
    deleteDocument(id)
    navigate(documentsPath)
  }
  function ensureAndPatch(changes) {
    const nid = ensure()
    patch('documents', nid, current => documentLocationChange(current, changes, projects))
  }

  const moreItems = doc ? actionItems.itemsFor(doc) : [
    { id: 'move', label: 'Move to', icon: 'docMove', submenu: moveItems({ id: null, ...scope, team: initialTeam?.id }, ensureAndPatch), submenuWidth: 264, submenuSearch: true },
    { separator: true },
    { id: 'ask', label: 'Ask Legan to draft', icon: 'vessel', onSelect: () => askLegan() },
  ]

  async function download() {
    flush()
    if (templateOf(doc, getState())) return exportTemplated(id, { onFill: () => surface.current?.flagMissingFields() })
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
  const newDocument = {
    create,
    icon: place.kind === 'team' ? place.icon : scope.visibility === 'Workspace' ? 'building' : 'shield',
    label: initialTeam?.name || (scope.visibility === 'Workspace' ? workspace.name : 'Private draft'),
  }

  return (
    <DocumentSurface ref={surface} id={id} view={view} onViewChange={setView} history={!!history} onHistoryChange={setHistory}
      onAskLegan={askLegan} onOpenPage={navigate} newDocument={newDocument}>
      {({ toolbar, body, bodyClassName }) => (
        <Panel className="ws-doc-panel" title={titleNode} actions={actionsRight} toolbar={toolbar} bodyClassName={bodyClassName}>{body}</Panel>
      )}
    </DocumentSurface>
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
