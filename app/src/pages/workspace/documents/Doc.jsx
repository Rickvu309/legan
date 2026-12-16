import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { copyWithToast, Input, Textarea, Avatar, Button, EmptyState, Icon, IconButton, StatusIcon, LabelChip, Menu, openDialog, toast, usePopover, Panel, Crumbs, SegmentedControl, WorkspaceAvatar } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { getState, patch, insert, uid, update, useStore } from '../../../lib/store.js'
import { actions } from '../../../shell/actions.js'
import { AgentButton } from '../../../shell/AgentButton.jsx'
import { availableTeam } from '../../org/teamState.js'
import { NoAccess } from '../../org/NoAccess.jsx'
import { Editor, newBlock, toSections } from './Editor.jsx'
import { DocLayout, DocRail, rememberPosition, restorePosition } from './DocViews.jsx'
import { documentContent } from './documentPages.js'
import { toggleDocumentPin, toggleHomePin, toggleTeamPin } from './DocumentPins.jsx'
import { canEditDocument, canLinkFromHome, deleteSnapshot, documentLocationChange, documentRole, documentScope, documentTeam, restoreSnapshot } from './documentState.js'
import { saveWord } from './documentWord.js'
import { DeckBody, DeckHistory, DeckSaveState, Presenter, openSaveVersion } from './DeckDoc.jsx'
import { duplicateDeck, isDeck, isDirty } from './deckModel.js'
import { templateOf } from './documentWork.js'
import { AskLeganButton, TemplateFields, exportTemplated } from './TemplateDoc.jsx'
import { PickButton, WsDialog, docUrl, longDate, nowTime, slug, TODAY_SHORT } from '../common.jsx'

const documentIds = () => {
  const { documents, deletedDocuments } = getState()
  return [...documents.map(d => d.id), ...deletedDocuments.map(entry => entry.doc.id)]
}
const cloneBlocks = bl => bl.map(b => ({ ...b, id: uid('b'), ...(b.rows ? { rows: b.rows.map(r => [...r]) } : {}) }))
const bodyKey = bl => JSON.stringify(bl.map(({ id, ...rest }) => rest))
const touch = () => ({ updated: TODAY_SHORT, group: 'week', touched: Date.now(), saved: nowTime() })

// Turn unsaved edits into the next revision.
export function commitRevision(id) {
  const d = getState().documents.find(x => x.id === id)
  if (!d?.revisions?.length) return
  if (bodyKey(d.body) === bodyKey(d.revisions[0].body)) return
  const n = d.revisions[0].n + 1
  const state = getState()
  if (!canEditDocument(d, state.session.me)) return
  const previous = state.settings.features?.documents?.history === false ? [] : d.revisions
  patch('documents', id, { revision: n, revisions: [{ n, who: state.session.me, date: longDate(TODAY_SHORT), body: cloneBlocks(d.body) }, ...previous] })
}

const accessOf = (d, me) => d.access || [{ person: d.owner, role: 'Owner' }, ...(d.owner !== me ? [{ person: me, role: 'Can edit' }] : [])]

/* ---------- share ---------- */

function ShareDialog({ id, close }) {
  const doc = useStore(s => s.documents.find(d => d.id === id))
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const wsName = useStore(s => s.workspace.name)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  if (!doc) return null
  const access = accessOf(doc, me)
  const setAccess = next => patch('documents', id, { access: next, draft: false })
  const has = p => access.some(a => a.person === p.id)
  const matches = q.trim() ? people.filter(p => !has(p) && (p.name.toLowerCase().includes(q.trim().toLowerCase()) || p.email?.toLowerCase().includes(q.trim().toLowerCase()))) : []
  const email = q.trim().toLowerCase()
  const asEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !people.some(p => p.email?.toLowerCase() === email) && !access.some(a => a.email?.toLowerCase() === email)
  const options = [...matches.map(p => ({ person: p })), ...(asEmail ? [{ email: q.trim() }] : [])]
  const add = o => {
    if (!o) return
    setAccess([...access, o.person ? { person: o.person.id, role: 'Can edit' } : { email: o.email, role: 'Can view' }])
    toast(`Shared with ${o.person ? o.person.name : o.email}`)
    setQ('')
    setActive(0)
  }
  const restricted = doc.visibility !== 'Workspace'
  const setLink = restrictedNext => patch('documents', id, { visibility: restrictedNext ? 'Restricted' : 'Workspace', access, draft: false })
  const roleItems = a => [
    { id: 'edit', label: 'Can edit', checked: a.role === 'Can edit', onSelect: () => setAccess(access.map(x => (x === a ? { ...x, role: 'Can edit' } : x))) },
    { id: 'view', label: 'Can view', checked: a.role === 'Can view', onSelect: () => setAccess(access.map(x => (x === a ? { ...x, role: 'Can view' } : x))) },
    { separator: true },
    { id: 'rm', label: 'Remove access', danger: true, onSelect: () => setAccess(access.filter(x => x !== a)) },
  ]
  return (
    <WsDialog title={`Share ${doc.title}`} onClose={close} top={222}>
      <div className="ws-share">
        <div className="ws-share-add">
          <Input bare className="ws-share-input" autoFocus placeholder="Add a person by name or email" value={q} aria-label="Add a person by name or email"
            onChange={e => { setQ(e.target.value); setActive(0) }}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(options.length - 1, a + 1)) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)) }
              else if (e.key === 'Enter') { e.preventDefault(); add(options[active]) }
              else if (e.key === 'Escape' && q) { e.stopPropagation(); setQ('') }
            }} />
          {q.trim() && (
            <div className="ws-share-sugg" role="listbox" aria-label="Share with">
              {options.map((o, i) => (
                <div key={o.person?.id || o.email} role="option" aria-selected={i === active} className={'ws-share-opt' + (i === active ? ' active' : '')} onMouseEnter={() => setActive(i)} onMouseDown={e => { e.preventDefault(); add(o) }}>
                  <Avatar person={o.person || { initials: '@' }} size={20} />
                  <span>{o.person ? o.person.name : `Invite ${o.email}`}</span>
                  {o.person && <small>{o.person.email}</small>}
                </div>
              ))}
              {!options.length && <div className="ws-share-none">No one found. Type an email to invite.</div>}
            </div>
          )}
        </div>
        <div className="ws-share-h">People with access</div>
        <div className="ws-share-list">
          {access.map(a => {
            const person = people.find(p => p.id === a.person)
            return (
              <div className="ws-share-row" key={a.person || a.email}>
                <Avatar person={person || { name: a.email || 'Former member', initials: a.email?.[0].toUpperCase() || '?' }} size={24} />
                <span className="wx-n">{person?.name || a.email || 'Former member'}</span>
                {a.role === 'Owner' ? <span className="wx-role wx-static">Owner</span> : <PickButton className="wx-role" items={roleItems(a)} width={176} align="end" label={`Access for ${person?.name || a.email}`}>{a.role}<Icon name="caretDown" /></PickButton>}
              </div>
            )
          })}
        </div>
        <PickButton className="ws-share-link" width={280}
          items={[
            { id: 'r', label: 'Restricted', icon: 'shield', checked: restricted, onSelect: () => setLink(true) },
            { id: 'w', label: `Anyone in ${wsName}`, icon: 'members', checked: !restricted, onSelect: () => setLink(false) },
          ]}>
          <Icon name={restricted ? 'shield' : 'members'} />
          <span><b>{restricted ? 'Restricted' : `Anyone in ${wsName}`}</b><small>{restricted ? 'Only the people above can open this link.' : `Anyone in ${wsName} can open this link.`}</small></span>
        </PickButton>
      </div>
      <div className="ws-dfoot">
        <Button kind="ghost" onClick={close}>Done</Button>
        <Button kind="primary" onClick={() => copyWithToast(docUrl(id), 'Link copied')}>Copy link</Button>
      </div>
    </WsDialog>
  )
}

export const openShareDialog = id => openDialog(close => <ShareDialog id={id} close={close} />)

/* ---------- version history ---------- */

function Diff({ doc, rev, prev }) {
  const show = doc.historyShow
  const cur = toSections(rev.body)
  const old = prev ? toSections(prev.body) : null
  const titles = [...cur.map(s => s.title), ...(old ? old.filter(s => !cur.some(c => c.title === s.title)).map(s => s.title) : [])].filter(t => !show || show.includes(t))
  return titles.map(t => {
    const a = cur.find(s => s.title === t), b = old?.find(s => s.title === t)
    const removed = b ? b.lines.filter(l => !a?.lines.includes(l)) : []
    const added = a ? (b ? a.lines.filter(l => !b.lines.includes(l)) : old ? a.lines : []) : []
    const same = a && !removed.length && !added.length
    return (
      <section key={t || 'intro'} className="ws-hsec">
        {t && <h3>{t}</h3>}
        {removed.map((l, i) => <div key={'r' + i} className="ws-diff wx-del"><span>−</span>{l}</div>)}
        {added.map((l, i) => <div key={'a' + i} className="ws-diff wx-add"><span>+</span>{l}</div>)}
        {same && a.lines.map((l, i) => <p key={i}>{l}</p>)}
      </section>
    )
  })
}

function History({ doc, readOnly }) {
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const [sel, setSel] = useState(doc.revisions[0].n)
  const revs = doc.revisions
  const rev = revs.find(r => r.n === sel) || revs[0]
  const prev = revs.find(r => r.n === rev.n - 1) || revs[revs.findIndex(r => r.n === rev.n) + 1]
  const current = revs[0].n
  const restore = () => {
    const n = current + 1
    patch('documents', doc.id, { revision: n, body: cloneBlocks(rev.body), revisions: [{ n, who: me, date: longDate(TODAY_SHORT), body: cloneBlocks(rev.body) }, ...revs], restoredAt: Date.now(), ...touch() })
    setSel(n)
    toast(`Restored revision ${rev.n} as revision ${n}`, { action: 'Open', onAction: () => navigate('/document/' + doc.id) })
  }
  return (
    <div className="ws-history">
      <h1>Version history</h1>
      <div className="ws-history-body">
        <div className="ws-revs" role="listbox" aria-label="Revisions">
          {revs.map(r => (
            <button key={r.n} role="option" aria-selected={r.n === sel} className={'ws-rev' + (r.n === sel ? ' selected' : '')} onClick={() => setSel(r.n)}>
              <b>Revision {r.n}{r.n === current ? ' (current)' : ''}</b>
              <span><Avatar id={r.who} size={18} />{r.date}</span>
            </button>
          ))}
        </div>
        <div className="ws-compare">
          <h2>{doc.title}</h2>
          <p className="wx-sub">{prev ? `Comparing revision ${prev.n} with revision ${rev.n}` : 'First revision'}</p>
          <Diff doc={doc} rev={rev} prev={prev} />
          <div className="ws-compare-actions">
            {!readOnly && rev.n !== current && <Button kind="primary" onClick={restore}>Restore this version</Button>}
            <Button kind="secondary" onClick={() => navigate('/document/' + doc.id)}>Open current version</Button>
          </div>
        </div>
      </div>
    </div>
  )
}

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
  const pins = useStore(s => s.pins)
  const me = useStore(s => s.session.me)
  const people = useStore(s => s.people)
  const workspace = useStore(s => s.workspace)
  const preferences = useStore(s => s.settings.features?.documents)
  const scope = documentScope(query, teams, preferences?.access)
  const initialTeam = isNew ? teams.find(t => t.id === scope.team) : null
  const role = doc && documentRole(doc, me)
  const [title, setTitle] = useState(doc?.title || '')
  const idRef = useRef(id)
  idRef.current = id
  const titleRef = useRef(title)
  const pending = useRef(null)
  const timer = useRef(0)
  const first = useRef(null)
  const more = usePopover()
  const docRoot = useRef(null)
  const position = useRef(null)
  const exporter = usePopover()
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
    insert('documents', { id: nid, title: t.trim() || 'Untitled', owner: getState().session.me, pinned: false, revision: 1, ...scope, body, revisions: [{ n: 1, who: getState().session.me, date: longDate(TODAY_SHORT), body: cloneBlocks(body) }], ...touch() }, true)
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

  if (!isNew && !doc) {
    return <Panel title={<Crumbs items={[{ label: 'Documents', to: '/documents' }, { label: 'Not found' }]} />}><EmptyState title="Document not found" text="It may have been deleted."><Button kind="primary" onClick={() => navigate('/documents')}>Back to documents</Button></EmptyState></Panel>
  }

  if (doc && !role) return <NoAccess docId={doc.id} docTitle={doc.title} owner={doc.owner} team={teams.find(t => t.id === doc.team)?.name} />

  const history = preferences?.history !== false && query.v === 'history' && doc
  const owner = doc && doc.owner
  const ownerName = people.find(p => p.id === owner)?.name || ''
  const readOnly = role === 'Can view'
  const project = doc && projects.find(p => p.id === doc.project)
  const team = doc ? teams.find(t => t.id === documentTeam(doc, projects)) : initialTeam
  const workspaceDoc = doc ? doc.visibility === 'Workspace' && !doc.draft : query.scope === 'workspace'
  const documentsPath = team ? '/team/' + team.id + '/documents' : workspaceDoc ? '/workspace?tab=documents' : '/documents'
  const issue = doc?.issue && issues.find(i => i.id === doc.issue)
  const parent = doc?.parent && documents.find(d => d.id === doc.parent && documentRole(d, me))
  const deck = isDeck(doc)
  const template = templateOf(doc, { documentTemplates: templates })
  const docIcon = deck ? 'dkDeck' : 'docRow'
  const name = (doc?.title || title).trim() || 'New document'
  const docLabel = <span className="ws-crumb"><Icon name={docIcon} /><span className="ws-crumb-title" title={name}>{name}</span></span>
  const crumbs = [
    team ? { label: team.name, to: '/team/' + team.id } :
      { label: <span className="ws-crumb"><WorkspaceAvatar size={16} label={workspace.initials} />{workspace.name}</span>, to: '/workspace' },
    { label: 'Documents', to: documentsPath },
    ...(parent ? [{ label: <span className="ws-crumb"><Icon name="docRow" />{parent.title}</span>, to: '/document/' + parent.id }] : []),
    history ? { label: docLabel, to: '/document/' + doc.id } : { label: docLabel },
    ...(history ? [{ label: 'Version history' }] : []),
  ]
  const addPage = () => {
    flush()
    const parentId = ensure(titleRef.current, pending.current || [newBlock()])
    const nid = slug('untitled', documentIds())
    const body = [newBlock()]
    const src = getState().documents.find(d => d.id === parentId)
    insert('documents', { id: nid, title: 'Untitled', owner: me, pinned: false, revision: 1, visibility: src?.visibility || 'Restricted', parent: parentId, team: src?.team, project: src?.project, draft: true, body, revisions: [{ n: 1, who: me, date: longDate(TODAY_SHORT), body: cloneBlocks(body) }], ...touch() }, true)
    navigate('/document/' + nid)
  }
  const children = id ? documents.filter(d => d.parent === id && documentRole(d, me)) : []
  const pinnedHome = pins.includes(id)
  const del = () => {
    flush()
    deleteDocument(id)
    navigate(documentsPath)
  }

  const moreItems = doc ? [
    { id: 'pin', label: doc.pinned ? 'Unpin from Documents' : 'Pin to Documents', onSelect: () => toggleDocumentPin(id) },
    ...(team && canLinkFromHome(doc) ? [{ id: 'team-home', label: (doc.pinnedToTeam === team.id ? 'Remove from ' : 'Pin to ') + team.name + ' home',
      onSelect: () => toggleTeamPin(id, team.id) }] : []),
    { id: 'home', label: pinnedHome ? 'Remove from workspace home' : 'Add to workspace home', onSelect: () => toggleHomePin(id) },
    { id: 'copy', label: 'Copy link', onSelect: () => copyWithToast(docUrl(id), 'Link copied') },
    { id: 'dup', label: 'Duplicate', onSelect: () => {
      flush()
      const latest = getState().documents.find(d => d.id === id)
      const nid = slug(doc.title + ' copy', documentIds())
      if (deck) {
        duplicateDeck(latest, { id: nid, title: doc.title + ' copy', place: { visibility: 'Restricted', draft: true, team: undefined, project: undefined, access: undefined, ...touch() } })
        return toast('Deck duplicated', { action: 'Open', onAction: () => navigate('/document/' + nid) })
      }
      insert('documents', { id: nid, title: doc.title + ' copy', pinned: false, owner: me, revision: 1, visibility: 'Restricted', draft: true, body: cloneBlocks(latest.body), revisions: [{ n: 1, who: me, date: longDate(TODAY_SHORT), body: cloneBlocks(latest.body) }], ...touch() }, true)
      toast('Document duplicated', { action: 'Open', onAction: () => navigate('/document/' + nid) })
    } },
    { separator: true },
    { id: 'del', label: 'Delete document', danger: true, onSelect: del },
  ].filter(item => (item.id !== 'home' || canLinkFromHome(doc) || pinnedHome) &&
    (!readOnly || ['pin', 'team-home', 'copy', 'dup'].includes(item.id))) : [{ id: 'ask', label: 'Ask Legan to draft', onSelect: askLegan }]

  const setView = v => {
    if (v === view) return
    flush()
    position.current = rememberPosition(docRoot.current)
    navigate(`/document/${isNew ? 'new' : id}${v === 'layout' ? '?view=layout' : ''}`, { replace: true })
  }
  const download = async () => {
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
        <IconButton icon="star" size="sm" label={doc?.starred ? 'Remove from favorites' : 'Add to favorites'} pressed={!!doc?.starred} disabled={!doc} onClick={() => patch('documents', id, { starred: !doc.starred })} />
        <IconButton ref={more.ref} icon="more" size="sm" label="More" pressed={more.open} onClick={more.toggle} />
        {more.open && <Menu anchor={more.anchor} onClose={more.close} items={moreItems} width={216} />}
      </span>
    } />
  )
  const actionsRight = (
    <>
      {doc && !readOnly && <Button kind="ghost" icon="building" className="ws-share-btn" onClick={() => openShareDialog(id)}>Share</Button>}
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
      {doc && !deck && !history && (
        <>
          {view === 'layout' && <div className="dl-slot" ref={controls} />}
          <SegmentedControl label="View" options={[{ id: 'reading', label: 'Reading' }, { id: 'layout', label: 'Layout' }]} value={view} onChange={setView} className="ws-doc-view" />
          {preferences?.export !== false && <IconButton ref={exporter.ref} icon="wsDownload" kind="secondary" label="Export" aria-expanded={exporter.open} onClick={exporter.toggle} />}
          {exporter.open && <Menu anchor={exporter.anchor} onClose={exporter.close} width={222} align="end" items={[
            { id: 'word', label: 'Download Word (.docx)', icon: 'docRow', onSelect: download },
            { id: 'pdf', label: 'Print or save PDF', icon: 'wsPrint', onSelect: () => { setView('layout'); setPrint(true) } },
          ]} />}
          {preferences?.history !== false && <IconButton icon="clock" kind="secondary" label="Version history" onClick={() => { flush(); commitRevision(id); navigate(`/document/${id}?v=history`) }} />}
        </>
      )}
      {(deck || template) && !readOnly ? <AskLeganButton doc={doc} /> : <AgentButton className="ws-agent" onOpen={askLegan} />}
    </>
  )

  if (history) {
    return <Panel title={titleNode} actions={actionsRight} toolbar={toolbar}>{deck ? <DeckHistory key={doc.versions[0]?.n} doc={doc} readOnly={readOnly} /> : <History key={doc.revision} doc={doc} readOnly={readOnly} />}</Panel>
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

  const chips = (
    <div className="ws-doc-chips">
      <ScopeChip readOnly={readOnly} icon="projects" label={project?.name || 'Add project'} items={projectItems} className={project ? '' : 'noval'} />
      {(team || !readOnly) && <ScopeChip readOnly={readOnly} icon={team?.id === 'fin' ? 'finance' : team?.icon || 'teamClient'} label={team?.name || 'Add team'} items={teamItems} className={team ? '' : 'noval'} />}
      {template && <span className="ws-chip ws-tchip" title={template.standard}><Icon name="libTemplate" />{template.name}</span>}
      {deck && issue && <a className="ws-chip" href={'#/issue/' + issue.id}><StatusIcon status={issue.status} />{issue.id}</a>}
    </div>
  )

  if (deck) {
    return (
      <Panel className="ws-doc-panel" title={titleNode} actions={actionsRight} toolbar={toolbar} bodyClassName="dk-doc-body">
        <DeckBody doc={doc} readOnly={readOnly} selected={slide} onSelect={setSlide} head={
          <div className="dk-head">
            <Textarea bare autoSize data-block="title" rows={1} className="ws-doc-title type-title" value={title} placeholder="Untitled deck" aria-label="Title" readOnly={readOnly}
              onChange={e => onTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
            {chips}
          </div>
        } />
        {presenting && <Presenter slides={doc.slides} start={Math.max(0, doc.slides.findIndex(s => s.id === slide))} onClose={() => setPresenting(false)} />}
      </Panel>
    )
  }

  if (view === 'layout' && doc) {
    return (
      <Panel className="ws-doc-panel" title={titleNode} actions={actionsRight} toolbar={toolbar} bodyClassName="ws-layout-body">
        <DocLayout doc={doc} controls={controls} root={docRoot} position={position} print={print} onPrinted={() => setPrint(false)} />
      </Panel>
    )
  }

  return (
    <Panel className="ws-doc-panel" title={titleNode} actions={actionsRight} toolbar={toolbar}>
      {doc && <DocRail title={doc.title} key={doc.id} blocks={doc.body || []} root={docRoot} />}
      <div className="ws-doc" ref={docRoot}>
        <div className="ws-doc-col">
          <div className="ws-doc-icon"><Icon name="docRow" size={20} /></div>
          <div className="ws-doc-titlerow">
          <Textarea bare autoSize data-block="title" rows={1} className="ws-doc-title type-title" value={title} placeholder="Untitled" aria-label="Title" readOnly={readOnly} autoFocus={isNew && !doc}
            onChange={e => onTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); first.current?.querySelector('[contenteditable]')?.focus() } }} />
            {!readOnly && <Button kind="ghost" size="sm" icon="plus" className="ws-addpage" onClick={addPage}>Add page</Button>}
          </div>
          <div className="ws-doc-meta type-caption">
            {!doc ? (
              <span>{initialTeam?.name || (scope.visibility === 'Workspace' ? workspace.name : 'Private draft')}</span>
            ) : doc.draft ? (
              <><Icon name="shield" /><span>Private draft</span><span>Saved {doc?.saved || nowTime()}</span></>
            ) : (
              <><Avatar id={owner} size={16} /><span>{ownerName}</span><span>Revision {doc.revision}</span><span>Edited {longDate(doc.updated)}</span></>
            )}
          </div>
          {!!children.length && (
            <div className="ws-doc-pages" aria-label="Pages">
              {children.map(d => <a key={d.id} className="ws-doc-page" href={'#/document/' + d.id}><Icon name="docRow" />{d.title}</a>)}
            </div>
          )}
          {chips}
          {template && <TemplateFields doc={doc} template={template} readOnly={readOnly} flagged={flagged} />}
          <div className="ws-doc-body" ref={first}>
            <Editor key={documentId + ':' + (doc?.restoredAt || 0)} initial={doc?.body || []} onChange={onBody} onAskLegan={askLegan} readOnly={readOnly} />
          </div>
          {issue && (
            <div className="ws-doc-linked">
              <div className="ws-doc-linked-h">Linked issue</div>
              <a className="ws-li" href={'#/issue/' + issue.id}>
                <Icon name="priorityNone" />
                <span className="wx-id">{issue.id}</span>
                <StatusIcon status={issue.status} />
                <span className="wx-t">{issue.title}</span>
                <span className="wx-l">{issue.labels?.[0] && <LabelChip id={issue.labels[0]} />}</span>
                <Avatar id={issue.assignee} size={18} />
                <span className="wx-d">{issue.due}</span>
              </a>
            </div>
          )}
        </div>
      </div>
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
