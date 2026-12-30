import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type KeyboardEventHandler, type ReactNode } from 'react'
import type { Review, ReviewLogEntry } from '../../../../shared/index.ts'
import { Tabs, DataTable, Textarea, Input, Avatar, Button, Icon, Dialog, openDialog, toast, useHotkey } from '../../design-system/index.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { canAssign } from '../assist/access.ts'
import { useStore } from '../../lib/store.ts'
import { CONTACTS } from './contacts.ts'
import { mailAddress, sender } from './mail.ts'
import * as M from './model.ts'
import { body as bodyOf, recipientStats, groupOf, personName } from './model.ts'

type EmailTo = { name?: string; address?: string; audience?: true; label?: string | undefined; count?: string }

type Contact = (typeof CONTACTS)[number]

type ReviewProps = { r: Review }

type ReviewAsProps = { r: Review; as: string }

const toOf = (r: Review): EmailTo | null => r.email!.to

const COUNT_WORDS: Record<number, string> = { 1: 'One', 2: 'Two', 3: 'Three' }

const go = (id: string, view?: string, extra = '') => navigate('/review/' + id + (view ? '?view=' + view : '') + extra)
const back = () => navigate('/reviews')
const clean = (t: string) => t.split('\n\n')
const byLine = (r: Review) => r.revisions!.find(v => v.n === r.rev)?.by === 'legan' ? 'Drafted by Legan' : 'Edited by you'
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

export const Title = ({ children }: { children: ReactNode }) => <h1 className="rv-title">{children}</h1>
export const Sub = ({ children, light, big, loose }: { children: ReactNode; light?: boolean; big?: boolean; loose?: boolean }) => <div className={'rv-sub' + (light ? ' light' : '') + (big ? ' big' : '')} style={loose ? { marginTop: 17 } : undefined}><span>{children}</span></div>

function Gap({ h = 30 }: { h?: number }) { return <div style={{ height: h }} /> }

function Addr({ name, address }: { name: string | undefined; address: string | undefined }) {
  return <><span style={{ color: 'var(--heading)' }}>{name}</span>{address && <span className="addr">{mailAddress(address)}</span>}</>
}

function toValue(r: Review) {
  const to = toOf(r)
  if (!to) return <span style={{ color: 'var(--caption)' }}>Choose a recipient</span>
  if (to.audience) return `${to.label}, ${recipientStats(r).included} recipients`
  if (to.count) return `${to.label}, ${to.count}`
  return <Addr name={to.name} address={to.address} />
}

export function MailCard({ r, text, toOverride, noBody, children, flat }: { r: Review; text?: string; toOverride?: ReactNode; noBody?: boolean; children?: ReactNode; flat?: boolean }) {
  const e = r.email!
  const paras = clean(text ?? bodyOf(r))
  return (
    <div className={'rv-card rv-mail' + (flat ? ' flat' : '')}>
      <div className="rowf"><span className="lab">From</span><span className="val"><Addr name={e.from} address={e.fromAddress} /></span></div>
      <div className="rowf"><span className="lab">To</span><span className="val">{toOverride ?? toValue(r)}</span></div>
      <div className="rowf"><span className="lab">Subject</span><span className="val">{e.subject}</span></div>
      {!noBody && <>
        <hr />
        <div className="rv-body">{children ?? paras.map((p, i) => <p key={i}>{p}</p>)}</div>
      </>}
    </div>
  )
}

function Facts({ r }: ReviewProps) {
  const show = useStore(s => s.settings.preferences.sourcesBeside)
  const [open, setOpen] = useState(show)
  const s = recipientStats(r)
  return (
    <div className="rv-facts">
      {!show && (r.brief || r.audience) && <Button kind="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide sources' : 'Show sources'}</Button>}
      {open && r.brief && <a className="rv-fact" href={hrefTo(r.brief.to)}><Icon name="docRow" /><span>{r.brief.title}, revision {r.brief.rev}</span></a>}
      {open && r.audience && <a className="rv-fact" href={hrefTo(`/review/${r.id}?view=recipients`)}><Icon name="members" /><span>{`${r.audience.label}, ${s.included} included, ${s.unsub} excluded`}</span></a>}
    </div>
  )
}

function Foot({ children, plain, style }: { children: ReactNode; plain?: boolean; style?: CSSProperties }) { return <div className={'rv-foot' + (plain ? ' plain' : '')} style={style}>{children}</div> }

function Info({ close, title, text, actions, width = 440 }: { close: () => void; title: ReactNode; text: ReactNode; actions?: ReactNode; width?: number }) {
  return (
    <Dialog onClose={close} width={width} title={<span className="rv-dlg-title">{title}</span>}>
      <div style={{ padding: '10px 24px 4px', fontSize: 13, color: 'var(--muted)', lineHeight: '20px', fontWeight: 400 }}>{text}</div>
      <div className="dialog-foot" style={{ paddingTop: 18 }}>{actions ?? <Button kind="primary" onClick={close}>Done</Button>}</div>
    </Dialog>
  )
}
export const openInfo = (title: string, text: string, actions?: (close: () => void) => ReactNode) => openDialog(close => <Info close={close} title={title} text={text} actions={actions?.(close)} />)

function AskDialog({ close, r }: { close: () => void; r: Review }) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { const t = setTimeout(() => ref.current?.focus(), 40); return () => clearTimeout(t) }, [])
  const add = (s: string) => { setText(t => t.trim() ? t.replace(/\s*$/, ' ') + s : s); ref.current?.focus() }
  const send = () => {
    if (!text.trim()) return
    M.askLegan(r.id, text.trim()); close(); go(r.id)
  }
  return (
    <Dialog onClose={close} width={536} top={259} title={<span className="rv-dlg-title">Ask Legan to revise</span>}>
      <div style={{ padding: '22px 24px 32px' }}>
        <div className="rv-sub" style={{ margin: 0 }}>{r.name ?? r.title}, revision {r.rev}</div>
        <Textarea bordered ref={ref} className="rv-text" rows={3} value={text} placeholder="What should change?" onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
          style={{ marginTop: 24, height: 98, borderRadius: 12, padding: '14px 14px', borderColor: 'var(--accent)', borderWidth: .7 }} />
        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          {['Shorten', 'Use my voice', 'Make it warmer'].map(c => <button key={c} className="rv-chip" onClick={() => add(c === 'Shorten' ? 'Shorten the message.' : c === 'Use my voice' ? 'Use my voice.' : 'Make it warmer.')}>{c}</button>)}
        </div>
      </div>
      <div className="dialog-foot" style={{ borderTop: '.5px solid var(--separator)', padding: '13px 24px 20px', margin: 0 }}>
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={!text.trim()} onClick={send}>Send to Legan</Button>
      </div>
    </Dialog>
  )
}

function AddressDialog({ close, r }: { close: () => void; r: Review }) {
  const [v, setV] = useState('')
  const [err, setErr] = useState('')
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => { const t = setTimeout(() => field.current?.focus(), 40); return () => clearTimeout(t) }, [])
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())
  const submit = () => {
    if (!ok) { setErr('Enter a full email address'); return }
    const address = v.trim()
    const option = { name: address.split('@')[0]!.replace(/^./, c => c.toUpperCase()), address, note: '' }
    M.chooseRecipient(r.id, option, 'custom'); close()
    toast('Recipient set')
  }
  return (
    <Dialog onClose={close} width={440} title={<span className="rv-dlg-title">Enter an address</span>}>
      <div style={{ padding: '14px 24px 4px' }}>
        <Input ref={field} invalid={!!err} placeholder="name@company.com" value={v} onChange={e => { setV(e.target.value); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') submit() }} />
        <div style={{ minHeight: 18, marginTop: 8, fontSize: 12, color: 'var(--error)' }}>{err}</div>
      </div>
      <div className="dialog-foot"><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={submit}>Use this address</Button></div>
    </Dialog>
  )
}

function ThreadDialog({ close, r }: { close: () => void; r: Review }) {
  const reply = r.input!.reply
  const msg = (who: string, init: string, when: string, text: string) => (
    <div style={{ display: 'flex', gap: 12, marginBottom: 18 }}>
      <Avatar person={{ name: who, initials: init }} size={24} />
      <div><div style={{ fontSize: 13, fontWeight: 600 }}>{who} <span style={{ fontWeight: 400, color: 'var(--muted)', marginLeft: 6 }}>{when}</span></div><div style={{ fontSize: 13, lineHeight: '20px', marginTop: 4, color: 'var(--body)', fontWeight: 400 }}>{text}</div></div>
    </div>
  )
  return (
    <Dialog onClose={close} width={520} title={<span className="rv-dlg-title">Email thread</span>}>
      <div style={{ padding: '16px 24px 0' }}>
        {msg('Tuấn Đỗ', 'TD', 'Jan 12', 'Hi Lotus Hotels, invoice 1042 is attached. It is due on Jan 12.')}
        {msg(reply.name, reply.initials, `${reply.date} at ${reply.time}`, reply.text)}
      </div>
      <div className="dialog-foot"><Button kind="primary" onClick={close}>Done</Button></div>
    </Dialog>
  )
}

function SendButton({ r, onSend, children }: { r: Review; onSend: () => void; children: ReactNode }) {
  const blocked = useStore(s => M.sendBlock(s, r))
  if (blocked === 'Offline' || blocked === 'Drafts only') return <Button disabled>{blocked}</Button>
  if (blocked) return <Button onClick={() => openDialog(close => <ReconnectDialog close={close} />)}>{blocked}</Button>
  return <Button kind="primary" onClick={onSend}>{children}</Button>
}

function ReconnectDialog({ close }: { close: () => void; r?: Review }) {
  const mailbox = useStore(s => s.connections.find(c => c.id === 'gmail'))
  const label = mailbox?.status === 'available' ? 'Connect Gmail' : 'Reconnect Gmail'
  return (
    <Dialog onClose={close} width={440} title={<span className="rv-dlg-title">{label}</span>}>
      <div style={{ padding: '10px 24px 4px', fontSize: 13, color: 'var(--muted)', lineHeight: '20px', fontWeight: 400 }}>
        Sign in as {mailbox?.account} to enable sending. Your draft stays saved until you approve it.
      </div>
      <div className="dialog-foot" style={{ paddingTop: 18 }}>
        <Button kind="ghost" onClick={() => { close(); navigate('/settings/connections/gmail') }}>Open settings</Button>
        <Button kind="primary" onClick={() => { M.reconnectGmail(); close() }}>{label}</Button>
      </div>
    </Dialog>
  )
}

export function Draft({ r }: ReviewProps) {
  const canRevise = useStore(s => canAssign(s, s.issues.find(i => i.id === r.issue)?.team))
  return (
    <>
      <Title>Private draft</Title>
      <Sub>Revision {r.rev} ({byLine(r)})</Sub>
      <Gap />
      <MailCard r={r} />
      <Facts r={r} />
      <Foot style={{ marginTop: 20 }}>
        <span className="msg">Lan checks the audience for 50 or more recipients.</span>
        <span className="btns">
          <Button onClick={() => go(r.id, 'edit')}>Edit draft</Button>
          {canRevise && <Button onClick={() => openDialog(close => <AskDialog close={close} r={r} />)}>Ask Legan to revise</Button>}
          <Button kind="primary" onClick={() => M.requestReview(r.id)}>Request Lan’s review</Button>
        </span>
      </Foot>
    </>
  )
}

function Area({ value, onChange, focus, onKeyDown, label }: { value: string; onChange: (v: string) => void; focus: boolean; onKeyDown: KeyboardEventHandler<HTMLTextAreaElement>; label: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (focus) { ref.current!.focus(); ref.current!.setSelectionRange(value.length, value.length) } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <Textarea bare autoSize ref={ref} rows={1} aria-label={label} value={value} spellCheck={false} onChange={e => onChange(e.target.value)} onKeyDown={onKeyDown} />
}

export function EditDraft({ r }: ReviewProps) {
  const offline = useStore(s => s.reviewsOffline)
  const [paras, setParas] = useState(() => clean(bodyOf(r)))
  const text = paras.join('\n\n')
  const save = () => {
    const res = M.saveEdit(r.id, text)
    go(r.id)
    if (res === 'offline') toast('Saved on this device')
  }
  const cancel = () => go(r.id)
  useHotkey('escape', cancel, { allowInInput: true })
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); save() } }
  return (
    <>
      <Title>Edit draft</Title>
      <Sub>Revision {r.rev}, private</Sub>
      <Gap />
      <MailCard r={r}>
        {paras.map((p, i) => <Area key={i} label={'Paragraph ' + (i + 1)} value={p} focus={i === paras.length - 1} onKeyDown={keys} onChange={v => setParas(ps => ps.map((x, j) => j === i ? v : x))} />)}
      </MailCard>
      <Facts r={r} />
      <Foot style={{ marginTop: 20 }}>
        <span className="msg">{offline ? 'You’re offline. Edits save on this device.' : 'Only you can see these edits.'}</span>
        <span className="btns"><Button onClick={cancel}>Cancel</Button><Button kind="primary" onClick={save}>Save draft</Button></span>
      </Foot>
    </>
  )
}

export function Compare({ r, from }: { r: Review; from: string | undefined }) {
  const pending = r.proposal
  const toN = pending ? pending.n : r.rev
  const fromN = pending ? r.rev : (from && Number(from) < r.rev! ? Number(from) : r.rev! - 1)
  const a = r.revisions!.find(v => v.n === fromN)
  if (!a) return <Simple title="Compare revisions" sub="There is only one revision so far." />
  const b = pending ? { body: pending.body, prompt: pending.prompt, promptBy: pending.by, promptAt: pending.at } : r.revisions!.find(v => v.n === toN)!
  const d = M.diffBodies(a.body, b.body)
  const s = recipientStats(r)
  const prompt = b.prompt
  const sameTo: EmailTo | null | undefined = r.email?.to
  return (
    <>
      <Title>Compare revisions</Title>
      <Sub light loose>{r.name ?? r.title}</Sub>
      <Gap h={42} />
      {prompt && (
        <div style={{ display: 'flex', gap: 12 }}>
          <Avatar id={b.promptBy || 'mv'} size={24} />
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 27, height: 24 }}><b style={{ fontSize: 14, fontWeight: 600 }}>{personName(b.promptBy || 'mv')}</b><span style={{ fontSize: 13, color: 'var(--muted)', fontWeight: 400 }}>{b.promptAt}</span></div>
            <div style={{ fontSize: 14, fontWeight: 400, color: 'var(--body)', marginTop: 15 }}>{prompt}</div>
          </div>
        </div>
      )}
      <div className="rv-cmp" style={{ marginTop: prompt ? 28 : 0 }}>
        <div className="rv-card"><h4>Revision {fromN} (original)</h4>
          <div className="rv-diff">{d.removed.length ? <><i>−</i><span>{d.removed.join(' ')}</span></> : <span className="empty">Nothing removed</span>}</div></div>
        <div className="rv-card"><h4>Revision {toN} ({pending ? 'proposed' : 'current'})</h4>
          <div className="rv-diff">{d.added.length ? <><i>+</i><span>{d.added.join(' ')}</span></> : <span className="empty">Nothing added</span>}</div></div>
      </div>
      {d.same.length > 0 && <div style={{ marginTop: 24 }}>
        <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--caption)' }}>Unchanged</div>
        <div style={{ fontSize: 14, color: 'var(--body)', fontWeight: 400, marginTop: 8, lineHeight: '21px' }}>{d.same.join(' ')}</div>
      </div>}
      <div className="rv-line" style={{ marginTop: 28 }}>
        <div className="rv-who"><Icon name="statusDone" /><span><span className="t">{r.audience ? 'Audience unchanged' : 'Recipient unchanged'}</span><small>{r.audience ? `${s.included} included, ${s.unsub} excluded` : sameTo?.address}</small></span></div>
        <span className="rv-compare-actions">
          {pending ? <>
            <Button onClick={() => { M.rejectProposal(r.id); go(r.id) }}>Keep revision {r.rev}</Button>
            <Button kind="primary" onClick={() => { M.acceptProposal(r.id); go(r.id) }}>Use revision {toN}</Button>
          </> : <Button kind="primary" onClick={() => go(r.id)}>Back to draft</Button>}
        </span>
      </div>
    </>
  )
}

export function Waiting({ r }: ReviewProps) {
  return (
    <>
      <Title>Waiting for Lan</Title>
      <Sub light>Revision {r.rev}, audience review</Sub>
      <Gap />
      <MailCard r={r} />
      <div className="rv-line" style={{ marginTop: 28 }}>
        <div className="rv-who"><Avatar id="ln" size={20} /><span className="t" style={{ color: 'var(--body)' }}>Only you can send after Lan approves.</span></div>
        <Button onClick={() => M.withdraw(r.id)}>Withdraw request</Button>
      </div>
      <div className="rv-compare-actions" style={{ marginTop: 28 }}>
        <Button onClick={() => go(r.id, 'recipients')}>View recipients</Button>
        <Button onClick={back}>Back to reviews</Button>
      </div>
    </>
  )
}

function Summary({ r, children }: { r: Review; children?: ReactNode }) {
  const s = recipientStats(r)
  const audience = r.audience!
  return (
    <div className="rv-card rv-sum">
      <h3>{s.included} eligible recipients</h3>
      <div className="l2">{audience.label}, {s.total} total, {s.unsub} unsubscribed</div>
      <div className="l3">{audience.previous ? `Previously ${audience.previous}, ${COUNT_WORDS[audience.removed.length] ?? audience.removed.length} more unsubscribed` : audience.snapshot}</div>
      <Button onClick={() => go(r.id, 'recipients')}>View recipients</Button>
    </div>
  )
}

export function AudienceReview({ r }: ReviewProps) {
  const o = personName(r.creator)
  return (
    <>
      <Title>Review audience</Title>
      <Sub>{o} requested your review of revision {r.rev}.</Sub>
      <Gap />
      <Summary r={r} />
      <div className="rv-line" style={{ marginTop: 19 }}>
        <span className="rv-h3">Message preview</span>
        <Button onClick={() => r.brief ? navigate(r.brief.to) : null}>View launch brief</Button>
      </div>
      <hr className="rv-hr" style={{ margin: '16px 0 12px' }} />
      <div className="rv-mail flat" style={{ fontSize: 13 }}>
        <div className="rowf" style={{ minHeight: 35 }}><span className="lab" style={{ width: 90 }}>From</span><span className="val"><Addr name={r.email!.from} address={r.email!.fromAddress} /></span></div>
        <div className="rowf" style={{ minHeight: 35 }}><span className="lab" style={{ width: 90 }}>Subject</span><span className="val" style={{ color: 'var(--body)' }}>{r.email!.subject}</span></div>
        <div className="rv-body" style={{ fontSize: 14, lineHeight: '21px', marginTop: 22, maxWidth: 680 }}>{clean(bodyOf(r)).map((p, i) => <p key={i} style={{ marginBottom: 21 }}>{p}</p>)}</div>
      </div>
      <Foot style={{ marginTop: 30 }}>
        <span className="msg">Only {M.firstName(r.creator)} can send. Changes require another review.</span>
        <span className="btns">
          <Button onClick={() => go(r.id, 'changes')}>Request changes</Button>
          <Button kind="primary" onClick={() => { M.approveAudience(r.id); go(r.id) }}>Approve audience</Button>
        </span>
      </Foot>
    </>
  )
}

export function ReturnToOwner({ r }: ReviewProps) {
  const [note, setNote] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  const cancel = () => go(r.id)
  useHotkey('escape', cancel, { allowInInput: true })
  const send = () => { if (note.trim()) { M.returnToOwner(r.id, note.trim()); go(r.id) } }
  return (
    <>
      <Title>Request changes</Title>
      <Sub loose>{r.name ?? r.title}, revision {r.rev}</Sub>
      <Gap h={22} />
      <Summary r={r} />
      <div className="rv-h2" style={{ marginTop: 28 }}>What needs to change?</div>
      <Textarea bordered ref={ref} className="rv-text" value={note} placeholder="Tell Tuấn what to fix" onChange={e => setNote(e.target.value)}
        onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') send() }}
        style={{ marginTop: 16, height: 140 }} />
      <Foot plain style={{ marginTop: 20 }}>
        <span className="msg">{M.firstName(r.creator)} gets your note. Sending stays locked.</span>
        <span className="btns"><Button onClick={cancel}>Cancel</Button><Button kind="primary" disabled={!note.trim()} onClick={send}>Return to {M.firstName(r.creator)}</Button></span>
      </Foot>
    </>
  )
}

export function ReviewerDone({ r, as }: ReviewAsProps) {
  const mine = r.reviewers.find(p => p.person === as)
  const dec = mine?.decision
  const title = r.status === 'sent' ? 'Email sent' : dec === 'changes' ? 'Changes requested' : dec === 'approved' ? 'Audience approved' : 'Review'
  return (
    <>
      <Title>{title}</Title>
      <Sub loose>{r.name ?? r.title}, revision {r.rev}{mine?.at ? `, ${mine.at}` : ''}</Sub>
      <Gap h={22} />
      {r.audience && <Summary r={r} />}
      {mine?.note && <div className="rv-who top" style={{ marginTop: 24 }}><Avatar id={as} size={20} /><span><span className="t">{personName(as)} requested changes</span><small style={{ fontWeight: 400 }}>{mine.note}</small></span></div>}
      <Foot plain><span className="msg">{r.status === 'sent' ? `${M.firstName(r.creator)} sent the message.` : `Waiting for ${M.firstName(r.creator)}.`}</span><Button onClick={back}>Back to reviews</Button></Foot>
    </>
  )
}

export function AudienceChanged({ r }: ReviewProps) {
  const s = recipientStats(r)
  const fb = r.feedback
  return (
    <>
      <Title>The audience changed</Title>
      <Sub light loose>Revision {r.rev}. Nothing sent</Sub>
      <Gap h={22} />
      <Summary r={r} />
      <div className="rv-who top" style={{ marginTop: 24 }}>
        <Avatar id={fb?.by || 'ln'} size={20} />
        <span><span className="t">{personName(fb?.by || 'ln')} requested changes</span><small style={{ fontWeight: 400, fontSize: 13, marginTop: 6 }}>{fb?.text}</small></span>
      </div>
      <div className="rv-h2" style={{ marginTop: 40 }}>Removed since review</div>
      <div className="rv-table" style={{ marginTop: 22 }}>
        <DataTable label="Removed recipients" stackOnNarrow rows={r.audience!.removed} columns={[
          { key: 'name', label: 'Name', width: 184, render: x => CONTACTS[x.id]!.name },
          { key: 'address', label: 'Address', width: 302, render: x => CONTACTS[x.id]!.address },
          { key: 'reason', label: 'Reason', render: x => 'Unsubscribed at ' + x.at },
        ]} />
      </div>
      <Foot plain style={{ marginTop: 22 }}>
        <span className="msg" style={{ fontWeight: 400 }}>{r.audience!.previous} → {s.included} eligible. Lan must review the new list.</span>
        <Button kind="primary" onClick={() => M.rerequestReview(r.id)}>Request Lan’s review</Button>
      </Foot>
    </>
  )
}

export function Recipients({ r }: ReviewProps) {
  const [tab, setTab] = useState('all')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const s = recipientStats(r)
  const extra = r.audience!.extraUnsub || []
  const failed = new Set(r.failed || [])
  const status = (c: Contact) => {
    if (c.unsub || extra.includes(c.id)) return 'Unsubscribed'
    if (r.status === 'partial') return failed.has(c.id) ? 'Failed' : 'Accepted'
    if (r.status === 'sent') return 'Accepted'
    return 'Included'
  }
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase()
    return CONTACTS.filter(c => {
      const ex = c.unsub || extra.includes(c.id)
      if (tab === 'included' && ex) return false
      if (tab === 'excluded' && !ex) return false
      return !t || c.name.toLowerCase().includes(t) || c.address.toLowerCase().includes(t)
    })
  }, [tab, q, extra.length]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setPage(0), [tab, q])
  const size = 8, start = page * size, shown = rows.slice(start, start + size)
  const pills: [string, string][] = [['all', `All ${s.total}`], ['included', `Included ${s.included}`], ['excluded', `Excluded ${s.unsub}`]]
  return (
    <>
      <Title>{r.audience!.label}</Title>
      <Sub light>{r.name ?? r.title}, customer list from {r.audience!.snapshot}</Sub>
      <Gap h={44} />
      <div className="rv-line">
        <Tabs tabs={pills.map(([id, label]) => ({ id, label }))} value={tab} onChange={setTab}
          label="Delivery" panelId="delivery-results" />
        <label className="rv-search"><Icon name="search16" /><Input bare value={q} onChange={e => setQ(e.target.value)} placeholder="Find a recipient" aria-label="Find a recipient" /></label>
      </div>
      <div className="rv-table" style={{ marginTop: 28 }} role="tabpanel" id="delivery-results" aria-labelledby={`delivery-results-${tab}`}>
        <DataTable label="Recipients" stackOnNarrow rows={shown} empty="No recipients match" columns={[
          { key: 'name', label: 'Name', width: 208 },
          { key: 'address', label: 'Address', width: 310 },
          { key: 'delivery', label: 'Delivery', render: status },
        ]} />
      </div>
      <div className="rv-line" style={{ marginTop: 13, padding: '0 0 0 16px' }}>
        <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--muted)' }}>{rows.length ? `${start + 1}–${Math.min(rows.length, start + size)} of ${rows.length}` : '0 of 0'}</span>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {page > 0 && <Button onClick={() => setPage(p => p - 1)}>Previous page</Button>}
          {start + size < rows.length && <Button onClick={() => setPage(p => p + 1)}>Next page</Button>}
        </span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 26 }}><Button kind="primary" onClick={() => go(r.id)}>Back to review</Button></div>
    </>
  )
}

export function FinalReview({ r }: ReviewProps) {
  const s = recipientStats(r)
  const approval = [...r.log].reverse().find(l => l.who === 'ln')
  return (
    <>
      <Title>Final review</Title>
      <Sub>Revision {r.rev} ({byLine(r)})</Sub>
      <Gap />
      <MailCard r={r} />
      <div className="rv-line" style={{ marginTop: 20 }}>
        <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)' }}>{s.unsub} unsubscribed contacts excluded</span>
        <Button onClick={() => go(r.id, 'recipients')}>View recipients</Button>
      </div>
      <div className="rv-line" style={{ marginTop: 15 }}>
        <div className="rv-who" style={{ gap: 12 }}><Avatar id="ln" size={24} /><span><span className="t">Lan Nguyễn approved the audience</span><small>{`Revision ${r.rev}${approval ? `, Jan 15 at ${approval.time} ICT` : ''}`}</small></span></div>
        <Icon name="statusDone" />
      </div>
      <Foot style={{ marginTop: 28, paddingTop: 20 }}>
        <div className="rv-ask"><b>Send {s.included} separate emails?</b><span>From {sender(r.email!)}. This can’t be undone.</span></div>
        <span className="btns"><Button onClick={back}>Not now</Button><SendButton r={r} onSend={() => { M.approveAndSend(r.id); go(r.id) }}>Approve and send</SendButton></span>
      </Foot>
    </>
  )
}

const ICON: Record<ReviewLogEntry['state'], string> = { ok: 'statusDone', wait: 'statusInProgress', bad: 'alertCircle' }

function Timeline({ log }: { log: ReviewLogEntry[] }) {
  return (
    <div className="rv-tl">
      {log.map(l => (
        <div className="rv-tli" key={l.id}>
          <Icon name={ICON[l.state] || 'statusDone'} />
          <div className="m"><b>{l.title}</b><span>{l.sub}</span></div>
          <span className="when">{l.time}</span>
        </div>
      ))}
    </div>
  )
}

export function Sent({ r }: ReviewAsProps) {
  const reviews = M.useReviews()
  const digest = r.kind === 'digest'
  const next = reviews.find(x => x.id !== r.id && x.creator === 'mv' && groupOf(x, 'mv') === 'ready')
  const label = next ? (next.status === 'recovered' ? `Gmail reconnected. ${next.failure!.label} ready for review` : `${next.title} ready for review`) : 'Nothing else is waiting for you'
  const when = digest ? r.sentAt : r.sentAt?.replace(/^(\w+ \d+), (.*)$/, '$1, 2027 at $2')
  return (
    <>
      <Title>{digest ? 'Digest sent' : 'Email sent'}</Title>
      <Sub>{when}</Sub>
      <Gap />
      <MailCard r={r} noBody />
      <div className="rv-h2" style={{ marginTop: 34 }}>Delivery history</div>
      <div style={{ marginTop: 26 }}><Timeline log={r.log} /></div>
      <Foot style={{ marginTop: 28 }}>
        <span className="msg">{digest ? `Future drafts still require ${M.firstName(r.owner)}’s review.` : label}</span>
        <span className="btns">
          {!digest && <Button onClick={() => openInfo(r.name ?? r.title, `Gmail accepted ${r.accepted || recipientStats(r).included || 1} separate messages from tuan@kestrel.example on ${r.sentAt}. The delivery history is in ${r.id}.`)}>View in Gmail</Button>}
          <Button onClick={() => navigate(!digest && next ? '/review/' + next.id : '/reviews')}>{digest || !next ? 'Back to reviews' : 'Next review'}</Button>
        </span>
      </Foot>
    </>
  )
}

export function Delivering({ r }: ReviewProps) {
  return (
    <>
      <Title>Checking delivery</Title>
      <Sub light loose>{r.name ?? r.title}, revision {r.rev}</Sub>
      <Gap h={63} />
      <Timeline log={r.log} />
      <div style={{ display: 'flex', gap: 8, marginTop: 24 }}>
        <Button onClick={() => M.checkAgain(r.id)}>Check again</Button>
        <Button onClick={back}>Back to reviews</Button>
      </div>
    </>
  )
}

export function Partial({ r }: ReviewProps) {
  const [all, setAll] = useState(false)
  const s = recipientStats(r)
  const list = r.failed!.map(i => CONTACTS[i]!)
  const shown = all ? list : list.slice(0, 3)
  return (
    <>
      <Title>{plural(r.failed!.length, 'message')} failed</Title>
      <Sub light loose>{r.sentAt}. Gmail accepted {r.accepted} of {s.included} attempts.</Sub>
      <Gap h={32} />
      <div className="rv-h2">Failed recipients</div>
      <div style={{ marginTop: 7, fontSize: 13, color: 'var(--muted)', fontWeight: 400 }}>Gmail temporarily rejected these messages. We skipped {s.unsub} unsubscribed contacts.</div>
      <div className="rv-table" style={{ marginTop: 20 }}>
        <DataTable label="Failed deliveries" stackOnNarrow rows={shown} columns={[
          { key: 'address', label: 'Address', width: 374 },
          { key: 'failReason', label: 'Response' },
        ]} />
      </div>
      <div className="rv-line" style={{ marginTop: 10, padding: '0 0 0 16px' }}>
        <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--muted)' }}>{all ? `All ${list.length} failed recipients` : `${shown.length} of ${list.length} failed recipients`}</span>
        <Button onClick={() => setAll(a => !a)}>{all ? 'Show fewer' : `View all ${list.length}`}</Button>
      </div>
      <Foot style={{ marginTop: 28, paddingTop: 20 }}>
        <span className="msg">The {r.accepted} accepted messages won’t be sent again.</span>
        <Button kind="primary" onClick={() => go(r.id, 'retry')}>Review failed messages</Button>
      </Foot>
    </>
  )
}

export function RetryConfirm({ r }: ReviewProps) {
  const n = r.failed!.length
  const approval = r.log.find(l => l.who === 'ln')
  return (
    <>
      <Title>Retry {plural(n, 'message')}?</Title>
      <Sub light loose>{r.name ?? r.title}, revision {r.rev}</Sub>
      <Gap h={22} />
      <MailCard r={r} toOverride={`${n} failed recipients only`} />
      <div className="rv-who top" style={{ marginTop: 24 }}>
        <Icon name="statusDone" />
        <span><span className="t">Revision {r.rev} unchanged</span><small>Lan approved the original list at {approval?.time || '8:57 AM'}.</small></span>
      </div>
      <Foot style={{ marginTop: 26, paddingTop: 20 }}>
        <div className="rv-ask"><b>{n} failed addresses only</b><span>Gmail accepted the other {r.accepted}. They won’t be retried.</span></div>
        <span className="btns"><Button onClick={() => go(r.id)}>Cancel</Button><SendButton r={r} onSend={() => { M.retryFailed(r.id); go(r.id) }}>Approve and retry</SendButton></span>
      </Foot>
    </>
  )
}

export function Offline({ r }: ReviewProps) {
  const offline = useStore(s => s.reviewsOffline)
  const l = r.local!
  return (
    <>
      <Title>{r.title}</Title>
      <Sub light loose>{offline ? 'Offline' : 'Not saved online yet'}. Saved on this device at {l.at}</Sub>
      <Gap h={35} />
      <MailCard r={r} text={l.body} />
      <div className="rv-card rv-banner" style={{ marginTop: 16, borderRadius: 12 }}>
        <Icon name="rvWifiOff" />
        <span className="m">Nothing was sent. Reconnect to save and review your edits.</span>
        <Button onClick={() => { if (M.syncLocal(r.id) === 'offline') return }}>Try again</Button>
      </div>
    </>
  )
}

function differing(a: string, b: string) {
  const x = clean(a), y = clean(b)
  const i = x.findIndex((p, k) => p !== y[k])
  const d = M.diffBodies(b, a)
  return [d.added.join(' ') || x[i < 0 ? 0 : i], d.removed.join(' ') || y[i < 0 ? 0 : i]]
}

export function Conflict({ r }: ReviewProps) {
  const c = r.conflict!
  const [mine, online] = differing(c.mine, c.online)
  const last = r.revisions!.find(v => v.n === c.onlineRev)
  return (
    <>
      <Title>Choose an introduction</Title>
      <Sub light loose>Back online, {r.name ?? r.title}</Sub>
      <Gap h={54} />
      <div className="rv-cmp" style={{ alignItems: 'stretch' }}>
        {[
          { h: 'On this device', meta: `Your unsynced edits at ${c.mineAt}`, text: mine, btn: <Button kind="primary" onClick={() => { M.resolveConflict(r.id, 'mine'); go(r.id) }}>Keep my edits</Button> },
          { h: 'Saved online', meta: `Revision ${c.onlineRev}, ${last?.by === 'legan' ? 'Legan' : 'You'}, ${last?.at}`, text: online, btn: <Button onClick={() => { M.resolveConflict(r.id, 'online'); go(r.id) }}>Use online copy</Button> },
        ].map(k => (
          <div className="rv-card" key={k.h} style={{ padding: '32px 20px 20px', display: 'flex', flexDirection: 'column', borderColor: 'var(--hairline)' }}>
            <div className="rv-h2" style={{ marginBottom: 14 }}>{k.h}</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)', paddingBottom: 21, borderBottom: '1px solid var(--shell)' }}>{k.meta}</div>
            <div style={{ fontSize: 14, lineHeight: '22px', fontWeight: 400, color: 'var(--body)', margin: '28px 0 24px', flex: 1 }}>{k.text}</div>
            <div>{k.btn}</div>
          </div>
        ))}
      </div>
      <div style={{ fontSize: 14, fontWeight: 400, marginTop: 24, color: 'var(--heading)' }}>Keep your edits as revision {r.rev! + 1} or use revision {c.onlineRev}. Both copies stay in version history.</div>
      <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)', marginTop: 10 }}>The draft stays private until you request a review.</div>
    </>
  )
}

export function NeedsInput({ r }: ReviewProps) {
  const i = r.input!
  return (
    <>
      <Title>Choose a recipient</Title>
      <Sub big light>The invoice and Mai’s reply list different addresses.</Sub>
      <Gap h={34} />
      <div className="rv-two split">
        <div className="rv-fact" style={{ height: 'auto', alignItems: 'flex-start' }}>
          <Icon name="docRow" /><span><b style={{ display: 'block', fontSize: 13, color: 'var(--heading)', fontWeight: 500 }}>{i.invoice.file}</b><span style={{ fontSize: 12, display: 'block', marginTop: 5 }}>{i.invoice.client}, {i.invoice.due}</span></span>
        </div>
        <div className="rv-fact" style={{ height: 'auto', alignItems: 'flex-start' }}>
          <Icon name="mail" /><span><b style={{ display: 'block', fontSize: 13, color: 'var(--heading)', fontWeight: 500 }}>Latest reply</b><span style={{ fontSize: 12, display: 'block', marginTop: 5 }}>{i.reply.name}, {i.reply.date}</span></span>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 14, marginTop: 24 }}>
        <Avatar person={i.reply} size={24} />
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, height: 24 }}><b style={{ fontSize: 14, fontWeight: 600 }}>{i.reply.name}</b><span style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 500 }}>{i.reply.date} at {i.reply.time}</span></div>
          <div style={{ fontSize: 14, fontWeight: 400, marginTop: 12, color: 'var(--body)' }}>“{i.reply.text}”</div>
          <button style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)', marginTop: 16, display: 'block' }} onClick={() => openDialog(close => <ThreadDialog close={close} r={r} />)}>Open email thread</button>
        </div>
      </div>
      <div className="rv-card rv-opts" style={{ marginTop: 24, borderRadius: 12 }}>
        {i.options.map(o => (
          <div className="rv-opt" key={o.address}>
            <span><span>{o.address}</span><small>{o.note}</small></span>
            <Button onClick={() => { M.chooseRecipient(r.id, o); go(r.id) }}>{o.label}</Button>
          </div>
        ))}
      </div>
      <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)', marginTop: 16 }}>You’ll confirm the address before sending.</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16, alignItems: 'center' }}>
        <Button onClick={() => openDialog(close => <AddressDialog close={close} r={r} />)}>Enter another address</Button>
        <Button kind="ghost" onClick={() => { M.cancelDraft(r.id); openInfo('Draft canceled', 'The invoice is unchanged and no email was sent.'); back() }}>Cancel draft</Button>
      </div>
    </>
  )
}

export function SingleDraft({ r, title, sub }: { r: Review; title: string; sub: string }) {
  const to = toOf(r)
  const first = to?.name?.split(' ')[0]
  const note = r.recipientNote
  return (
    <>
      <Title>{title}</Title>
      <Sub light loose>{sub}</Sub>
      <Gap h={22} />
      <MailCard r={r} />
      <div className="rv-two split" style={{ marginTop: 20 }}>
        {r.attachment && <div className="rv-fact" style={{ height: 'auto', alignItems: 'flex-start', paddingLeft: 2 }}>
          <Icon name="docRow" /><span><b style={{ display: 'block', fontSize: 13, color: 'var(--heading)', fontWeight: 500 }}>{r.attachment.file}</b><span style={{ fontSize: 12, display: 'block', marginTop: 5 }}>{r.attachment.note}</span></span>
        </div>}
        {note && <div className="rv-fact" style={{ height: 'auto', alignItems: 'flex-start' }}>
          <Icon name="members" /><span><b style={{ display: 'block', fontSize: 13, color: 'var(--heading)', fontWeight: 500 }}>{note.title}</b><span style={{ fontSize: 12, display: 'block', marginTop: 5 }}>{note.sub}</span></span>
        </div>}
      </div>
      <Foot style={{ marginTop: 20, paddingTop: 20 }}>
        <div className="rv-ask"><b>Send to {to!.name}?</b><span>From {sender(r.email!)}. This can’t be undone.</span></div>
        <SendButton r={r} onSend={() => { M.sendSingle(r.id); go(r.id) }}>Approve and send</SendButton>
      </Foot>
    </>
  )
}

export function Failed({ r }: ReviewProps) {
  const f = r.failure!
  return (
    <>
      <Title>Email wasn’t sent</Title>
      <Sub light>{f.label}, revision {r.rev} saved {f.saved}</Sub>
      <Gap h={26} />
      <div className="rv-card rv-banner" style={{ borderRadius: 12, padding: '14px 16px 14px 16px' }}>
        <Icon name="alertCircle" size={16} />
        <span className="m"><b style={{ fontWeight: 500 }}>{f.reason}</b><span>{f.detail}</span></span>
        <Button onClick={() => openInfo('Sign-in required', 'Your draft is saved. Reconnect Gmail to return to your message.', close => <><Button kind="ghost" onClick={close}>Not now</Button><Button kind="primary" onClick={() => { close(); openDialog(c2 => <ReconnectDialog close={c2} r={r} />) }}>Reconnect Gmail</Button></>)}>View draft</Button>
        <Button kind="primary" onClick={() => openDialog(close => <ReconnectDialog close={close} />)}>Reconnect Gmail</Button>
      </div>
    </>
  )
}

function DocCard({ r }: ReviewProps) {
  const d = r.doc!
  return (
    <div className="rv-card rv-doc">
      <div className="rv-doc-head"><b><Icon name="docRow" />{d.name}</b><span>Revision {d.rev}</span></div>
      <div className="rv-doc-body">{d.sections.map(s => <section key={s.q}><h4>{s.q}</h4><p>{s.a}</p></section>)}</div>
    </div>
  )
}
function DocLinks({ r }: ReviewProps) {
  return <div style={{ display: 'flex', gap: 24, marginTop: 22 }}>{r.doc!.links.map(l => <a key={l.label} className="rv-fact" href={hrefTo(l.to)}><Icon name={l.icon} /><span>{l.label}</span></a>)}</div>
}

export function DocReview({ r }: ReviewProps) {
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (asking) ref.current?.focus() }, [asking])
  const owner = M.firstName(r.creator)
  const mine = r.reviewers.find(p => p.person === 'mv')
  const done = r.status === 'approved', changed = r.status === 'changes'
  const send = () => { if (note.trim()) M.requestDocChanges(r.id, note.trim()) }
  return (
    <>
      <Title>{r.title}</Title>
      <div className="rv-sub" style={{ marginTop: 18 }}>
        <Avatar id={done || changed ? 'mv' : r.creator} size={18} />
        <span>{done ? `You approved revision ${r.doc!.rev}` : changed ? 'You requested changes' : `${personName(r.creator)} requested your review`}, {done || changed ? mine!.at : r.doc!.requestedAt}</span>
      </div>
      <Gap h={35} />
      <DocCard r={r} />
      <DocLinks r={r} />
      {asking && !changed && !done ? (
        <div style={{ marginTop: 48, borderTop: '1px solid var(--rule)', paddingTop: 16 }}>
          <div className="rv-who" style={{ gap: 10, height: 36 }}><Avatar id="mv" size={18} /><b style={{ fontWeight: 600, color: 'var(--heading)' }}>Feedback for {owner}</b><b style={{ fontWeight: 600, color: 'var(--heading)' }}>Revision {r.doc!.rev}</b></div>
          <Textarea bordered ref={ref} className="rv-text" value={note} placeholder={`What should ${owner} change?`} onChange={e => setNote(e.target.value)}
            onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') send(); if (e.key === 'Escape') { e.stopPropagation(); setAsking(false) } }}
            style={{ marginTop: 12, height: 80, padding: '14px 14px', borderRadius: 12, borderColor: 'var(--accent)', borderWidth: .7 }} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <Button onClick={() => setAsking(false)}>Cancel</Button>
            <Button kind="primary" disabled={!note.trim()} onClick={send}>Request changes</Button>
          </div>
        </div>
      ) : (
        <Foot style={{ marginTop: 48, paddingTop: 20, alignItems: changed ? 'flex-start' : 'center' }}>
          {done && <><span className="msg">{personName(r.creator)} was notified and can publish the FAQ.</span><Button onClick={back}>Back to reviews</Button></>}
          {changed && <><div><div style={{ fontSize: 14, fontWeight: 400, color: 'var(--heading)', lineHeight: '20px' }}>{r.feedback!.text}</div><div style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)', marginTop: 8 }}>Waiting for {personName(r.creator)} to revise the FAQ</div></div><Button onClick={back}>Back to reviews</Button></>}
          {!done && !changed && <><span className="msg">{owner} publishes the FAQ after you approve revision {r.doc!.rev}.</span>
            <span className="btns"><Button onClick={() => setAsking(true)}>Request changes</Button><Button kind="primary" onClick={() => M.approveDoc(r.id)}>Approve</Button></span></>}
        </Foot>
      )}
    </>
  )
}

export function DocOwner({ r }: ReviewProps) {
  const who = M.firstName('mv')
  const title = r.status === 'approved' ? `Approved by ${who}` : r.status === 'changes' ? `${who} requested changes` : `Waiting for ${who}`
  return (
    <>
      <Title>{title}</Title>
      <Sub light loose>{r.doc!.name}, revision {r.doc!.rev}</Sub>
      <Gap h={22} />
      <DocCard r={r} />
      <DocLinks r={r} />
      <Foot style={{ marginTop: 48, paddingTop: 12 }}>
        <span className="msg">{r.status === 'changes' ? r.feedback!.text : r.status === 'approved' ? 'You can publish the FAQ.' : `${who} has your request.`}</span>
        <Button onClick={back}>Back to reviews</Button>
      </Foot>
    </>
  )
}

export function Digest({ r, as }: ReviewAsProps) {
  const mine = as === r.owner
  const d = r.digest!
  const rows: [string, ReactNode][] = [['From', <Addr key="from" name={r.email!.from} address={r.email!.fromAddress} />], ['To', `${toOf(r)!.label}, ${toOf(r)!.count}`], ['Subject', r.email!.subject]]
  return (
    <>
      <Title>{r.title}</Title>
      <Sub light loose>{d.date}, for review by {personName(r.owner)}</Sub>
      <Gap h={32} />
      <div className="rv-card rv-mail" style={{ padding: '10px 24px 17px', borderColor: 'var(--separator)' }}>
        {rows.map(([k, v]) => (
          <div className="rowf" style={{ height: 44 }} key={k}><span className="lab">{k}</span><span className="val">{v}</span></div>
        ))}
        <hr style={{ margin: '14px 0 22px' }} />
        <div className="rv-body" style={{ fontSize: 14, lineHeight: '22px' }}>{clean(bodyOf(r)).map((p, i, a) => <p key={i} style={{ marginBottom: i < a.length - 1 ? 22 : 0 }}>{p}</p>)}</div>
      </div>
      <div className="rv-two" style={{ marginTop: 60, gap: 16 }}>
        {d.cards.map(c => (
          <a key={c.to} href={hrefTo(c.to)} className="rv-card rv-link-card"><Icon name={c.icon} /><span><b>{c.title}</b><span>{c.sub}</span></span><span className="go"><Icon name="rvCaretR" /></span></a>
        ))}
      </div>
      <Foot style={{ marginTop: 87, paddingTop: 35, alignItems: 'center' }}>
        <span className="msg" style={{ fontWeight: 400 }}>{mine ? 'Only you can send this digest.' : `Only ${M.firstName(r.owner)} can send this digest.`}</span>
        {mine
          ? <span className="btns"><Button onClick={() => { M.discardDigest(r.id); back() }}>Discard</Button><SendButton r={r} onSend={() => M.sendDigest(r.id)}>Approve and send</SendButton></span>
          : <Button onClick={() => M.setAs(r.owner)}>Review as {personName(r.owner)}</Button>}
      </Foot>
    </>
  )
}

export function Simple({ title, sub, text }: { title: string; sub: string; text?: string }) {
  return (
    <>
      <Title>{title}</Title>
      <Sub light>{sub}</Sub>
      {text && <div style={{ marginTop: 24, fontSize: 14, color: 'var(--body)', fontWeight: 400 }}>{text}</div>}
      <div style={{ marginTop: 28 }}><Button onClick={back}>Back to reviews</Button></div>
    </>
  )
}

export function ReviewBody({ r, as, query }: { r: Review; as: string; query: Record<string, string> }) {
  const view = query['view'] || (query['compare'] ? 'compare' : undefined)
  const isCreator = r.creator === as
  const mine = r.reviewers?.find(p => p.person === as && p.requested)
  const owner = r.owner === as
  if (r.status === 'discarded') return <Simple title="Digest discarded" sub="No email was sent." />
  if (r.status === 'canceled') return <Simple title="Draft canceled" sub="The invoice is unchanged and no email was sent." />
  if (!isCreator && !mine && !owner) return <Simple title="Private draft" sub={`Only ${personName(r.creator)} can see this review.`} />

  if (r.kind === 'doc') return isCreator ? <DocOwner r={r} /> : <DocReview r={r} />
  if (r.kind === 'digest') return r.status === 'sent' ? <Sent r={r} as={as} /> : <Digest r={r} as={as} />

  if (view === 'recipients' && r.audience) return <Recipients r={r} />
  if (!isCreator) {
    if (r.status === 'waiting' && !mine!.decision) return view === 'changes' ? <ReturnToOwner r={r} /> : <AudienceReview r={r} />
    return <ReviewerDone r={r} as={as} />
  }
  if (r.conflict) return <Conflict r={r} />
  if (r.local) return <Offline r={r} />
  const editable = ['draft', 'waiting', 'audience-approved', 'changes-requested', 'recovered'].includes(r.status)
  if (r.proposal || view === 'compare') return <Compare r={r} from={query['from']} />
  if (view === 'edit' && editable) return <EditDraft r={r} />
  switch (r.status) {
    case 'draft': return toOf(r)?.audience ? <Draft r={r} /> : <SingleDraft r={r} title="Review invoice email" sub="Private draft, one recipient" />
    case 'waiting': return <Waiting r={r} />
    case 'changes-requested': return <AudienceChanged r={r} />
    case 'audience-approved': return <FinalReview r={r} />
    case 'delivering': return <Delivering r={r} />
    case 'partial': return view === 'retry' ? <RetryConfirm r={r} /> : <Partial r={r} />
    case 'sent': return <Sent r={r} as={as} />
    case 'needs-input': return <NeedsInput r={r} />
    case 'failed': return <Failed r={r} />
    case 'recovered': return <SingleDraft r={r} title="Review recovered draft" sub="Gmail reconnected. Nothing sent yet" />
    default: return <Simple title={r.title} sub={r.status} />
  }
}
