import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Avatar, Badge, Button, Callout, copyWithToast, Crumbs, Dialog, EmptyState, Field, GroupHead, Icon, IconButton, Inline, Input, Select, SettingsCard, SettingsRow, Stack, Panel, Text, Textarea, Toggle, toast } from '../../design-system/index.ts'
import { api, ApiError } from '../../lib/remote/index.ts'
import { officeOpen } from '../../lib/available.ts'
import { shownHost } from '../../lib/mode.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { getState, useStore } from '../../lib/store.ts'
import { canInvite, roleWords } from './membership.ts'
import { addresses, canListInvitations, sendInvitations } from './invitationAnswers.ts'
import { invitationName, needsName, ownerAlone, saysWhatTheySee } from './firstInvite.ts'

type Pending = Awaited<ReturnType<ReturnType<typeof api>['members']['pending']>>
type Results = Awaited<ReturnType<typeof sendInvitations>>['results']
export const endDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const invited = (result: Results[number]) => result.status === 'sent'
const resultIcon = (result: Results[number]) => invited(result) ? 'checkCircle' : result.status === 'wait' ? 'clock' : result.status === 'member' ? 'info' : 'alert'
const listeners = new Set<() => void>()
const refresh = () => listeners.forEach(load => load())

export function InvitePeople({ close, warning }: { close: () => void; warning: ReactNode }) {
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const allowed = useStore(canInvite)
  const workspace = useStore(s => s.workspace)
  const email = useStore(s => s.session.email)
  const owner = people.find(person => person.id === me)
  const checkName = allowed && ownerAlone(workspace, { people, me })
  const [pending, setPending] = useState<number | null>(null)
  const [name, setName] = useState<string>()
  const nameField = useRef<HTMLInputElement>(null)
  const [nameRequest, setNameRequest] = useState<{ error: string } | null>(null)
  const nameError = nameRequest?.error
  useLayoutEffect(() => {
    if (nameRequest?.error) nameField.current?.focus()
  }, [nameRequest])
  const chosen = invitationName(owner?.name ?? '', email)
  const proposed = name ?? chosen
  useEffect(() => {
    if (!checkName) return
    let current = true
    void api().members.pending().then(items => { if (current) setPending(items.length) }, () => { if (current) setPending(-1) })
    return () => { current = false }
  }, [checkName])
  const [text, setText] = useState('')
  const [role, setRole] = useState<'Member' | 'Admin'>('Member')
  const office = useStore(officeOpen)
  const [factory, setFactory] = useState(!office)
  const small = office ? undefined : 'xs' as const
  const hasFactory = useStore(s => s.workspaceFactoryMembers === true)
  const offersFactory = hasFactory && role === 'Member'
  const [results, setResults] = useState<Results>([])
  const [busy, setBusy] = useState(false)
  const batch = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => batch.current?.abort(), [allowed])
  const dismiss = () => {
    batch.current?.abort()
    close()
  }
  const list = addresses(text)
  const sent = results.some(invited)
  const done = sent && !list.length && results.every(invited)
  const askName = !!nameRequest || (!sent && !chosen && needsName(checkName, pending))
  const disabled = !list.length || busy || !allowed || (checkName && pending === null) || (askName && !proposed.trim())
  const send = async () => {
    if (disabled || batch.current) return
    const controller = new AbortController()
    batch.current = controller
    setBusy(true)
    const next = await sendInvitations(list, role, api().members.invite, askName || (checkName && !sent) ? proposed.trim() || undefined : undefined, controller.signal, offersFactory && factory)
    batch.current = null
    refresh()
    if (next.nameError) setNameRequest({ error: next.nameError })
    else if (next.results.some(invited)) setNameRequest(null)
    setResults(previous => [...previous.filter(r => invited(r) && !list.includes(r.address)), ...next.results])
    setText(next.remaining)
    setBusy(false)
  }
  const note = allowed && !sent && saysWhatTheySee({ people, me, role }) && warning
  const single = done && results.length === 1 ? results[0] : undefined
  return <Dialog onClose={dismiss} title={done ? single ? 'Invitation ready' : 'Invitations ready' : 'Invite people'} footer={<>
    {sent && !list.length ? <Button key="done" kind="ghost" onClick={dismiss}>Done</Button>
      : <Button key="invite" kind="primary" disabled={disabled} onClick={send}>{busy ? 'Inviting…' : list.length > 1 ? `Invite ${list.length} people` : 'Invite'}</Button>}
    {single && <CopyInstructions address={single.address} autoFocus />}
  </>}>
    <Stack gap={5} className="dialog-body invitation-body">
      {!done && <>
        <Field label="Email addresses" description={!sent && 'Legan doesn’t email invitations. You’ll get instructions to share.'}>
          <Textarea bordered autoSize autoFocus rows={1} disabled={busy} value={text} placeholder="name@example.com" inputMode="email" autoCapitalize="off" spellCheck={false} onChange={e => setText(e.target.value)} />
        </Field>
        <SettingsCard>
          <SettingsRow label="Role" description={<Text id="invite-role-note" tone="muted" size={small}>{roleWords(role)}</Text>}
            control={<Select variant="field" align="end" ariaLabel="Role" aria-describedby="invite-role-note" note="Admins can invite and remove people." disabled={busy} options={['Member', 'Admin']} value={role} onChange={value => setRole(value === 'Admin' ? 'Admin' : 'Member')} />} />
          {hasFactory && <SettingsRow label="Factory" htmlFor={offersFactory ? 'invite-factory' : undefined}
            description={<Text id="invite-factory-note" tone="muted" size={small}>{offersFactory ? 'Plans and builds in the projects they can open.' : 'Admins always have Factory.'}</Text>}
            control={offersFactory ? <Toggle id="invite-factory" checked={factory} disabled={busy} label="Factory" aria-describedby="invite-factory-note" onChange={setFactory} /> : <Badge>Always on</Badge>} />}
        </SettingsCard>
      </>}
      {askName && <Field label="Your name" required error={nameError} description="This name appears on the invitation.">
        <Input ref={nameField} name="name" autoComplete="name" disabled={busy} value={proposed} onChange={e => {
          setName(e.target.value)
          if (nameError) setNameRequest({ error: '' })
        }} />
      </Field>}
      {note}
      <div aria-live="polite" className="invitation-results">
        {sent && <ShareInstructions address={single?.address} />}
        {!single && results.length > 0 && <Stack as="ul" gap={3}>
          {results.map((r, index) => <Inline as="li" key={r.address} justify="between" wrap>
            <Inline>
              <Icon name={resultIcon(r)} color={invited(r) ? 'var(--accent-text)' : 'var(--muted)'} />
              <Stack gap={0.5}>
                <Text tone="heading">{r.address}</Text>
                <Text tone="muted">{r.message}</Text>
              </Stack>
            </Inline>
            {invited(r) && <Button kind={done ? 'secondary' : 'ghost'} key={done ? 'ready' : 'partial'} autoFocus={done && index === 0} icon="copy" aria-label={`Copy instructions for ${r.address}`} onClick={() => copyInstructions(r.address)}>Copy</Button>}
          </Inline>)}
        </Stack>}
        {!allowed && <Text as="p" tone="error">You can no longer invite people here.</Text>}
      </div>
    </Stack>
  </Dialog>
}

const instructions = (workspace: string, address: string) => `Join ${workspace} on Legan. Open ${shownHost()} and sign in with ${address}.`

export function ShareInstructions({ address }: { address?: string | undefined }) {
  const workspace = useStore(s => s.workspace.name)
  return <Callout size="sm" title="Legan doesn’t email invitations.">
    {address ? <Stack gap={2}>Send them this message.<Text as="p" tone="heading">{instructions(workspace, address)}</Text></Stack>
      : <>Send each person their own instructions to sign in at {shownHost()}.</>}
  </Callout>
}

export const copyInstructions = (address: string) => copyWithToast(instructions(getState().workspace.name, address), 'Instructions copied')

function CopyInstructions({ address, compact, autoFocus }: { address: string; compact?: boolean; autoFocus?: boolean }) {
  const copy = () => copyInstructions(address)
  return compact ? <IconButton icon="copy" label={`Copy instructions for ${address}`} onClick={copy} />
    : <Button kind="primary" icon="copy" autoFocus={autoFocus} onClick={copy}>Copy instructions</Button>
}

export async function withdrawInvitation(id: string): Promise<string | null> {
  try {
    await api().members.withdraw(id)
    toast('Invitation withdrawn')
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 404) return e instanceof ApiError && e.status === 403 ? 'Only an Owner or Admin can withdraw invitations.' : 'Couldn’t withdraw. Try again.'
    toast('Invitation already closed')
  }
  refresh()
  return null
}

export function InvitationActions({ item, detail }: { item: Pending[number]; detail: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const withdraw = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    const problem = await withdrawInvitation(item.id)
    if (problem) {
      setError(problem)
      setBusy(false)
    } else if (detail) navigate('/members')
  }
  return <Stack align={detail ? 'start' : 'end'} gap={1}>
    <Inline wrap gap={detail ? 2 : 0}>
      <CopyInstructions address={item.address} compact={!detail} />
      <Button kind="ghost" disabled={busy} onClick={withdraw}>{busy ? 'Withdrawing…' : 'Withdraw'}</Button>
    </Inline>
    {error && <Text as="p" tone="error" role="alert">{error}</Text>}
  </Stack>
}

export function usePendingInvitations(id?: string) {
  const enabled = useStore(s => s.workspaceInvites !== undefined && canListInvitations(s))
  const people = useStore(s => s.people)
  const [list, setList] = useState<Pending | 'loading' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  const reload = () => setAttempt(n => n + 1)
  const retry = () => {
    setList('loading')
    reload()
  }
  useEffect(() => {
    if (!enabled) return setList('loading')
    let current = true
    const onReturn = () => { if (!document.hidden) reload() }
    document.addEventListener('visibilitychange', onReturn)
    listeners.add(reload)
    void api().members.pending().then(items => { if (current) setList(items) }, () => { if (current) setList('failed') })
    return () => {
      current = false
      listeners.delete(reload)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [attempt, enabled, id, people])
  return { list, retry }
}

const InvitationRow = memo(function InvitationRow({ item, detail, factory }: { item: Pending[number]; detail: boolean; factory: boolean }) {
  const access = item.role === 'Admin' ? 'Always on' : item.factory ? 'On' : 'Off'
  const expires = <time dateTime={item.ends}>{endDate.format(new Date(item.ends))}</time>
  if (detail) return <Stack gap={5}>
    <Stack gap={2} align="start">
      <Badge>Pending invitation</Badge>
      <Text as="h1" variant="title" tone="heading">{item.address}</Text>
    </Stack>
    <SettingsCard>
      <SettingsRow label="Role" control={<Text>{item.role}</Text>} />
      {factory && <SettingsRow label="Factory" control={<Text>{access}</Text>} />}
      <SettingsRow label="Invited by" control={<Text>{item.inviter || 'Unknown'}</Text>} />
      <SettingsRow label="Expires" control={<Text>{expires}</Text>} />
    </SettingsCard>
    <ShareInstructions address={item.address} />
    <InvitationActions item={item} detail />
  </Stack>
  return <div className="invitation-row" role="group" aria-label={`${item.address}, ${item.role}${factory && item.factory ? ' with Factory' : ''}`}>
    <a href={hrefTo('/invitation/' + encodeURIComponent(item.id))} className="mem-who">
      <Inline as="span" aria-hidden="true"><Avatar person={{ name: item.address, initials: item.address.charAt(0).toUpperCase() }} size={24} /></Inline>
      <Text tone="heading">{item.address}</Text>
    </a>
    <Text tone="muted">{item.role}</Text>
    {factory && <Inline gap={1.5}><Text size="xs" className="invitation-factory-label" tone="caption">Factory</Text><Text tone="muted">{access}</Text></Inline>}
    <Inline justify="between" wrap gap={1} className="invitation-end">
      <Text tone="muted" size="xs">Expires {expires}</Text>
      <InvitationActions item={item} detail={false} />
    </Inline>
  </div>
})

function matching(list: ReturnType<typeof usePendingInvitations>['list'], search: string, role: string) {
  const query = search.toLowerCase()
  return Array.isArray(list) ? list.filter(i => (role === 'all' || role === 'Pending' || role === i.role) && (!query || i.address.toLowerCase().includes(query))) : []
}

export const showsInvitations = (list: ReturnType<typeof usePendingInvitations>['list'], search: string, role: string) =>
  role === 'Pending' || list === 'failed' || matching(list, search, role).length > 0

export function PendingInvitations({ list, retry, id, search = '', role = 'all' }: ReturnType<typeof usePendingInvitations> & { id?: string; search?: string; role?: string }) {
  const [open, setOpen] = useState(true)
  const factory = useStore(s => s.workspaceFactoryMembers === true)
  const detail = id !== undefined
  const items = matching(list, search, role).filter(i => !detail || i.id === id)
  const content = <section className={detail ? 'invitation-detail' : 'invitation-list'} aria-label={detail ? 'Invitation' : 'Pending'}>
    {!detail && <div role="heading" aria-level={2} aria-label="Pending"><GroupHead label="Pending" count={Array.isArray(list) ? items.length : undefined} open={open} onToggle={() => setOpen(!open)} /></div>}
    {!open ? null : list === 'loading' ? <Text as="p" tone="muted" role="status">Loading invitations…</Text>
      : list === 'failed' ? <Inline role="alert" wrap>Couldn’t load invitations. <Button onClick={retry}>Try again</Button></Inline>
      : !items.length ? <EmptyState variant="inline" title={detail ? 'This invitation is closed.' : search ? 'No matching invitations.' : 'No pending invitations.'} action={detail && <Button to="/members">View members</Button>} />
      : items.map(item => <InvitationRow key={item.id} item={item} detail={detail} factory={factory} />)}
  </section>
  return detail ? <Panel title={<Crumbs items={[{ label: 'Members', to: '/members' }, { label: 'Invitation' }]} />}><div className="ocol">{content}</div></Panel> : content
}
