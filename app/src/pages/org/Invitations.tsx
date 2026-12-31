import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Crumbs, Dialog, GroupHead, Input, Select, Panel, Textarea, copyWithToast, toast } from '../../design-system/index.ts'
import { api, ApiError } from '../../lib/remote/index.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { canInvite } from './membership.ts'
import { addresses, canListInvitations, sendInvitations } from './invitationAnswers.ts'
import { invitationName, needsName, ownerAlone, saysWhatTheySee } from './firstInvite.ts'

type Pending = Awaited<ReturnType<ReturnType<typeof api>['members']['pending']>>
type Results = Awaited<ReturnType<typeof sendInvitations>>['results']
const endDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const listeners = new Set<() => void>()
const refresh = () => listeners.forEach(load => load())

const copyLink = () => copyWithToast(location.origin, 'Link copied')

function SignIn({ copy }: { copy?: 'primary' | 'secondary' | undefined }) {
  const allowed = useStore(canInvite)
  if (!allowed) return null
  return <div className="invitation-signin">
    <p>Send them this link. They must sign in with the invited email.</p>
    {copy && <Button kind={copy} onClick={copyLink}>Copy link</Button>}
  </div>
}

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
  const proposed = name ?? invitationName(owner?.name ?? '', email)
  useEffect(() => {
    if (!checkName) return
    let current = true
    void api().members.pending().then(items => { if (current) setPending(items.length) }, () => { if (current) setPending(-1) })
    return () => { current = false }
  }, [checkName])
  const [text, setText] = useState('')
  const [role, setRole] = useState<'Member' | 'Admin'>('Member')
  const [results, setResults] = useState<Results>([])
  const [busy, setBusy] = useState(false)
  const batch = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => batch.current?.abort(), [allowed])
  const dismiss = () => {
    batch.current?.abort()
    close()
  }
  const list = addresses(text)
  const sent = results.some(r => r.sent)
  const done = sent && !list.length && results.every(r => r.sent)
  const askName = !!nameRequest || (!sent && needsName(checkName, pending))
  const disabled = !list.length || busy || !allowed || (checkName && pending === null) || (askName && !proposed.trim())
  const send = async () => {
    if (disabled || batch.current) return
    const controller = new AbortController()
    batch.current = controller
    setBusy(true)
    const next = await sendInvitations(list, role, api().members.invite, askName ? proposed.trim() : undefined, controller.signal)
    batch.current = null
    refresh()
    if (next.nameError) setNameRequest({ error: next.nameError })
    else if (next.results.some(r => r.sent)) setNameRequest(null)
    setResults(previous => [...previous.filter(r => r.sent && !list.includes(r.address)), ...next.results])
    setText(next.remaining)
    setBusy(false)
  }
  return <Dialog onClose={dismiss} width={556} title="Invite people" footer={<>
    <Button kind="ghost" onClick={dismiss}>{sent && !busy ? 'Done' : 'Cancel'}</Button>
    {done ? allowed && <Button key="copy" kind="primary" autoFocus onClick={copyLink}>Copy link</Button>
      : <Button key="create" kind="primary" disabled={disabled} onClick={send}>{busy ? 'Creating…' : list.length > 1 ? `Create ${list.length} invitations` : 'Create invitation'}</Button>}
  </>}>
    <div className="dialog-body">
      {!done && <>
        <label className="olabel" htmlFor="invite-email">Email addresses</label>
        <Textarea id="invite-email" className="invitation-emails" bordered autoSize autoFocus rows={1} disabled={busy} value={text} placeholder="name@example.com" onChange={e => setText(e.target.value)} />
      </>}
      <div className="invitation-results" aria-live="polite">
        {results.map(r => <p key={r.address}><strong>{r.address}</strong> <span className={r.sent ? 'mem-muted' : 'operr'}>{r.message}</span></p>)}
        {!allowed && <p>You can no longer invite people here.</p>}
      </div>
      {sent && <SignIn copy={done ? undefined : 'secondary'} />}
      {!done && <>
        <div className="invitation-role">
          <div>
            <div className="olabel">Role</div>
            {role === 'Admin' && <p className="mem-muted">Admins can invite and remove people.</p>}
          </div>
          <Select variant="field" ariaLabel="Role" disabled={busy} options={['Member', 'Admin']} value={role} onChange={value => setRole(value === 'Admin' ? 'Admin' : 'Member')} />
        </div>
        {askName && <div className="invitation-name">
          <label className="olabel" htmlFor="invite-name">Your name</label>
          <Input id="invite-name" ref={nameField} name="name" autoComplete="name" disabled={busy} required value={proposed} onChange={e => {
            setName(e.target.value)
            if (nameError) setNameRequest({ error: '' })
          }}
            aria-invalid={!!nameError} aria-describedby={nameError ? 'invite-name-error' : undefined} />
          {nameError && <p className="operr" id="invite-name-error" role="alert">{nameError}</p>}
        </div>}
        {saysWhatTheySee({ people, me, role }) && warning}
      </>}
    </div>
  </Dialog>
}

function Withdraw({ id, detail }: { id: string; detail: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const withdraw = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api().members.withdraw(id)
      toast('Invitation withdrawn')
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 404) {
        setError(e instanceof ApiError && e.status === 403 ? 'Only an Owner or Admin can withdraw invitations.' : 'Couldn’t withdraw. Try again.')
        setBusy(false)
        return
      }
      toast('Invitation already closed')
    }
    if (detail) navigate('/members')
    refresh()
  }
  return <div>
    <Button disabled={busy} onClick={withdraw}>{busy ? 'Withdrawing…' : 'Withdraw'}</Button>
    {error && <p className="operr" role="alert">{error}</p>}
  </div>
}

export function usePendingInvitations(id?: string) {
  const enabled = useStore(s => s.workspaceInvites !== undefined && canListInvitations(s))
  const people = useStore(s => s.people)
  const [list, setList] = useState<Pending | 'loading' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  const retry = () => {
    setList('loading')
    setAttempt(n => n + 1)
  }
  useEffect(() => {
    if (!enabled) return setList('loading')
    let current = true
    const onReturn = () => { if (!document.hidden) setAttempt(n => n + 1) }
    document.addEventListener('visibilitychange', onReturn)
    listeners.add(retry)
    void api().members.pending().then(items => { if (current) setList(items) }, () => { if (current) setList('failed') })
    return () => {
      current = false
      listeners.delete(retry)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [attempt, enabled, id, people])
  return { list, retry }
}

const InvitationRow = memo(function InvitationRow({ item, detail }: { item: Pending[number]; detail: boolean }) {
  return <div className="invitation-row">
    <div>
      {detail ? <h1>{item.address}</h1> : <a href={hrefTo('/invitation/' + encodeURIComponent(item.id))}>{item.address}</a>}
      <p>{item.role}{item.inviter && ', invited by ' + item.inviter}. Expires <time dateTime={item.ends}>{endDate.format(new Date(item.ends))}</time></p>
    </div>
    <Withdraw id={item.id} detail={detail} />
  </div>
})

export function PendingInvitations({ list, retry, id, search = '', role = 'all' }: ReturnType<typeof usePendingInvitations> & { id?: string; search?: string; role?: string }) {
  const [open, setOpen] = useState(true)
  const detail = id !== undefined
  const query = search.toLowerCase()
  const items = Array.isArray(list) ? list.filter(i => detail ? id === i.id : (role === 'all' || role === 'Pending' || role === i.role) && (!query || i.address.toLowerCase().includes(query))) : []
  if (!detail && !items.length && list !== 'failed' && role === 'all' && !query) return null
  const content = <section className={detail ? 'invitation-list' : 'invitation-list grouped'} aria-label={detail ? 'Invitation' : 'Pending'}>
    {!detail && <div role="heading" aria-level={2} aria-label="Pending"><GroupHead label="Pending" count={items.length} open={open} onToggle={() => setOpen(!open)} /></div>}
    {!open ? null : list === 'loading' ? <p role="status">Loading invitations…</p>
      : list === 'failed' ? <div role="alert">Couldn’t load invitations. <Button onClick={retry}>Try again</Button></div>
      : !items.length ? <p>{detail ? 'This invitation is closed.' : search || role === 'Member' || role === 'Admin' ? 'No matching invitations.' : 'No pending invitations.'}</p>
      : items.map(item => <InvitationRow key={item.id} item={item} detail={detail} />)}
    {detail && items.length > 0 && <SignIn copy="primary" />}
  </section>
  return detail ? <Panel title={<Crumbs items={[{ label: 'Members', to: '/members' }, { label: 'Invitation' }]} />}><div className="ocol">{content}</div></Panel> : content
}
