import { useState, type ComponentProps } from 'react'
import type { DocAccess, Person } from '../../../../../shared/index.ts'
import { Avatar, Button, Dialog, Icon, Input, Popover, WorkspaceAvatar, copyWithToast, openDialog, toast } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { availableTeam } from '../../../lib/teamState.ts'
import { available } from '../../../lib/available.ts'
import { accessOf } from '../../../lib/access/access.ts'
import { PickButton } from '../kit/pick.tsx'
import { docUrl, documentPlace, moveItems } from './DocumentActions.tsx'
import { added, shareDocument, withRole } from './documentAccess.ts'
import { documentRole } from './documentState.ts'
import './DocShare.css'

type MenuItem = NonNullable<ComponentProps<typeof PickButton>['items']>[number]

type Option = { person?: Person; email?: string }

type BodyProps = { id: string }

type PopoverProps = { id: string; anchor: ComponentProps<typeof Popover>['anchor']; onClose: () => void }

type DialogProps = { id: string; onClose: () => void }

const short = (role: string) => role === 'Can view' ? 'View' : role === 'Can edit' ? 'Edit' : role

function ShareBody({ id }: BodyProps) {
  const live = useStore(s => s.workspaceInvites !== undefined)
  const sharing = useStore(s => available('sharing', s))
  const doc = useStore(s => s.documents.find(d => d.id === id))
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const workspace = useStore(s => s.workspace)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  if (!doc) return null
  const role = documentRole(doc, me)
  const own = !live || role === 'Owner' || (!doc.owner && workspace.role === 'Owner')
  const project = projects.find(p => p.id === doc.project)
  const team = teams.find(t => t.id === (project ? project.team : doc.team))
  const placed = !doc.draft && doc.visibility && doc.visibility !== 'Only you' && doc.visibility !== 'Restricted' &&
    (!doc.project || project) && (team ? availableTeam(team) : project?.team === null && project.members?.includes(me))
  const editor = doc.access?.some(a => a.person === me && a.role === 'Can edit') || placed
  const shareable = sharing && (own || editor)
  const access: DocAccess[] = live && !doc.access && !own
    ? [{ person: doc.owner, role: 'Owner' }, { person: me, role: editor ? 'Can edit' : 'Can view' }]
    : accessOf(doc, me)
  const has = (p: Person) => (live && (p.id === me || p.id === doc.owner)) || access.some(a => a.person === p.id)
  const query = shareable ? q.trim().toLowerCase() : ''
  const matches = query ? people.filter(p => !has(p) && (p.name.toLowerCase().includes(query) || p.email?.toLowerCase().includes(query))) : []
  const asEmail = !live && /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/.test(query) && !people.some(p => p.email?.toLowerCase() === query) && !access.some(a => a.email?.toLowerCase() === query)
  const options: Option[] = [...matches.map(p => ({ person: p })), ...(asEmail ? [{ email: q.trim() }] : [])]
  const add = (o: Option | undefined) => {
    if (!o) return
    if (!shareDocument(id, list => added(list, o.person ? { person: o.person.id, role: 'Can edit' } : { email: o.email, role: 'Can view' }))) return
    toast(`Shared with ${o.person ? o.person.name : o.email}`)
    setQ('')
    setActive(0)
  }
  const roleItems = (a: DocAccess): MenuItem[] => [
    { id: 'edit', label: 'Can edit', checked: a.role === 'Can edit', onSelect: () => shareDocument(id, list => withRole(list, a, 'Can edit')) },
    { id: 'view', label: 'Can view', checked: a.role === 'Can view', onSelect: () => shareDocument(id, list => withRole(list, a, 'Can view')) },
    { separator: true },
    { id: 'rm', label: 'Remove access', onSelect: () => shareDocument(id, list => withRole(list, a, null)) },
  ]
  const general = documentRole(doc, '\u0000') || 'No access'
  const everyone = doc.visibility !== 'Workspace' && team && !doc.access ? team.name : workspace.name
  const setGeneral = (restricted: boolean) => shareDocument(id, list => list, { visibility: restricted ? 'Restricted' : 'Workspace' })
  const place = documentPlace(doc, { projects, teams, workspace })
  return (
    <>
      {shareable && <div className="ws-sp-add">
        <Input bare className="ws-sp-input" autoFocus placeholder="Add people…" value={q} aria-label="Add people"
          role="combobox" aria-expanded={!!query} aria-controls={query ? 'ws-sp-options' : undefined}
          onChange={e => { setQ(e.target.value); setActive(0) }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(options.length - 1, a + 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)) }
            else if (e.key === 'Enter') { e.preventDefault(); add(options[active]) }
            else if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ('') }
          }} />
      </div>}
      {query ? (
        <div className="ws-sp-options" id="ws-sp-options" role="listbox" aria-label="Share with">
          {options.map((o, i) => (
            <div key={o.person?.id || o.email} role="option" aria-selected={i === active} className={'ws-sp-row ws-sp-opt' + (i === active ? ' active' : '')}
              onMouseEnter={() => setActive(i)} onMouseDown={e => { e.preventDefault(); add(o) }}>
              <Avatar person={o.person || { name: o.email, initials: '@' }} size={16} />
              <span className="wx-n">{o.person ? o.person.name : `Invite ${o.email}`}</span>
              {o.person && <small>{o.person.email}</small>}
            </div>
          ))}
          {!options.length && <div className="ws-sp-none">No one found.{!live && ' Type an email to invite.'}</div>}
        </div>
      ) : (
        <>
          <div className="ws-sp-h">People with access</div>
          {access.map(a => {
            const person = people.find(p => p.id === a.person)
            const name = person?.name || a.email || 'Former member'
            return (
              <div className="ws-sp-row" key={a.person || a.email}>
                <Avatar person={person || { name, initials: a.email?.[0]!.toUpperCase() || '?' }} size={16} />
                <span className="wx-n">{name}</span>
                {a.role === 'Owner' || !own ? <span className="ws-sp-role wx-static">{short(a.role)}</span>
                  : <PickButton className="ws-sp-role" items={roleItems(a)} width={176} align="end" label={`Access for ${name}`}>{short(a.role)}<Icon name="chevronDown" /></PickButton>}
              </div>
            )
          })}
          {sharing && own && <div className="ws-sp-h">General access</div>}
          {sharing && own && <div className="ws-sp-row">
            <WorkspaceAvatar size={16} label={workspace.initials} color={workspace.color} />
            <span className="wx-n">Anyone in {everyone}</span>
            <PickButton className="ws-sp-role" width={176} align="end" label={`Access for anyone in ${everyone}`} items={[
              { id: 'view', label: 'Can view', checked: general === 'Can view', onSelect: () => setGeneral(false) },
              { id: 'none', label: 'No access', checked: general === 'No access', onSelect: () => setGeneral(true) },
            ]}>{short(general)}<Icon name="chevronDown" /></PickButton>
          </div>}
        </>
      )}
      <div className="ws-sp-foot">
        {own && !doc.sample && <PickButton className="ws-sp-move" items={moveItems(doc)} search placeholder="Move to…" width={264} label={`Move document, currently in ${place.label}`}>
          {place.kind === 'workspace' ? <WorkspaceAvatar size={16} label={workspace.initials} color={workspace.color} /> : <Icon name={place.icon} size={16} className={place.kind === 'project' ? 'ws-pjicon' : ''} />}
          <span>{place.label}</span><Icon name="chevronDown" />
        </PickButton>}
        <Button kind="ghost" icon="link" className="ws-sp-copy" onClick={() => copyWithToast(docUrl(id), 'Link copied')}>Copy link</Button>
      </div>
    </>
  )
}

export function SharePopover({ id, anchor, onClose }: PopoverProps) {
  return (
    <Popover anchor={anchor} onClose={onClose} align="end" width={402} className="ws-sharepop" label="Share">
      <ShareBody id={id} />
    </Popover>
  )
}

function ShareDialog({ id, onClose }: DialogProps) {
  const title = useStore(s => s.documents.find(d => d.id === id)?.title)
  if (title == null) return null
  const label = `Share ${title || 'Untitled'}`
  return (
    <Dialog className="ws-sharedlg" width={562} top={117} onClose={onClose} label={label}>
      <div className="ws-sd-head">{label}</div>
      <ShareBody id={id} />
    </Dialog>
  )
}

export const openShareDialog = (id: string) => openDialog(close => <ShareDialog id={id} onClose={close} />)
