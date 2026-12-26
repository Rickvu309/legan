import { useState, type ComponentProps } from 'react'
import type { Block, Doc, DocAccess, DocReminder, Team } from '../../../../../shared/index.ts'
import { Avatar, Button, Dialog, Field, Input, Menu, copyWithToast, openDialog, registerIcons, toast, useHotkey } from '../../../design-system/index.ts'
import { cutTitle, titleTooLong } from '../../../lib/titles/titles.ts'
import { pageLink } from '../../../lib/pageLink.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, insert, patch, uid, useStore } from '../../../lib/store.ts'
import type { AppState } from '../../../lib/store.ts'
import { availableTeam } from '../../../lib/teamState.ts'
import { slug } from '../kit/lists.ts'
import { firstRevision, timeNow, todayShort } from './documentDates.ts'
import { deleteDocument } from './Doc.tsx'
import { canShowHistory } from './DocumentSurface.tsx'
import { openShareDialog } from './DocShare.tsx'
import { duplicateDeck, isDeck, issuesBehind } from './deckModel.ts'
import { toggleDocumentPin, toggleHomePin, toggleTeamPin } from './DocumentPins.tsx'
import { canEditDocument, canLinkFromHome, documentLocationChange, documentTeam } from './documentState.ts'
import { available } from '../../../lib/available.ts'
import { actions } from '../../../shell/actions.ts'
import { workOf } from './documentMadeBy.ts'

type MenuProps = ComponentProps<typeof Menu>

type MenuItem = Extract<NonNullable<MenuProps['items']>, unknown[]>[number]

type Place =
  | { kind: 'project' | 'team' | 'private'; label: string; icon: string; to: string }
  | { kind: 'workspace'; label: string; icon?: undefined; to: string }

type Places = Pick<AppState, 'projects' | 'teams' | 'workspace'>

type Movable = Pick<Doc, 'project' | 'team' | 'visibility' | 'draft' | 'access'> & { id: string | null }

type Mover = (changes: Partial<Doc>) => void

type Skip = 'team' | 'documents'

type PageActions = {
  address?: string | undefined
  comparing?: string | null | undefined
  flush?: (() => void) | undefined
  place?: Mover | undefined
  addPage?: (() => void) | undefined
  rename?: (() => void) | undefined
  useKept?: (() => void) | undefined
  share?: (() => void) | undefined
  history?: (() => void) | undefined
  delete?: (() => void) | undefined
  download?: MenuItem[] | undefined
}

type ActionTeam = Pick<Team, 'id'>

type Target = { doc?: Doc | undefined; anchor?: MenuProps['anchor'] }

type Picker = { anchor: MenuProps['anchor']; item: MenuItem }

type RenameProps = { doc: Pick<Doc, 'id' | 'title'>; close: () => void }

registerIcons({
  docMove: '<svg viewBox="0 0 14 14"><path d="M7 1.8v10.4M1.8 7h10.4M5.4 3.4 7 1.8l1.6 1.6M5.4 10.6 7 12.2l1.6-1.6M3.4 5.4 1.8 7l1.6 1.6M10.6 5.4 12.2 7l-1.6 1.6" stroke="currentColor" stroke-width="1.31" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
  docAddPage: '<svg viewBox="0 0 14 14"><path d="M7.6 12.4H4.1c-.9 0-1.6-.7-1.6-1.6V3.2c0-.9.7-1.6 1.6-1.6h3.3l3.1 3.1v2.6M7.3 1.8v2.4c0 .5.4.9.9.9h2.3M10.2 9.2v3.6M8.4 11h3.6" stroke="currentColor" stroke-width="1.31" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
  docHistory: '<svg viewBox="0 0 14 14"><path d="M6.2 12.4H4.1c-.9 0-1.6-.7-1.6-1.6V3.2c0-.9.7-1.6 1.6-1.6h3.3l3.1 3.1v1.1M7.3 1.8v2.4c0 .5.4.9.9.9h2.3" stroke="currentColor" stroke-width="1.31" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="10" cy="10" r="2.6" stroke="currentColor" stroke-width="1.2" fill="none"/><path d="M10 8.9V10l.7.5" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
  docOwner: '<svg viewBox="0 0 14 14"><circle cx="6" cy="4.6" r="2.3" stroke="currentColor" stroke-width="1.31" fill="none"/><path d="M1.9 11.8c.5-2 2.1-3.3 4.1-3.3.6 0 1.1.1 1.6.3" stroke="currentColor" stroke-width="1.31" stroke-linecap="round" fill="none"/><path d="m10.6 8 .6 1.3 1.4.2-1 1 .2 1.4-1.2-.7-1.3.7.3-1.4-1-1 1.4-.2z" fill="currentColor"/></svg>',
  docShare: '<svg viewBox="0 0 14 14"><circle cx="5.4" cy="4.6" r="2.3" stroke="currentColor" stroke-width="1.31" fill="none"/><path d="M1.4 11.8c.5-2 2.1-3.3 4-3.3s3.5 1.3 4 3.3M10.9 4.2v3.6M9.1 6h3.6" stroke="currentColor" stroke-width="1.31" stroke-linecap="round" fill="none"/></svg>',
  docDownload: '<svg viewBox="0 0 14 14"><path d="M7 1.8v7.4M4.2 6.4 7 9.2l2.8-2.8M2.2 9.6v1.6c0 .6.5 1.1 1.1 1.1h7.4c.6 0 1.1-.5 1.1-1.1V9.6" stroke="currentColor" stroke-width="1.31" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
  docPrint: '<svg viewBox="0 0 14 14"><path d="M3.8 4.6V1.8h6.4v2.8M3.8 9.8H2.4c-.5 0-.9-.4-.9-.9V5.5c0-.5.4-.9.9-.9h9.2c.5 0 .9.4.9.9v3.4c0 .5-.4.9-.9.9h-1.4M3.8 8h6.4v4.2H3.8z" stroke="currentColor" stroke-width="1.31" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
  docClipboard: '<svg viewBox="0 0 14 14"><path d="M5 2.2H4c-.9 0-1.5.7-1.5 1.5v7.2c0 .9.7 1.5 1.5 1.5h6c.9 0 1.5-.7 1.5-1.5V3.7c0-.9-.7-1.5-1.5-1.5H9" stroke="currentColor" stroke-width="1.31" stroke-linecap="round" fill="none"/><rect x="5" y="1.3" width="4" height="2" rx=".8" stroke="currentColor" stroke-width="1.2" fill="none"/></svg>',
})

export const docUrl = (id: string) => pageLink('/document/' + id)
export const cloneBlocks = (bl: Block[]): Block[] => bl.map((b): Block => ({ ...b, id: uid('b'), ...('rows' in b && b.rows ? { rows: b.rows.map(r => [...r]) } : {}) }))
export const touch = (): Pick<Doc, 'updated' | 'group' | 'touched' | 'saved' | 'editor'> => ({ updated: todayShort(), group: 'week', touched: Date.now(), saved: timeNow(), editor: getState().session.me })
export const documentIds = () => {
  const { documents, deletedDocuments } = getState()
  return [...documents.map(d => d.id), ...deletedDocuments.map(entry => entry.doc.id)]
}

export function addDocumentPage(parentId: string, open: (to: string) => void = navigate) {
  const { documents, session: { me } } = getState()
  const src = documents.find(d => d.id === parentId)
  const nid = slug('untitled', documentIds())
  const body: Block[] = [{ id: uid('b'), type: 'p', text: '' }]
  insert('documents', { id: nid, title: 'Untitled', owner: me, pinned: false, visibility: src?.visibility || 'Restricted', parent: parentId, team: src?.team, project: src?.project, draft: true, body, ...firstRevision(me, cloneBlocks(body), timeNow()), ...touch() }, true)
  open('/document/' + nid)
}

export function duplicateDocument(id: string): ReturnType<typeof toast> | void {
  const { documents, session: { me } } = getState()
  const doc = documents.find(d => d.id === id)
  if (!doc) return
  const title = cutTitle(doc.title, ' copy')
  const nid = slug(title, documentIds())
  if (isDeck(doc)) {
    duplicateDeck(doc, { id: nid, title, place: { visibility: 'Restricted', draft: true, team: undefined, project: undefined, access: undefined, ...touch() } })
    return toast('Deck duplicated', { action: 'Open', onAction: () => navigate('/document/' + nid) })
  }
  insert('documents', { id: nid, title, pinned: false, owner: me, visibility: 'Restricted', draft: true, ...(doc.outside && { outside: true }), ...issuesBehind(doc), body: cloneBlocks(doc.body || []), ...firstRevision(me, cloneBlocks(doc.body || []), timeNow()), ...touch() }, true)
  toast('Document duplicated', { action: 'Open', onAction: () => navigate('/document/' + nid) })
}

export function setDocumentOwner(doc: Pick<Doc, 'id' | 'owner' | 'access'>, person: string) {
  if (doc.owner === person) return
  const access = (doc.access || [{ person: doc.owner, role: 'Owner' }])
    .filter(entry => entry.person !== person)
    .map((entry): DocAccess => entry.role === 'Owner' ? { ...entry, role: 'Can edit' } : entry)
  patch('documents', doc.id, { owner: person, access: [{ person, role: 'Owner' }, ...access] })
  toast('Owner changed to ' + (getState().people.find(p => p.id === person)?.name || 'someone else'))
}

export function documentPlace(doc: Pick<Doc, 'project' | 'team' | 'visibility' | 'draft'>, { projects, teams, workspace }: Places): Place {
  const project = projects.find(p => p.id === doc.project)
  if (project) return { kind: 'project', label: project.name, icon: 'project', to: '/project/' + project.id }
  const team = teams.find(t => t.id === documentTeam(doc, projects))
  if (team) return { kind: 'team', label: team.name, icon: team.id === 'fin' ? 'finance' : team.icon || 'teamClient', to: '/team/' + team.id }
  if (doc.visibility === 'Workspace' && !doc.draft) return { kind: 'workspace', label: workspace.name, to: '/workspace' }
  return { kind: 'private', label: 'Private documents', icon: 'shield', to: '/documents?tab=mine' }
}

export function moveItems(doc: Movable, place: Mover = changes => patch('documents', doc.id as string, current => documentLocationChange(current, changes, getState().projects))) {
  const { projects, teams, workspace } = getState()
  const where = documentPlace(doc, { projects, teams, workspace }).kind
  const team = documentTeam(doc, projects)
  return [
    { id: 'private', label: 'Private documents', icon: 'shield', checked: where === 'private', searchText: 'Private documents only visible to you',
      onSelect: () => place({ team: undefined, project: undefined, visibility: 'Restricted', draft: !doc.access }) },
    { id: 'workspace', label: workspace.name, icon: 'building', checked: where === 'workspace',
      onSelect: () => place({ team: undefined, project: undefined, visibility: 'Workspace', draft: false }) },
    { header: 'Teams' },
    ...teams.filter(availableTeam).map(t => ({ id: 't-' + t.id, label: t.name, icon: t.id === 'fin' ? 'finance' : t.icon || 'teamClient', checked: where === 'team' && team === t.id,
      onSelect: () => place({ team: t.id, project: undefined, draft: false, visibility: t.name }) })),
    { header: 'Projects' },
    ...projects.map(p => ({ id: 'p-' + p.id, label: p.name, icon: 'project', checked: doc.project === p.id,
      onSelect: () => place({ project: p.id, team: p.team, draft: false, visibility: teams.find(t => t.id === p.team)?.name || 'Restricted' }) })),
  ]
}

function ownerItems(doc: Pick<Doc, 'id' | 'owner' | 'access'>): MenuItem[] {
  const { people } = getState()
  return [
    { header: 'Owner' },
    ...people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: doc.owner === p.id, onSelect: () => setDocumentOwner(doc, p.id) })),
  ]
}

const markdownLine = (b: Block) => {
  if (b.type === 'h') return '## ' + b.text
  if (b.type === 'li') return '- ' + b.text
  if (b.type === 'ol') return '1. ' + b.text
  if (b.type === 'check') return `- [${b.done ? 'x' : ' '}] ` + b.text
  if (b.type === 'table') return b.rows.map(r => '| ' + r.join(' | ') + ' |').join('\n')
  if (b.type === 'issue' || b.type === 'doc') return docUrl(b.ref)
  return b.text || ''
}
export const documentMarkdown = (doc: Pick<Doc, 'title' | 'body'>) => ['# ' + doc.title, ...(doc.body || []).map(markdownLine)].join('\n\n')

function copyItems(doc: Pick<Doc, 'id' | 'title' | 'body' | 'kind'>, address?: string): MenuItem[] {
  return [
    { id: 'link', label: 'Link', icon: 'link', onSelect: () => copyWithToast(address ? pageLink(address) : docUrl(doc.id), 'Link copied') },
    { id: 'title', label: 'Title', icon: 'docRow', onSelect: () => copyWithToast(doc.title, 'Title copied') },
    ...(isDeck(doc) ? [] : [{ id: 'md', label: 'As Markdown', icon: 'docClipboard', onSelect: () => copyWithToast(documentMarkdown(doc), 'Copied as Markdown') }]),
  ]
}

function addToItems(doc: Doc, { skip }: { skip?: Skip | undefined } = {}): MenuItem[] {
  const { pins, projects, teams, session } = getState()
  const team = teams.find(t => t.id === documentTeam(doc, projects))
  const linkable = canLinkFromHome(doc)
  const home = (linkable && canEditDocument(doc, session.me)) || pins.includes(doc.id)
  const teamHome = team && linkable && skip !== 'team'
  return [
    ...(skip === 'documents' ? [] : [{ header: 'Your Documents page' }, { id: 'pinned', label: 'Pinned', icon: 'pin', checked: !!doc.pinned, onSelect: () => toggleDocumentPin(doc.id) }]),
    ...(home || teamHome ? [{ header: 'Homes' }] : []),
    ...(home ? [{ id: 'home', label: 'Workspace home', icon: 'home', checked: pins.includes(doc.id), onSelect: () => toggleHomePin(doc.id) }] : []),
    ...(teamHome ? [{ id: 'team-home', label: team.name, icon: team.id === 'fin' ? 'finance' : team.icon || 'teamClient', checked: doc.pinnedToTeam === team.id, onSelect: () => toggleTeamPin(doc.id, team.id) }] : []),
  ]
}

function reminderItems(doc: Pick<Doc, 'id' | 'reminder'>): MenuItem[] {
  const set = (reminder: DocReminder | null) => {
    patch('documents', doc.id, { reminder })
    toast(reminder ? 'Reminder set for ' + reminder.toLowerCase() : 'Reminder removed')
  }
  return [
    ...(['Later today', 'Tomorrow', 'Next week'] satisfies DocReminder[]).map(label => ({
      id: label, label, checked: label === doc.reminder, onSelect: () => set(label),
    })),
    ...(doc.reminder ? [{ separator: true }, { id: 'remove', label: 'Remove reminder', onSelect: () => set(null) }] : []),
  ]
}

function RenameDialog({ doc, close }: RenameProps) {
  const [title, setTitle] = useState(doc.title)
  const problem = titleTooLong(title, doc.title)
  const save = () => {
    if (!title.trim() || problem) return
    patch('documents', doc.id, { title: title.trim(), updated: todayShort(), touched: Date.now() })
    toast('Document renamed')
    close()
  }
  return (
    <Dialog title="Rename document" onClose={close} width={440} footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={!title.trim() || !!problem} onClick={save}>Save</Button></>}>
      <div className="dialog-body"><Field {...(problem && { error: problem })}><Input autoFocus value={title} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} aria-label="Document title" /></Field></div>
    </Dialog>
  )
}

export function documentActions(doc: Doc, { team, page }: { team?: ActionTeam | undefined; page?: PageActions | undefined } = {}): MenuItem[] {
  const state = getState()
  const editable = canEditDocument(doc, state.session.me)
  const features = state.settings.features?.documents
  const deck = isDeck(doc)
  const pinItem = team
    ? { id: 'pin', label: doc.pinnedToTeam === team.id ? 'Unpin' : 'Pin', icon: 'pin', onSelect: () => toggleTeamPin(doc.id, team.id) }
    : { id: 'pin', label: doc.pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: () => toggleDocumentPin(doc.id) }
  const canPin = !team || (canLinkFromHome(doc) && documentTeam(doc, state.projects) === team.id)
  const addTo = addToItems(doc, { skip: page ? undefined : team ? 'team' : 'documents' })
  const history = canShowHistory(doc, features)
  const listed: (MenuItem | false | null | undefined)[] = [
    ...(editable && page?.comparing === 'use' ? [{ id: 'use', label: 'Use Legan’s version', icon: 'docHistory', onSelect: () => page.useKept?.() }, { separator: true }] : []),
    ...(page || !canPin ? [] : [pinItem, { separator: true }]),
    editable && !doc.sample && { id: 'move', label: 'Move to', icon: 'docMove', shortcut: '⇧ P', submenu: moveItems(doc, page?.place), submenuWidth: 264, submenuSearch: true },
    page && !deck && !page.comparing && actions.canMakeDeckFrom?.(doc, state) && { id: 'deck', label: 'Make a deck from this', icon: 'deck', onSelect: () => { page.flush?.(); const now = getState(); actions.makeDeckFrom?.(doc, workOf(doc, now.agentSessions, now.issues)) } },
    editable && !deck && !page?.comparing && { id: 'page', label: 'Add document page', icon: 'docAddPage', onSelect: () => (page?.addPage ? page.addPage() : addDocumentPage(doc.id)) },
    { separator: true },
    editable && !page?.comparing && { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: () => (page?.rename ? page.rename() : openDialog(close => <RenameDialog doc={doc} close={close} />)) },
    { id: 'dup', label: 'Duplicate', icon: 'copy', onSelect: () => { page?.flush?.(); duplicateDocument(doc.id) } },
    editable && { id: 'share', label: 'Share…', icon: 'docShare', onSelect: () => (page?.share ? page.share() : openShareDialog(doc.id)) },
    editable && { id: 'owner', label: 'Owner', icon: 'docOwner', shortcut: '⌥ O', submenu: ownerItems(doc), submenuWidth: 220, submenuSearch: true },
    { id: 'copy', label: 'Copy', icon: 'docClipboard', submenu: copyItems(doc, page?.address), submenuWidth: 200 },
    { separator: true },
    addTo.some(item => !item.header) && { id: 'add', label: 'Add to', icon: 'plus', submenu: addTo, submenuWidth: 220 },
    { id: 'fav', label: doc.starred ? 'Unfavorite' : 'Favorite', icon: 'star', shortcut: '⌥ F', onSelect: () => { patch('documents', doc.id, { starred: !doc.starred }); toast(doc.starred ? 'Removed from favorites' : 'Added to favorites') } },
    (!page || !!page.address) && available('members') && { id: 'sub', label: doc.unsubscribed ? 'Subscribe' : 'Unsubscribe', icon: 'bell', shortcut: '⇧ S', onSelect: () => { patch('documents', doc.id, { unsubscribed: !doc.unsubscribed }); toast(doc.unsubscribed ? 'Subscribed' : 'Unsubscribed') } },
    ...(available('reminders') ? [{ id: 'remind', label: 'Remind me', icon: 'clock', shortcut: '⇧ H', submenu: reminderItems(doc), submenuWidth: 184 }] : []),
    { separator: true },
    history && { id: 'history', label: 'Version history', icon: 'docHistory', onSelect: () => (page?.history ? page.history() : navigate(`/document/${doc.id}?v=history`)) },
    page?.download && features?.export !== false && { id: 'download', label: 'Download', icon: 'docDownload', submenu: page.download, submenuWidth: 232 },
    { separator: true },
    editable && { id: 'del', label: 'Delete', icon: 'trash', onSelect: () => (page?.delete ? page.delete() : deleteDocument(doc.id)) },
  ]
  const items = listed.filter(item => !!item)
  return items.filter((item, i) => !item.separator || (i > 0 && i < items.length - 1 && !items[i - 1]!.separator))
    .filter((item, i, list) => !item.separator || (i < list.length - 1))
}

export function useDocumentActions(target: () => Target, team?: ActionTeam | undefined, page?: PageActions | undefined) {
  useStore(s => s.pins)
  const [picker, setPicker] = useState<Picker | null>(null)
  const itemsFor = (doc: Doc) => documentActions(doc, { team, page })
  const run = (id: string) => {
    const { doc, anchor } = target()
    if (!doc) return
    const item = itemsFor(doc).find(action => action.id === id)
    if (item?.submenu) setPicker({ anchor, item })
    else item?.onSelect?.()
  }
  useHotkey('shift+r', () => run('rename'))
  useHotkey('alt+f', () => run('fav'))
  useHotkey('shift+s', () => run('sub'))
  useHotkey('shift+h', () => run('remind'))
  useHotkey('shift+p', () => run('move'))
  useHotkey('alt+o', () => run('owner'))
  return {
    itemsFor,
    reminder: picker && <Menu anchor={picker.anchor} onClose={() => setPicker(null)} label={picker.item.label}
      width={picker.item.submenuWidth || 184} search={picker.item.submenuSearch} items={picker.item.submenu} />,
  }
}

