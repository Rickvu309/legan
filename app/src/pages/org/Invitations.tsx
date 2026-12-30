import { useEffect, useState, type ReactNode } from 'react'
import { Button, Crumbs, Dialog, Select, Panel, Textarea, copyWithToast, toast } from '../../design-system/index.ts'
import { api, ApiError } from '../../lib/remote/index.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { canInvite } from '../../lib/teamState.ts'
import { addresses, sendInvitations } from './invitationAnswers.ts'
import { saysWhatTheySee } from './firstInvite.ts'

type Pending = Awaited<ReturnType<ReturnType<typeof api>['members']['pending']>>
type Results = Awaited<ReturnType<typeof sendInvitations>>['results']
const listeners = new Set<() => void>()
const refresh = () => listeners.forEach(load => load())

function SignIn() {
  return <div className="invitation-signin">
    <p>Legan doesn’t send email. Ask each person you invited to sign in to Legan with the address you used.</p>
    <Button onClick={() => copyWithToast(location.origin, 'Site address copied')}>Copy site address</Button>
  </div>
}

export function InvitePeople({ close, warning }: { close: () => void; warning: ReactNode }) {
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const allowed = useStore(canInvite)
  const [text, setText] = useState('')
  const [role, setRole] = useState<'Member' | 'Admin'>('Member')
  const [results, setResults] = useState<Results>([])
  const [busy, setBusy] = useState(false)
  const list = addresses(text)
  const sent = results.some(r => r.sent)
  const send = async () => {
    if (busy || !list.length || !allowed) return
    setBusy(true)
    const next = await sendInvitations(list, role, api().members.invite)
    setResults(previous => [...previous.filter(r => r.sent && !list.includes(r.address)), ...next.results])
    setText(next.remaining)
    setBusy(false)
    refresh()
  }
  return <Dialog onClose={close} width={556} title="Invite people" className="oinvite" footer={<>
    <Button kind="ghost" onClick={close}>{sent ? 'Done' : 'Cancel'}</Button>
    <Button kind="primary" disabled={!list.length || busy || !allowed} onClick={send}>{busy ? 'Sending…' : list.length > 1 ? 'Send ' + list.length + ' invitations' : 'Send invitation'}</Button>
  </>}>
    <div className="dialog-body">
      <label className="olabel" htmlFor="invite-email">Email addresses</label>
      <Textarea id="invite-email" autoFocus rows={2} disabled={busy} value={text} placeholder="Separate addresses with commas" onChange={e => setText(e.target.value)} />
      <div className="invitation-results" aria-live="polite">
        {results.map(r => <p key={r.address}><strong>{r.address}</strong> <span className={r.sent ? 'mem-muted' : 'operr'}>{r.message}</span></p>)}
        {!allowed && <p>Invitations are unavailable.</p>}
      </div>
      {sent && <SignIn />}
      <div className="olabel">Role</div>
      <Select variant="field" ariaLabel="Role" disabled={busy} options={['Member', 'Admin']} value={role} onChange={value => setRole(value === 'Admin' ? 'Admin' : 'Member')} />
      <p className="mem-muted">{role === 'Admin' ? 'Admins can also invite people and manage members.' : 'Members can work in the teams they join.'}</p>
      <p className="mem-muted">Invitations last 14 days. Legan doesn’t send email.</p>
      {saysWhatTheySee({ people, me, role }) && warning}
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
      toast('Invitation no longer open')
    }
    if (detail) navigate('/members')
    refresh()
  }
  return <div>
    <Button disabled={busy} onClick={withdraw}>{busy ? 'Withdrawing…' : 'Withdraw'}</Button>
    {error && <p className="operr" role="alert">{error}</p>}
  </div>
}

export function PendingInvitations({ id, search = '', role = 'all' }: { id?: string; search?: string; role?: string }) {
  const [list, setList] = useState<Pending | 'loading' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  const retry = () => setAttempt(n => n + 1)
  useEffect(() => {
    let current = true
    listeners.add(retry)
    setList('loading')
    void api().members.pending().then(items => { if (current) setList(items) }, () => { if (current) setList('failed') })
    return () => { current = false; listeners.delete(retry) }
  }, [attempt, id])
  const detail = id !== undefined
  const items = Array.isArray(list) ? list.filter(i => detail ? id === i.id : (role === 'all' || role === 'Pending' || role === i.role) && i.address.toLowerCase().includes(search)) : []
  const content = <section className="invitation-list" aria-label="Pending">
    <h2>Pending</h2>
    {list === 'loading' ? <p role="status">Loading invitations…</p>
      : list === 'failed' ? <div role="alert">Couldn’t load invitations. <Button onClick={retry}>Try again</Button></div>
      : !items.length ? <p>{detail ? 'Invitation no longer open.' : search || role === 'Member' || role === 'Admin' ? 'No matching invitations.' : 'No pending invitations.'}</p>
      : items.map(i => <div key={i.id} className="invitation-row">
        <div>
          <a href={hrefTo('/invitation/' + encodeURIComponent(i.id))}>{i.address}</a>
          <p>{i.role}{i.inviter && ' · Invited by ' + i.inviter} · Ends <time dateTime={i.ends}>{new Date(i.ends).toLocaleDateString(undefined, { dateStyle: 'medium' })}</time></p>
        </div>
        <Withdraw id={i.id} detail={detail} />
      </div>)}
    {detail && items.length > 0 && <SignIn />}
  </section>
  return detail ? <Panel title={<Crumbs items={[{ label: 'Members', to: '/members' }, { label: 'Invitation' }]} />}><div className="ocol">{content}</div></Panel> : content
}
