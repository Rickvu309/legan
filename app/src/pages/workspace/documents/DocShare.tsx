import { useId, useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import type { DocAccess, Person } from '../../../../../shared/index.ts'
import { Avatar, Button, Dialog, Icon, Input, Popover, Stack, Text, WorkspaceAvatar, copyWithToast, findsIn, openDialog, toast } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { available } from '../../../lib/available.ts'
import { accessOf } from '../../../lib/access/access.ts'
import { PickButton } from '../kit/pick.tsx'
import { docUrl, documentPlace, moveItems } from './DocumentActions.tsx'
import { downloadFormats } from './documentMenu.ts'
import { isDeck } from './deckModel.ts'
import { added, shareDocument, withRole } from './documentAccess.ts'
import { accessFrom, documentPermissions, documentRole, documentTeam } from './documentState.ts'
import './DocShare.css'

type MenuItem = NonNullable<ComponentProps<typeof PickButton>['items']>[number]

type Option = { person?: Person; email?: string }

type BodyProps = { id: string }

type PopoverProps = { id: string; anchor: ComponentProps<typeof Popover>['anchor']; onClose: () => void }

type DialogProps = { id: string; onClose: () => void }

const short = (role: string) => role === 'Can view' ? 'View' : role === 'Can edit' ? 'Edit' : role

function ShareBody({ id }: BodyProps) {
  const doc = useStore(s => s.documents.find(d => d.id === id))
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const workspace = useStore(s => s.workspace)
  const sharing = useStore(s => available('sharing', s))
  const guests = useStore(s => available('guests', s))
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const [q, setQ] = useState('')
  const [chosen, setChosen] = useState<string | null>(null)
  const listId = useId()
  const highlighted = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => { highlighted.current?.scrollIntoView({ block: 'nearest' }) }, [chosen, q])
  if (!doc) return null
  const { manage, shareable: canShare } = documentPermissions(doc)
  const shareable = sharing && canShare
  const access = accessOf(!doc.owner && manage ? { ...doc, owner: me } : doc, me)
  const has = (p: Person) => p.id === me || p.id === doc.owner || access.some(a => a.person === p.id)
  const query = q.trim().toLowerCase()
  const finds = findsIn(query)
  const matches = people.filter(p => !has(p) && (finds(p.name) || finds(p.email ?? '')))
  const asEmail = guests && /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/.test(query) && !people.some(p => p.email?.toLowerCase() === query) && !access.some(a => a.email?.toLowerCase() === query)
  const options: Option[] = [...matches.map(p => ({ person: p })), ...(asEmail ? [{ email: q.trim() }] : [])]
  const keys = options.map(o => (o.person?.id || o.email)!)
  const active = chosen === null ? 0 : keys.indexOf(chosen)
  const add = (o: Option | undefined) => {
    if (!o) return
    if (!shareDocument(id, list => added(list, o.person ? { person: o.person.id, role: 'Can edit' } : { email: o.email, role: 'Can view' }))) return
    toast(`Shared with ${o.person ? o.person.name : o.email}`)
    setQ('')
    setChosen(null)
  }
  const roleItems = (a: DocAccess): MenuItem[] => [
    { id: 'edit', label: 'Can edit', checked: a.role === 'Can edit', onSelect: () => shareDocument(id, list => withRole(list, a, 'Can edit')) },
    { id: 'view', label: 'Can view', checked: a.role === 'Can view', onSelect: () => shareDocument(id, list => withRole(list, a, 'Can view')) },
    { separator: true },
    { id: 'rm', label: 'Remove access', onSelect: () => { shareDocument(id, list => withRole(list, a, null)); field.current?.focus() } },
  ]
  const general = documentRole(doc, { me: '\u0000', alone: false }) || 'No access'
  const team = teams.find(t => t.id === documentTeam(doc, projects))
  const everyone = doc.visibility !== 'Workspace' && team && (general === 'Can edit' || !doc.access) ? team.name : workspace.name
  const setGeneral = (restricted: boolean) => shareDocument(id, list => list, { visibility: restricted ? 'Restricted' : 'Workspace' })
  const place = documentPlace(doc, { projects, teams, workspace })
  const from = accessFrom(doc, { me, alone: false })
  const self = people.find(p => p.id === me)
  const solo = people.length === 1 && people[0]!.id === me
  const formats = solo ? downloadFormats(doc) : ''
  return (
    <>
      {shareable && <div className="ws-sp-add">
        <Input bare ref={field} className="ws-sp-input" autoFocus placeholder="Add people…" value={q} aria-label="Add people"
          role="combobox" aria-autocomplete="list" aria-expanded={!!options.length} aria-controls={options.length ? listId : undefined}
          aria-activedescendant={options[active] && `${listId}-${active}`}
          onChange={e => { setQ(e.target.value); setChosen(null) }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setChosen(keys[Math.min(options.length - 1, active + 1)] ?? null) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setChosen(keys[active < 0 ? options.length - 1 : Math.max(0, active - 1)] ?? null) }
            else if (e.key === 'Enter') { e.preventDefault(); add(options[active]) }
            else if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ('') }
          }} />
      </div>}
      <div role="status">{query && !options.length && <div className="ws-sp-none">{guests ? 'No one found. Type an email to invite.' : 'No matching workspace members.'}</div>}</div>
      {shareable && query ? !!options.length && (
        <div className="ws-sp-options" id={listId} role="listbox" aria-label="Share with">
          {options.map((o, i) => (
            <div key={o.person?.id || o.email} id={`${listId}-${i}`} ref={i === active ? highlighted : undefined} role="option" aria-selected={i === active} className={'ws-sp-row ws-sp-opt' + (i === active ? ' active' : '')}
              onMouseMove={e => { if ((chosen === null || i !== active) && (e.movementX || e.movementY)) setChosen(keys[i]!) }} onMouseDown={e => { e.preventDefault(); add(o) }}>
              <Avatar person={o.person || { name: o.email, initials: '@' }} size={16} />
              <Stack as="span" gap={0}>
                <Text weight="normal">{o.person ? o.person.name : `Invite ${o.email}`}</Text>
                {o.person?.email && <Text variant="caption" tone="muted">{o.person.email}</Text>}
              </Stack>
            </div>
          ))}
        </div>
      ) : (
        <div className="ws-sp-people">
          <div className="ws-sp-h">People with access</div>
          {access.map(a => {
            const person = people.find(p => p.id === a.person)
            const name = person?.name || a.email || 'Former member'
            return (
              <div className="ws-sp-row" key={a.person || a.email}>
                <Avatar person={person || { name, initials: a.email?.[0]!.toUpperCase() || '?' }} size={16} />
                <span className="wx-n">{name}</span>
                {a.role === 'Owner' || !manage ? <span className="ws-sp-role wx-static">{short(a.role)}</span>
                  : <PickButton className="ws-sp-role" items={roleItems(a)} width={176} align="end" label={`Access for ${name}`}>{short(a.role)}<Icon name="chevronDown" /></PickButton>}
              </div>
            )
          })}
          {from && self && <div className="ws-sp-row ws-sp-from">
            <Avatar person={self} size={16} />
            <Stack as="span" gap={0.5} fullWidth>
              <Text weight="normal">{self.name}</Text>
              <Text variant="caption" tone="muted">{from}</Text>
            </Stack>
            <span className="ws-sp-role wx-static">{documentRole(doc, { me, alone: false })}</span>
          </div>}
          {shareable && manage && <div className="ws-sp-h">General access</div>}
          {shareable && manage && <div className="ws-sp-row">
            <WorkspaceAvatar size={16} label={workspace.initials} color={workspace.color} />
            <span className="wx-n">Anyone in {everyone}</span>
            <PickButton className="ws-sp-role" width={176} align="end" label={`Access for anyone in ${everyone}`} items={[
              { id: 'view', label: 'Can view', checked: general === 'Can view', onSelect: () => setGeneral(false) },
              { id: 'none', label: 'No access', checked: general === 'No access', onSelect: () => setGeneral(true) },
            ]}>{short(general)}<Icon name="chevronDown" /></PickButton>
          </div>}
        </div>
      )}
      {solo && !query && <p className="ws-sp-solo">Only you can open the link.{formats && ` To send this ${isDeck(doc) ? 'deck' : 'document'}, download it as ${formats}.`}</p>}
      <div className="ws-sp-foot">
        {manage && !doc.sample && <PickButton className="ws-sp-move" items={moveItems(doc)} search placeholder="Move to…" width={264} label={`Move document, currently in ${place.label}`}>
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
