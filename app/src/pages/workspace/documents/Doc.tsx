import { useEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from 'react'
import type { Block, DeletedDocument, Doc } from '../../../../../shared/index.ts'
import { ActionMenu, copyText, copyWithToast, Badge, Button, confirmDialog, EmptyState, Icon, IconButton, toast, useHotkey, usePopover, Panel, Crumbs, WorkspaceAvatar } from '../../../design-system/index.ts'
import { getRoute, navigate, onRoute } from '../../../lib/router.ts'
import { getState, patch, insert, subscribe, update, useStore } from '../../../lib/store.ts'
import type { AppState } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { useWait } from '../../../shell/wait/useWait.tsx'
import { unseenResults } from './documentMadeBy.ts'
import { availableTeam } from '../../../lib/teamState.ts'
import { NoAccess } from '../../org/NoAccess.tsx'
import { newBlock } from './Editor.tsx'
import { addDocumentPage, cloneBlocks, docUrl, documentPlace, moveItems, touch, useDocumentActions } from './DocumentActions.tsx'
import { SharePopover } from './DocShare.tsx'
import { deleteSnapshot, documentLocationChange, documentRole, documentScope, documentTeam, expiredDeletions, restoreSnapshot } from './documentState.ts'
import type { LocationChange } from './documentState.ts'
import { isDeck } from './deckModel.ts'
import { onDocumentSave } from '../../../lib/remote/index.ts'
import { numberedSave, refusalText } from './versionHistory.ts'
import { firstRevision, timeNow } from './documentDates.ts'
import { available } from '../../../lib/available.ts'
import { DocumentWeb } from './DocumentWeb.tsx'
import { KeptNote } from './KeptNote.tsx'
import { DocumentSurface, canShowHistory, defaultViewOf, settleDocument } from './DocumentSurface.tsx'
import type { SurfaceHandle } from './DocumentSurface.tsx'
import { downloadItems } from './documentMenu.ts'
import { useSurfaceView } from './documentView.ts'
import { documentMark } from '../../../lib/documentMark.ts'
import { documentPath, pathInHome, type DocumentHome } from './links.ts'

type ToastOptions = NonNullable<Parameters<typeof toast>[1]>

type AgentContext = NonNullable<AppState['workDraft']>

type Quote = NonNullable<AgentContext['quote']> & { documentId: string }

type Shown = ReturnType<typeof documentPlace> | { kind: 'workspace'; icon?: undefined }

type Crumb = { label: ReactNode; to?: string }

type DocQuery = {
  view?: string | undefined
  fill?: string | undefined
  print?: string | undefined
  v?: string | undefined
  scope?: string | undefined
  team?: string | undefined
}

type Bar = Parameters<NonNullable<ComponentProps<typeof DocumentSurface>['controls']>>[0]

type Props = {
  params: { id?: string | undefined }
  query: DocQuery
  documentId: string
  home?: DocumentHome | undefined
  formatBar?: ((bar: Bar) => ReactNode) | undefined
}

onDocumentSave(e => {
  if (e.newVersion || e.signal?.aborted) return
  const options: ToastOptions = { tone: 'error', replaceKey: 'doc-save-' + e.id }
  const title = e.title || 'Untitled'
  if (e.status === 'restored') toast(`Restored what you typed in “${e.title || 'Untitled'}” before the page closed. Saving it now.`, { replaceKey: 'doc-save-' + e.id, action: 'Open', onAction: () => navigate('/document/' + e.id) })
  else if (e.status === 'conflict') {
    if (!numberedSave(e)) {
      toast(refusalText(null, 'save'), options)
      return
    }
    update(s => ({ keptEdits: { ...s.keptEdits, [e.id]: e.version.n } }))
    if (!getRoute().path.endsWith('/' + e.id)) toast(`“${getState().documents.find(d => d.id === e.id)?.title || 'Untitled'}” changed elsewhere. Your edits weren’t applied and are kept as version ${e.version.n}.`, { ...options, action: 'Compare', onAction: () => navigate(`/document/${e.id}?v=history&n=${e.version.n}`) })
  }
  else if (e.status === 'full') toast(`This browser’s storage is full. Keep this page open until “${title}” is saved.`, { tone: 'error', replaceKey: 'doc-full-' + e.id })
  else if (e.status === 'error') {
    const reason = refusalText(e.error, 'save')
    if (!e.discard) return void toast(reason, options)
    const text = e.copyText
    const message = text === undefined ? `“${title}” wasn’t saved. ${reason}` : `An earlier edit of “${title}” wasn’t saved. ${reason}`
    const discard = { action: 'Discard changes', onAction: e.discard, duration: Infinity, replaceKey: e }
    let dismiss: ReturnType<typeof toast>
    const show = () => {
      const copy = async () => {
        if (!text) return
        const copied = await copyText(text)
        if (e.signal?.aborted) return
        if (!copied) return show()
        dismiss = toast(e.partial ? 'Only the text was copied, not pictures or layout.' : 'Text copied', discard)
      }
      dismiss = toast(message, { ...discard, tone: 'error', ...(text && { action: 'Copy text', onAction: copy }) })
    }
    show()
    e.signal?.addEventListener('abort', () => dismiss?.(), { once: true })
  }
})

subscribe(() => {
  const state = getState()
  if (!state.deletedDocuments?.length) return
  const expired = expiredDeletions(state)
  if (expired.length) update(s => ({ deletedDocuments: s.deletedDocuments.filter(row => !expired.includes(row)) }))
})

const NARROW_BAR = 480

let cameFrom: string | null = null
let lastRoute = getRoute().raw
onRoute(() => {
  const { raw } = getRoute()
  if (raw.startsWith('/document/') && !lastRoute.startsWith('/document/')) cameFrom = lastRoute
  lastRoute = raw
})

export function DocPage({ params, query, documentId, home, formatBar }: Props) {
  const [bar, setBar] = useState<Bar>(null)
  const pathOf = (docId: string) => documentPath(home, docId)
  const open = (to: string) => navigate(pathInHome(home, to))
  const isNew = !params.id || params.id === 'new'
  const [newId, setNewId] = useState<string | null>(null)
  const id = isNew ? newId : params.id
  const idRef = useRef(id)
  if (id) idRef.current = id
  const doc = useStore(s => s.documents.find(d => d.id === id))
  const sessions = useStore(s => s.agentSessions)
  useEffect(() => { if (doc) for (const one of unseenResults(doc.id, sessions)) actions.markSeen?.(one) }, [doc?.id, sessions]) // eslint-disable-line react-hooks/exhaustive-deps
  const parent = useStore(s => (doc?.parent ? s.documents.find(d => d.id === doc.parent) : undefined))
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams).filter(availableTeam)
  const session = useStore(s => s.session)
  const workspace = useStore(s => s.workspace)
  const preferences = useStore(s => s.settings.features?.documents)
  const scope = home?.place ?? documentScope(query, teams, preferences?.access)
  const initialTeam = isNew ? teams.find(t => t.id === scope.team) : null
  const role = doc && documentRole(doc, session)
  const surface = useRef<SurfaceHandle>(null)
  const more = useRef<HTMLElement>(null)
  const share = usePopover()
  const [view, chooseView] = useSurfaceView(doc, { linked: query.view })

  useEffect(() => {
    if (isNew && newId) navigate(pathOf(newId), { replace: true })
  }, [isNew, newId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!isNew && role) patch('documents', params.id!, { viewed: Date.now() }) }, [params.id, role]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (query.print !== '1' || !doc) return
    surface.current?.print()
    navigate(`${pathOf(id!)}?view=layout`, { replace: true })
  }, [query.print, !!doc]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (query.fill !== '1' || !doc) return
    surface.current?.flagMissingFields()
    navigate(`${pathOf(id!)}?view=reading`, { replace: true })
  }, [query.fill, !!doc]) // eslint-disable-line react-hooks/exhaustive-deps

  const create = (t: string, body: Block[]) => {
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

  const askLegan = ({ title }: { title?: string | undefined } = {}) => {
    const prompt = `Draft the body of "${title || doc?.title?.trim() || 'this document'}"`
    if (actions.askLegan) actions.askLegan(prompt, { type: 'document', id: idRef.current })
    else navigate('/workbench')
  }

  const askAbout = (quote: Quote) => actions.askLegan?.(undefined, { type: 'document', id: quote.documentId, quote })

  const deck = isDeck(doc)
  const history = preferences?.history !== false && query.v === 'history' && doc
  const team = doc ? teams.find(t => t.id === documentTeam(doc, projects)) : initialTeam
  const workspaceDoc = doc ? doc.visibility === 'Workspace' && !doc.draft : query.scope === 'workspace'
  const documentsPath = home ? home.list : team ? '/team/' + team.id + '/documents' : workspaceDoc ? '/workspace?tab=documents' : '/documents'
  const openHistory = () => {
    flush()
    settleDocument(id)
    navigate(`${pathOf(id!)}?v=history`, { replace: !deck })
  }
  const setHistory = (open: boolean) => navigate(`${pathOf(id!)}${open ? '?v=history' : ''}`, { replace: !deck })
  const setView = (v: string) => {
    chooseView(v)
    navigate(`${pathOf(isNew ? 'new' : id!)}${v === defaultViewOf(doc) ? '' : '?view=' + v}`, { replace: true })
  }
  const [comparing, setComparing] = useState<string | null>(null)
  const actionItems = useDocumentActions(() => ({ doc: getState().documents.find(d => d.id === idRef.current), anchor: more.current }), undefined, {
    ...(home && id && !isDeck(doc) && { address: pathOf(id) }),
    comparing,
    flush,
    place: changes => ensureAndPatch(changes),
    addPage: () => addDocumentPage(ensure(), open),
    rename: () => surface.current?.focusTitle(),
    useKept: () => surface.current?.useKept(),
    share: () => share.show(),
    history: canShowHistory(doc, preferences) ? openHistory : undefined,
    delete: () => del(),
    download: doc && downloadItems(doc, { flush, onFill: () => surface.current?.flagMissingFields(), onPrint: () => surface.current?.print() }),
  })
  useHotkey('escape', () => navigate((!home && cameFrom) || documentsPath), { enabled: !!doc && !history })

  const wait = useWait(id, isNew || !!doc)
  if (!isNew && !doc) {
    return wait ?? <Panel title={<Crumbs items={[{ label: 'Documents', to: home?.list ?? '/documents' }, { label: 'Not found' }]} />}><EmptyState title="Document not found" text="It may have been deleted."><Button kind="primary" onClick={() => navigate(home?.list ?? '/documents')}>Back to documents</Button></EmptyState></Panel>
  }

  if (doc && !role) return <NoAccess docId={doc.id} docTitle={doc.title} owner={doc.owner} team={teams.find(t => t.id === doc.team)?.name} />

  const readOnly = role === 'Can view'
  const shownParent = parent && documentRole(parent, session) ? parent : null
  const docIcon = documentMark(doc)
  const name = doc?.title?.trim() || 'New document'
  const place: Shown = doc ? documentPlace(doc, { projects, teams, workspace })
    : team ? { kind: 'team', label: team.name, icon: team.id === 'fin' ? 'finance' : team.icon || 'teamClient', to: '/team/' + team.id } : { kind: 'workspace' }
  const placeCrumb = place.kind === 'project' || place.kind === 'team'
    ? { label: <span className="ws-crumb"><Icon name={place.icon} size={16} className={place.kind === 'project' ? 'ws-pjicon' : ''} /><span className="ws-crumb-name" title={place.label}>{place.label}</span></span>, to: place.to }
    : { label: <span className="ws-crumb"><WorkspaceAvatar size={16} label={workspace.initials} color={workspace.color} /><span className="ws-crumb-name" title={workspace.name}>{workspace.name}</span></span>, to: '/workspace' }
  const docLabel = <span className="ws-crumb"><Icon name={docIcon} size={16} /><span className="ws-crumb-title" title={name}>{name}</span></span>
  const oneBar = !!home && !deck
  const crumbs: Crumb[] = oneBar ? [
    { label: 'Documents', to: home.list },
    ...(shownParent ? [{ label: shownParent.title, to: pathOf(shownParent.id) }] : []),
    { label: name },
  ] : [
    home ? { label: <span className="ws-crumb"><span className="ws-crumb-name">Documents</span></span>, to: home.list } : placeCrumb,
    ...(shownParent ? [{ label: <span className="ws-crumb"><Icon name="docRow" size={16} /><span className="ws-crumb-name">{shownParent.title}</span></span>, to: pathOf(shownParent.id) }] : []),
    { label: docLabel },
  ]
  function del() {
    flush()
    deleteDocument(id!, () => navigate(documentsPath))
  }
  function ensureAndPatch(changes: LocationChange) {
    const nid = ensure()
    patch('documents', nid, current => documentLocationChange(current, changes, projects))
  }

  const moreItems = doc ? actionItems.itemsFor(doc) : [
    { id: 'move', label: 'Move to', icon: 'docMove', submenu: moveItems({ id: null, ...scope, team: initialTeam?.id }, ensureAndPatch), submenuWidth: 264, submenuSearch: true },
    { separator: true },
    { id: 'ask', label: 'Ask Legan to draft', icon: 'vessel', onSelect: () => askLegan() },
  ]

  const viewItems = () => {
    const width = more.current?.closest('.panel')?.clientWidth ?? Infinity
    if (!oneBar || width > NARROW_BAR) return []
    const other = view === 'layout' ? { id: 'reading', label: 'Reading view' } : { id: 'layout', label: 'Layout view' }
    return [{ ...other, icon: other.id === 'layout' ? 'dkLayoutColumns' : 'docRow', onSelect: () => setView(other.id) }, { separator: true }]
  }

  const outlineItems = () => {
    const outline = surface.current?.outline()
    if (!outline) return []
    const top = Math.min(...outline.headings.map(h => h.level))
    const submenu = outline.headings.map(h => ({
      id: h.id, label: h.text, searchText: h.text, onSelect: () => outline.jump(h.id),
      iconNode: h.level > top ? <span className="dr-outline-step" data-step={Math.min(h.level - top, 2)} aria-hidden="true" /> : undefined,
    }))
    return [{ id: 'outline', label: 'Outline', icon: 'edBullets', submenu, submenuWidth: 264, submenuSearch: submenu.length > 10, submenuProps: { oneLine: true } }, { separator: true }]
  }

  const shareMenu = share.open && doc && <SharePopover id={id!} anchor={share.ref.current?.offsetParent ? share.anchor : more.current} onClose={share.close} />
  const titleNode = (
    <Crumbs items={crumbs} after={
      <span className="ws-crumb-acts">
        {doc?.sample && <Badge size="sm">Sample</Badge>}
        <IconButton icon="star" label={doc?.starred ? 'Remove from favorites' : 'Favorite document'} keys="⌥ F" pressed={!!doc?.starred} disabled={!doc} onClick={() => patch('documents', id!, { starred: !doc!.starred })} />
        <ActionMenu ref={more} label="Document options" size="md" align="start" width={224} items={() => [...viewItems(), ...outlineItems(), ...moreItems]} />
        {oneBar && doc && !readOnly && <IconButton ref={share.ref as RefObject<HTMLButtonElement | null>} icon="building" label="Share" aria-haspopup="dialog" aria-expanded={share.open} onClick={share.toggle} />}
        {oneBar && shareMenu}
        {actionItems.reminder}
      </span>
    } />
  )
  const actionsRight = (
    <>
      {doc && !readOnly && <Button ref={share.ref} kind="ghost" icon="building" className="ws-share-btn" aria-haspopup="dialog" aria-expanded={share.open} onClick={share.toggle}>Share</Button>}
      {shareMenu}
      <IconButton icon="link" label="Copy link" disabled={!doc} onClick={() => copyWithToast(docUrl(id!), 'Link copied')} />
      {available('members') && <IconButton icon="bell" label={doc?.unsubscribed ? 'Subscribe to notifications' : 'Unsubscribe from notifications'} disabled={!doc}
        onClick={() => { patch('documents', id!, { unsubscribed: !doc!.unsubscribed }); toast(doc!.unsubscribed ? 'Subscribed' : 'Unsubscribed') }} />}
    </>
  )
  const newDocument = {
    create,
    icon: place.kind === 'team' ? place.icon : scope.visibility === 'Workspace' ? 'building' : 'shield',
    label: projects.find(p => p.id === home?.place.project)?.name || initialTeam?.name || (scope.visibility === 'Workspace' ? workspace.name : 'Private draft'),
  }

  const keptNote = doc && !deck && <KeptNote doc={doc} onCompare={n => navigate(`${pathOf(id!)}?v=history&n=${n}`)} />

  return (
    <DocumentSurface ref={surface} id={id} view={view} onViewChange={setView} history={!!history} onHistoryChange={setHistory}
      onAskLegan={askLegan} onAskAbout={actions.askLegan ? askAbout : undefined} onOpenPage={open} home={home} controls={formatBar && setBar} onComparing={setComparing} newDocument={newDocument}>
      {({ toolbar, body, bodyClassName }) => (
        <Panel className={'ws-doc-panel' + (oneBar ? ' has-one-bar' : '')} title={titleNode} actions={oneBar ? <div className="ds-tools ws-doc-onebar">{toolbar}</div> : actionsRight} toolbar={oneBar ? null : toolbar} bodyClassName={bodyClassName}>{formatBar && !deck && !readOnly && !history && view !== 'layout' && <div className="ws-doc-format">{formatBar(bar)}</div>}{doc && <DocumentWeb doc={doc} flush={flush} onOpen={navigate} />}{keptNote}{body}</Panel>
      )}
    </DocumentSurface>
  )
}

const removed = (s: AppState, id: string, projects: string[]) => ({
  documents: s.documents.filter(d => d.id !== id).map(d => d.parent === id ? { ...d, parent: undefined } : d),
  pins: s.pins.filter(x => x !== id),
  library: s.library.filter(row => row.doc !== id),
  projects: s.projects.map(p => projects.includes(p.id) ? { ...p, resources: p.resources!.filter(x => x !== id) } : p),
})

async function deleteSample(doc: Doc, then?: () => void) {
  if (!await confirmDialog({ title: `Delete “${doc.title}”?`, body: 'This sample is deleted for good. You can’t restore it.', confirm: 'Delete sample', tone: 'danger' })) return
  update(s => removed(s, doc.id, []))
  toast('Sample deleted')
  then?.()
}

export function deleteDocument(id: string, then?: () => void) {
  const sample = getState().documents.find(doc => doc.id === id && doc.sample)
  if (sample) return void deleteSample(sample, then)
  const entry = deleteSnapshot(getState(), id)
  if (!entry) return
  update(s => ({
    deletedDocuments: entry.personal ? [entry, ...s.deletedDocuments.filter(row => row.doc?.id !== id)] : s.deletedDocuments,
    ...removed(s, id, entry.projects),
  }))
  then?.()
  toast('Document deleted', { replaceKey: entry, action: 'Undo', onAction: () => restoreDocument(entry) })
}

export function restoreDocument(entry: DeletedDocument) {
  const changes = restoreSnapshot(getState(), entry)
  if (!changes) return false
  update(changes)
  return true
}
