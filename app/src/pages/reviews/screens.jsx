import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Avatar, Button, Icon, Dialog, openDialog, toast, useHotkey } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { CONTACTS } from '../../data/reviews.js'
import * as M from './model.js'
import { body as bodyOf, recipientStats, groupOf, personName } from './model.js'

const go = (id, view, extra = '') => navigate('/review/' + id + (view ? '?view=' + view : '') + extra)
const back = () => navigate('/reviews')
const clean = t => t.split('\n\n')
const byLine = r => r.revisions.find(v => v.n === r.rev)?.by === 'legan' ? 'Drafted by Legan' : 'Edited by you'
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`

export const Title = ({ children }) => <h1 className="rv-title">{children}</h1>
const Dot = () => <span className="dot">·</span>
export const dots = children => (Array.isArray(children) ? children : [children]).flatMap((c, i) => typeof c === 'string'
  ? c.split(' · ').flatMap((part, j) => j ? [<Dot key={`${i}-${j}`} />, part] : [part])
  : [c])
export const Sub = ({ children, light, big, loose }) => <div className={'rv-sub' + (light ? ' light' : '') + (big ? ' big' : '')} style={loose ? { marginTop: 17 } : undefined}><span>{dots(children)}</span></div>

function Gap({ h = 30 }) { return <div style={{ height: h }} /> }

/* ---------- the message card ---------- */

function Addr({ name, address }) {
  return <><span style={{ color: 'var(--heading)' }}>{name}</span><span className="addr" style={{ marginLeft: 8 }}>&lt;{address}&gt;</span></>
}

function toValue(r) {
  const to = r.email.to
  if (!to) return <span style={{ color: 'var(--caption)' }}>Choose a recipient</span>
  if (to.audience) return dots(`${to.label} · ${recipientStats(r).included} recipients`)
  if (to.count) return dots(`${to.label} · ${to.count}`)
  return <Addr name={to.name} address={to.address} />
}

export function MailCard({ r, text, toOverride, noBody, children, flat }) {
  const e = r.email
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

function Facts({ r }) {
  const s = recipientStats(r)
  return (
    <div className="rv-facts">
      {r.brief && <a className="rv-fact" href={'#' + r.brief.to}><Icon name="docRow" /><span>{dots([r.brief.title, ' · Revision ', r.brief.rev])}</span></a>}
      {r.audience && <a className="rv-fact" href={`#/review/${r.id}?view=recipients`}><Icon name="members" /><span>{dots([`${r.audience.label} · ${s.included} included · ${s.unsub} excluded`])}</span></a>}
    </div>
  )
}

function Foot({ children, plain, style }) { return <div className={'rv-foot' + (plain ? ' plain' : '')} style={style}>{children}</div> }

/* ---------- dialogs ---------- */

function Info({ close, title, text, actions, width = 440 }) {
  return (
    <Dialog onClose={close} width={width} title={<span className="rv-dlg-title">{title}</span>}>
      <div style={{ padding: '10px 24px 4px', fontSize: 13, color: 'var(--muted)', lineHeight: '20px', fontWeight: 400 }}>{text}</div>
      <div className="dialog-foot" style={{ paddingTop: 18 }}>{actions ?? <Button kind="primary" onClick={close}>Done</Button>}</div>
    </Dialog>
  )
}
export const openInfo = (title, text, actions) => openDialog(close => <Info close={close} title={title} text={text} actions={actions?.(close)} />)

function AskDialog({ close, r }) {
  const [text, setText] = useState('')
  const ref = useRef(null)
  useEffect(() => { const t = setTimeout(() => ref.current?.focus(), 40); return () => clearTimeout(t) }, [])
  const add = s => { setText(t => t.trim() ? t.replace(/\s*$/, ' ') + s : s); ref.current?.focus() }
  const send = () => {
    if (!text.trim()) return
    M.askLegan(r.id, text.trim()); close(); go(r.id)
  }
  return (
    <Dialog onClose={close} width={536} top={259} title={<span className="rv-dlg-title">Ask Legan to revise</span>}>
      <div style={{ padding: '22px 24px 32px' }}>
        <div className="rv-sub" style={{ margin: 0 }}>{r.name ?? r.title} <span className="dot">·</span> Revision {r.rev}</div>
        <textarea ref={ref} className="rv-text" rows={3} value={text} placeholder="What should change?" onChange={e => setText(e.target.value)}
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

function AddressDialog({ close, r }) {
  const [v, setV] = useState('')
  const [err, setErr] = useState('')
  const field = useRef(null)
  useEffect(() => { const t = setTimeout(() => field.current?.focus(), 40); return () => clearTimeout(t) }, [])
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())
  const submit = () => {
    if (!ok) { setErr('Enter a full email address'); return }
    const address = v.trim()
    M.chooseRecipient(r.id, { name: address.split('@')[0].replace(/^./, c => c.toUpperCase()), address, note: '' }, 'custom'); close()
    toast('Recipient set')
  }
  return (
    <Dialog onClose={close} width={440} title={<span className="rv-dlg-title">Enter an address</span>}>
      <div style={{ padding: '14px 24px 4px' }}>
        <input ref={field} className={'input' + (err ? ' error' : '')} placeholder="name@company.com" value={v} onChange={e => { setV(e.target.value); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') submit() }} />
        <div style={{ minHeight: 18, marginTop: 8, fontSize: 12, color: 'var(--error)' }}>{err}</div>
      </div>
      <div className="dialog-foot"><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={submit}>Use this address</Button></div>
    </Dialog>
  )
}

function ThreadDialog({ close, r }) {
  const reply = r.input.reply
  const msg = (who, init, when, text) => (
    <div style={{ display: 'flex', gap: 12, marginBottom: 18 }}>
      <span className="avatar" style={{ width: 24, height: 24, background: '#647572', fontSize: 10 }}>{init}</span>
      <div><div style={{ fontSize: 13, fontWeight: 600 }}>{who} <span style={{ fontWeight: 400, color: 'var(--muted)', marginLeft: 6 }}>{when}</span></div><div style={{ fontSize: 13, lineHeight: '20px', marginTop: 4, color: 'var(--body)', fontWeight: 400 }}>{text}</div></div>
    </div>
  )
  return (
    <Dialog onClose={close} width={520} title={<span className="rv-dlg-title">Email thread</span>}>
      <div style={{ padding: '16px 24px 0' }}>
        {msg('Minh Quân Vũ', 'MV', 'Jan 12', 'Hi Lotus Hotels, invoice 1042 is attached. It is due on Jan 12.')}
        {msg(reply.name, reply.initials, `${reply.date} · ${reply.time}`, reply.text)}
      </div>
      <div className="dialog-foot"><Button kind="primary" onClick={close}>Done</Button></div>
    </Dialog>
  )
}

function ReconnectDialog({ close, r }) {
  return (
    <Dialog onClose={close} width={440} title={<span className="rv-dlg-title">Reconnect Gmail</span>}>
      <div style={{ padding: '10px 24px 4px', fontSize: 13, color: 'var(--muted)', lineHeight: '20px', fontWeight: 400 }}>
        Sign in as quan@minhcorp.vn to restore sending. Your draft is saved and reconnecting won’t send it.
      </div>
      <div className="dialog-foot" style={{ paddingTop: 18 }}>
        <Button kind="ghost" onClick={() => { close(); navigate('/settings/connections/gmail') }}>Open settings</Button>
        <Button kind="primary" onClick={() => { M.reconnectGmail(r.id); close(); go(r.id) }}>Reconnect Gmail</Button>
      </div>
    </Dialog>
  )
}

/* ---------- 5.9 draft, 5.10 edit, 5.12 compare ---------- */

export function Draft({ r }) {
  return (
    <>
      <Title>Private draft</Title>
      <Sub>Revision {r.rev} · {byLine(r)}</Sub>
      <Gap />
      <MailCard r={r} />
      <Facts r={r} />
      <Foot style={{ marginTop: 20 }}>
        <span className="msg">Lan checks the audience for 50 or more recipients.</span>
        <span className="btns">
          <Button onClick={() => go(r.id, 'edit')}>Edit draft</Button>
          <Button onClick={() => openDialog(close => <AskDialog close={close} r={r} />)}>Ask Legan to revise</Button>
          <Button kind="primary" onClick={() => M.requestReview(r.id)}>Request Lan’s review</Button>
        </span>
      </Foot>
    </>
  )
}

function Area({ value, onChange, focus, onKeyDown }) {
  const ref = useRef(null)
  useLayoutEffect(() => { const el = ref.current; el.style.height = '24px'; el.style.height = el.scrollHeight + 'px' }, [value])
  useEffect(() => { if (focus) { ref.current.focus(); ref.current.setSelectionRange(value.length, value.length) } }, []) // eslint-disable-line
  return <textarea ref={ref} rows={1} value={value} spellCheck={false} onChange={e => onChange(e.target.value)} onKeyDown={onKeyDown} />
}

export function EditDraft({ r }) {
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
  const keys = e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); save() } }
  return (
    <>
      <Title>Edit draft</Title>
      <Sub>Revision {r.rev} · Private</Sub>
      <Gap />
      <MailCard r={r}>
        {paras.map((p, i) => <Area key={i} value={p} focus={i === paras.length - 1} onKeyDown={keys} onChange={v => setParas(ps => ps.map((x, j) => j === i ? v : x))} />)}
      </MailCard>
      <Facts r={r} />
      <Foot style={{ marginTop: 20 }}>
        <span className="msg">{offline ? 'You’re offline. Edits save on this device.' : 'Only you can see these edits.'}</span>
        <span className="btns"><Button onClick={cancel}>Cancel</Button><Button kind="primary" onClick={save}>Save draft</Button></span>
      </Foot>
    </>
  )
}

export function Compare({ r, from }) {
  const pending = r.proposal
  const toN = pending ? pending.n : r.rev
  const fromN = pending ? r.rev : (from && from < r.rev ? Number(from) : r.rev - 1)
  const a = r.revisions.find(v => v.n === fromN)
  if (!a) return <Simple title="Compare revisions" sub="There is only one revision so far." />
  const b = pending ? { body: pending.body, prompt: pending.prompt, promptBy: pending.by, promptAt: pending.at } : r.revisions.find(v => v.n === toN)
  const d = M.diffBodies(a.body, b.body)
  const s = recipientStats(r)
  const prompt = b.prompt
  return (
    <>
      <Title>Compare revisions</Title>
      <Sub light loose>{r.name ?? r.title} <span className="dot">·</span> Legan changed the {d.added.length || d.removed.length ? 'introduction' : 'wording'}</Sub>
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
        <div className="rv-card"><h4>Revision {fromN} <span className="dot">·</span> Original</h4>
          <div className="rv-diff">{d.removed.length ? <><i>−</i><span>{d.removed.join(' ')}</span></> : <span className="empty">Nothing removed</span>}</div></div>
        <div className="rv-card"><h4>Revision {toN} <span className="dot">·</span> {pending ? 'Proposed' : 'Current'}</h4>
          <div className="rv-diff">{d.added.length ? <><i>+</i><span>{d.added.join(' ')}</span></> : <span className="empty">Nothing added</span>}</div></div>
      </div>
      {d.same.length > 0 && <div style={{ marginTop: 24 }}>
        <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--caption)' }}>Unchanged</div>
        <div style={{ fontSize: 14, color: 'var(--body)', fontWeight: 400, marginTop: 8, lineHeight: '21px' }}>{d.same.join(' ')}</div>
      </div>}
      <div className="rv-line" style={{ marginTop: 28 }}>
        <div className="rv-who"><Icon name="statusDone" /><span><span className="t">Audience unchanged</span><small>{s.included} included <span className="dot">·</span> {s.unsub} excluded</small></span></div>
        <span style={{ display: 'flex', gap: 8 }}>
          {pending ? <>
            <Button onClick={() => { M.rejectProposal(r.id); go(r.id) }}>Keep revision {r.rev}</Button>
            <Button kind="primary" onClick={() => { M.acceptProposal(r.id); go(r.id) }}>Use revision {toN}</Button>
          </> : <Button kind="primary" onClick={() => go(r.id)}>Back to draft</Button>}
        </span>
      </div>
    </>
  )
}

/* ---------- 5.3 waiting ---------- */

export function Waiting({ r }) {
  return (
    <>
      <Title>Waiting for Lan</Title>
      <Sub light>Revision {r.rev} · Audience review</Sub>
      <Gap />
      <MailCard r={r} />
      <div className="rv-line" style={{ marginTop: 28 }}>
        <div className="rv-who"><Avatar id="ln" size={20} /><span className="t" style={{ color: 'var(--body)' }}>Only you can send after Lan approves.</span></div>
        <Button onClick={() => M.withdraw(r.id)}>Withdraw request</Button>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 28 }}>
        <Button onClick={() => go(r.id, 'recipients')}>View recipients</Button>
        <Button onClick={back}>Back to reviews</Button>
      </div>
    </>
  )
}

/* ---------- 5.13 audience review (as Lan), 5.15 return ---------- */

function Summary({ r, children }) {
  const s = recipientStats(r)
  return (
    <div className="rv-card rv-sum">
      <h3>{s.included} eligible recipients</h3>
      <div className="l2">{r.audience.label} <span className="dot">·</span> {s.total} total <span className="dot">·</span> {s.unsub} unsubscribed</div>
      <div className="l3">{r.audience.previous ? `Previously ${r.audience.previous} · ${({ 1: 'One', 2: 'Two', 3: 'Three' })[r.audience.removed.length] ?? r.audience.removed.length} more unsubscribed` : r.audience.snapshot}</div>
      <Button onClick={() => go(r.id, 'recipients')}>View recipients</Button>
    </div>
  )
}

export function AudienceReview({ r }) {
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
        <div className="rowf" style={{ height: 35 }}><span className="lab" style={{ width: 90 }}>From</span><span className="val"><Addr name={r.email.from} address={r.email.fromAddress} /></span></div>
        <div className="rowf" style={{ height: 35 }}><span className="lab" style={{ width: 90 }}>Subject</span><span className="val" style={{ color: 'var(--body)' }}>{r.email.subject}</span></div>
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

export function ReturnToOwner({ r }) {
  const [note, setNote] = useState('')
  const ref = useRef(null)
  useEffect(() => { ref.current?.focus() }, [])
  const cancel = () => go(r.id)
  useHotkey('escape', cancel, { allowInInput: true })
  const send = () => { if (note.trim()) { M.returnToOwner(r.id, note.trim()); go(r.id) } }
  return (
    <>
      <Title>Request changes</Title>
      <Sub loose>{r.name ?? r.title} <span className="dot">·</span> Revision {r.rev}</Sub>
      <Gap h={22} />
      <Summary r={r} />
      <div className="rv-h2" style={{ marginTop: 28 }}>What needs to change?</div>
      <textarea ref={ref} className="rv-text" value={note} placeholder="Tell Quân what to fix" onChange={e => setNote(e.target.value)}
        onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') send() }}
        style={{ marginTop: 16, height: 140 }} />
      <Foot plain style={{ marginTop: 20 }}>
        <span className="msg">{M.firstName(r.creator)} gets your note. Sending stays locked.</span>
        <span className="btns"><Button onClick={cancel}>Cancel</Button><Button kind="primary" disabled={!note.trim()} onClick={send}>Return to {M.firstName(r.creator)}</Button></span>
      </Foot>
    </>
  )
}

export function ReviewerDone({ r, as }) {
  const mine = r.reviewers.find(p => p.person === as)
  const dec = mine?.decision
  const title = r.status === 'sent' ? 'Email sent' : dec === 'changes' ? 'Changes requested' : dec === 'approved' ? 'Audience approved' : 'Review'
  return (
    <>
      <Title>{title}</Title>
      <Sub loose>{r.name ?? r.title} <span className="dot">·</span> Revision {r.rev}{mine?.at ? ` · ${mine.at}` : ''}</Sub>
      <Gap h={22} />
      {r.audience && <Summary r={r} />}
      {mine?.note && <div className="rv-who top" style={{ marginTop: 24 }}><Avatar id={as} size={20} /><span><span className="t">{personName(as)} requested changes</span><small style={{ fontWeight: 400 }}>{mine.note}</small></span></div>}
      <Foot plain><span className="msg">{r.status === 'sent' ? `${M.firstName(r.creator)} sent the message.` : `Waiting for ${M.firstName(r.creator)}.`}</span><Button onClick={back}>Back to reviews</Button></Foot>
    </>
  )
}

/* ---------- 5.16 audience changed ---------- */

export function AudienceChanged({ r }) {
  const s = recipientStats(r)
  const fb = r.feedback
  return (
    <>
      <Title>The audience changed</Title>
      <Sub light loose>Revision {r.rev} · Nothing sent</Sub>
      <Gap h={22} />
      <Summary r={r} />
      <div className="rv-who top" style={{ marginTop: 24 }}>
        <Avatar id={fb?.by || 'ln'} size={20} />
        <span><span className="t">{personName(fb?.by || 'ln')} requested changes</span><small style={{ fontWeight: 400, fontSize: 13, marginTop: 6 }}>{fb?.text}</small></span>
      </div>
      <div className="rv-h2" style={{ marginTop: 40 }}>Removed since review</div>
      <div className="rv-table" style={{ marginTop: 22 }}>
        <div className="rv-th"><span style={{ width: 184 }}>Name</span><span style={{ width: 302 }}>Address</span><span>Reason</span></div>
        {r.audience.removed.map(x => { const c = CONTACTS[x.id]; return (
          <div className="rv-tr" key={x.id}><span className="rv-td" style={{ width: 184 }}>{c.name}</span><span className="rv-td" style={{ width: 302 }}>{c.address}</span><span className="rv-td">Unsubscribed at {x.at}</span></div>
        ) })}
      </div>
      <Foot plain style={{ marginTop: 22 }}>
        <span className="msg" style={{ fontWeight: 400 }}>{r.audience.previous} → {s.included} eligible. Lan must review the new list.</span>
        <Button kind="primary" onClick={() => M.rerequestReview(r.id)}>Request Lan’s review</Button>
      </Foot>
    </>
  )
}

/* ---------- 5.14 recipients ---------- */

export function Recipients({ r }) {
  const [tab, setTab] = useState('all')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const s = recipientStats(r)
  const extra = r.audience.extraUnsub || []
  const failed = new Set(r.failed || [])
  const status = c => {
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
  }, [tab, q, extra.length]) // eslint-disable-line
  useEffect(() => setPage(0), [tab, q])
  const size = 8, start = page * size, shown = rows.slice(start, start + size)
  const pills = [['all', `All ${s.total}`], ['included', `Included ${s.included}`], ['excluded', `Excluded ${s.unsub}`]]
  return (
    <>
      <Title>{r.audience.label}</Title>
      <Sub light>{r.name ?? r.title} <span className="dot">·</span> Customer list from {r.audience.snapshot}</Sub>
      <Gap h={44} />
      <div className="rv-line">
        <div role="tablist" style={{ display: 'flex', gap: 6 }}>
          {pills.map(([k, l]) => <button key={k} role="tab" className="rv-pill" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        <label className="rv-search"><Icon name="search16" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a recipient" aria-label="Find a recipient" /></label>
      </div>
      <div className="rv-table" style={{ marginTop: 28 }}>
        <div className="rv-th"><span style={{ width: 208 }}>Name</span><span style={{ width: 310 }}>Address</span><span>Delivery</span></div>
        {shown.map(c => (
          <div className="rv-tr" key={c.id}><span className="rv-td" style={{ width: 208 }}>{c.name}</span><span className="rv-td" style={{ width: 310 }}>{c.address}</span><span className="rv-td">{status(c)}</span></div>
        ))}
        {!shown.length && <div className="rv-tr" style={{ color: 'var(--muted)' }}>No recipients match</div>}
      </div>
      <div className="rv-line" style={{ marginTop: 13, padding: '0 0 0 16px' }}>
        <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--muted)' }}>{rows.length ? `${start + 1}–${Math.min(rows.length, start + size)} of ${rows.length}` : '0 of 0'}</span>
        <span style={{ display: 'flex', gap: 8 }}>
          {page > 0 && <Button onClick={() => setPage(p => p - 1)}>Previous page</Button>}
          {start + size < rows.length && <Button onClick={() => setPage(p => p + 1)}>Next page</Button>}
        </span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 26 }}><Button kind="primary" onClick={() => go(r.id)}>Back to review</Button></div>
    </>
  )
}

/* ---------- 5.17 final review ---------- */

export function FinalReview({ r }) {
  const s = recipientStats(r)
  const approval = [...r.log].reverse().find(l => l.who === 'ln')
  return (
    <>
      <Title>Final review</Title>
      <Sub>Revision {r.rev} · {byLine(r)}</Sub>
      <Gap />
      <MailCard r={r} />
      <div className="rv-line" style={{ marginTop: 20 }}>
        <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)' }}>{s.unsub} unsubscribed contacts excluded</span>
        <Button onClick={() => go(r.id, 'recipients')}>View recipients</Button>
      </div>
      <div className="rv-line" style={{ marginTop: 15 }}>
        <div className="rv-who" style={{ gap: 12 }}><Avatar id="ln" size={24} /><span><span className="t">Lan Nguyen approved the audience</span><small>{dots([`Revision ${r.rev} · ${approval ? `Jan 15, ${approval.time} ICT` : ''}`])}</small></span></div>
        <Icon name="statusDone" />
      </div>
      <Foot style={{ marginTop: 28, paddingTop: 20 }}>
        <div className="rv-ask"><b>Send {s.included} separate emails?</b><span>From quan@minhcorp.vn <span className="dot">·</span> This can’t be undone.</span></div>
        <span className="btns"><Button onClick={back}>Not now</Button><Button kind="primary" onClick={() => { M.approveAndSend(r.id); go(r.id) }}>Approve and send</Button></span>
      </Foot>
    </>
  )
}

/* ---------- 5.18 sent, 5.19 delivering, 5.20 partial, 5.21 retry ---------- */

const ICON = { ok: 'statusDone', wait: 'statusInProgress', bad: 'rvAlertRed' }

function Timeline({ log }) {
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

export function Sent({ r, as }) {
  const reviews = M.useReviews()
  const digest = r.kind === 'digest'
  const next = reviews.find(x => x.id !== r.id && x.creator === 'mv' && groupOf(x, 'mv') === 'ready')
  const label = next ? (next.status === 'recovered' ? `Gmail reconnected · ${next.failure.label} ready for review` : `${next.title} ready for review`) : 'Nothing else is waiting for you'
  const when = digest ? r.sentAt : r.sentAt?.replace(/^(\w+ \d+), (.*)$/, '$1, 2027 · $2')
  return (
    <>
      <Title>{digest ? 'Digest sent' : 'Email sent'}</Title>
      <Sub>{when}</Sub>
      <Gap />
      <MailCard r={r} noBody />
      <div className="rv-h2" style={{ marginTop: 34 }}>Delivery history</div>
      <div style={{ marginTop: 26 }}><Timeline log={r.log} /></div>
      <Foot style={{ marginTop: 28 }}>
        <span className="msg">{digest ? 'Future drafts still require Lan’s review.' : label.replace(' · ', '  ·  ')}</span>
        <span className="btns">
          {!digest && <Button onClick={() => openInfo(r.name ?? r.title, `Gmail accepted ${r.accepted || recipientStats(r).included || 1} separate messages from quan@minhcorp.vn on ${r.sentAt}. The delivery history is in ${r.id}.`)}>View in Gmail</Button>}
          <Button onClick={() => navigate(next ? '/review/' + next.id : '/reviews')}>{digest ? 'Back to reviews' : 'Next review'}</Button>
        </span>
      </Foot>
    </>
  )
}

export function Delivering({ r }) {
  return (
    <>
      <Title>Checking delivery</Title>
      <Sub light loose>{r.name ?? r.title} <span className="dot">·</span> Revision {r.rev}</Sub>
      <Gap h={63} />
      <Timeline log={r.log} />
      <div style={{ display: 'flex', gap: 8, marginTop: 24 }}>
        <Button onClick={() => M.checkAgain(r.id)}>Check again</Button>
        <Button onClick={back}>Back to reviews</Button>
      </div>
    </>
  )
}

export function Partial({ r }) {
  const [all, setAll] = useState(false)
  const s = recipientStats(r)
  const list = r.failed.map(i => CONTACTS[i])
  const shown = all ? list : list.slice(0, 3)
  return (
    <>
      <Title>{plural(r.failed.length, 'message')} failed</Title>
      <Sub light loose>{r.sentAt} <span className="dot">·</span> Gmail accepted {r.accepted} of {s.included} attempts.</Sub>
      <Gap h={32} />
      <div className="rv-h2">Failed recipients</div>
      <div style={{ marginTop: 7, fontSize: 13, color: 'var(--muted)', fontWeight: 400 }}>Gmail temporarily rejected these messages. We skipped {s.unsub} unsubscribed contacts.</div>
      <div className="rv-table" style={{ marginTop: 20 }}>
        <div className="rv-th"><span style={{ width: 374 }}>Address</span><span>Response</span></div>
        {shown.map(c => <div className="rv-tr" key={c.id}><span className="rv-td" style={{ width: 374 }}>{c.address}</span><span className="rv-td">{c.failReason}</span></div>)}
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

export function RetryConfirm({ r }) {
  const n = r.failed.length
  const approval = r.log.find(l => l.who === 'ln')
  return (
    <>
      <Title>Retry {plural(n, 'message')}?</Title>
      <Sub light loose>{r.name ?? r.title} <span className="dot">·</span> Revision {r.rev}</Sub>
      <Gap h={22} />
      <MailCard r={r} toOverride={`${n} failed recipients only`} />
      <div className="rv-who top" style={{ marginTop: 24 }}>
        <Icon name="statusDone" />
        <span><span className="t">Revision {r.rev} unchanged</span><small>Lan approved the original list at {approval?.time || '8:57 AM'}.</small></span>
      </div>
      <Foot style={{ marginTop: 26, paddingTop: 20 }}>
        <div className="rv-ask"><b>{n} failed addresses only</b><span>Gmail accepted the other {r.accepted}. They won’t be retried.</span></div>
        <span className="btns"><Button onClick={() => go(r.id)}>Cancel</Button><Button kind="primary" onClick={() => { M.retryFailed(r.id); go(r.id) }}>Approve and retry</Button></span>
      </Foot>
    </>
  )
}

/* ---------- 5.23 offline, 5.24 conflict ---------- */

export function Offline({ r }) {
  const offline = useStore(s => s.reviewsOffline)
  const l = r.local
  return (
    <>
      <Title>{r.title}</Title>
      <Sub light loose>{offline ? 'Offline' : 'Not synced'} <span className="dot">·</span> Saved on this device at {l.at}</Sub>
      <Gap h={35} />
      <MailCard r={r} text={l.body} />
      <div className="rv-card rv-banner" style={{ marginTop: 16, borderRadius: 12 }}>
        <Icon name="rvWifiOff" />
        <span className="m">Nothing was sent. Reconnect to sync and review your edits.</span>
        <Button onClick={() => { if (M.syncLocal(r.id) === 'offline') return }}>Try again</Button>
      </div>
    </>
  )
}

function differing(a, b) {
  const x = clean(a), y = clean(b)
  const i = x.findIndex((p, k) => p !== y[k])
  const d = M.diffBodies(b, a)
  return [d.added.join(' ') || x[i < 0 ? 0 : i], d.removed.join(' ') || y[i < 0 ? 0 : i]]
}

export function Conflict({ r }) {
  const c = r.conflict
  const [mine, online] = differing(c.mine, c.online)
  const last = r.revisions.find(v => v.n === c.onlineRev)
  return (
    <>
      <Title>Choose an introduction</Title>
      <Sub light loose>Back online <span className="dot">·</span> {r.name ?? r.title}</Sub>
      <Gap h={54} />
      <div className="rv-cmp" style={{ alignItems: 'stretch' }}>
        {[
          { h: 'On this device', meta: `Unsynced edits · You · ${c.mineAt}`, text: mine, btn: <Button kind="primary" onClick={() => { M.resolveConflict(r.id, 'mine'); go(r.id) }}>Keep my edits</Button> },
          { h: 'Saved online', meta: `Revision ${c.onlineRev} · ${last?.by === 'legan' ? 'Legan' : 'You'} · ${last?.at}`, text: online, btn: <Button onClick={() => { M.resolveConflict(r.id, 'online'); go(r.id) }}>Use online copy</Button> },
        ].map(k => (
          <div className="rv-card" key={k.h} style={{ padding: '32px 20px 20px', display: 'flex', flexDirection: 'column', borderColor: 'var(--hairline)' }}>
            <div className="rv-h2" style={{ marginBottom: 14 }}>{k.h}</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)', paddingBottom: 21, borderBottom: '1px solid var(--shell)' }}>{k.meta.split(' · ').join('  ·  ')}</div>
            <div style={{ fontSize: 14, lineHeight: '22px', fontWeight: 400, color: 'var(--body)', margin: '28px 0 24px', flex: 1 }}>{k.text}</div>
            <div>{k.btn}</div>
          </div>
        ))}
      </div>
      <div style={{ fontSize: 14, fontWeight: 400, marginTop: 24, color: 'var(--heading)' }}>Keep your edits as revision {r.rev + 1} or use revision {c.onlineRev}. Both copies stay in version history.</div>
      <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)', marginTop: 10 }}>The draft stays private until you request a review.</div>
    </>
  )
}

/* ---------- 5.25 needs input, 5.26 invoice draft, 5.22 recovered, 5.27 failed ---------- */

export function NeedsInput({ r }) {
  const i = r.input
  return (
    <>
      <Title>Choose a recipient</Title>
      <Sub big light>The invoice and Mai’s reply list different addresses.</Sub>
      <Gap h={34} />
      <div className="rv-two" style={{ gap: 0, gridTemplateColumns: '365px 1fr' }}>
        <div className="rv-fact" style={{ height: 'auto', alignItems: 'flex-start' }}>
          <Icon name="docRow" /><span><b style={{ display: 'block', fontSize: 13, color: 'var(--heading)', fontWeight: 500 }}>{i.invoice.file}</b><span style={{ fontSize: 12, display: 'block', marginTop: 5 }}>{i.invoice.client} <span className="dot">·</span> {i.invoice.due}</span></span>
        </div>
        <div className="rv-fact" style={{ height: 'auto', alignItems: 'flex-start' }}>
          <Icon name="mail" /><span><b style={{ display: 'block', fontSize: 13, color: 'var(--heading)', fontWeight: 500 }}>Latest reply</b><span style={{ fontSize: 12, display: 'block', marginTop: 5 }}>{i.reply.name} <span className="dot">·</span> {i.reply.date}</span></span>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 14, marginTop: 24 }}>
        <span className="avatar" style={{ width: 24, height: 24, background: '#647572', fontSize: 10 }}>{i.reply.initials}</span>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, height: 24 }}><b style={{ fontSize: 14, fontWeight: 600 }}>{i.reply.name}</b><span style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 500 }}>{i.reply.date} · {i.reply.time}</span></div>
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
      <div style={{ display: 'flex', gap: 8, marginTop: 16, alignItems: 'center' }}>
        <Button onClick={() => openDialog(close => <AddressDialog close={close} r={r} />)}>Enter another address</Button>
        <Button kind="ghost" onClick={() => { M.cancelDraft(r.id); openInfo('Draft canceled', 'The invoice is unchanged and no email was sent.'); back() }}>Cancel draft</Button>
      </div>
    </>
  )
}

export function SingleDraft({ r, title, sub }) {
  const to = r.email.to
  const first = to?.name?.split(' ')[0]
  const note = r.recipientNote
  return (
    <>
      <Title>{title}</Title>
      <Sub light loose>{sub}</Sub>
      <Gap h={22} />
      <MailCard r={r} />
      <div className="rv-two" style={{ marginTop: 20, gap: 0, gridTemplateColumns: '365px 1fr' }}>
        {r.attachment && <div className="rv-fact" style={{ height: 'auto', alignItems: 'flex-start', paddingLeft: 2 }}>
          <Icon name="docRow" /><span><b style={{ display: 'block', fontSize: 13, color: 'var(--heading)', fontWeight: 500 }}>{r.attachment.file}</b><span style={{ fontSize: 12, display: 'block', marginTop: 5 }}>{r.attachment.note}</span></span>
        </div>}
        {note && <div className="rv-fact" style={{ height: 'auto', alignItems: 'flex-start' }}>
          <Icon name="members" /><span><b style={{ display: 'block', fontSize: 13, color: 'var(--heading)', fontWeight: 500 }}>{note.title}</b><span style={{ fontSize: 12, display: 'block', marginTop: 5 }}>{note.sub}</span></span>
        </div>}
      </div>
      <Foot style={{ marginTop: 20, paddingTop: 20 }}>
        <div className="rv-ask"><b>Send to {to.name}?</b><span>From quan@minhcorp.vn <span className="dot">·</span> This can’t be undone.</span></div>
        <Button kind="primary" onClick={() => { M.sendSingle(r.id); go(r.id) }}>Approve and send</Button>
      </Foot>
    </>
  )
}

export function Failed({ r }) {
  const f = r.failure
  return (
    <>
      <Title>Email wasn’t sent</Title>
      <Sub light>{f.label} <span className="dot">·</span> Revision {r.rev} saved {f.saved}</Sub>
      <Gap h={26} />
      <div className="rv-card rv-banner" style={{ borderRadius: 12, padding: '14px 16px 14px 16px' }}>
        <Icon name="rvAlertRed" size={16} />
        <span className="m"><b style={{ fontWeight: 500 }}>{f.reason}</b><span>{f.detail}</span></span>
        <Button onClick={() => openInfo('Sign-in required', 'Your draft is saved. Reconnect Gmail to return to your message.', close => <><Button kind="ghost" onClick={close}>Not now</Button><Button kind="primary" onClick={() => { close(); openDialog(c2 => <ReconnectDialog close={c2} r={r} />) }}>Reconnect Gmail</Button></>)}>View draft</Button>
        <Button kind="primary" onClick={() => openDialog(close => <ReconnectDialog close={close} r={r} />)}>Reconnect Gmail</Button>
      </div>
    </>
  )
}

/* ---------- documents (FAQ) ---------- */

function DocCard({ r }) {
  const d = r.doc
  return (
    <div className="rv-card rv-doc">
      <div className="rv-doc-head"><b><Icon name="docRow" />{d.name}</b><span>Revision {d.rev}</span></div>
      <div className="rv-doc-body">{d.sections.map(s => <section key={s.q}><h4>{s.q}</h4><p>{s.a}</p></section>)}</div>
    </div>
  )
}
function DocLinks({ r }) {
  return <div style={{ display: 'flex', gap: 24, marginTop: 22 }}>{r.doc.links.map(l => <a key={l.label} className="rv-fact" href={'#' + l.to}><Icon name={l.icon} /><span>{l.label}</span></a>)}</div>
}

export function DocReview({ r }) {
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const ref = useRef(null)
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
        <span>{done ? `You approved revision ${r.doc.rev}` : changed ? 'You requested changes' : `${personName(r.creator)} requested your review`} <span className="dot" style={{ margin: '0 6px' }}>·</span> {done || changed ? mine.at : r.doc.requestedAt}</span>
      </div>
      <Gap h={35} />
      <DocCard r={r} />
      <DocLinks r={r} />
      {asking && !changed && !done ? (
        <div style={{ marginTop: 48, borderTop: '1px solid var(--rule)', paddingTop: 16 }}>
          <div className="rv-who" style={{ gap: 10, height: 36 }}><Avatar id="mv" size={18} /><b style={{ fontWeight: 600, color: 'var(--heading)' }}>Feedback for {owner}</b><span className="dot">·</span><b style={{ fontWeight: 600, color: 'var(--heading)' }}>Revision {r.doc.rev}</b></div>
          <textarea ref={ref} className="rv-text" value={note} placeholder={`What should ${owner} change?`} onChange={e => setNote(e.target.value)}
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
          {changed && <><div><div style={{ fontSize: 14, fontWeight: 400, color: 'var(--heading)', lineHeight: '20px' }}>{r.feedback.text}</div><div style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)', marginTop: 8 }}>Waiting for {personName(r.creator)} to revise the FAQ</div></div><Button onClick={back}>Back to reviews</Button></>}
          {!done && !changed && <><span className="msg">{owner} publishes the FAQ after you approve revision {r.doc.rev}.</span>
            <span className="btns"><Button onClick={() => setAsking(true)}>Request changes</Button><Button kind="primary" onClick={() => M.approveDoc(r.id)}>Approve</Button></span></>}
        </Foot>
      )}
    </>
  )
}

export function DocOwner({ r }) {
  const who = M.firstName('mv')
  const title = r.status === 'approved' ? `Approved by ${who}` : r.status === 'changes' ? `${who} requested changes` : `Waiting for ${who}`
  return (
    <>
      <Title>{title}</Title>
      <Sub light loose>{r.doc.name} <span className="dot">·</span> Revision {r.doc.rev}</Sub>
      <Gap h={22} />
      <DocCard r={r} />
      <DocLinks r={r} />
      <Foot style={{ marginTop: 48, paddingTop: 12 }}>
        <span className="msg">{r.status === 'changes' ? r.feedback.text : r.status === 'approved' ? 'You can publish the FAQ.' : `${who} has your request.`}</span>
        <Button onClick={back}>Back to reviews</Button>
      </Foot>
    </>
  )
}

/* ---------- digest ---------- */

export function Digest({ r, as }) {
  const mine = as === r.owner
  const d = r.digest
  return (
    <>
      <Title>{r.title}</Title>
      <Sub light loose>{d.date} <span className="dot">·</span> Private to {personName(r.owner)}</Sub>
      <Gap h={32} />
      <div className="rv-card rv-mail" style={{ padding: '10px 24px 17px', borderColor: '#e8e8e8' }}>
        {[['From', <Addr name={r.email.from} address={r.email.fromAddress} />], ['To', dots([`${r.email.to.label} · ${r.email.to.count}`])], ['Subject', r.email.subject]].map(([k, v]) => (
          <div className="rowf" style={{ height: 44 }} key={k}><span className="lab">{k}</span><span className="val">{v}</span></div>
        ))}
        <hr style={{ margin: '14px 0 22px' }} />
        <div className="rv-body" style={{ fontSize: 14, lineHeight: '22px' }}>{clean(bodyOf(r)).map((p, i, a) => <p key={i} style={{ marginBottom: i < a.length - 1 ? 22 : 0 }}>{p}</p>)}</div>
      </div>
      <div className="rv-two" style={{ marginTop: 60, gap: 16 }}>
        {d.cards.map(c => (
          <a key={c.title} href={'#' + c.to} className="rv-card rv-link-card"><Icon name={c.icon} /><span><b>{c.title}</b><span>{c.sub}</span></span><span className="go"><Icon name="rvCaretR" /></span></a>
        ))}
      </div>
      <Foot style={{ marginTop: 87, paddingTop: 35, alignItems: 'center' }}>
        <span className="msg" style={{ fontWeight: 400 }}>{mine ? 'Only you can send this digest.' : `Only ${M.firstName(r.owner)} can send this digest.`}</span>
        {mine
          ? <span className="btns"><Button onClick={() => { M.discardDigest(r.id); openInfo('Digest discarded', 'The next run is still scheduled for Jan 25. No email was sent.'); back() }}>Discard</Button><Button kind="primary" onClick={() => M.sendDigest(r.id)}>Approve and send</Button></span>
          : <Button onClick={() => M.setAs(r.owner)}>Review as {personName(r.owner)}</Button>}
      </Foot>
    </>
  )
}

/* ---------- plain pages ---------- */

export function Simple({ title, sub, text }) {
  return (
    <>
      <Title>{title}</Title>
      <Sub light>{sub}</Sub>
      {text && <div style={{ marginTop: 24, fontSize: 14, color: 'var(--body)', fontWeight: 400 }}>{text}</div>}
      <div style={{ marginTop: 28 }}><Button onClick={back}>Back to reviews</Button></div>
    </>
  )
}

/* ---------- dispatcher ---------- */

export function ReviewBody({ r, as, query }) {
  const view = query.view || (query.compare ? 'compare' : undefined)
  const isCreator = r.creator === as
  const mine = r.reviewers?.find(p => p.person === as && p.requested)
  const owner = r.owner === as
  if (r.status === 'discarded') return <Simple title="Digest discarded" sub="The next run is still scheduled for Jan 25. No email was sent." />
  if (r.status === 'canceled') return <Simple title="Draft canceled" sub="The invoice is unchanged and no email was sent." />
  if (!isCreator && !mine && !owner) return <Simple title="Private draft" sub={`Only ${personName(r.creator)} can see this review.`} />

  if (r.kind === 'doc') return isCreator ? <DocOwner r={r} /> : <DocReview r={r} />
  if (r.kind === 'digest') return r.status === 'sent' ? <Sent r={r} as={as} /> : <Digest r={r} as={as} />

  if (view === 'recipients' && r.audience) return <Recipients r={r} />
  if (!isCreator) {
    if (r.status === 'waiting' && !mine.decision) return view === 'changes' ? <ReturnToOwner r={r} /> : <AudienceReview r={r} />
    return <ReviewerDone r={r} as={as} />
  }
  if (r.conflict) return <Conflict r={r} />
  if (r.local) return <Offline r={r} />
  const editable = ['draft', 'waiting', 'audience-approved', 'changes-requested', 'recovered'].includes(r.status)
  if (r.proposal || view === 'compare') return <Compare r={r} from={query.from} />
  if (view === 'edit' && editable) return <EditDraft r={r} />
  switch (r.status) {
    case 'draft': return r.email.to?.audience ? <Draft r={r} /> : <SingleDraft r={r} title="Review invoice email" sub="Private draft · One recipient" />
    case 'waiting': return <Waiting r={r} />
    case 'changes-requested': return <AudienceChanged r={r} />
    case 'audience-approved': return <FinalReview r={r} />
    case 'delivering': return <Delivering r={r} />
    case 'partial': return view === 'retry' ? <RetryConfirm r={r} /> : <Partial r={r} />
    case 'sent': return <Sent r={r} as={as} />
    case 'needs-input': return <NeedsInput r={r} />
    case 'failed': return <Failed r={r} />
    case 'recovered': return <SingleDraft r={r} title="Review recovered draft" sub="Gmail reconnected · Nothing sent yet" />
    default: return <Simple title={r.title} sub={r.status} />
  }
}
