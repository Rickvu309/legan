import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { HealthBadge, Avatar, Button, Icon, IconButton, Menu, SegmentedControl, Textarea, toast, usePopover } from '../../design-system'
import { useTime } from '../../lib/presentation.js'
import { actions } from '../../shell/actions.js'
import { getRoute, hrefTo, navigate } from '../../lib/router.js'
import { patch, uid, update, useStore } from '../../lib/store.js'
import { HEALTH, Health, pctOf } from './common.jsx'
import { TODAY_SHORT, nowTime } from './kit/dates.js'
import { PickButton } from './kit/pick.jsx'
import { stamped, whenSort, whenText } from '../../lib/when.js'
import { available } from '../../lib/available.js'
import { documentMark } from '../../lib/documentMark.js'

export function addActivity(coll, id, text, who) {
  update(s => {
    const me = who || s.session.me
    return { [coll]: s[coll].map(x => (x.id === id ? { ...x, activity: [{ id: uid('act'), who: me, text, time: stamped('Today, ' + nowTime()) }, ...(x.activity || [])] } : x)) }
  })
}

function BulletEditor({ lines, onChange, autoFocus, placeholder }) {
  const refs = useRef({})
  const focusReq = useRef(autoFocus ? { id: lines[lines.length - 1].id, pos: 'end' } : null)
  useLayoutEffect(() => {
    const f = focusReq.current
    if (!f) return
    focusReq.current = null
    const el = refs.current[f.id]
    if (!el) return
    el.focus()
    const r = document.createRange()
    r.selectNodeContents(el)
    r.collapse(f.pos !== 'start')
    getSelection().removeAllRanges()
    getSelection().addRange(r)
  })
  const caret = el => {
    const sel = getSelection()
    if (!sel.rangeCount) return 0
    const r = sel.getRangeAt(0)
    const pre = r.cloneRange()
    pre.selectNodeContents(el)
    pre.setEnd(r.startContainer, r.startOffset)
    return pre.toString().length
  }
  const set = (id, text) => onChange(lines.map(l => (l.id === id ? { ...l, text } : l)))
  const onKey = (e, l, i) => {
    const el = e.currentTarget
    if (e.key === 'Enter') {
      e.preventDefault()
      const at = caret(el)
      const nl = { id: uid('l'), text: l.text.slice(at) }
      onChange([...lines.slice(0, i), { ...l, text: l.text.slice(0, at) }, nl, ...lines.slice(i + 1)])
      focusReq.current = { id: nl.id, pos: 'start' }
    } else if (e.key === 'Backspace' && caret(el) === 0 && getSelection().isCollapsed && i > 0) {
      e.preventDefault()
      const prev = lines[i - 1]
      onChange([...lines.slice(0, i - 1), { ...prev, text: prev.text + l.text }, ...lines.slice(i + 1)])
      focusReq.current = { id: prev.id, pos: 'end' }
    }
  }
  return (
    <ul className="ws-bullets">
      {lines.map((l, i) => (
        <Line key={l.id} l={l} reg={el => { refs.current[l.id] = el }} onInput={t => set(l.id, t)} onKey={e => onKey(e, l, i)} ph={i === 0 ? placeholder : ''} />
      ))}
    </ul>
  )
}

function Line({ l, reg, onInput, onKey, ph }) {
  const ref = useRef(null)
  useLayoutEffect(() => { if (ref.current && ref.current.textContent !== l.text) ref.current.textContent = l.text }, [l.text])
  return (
    <li>
      <div ref={el => { ref.current = el; reg(el) }} data-ph={ph} contentEditable="plaintext-only" suppressContentEditableWarning role="textbox" aria-label="Update line"
        onInput={e => onInput(e.currentTarget.textContent)} onKeyDown={onKey}
        onPaste={e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\n/g, ' ')) }} />
    </li>
  )
}

function LinkChip({ link, onRemove }) {
  const issues = useStore(s => s.issues)
  const documents = useStore(s => s.documents)
  const doc = link.type === 'doc' && documents.find(d => d.id === link.id)
  const issue = link.type === 'issue' && issues.find(i => i.id === link.id)
  const gone = link.type === 'doc' && !doc
  const removeAndFocus = e => {
    const chip = e.currentTarget.closest('.ws-lchip')
    const near = chip.nextElementSibling || chip.previousElementSibling
    const field = chip.closest('.ws-composer')?.querySelector('[role=textbox]')
    const target = near?.querySelector('a, button') || field
    target?.focus()
    onRemove()
  }
  const label = link.type === 'issue' ? link.id : gone ? 'Document not found' : doc.title
  return (
    <span className={'ws-lchip' + (gone ? ' wx-gone' : '')}>
      {gone
        ? <span className="ws-lchip-body"><Icon name="docChip" />{label}</span>
        : <a className="ws-lchip-body" href={hrefTo((link.type === 'issue' ? '/issue/' : '/document/') + link.id)} title={issue?.title}>
          <Icon name={link.type === 'issue' ? 'issueChip' : documentMark(doc)} />{label}
        </a>}
      {onRemove && <button aria-label={'Remove ' + label} onClick={removeAndFocus}><Icon name="close" /></button>}
    </span>
  )
}

function AddLink({ target, kind, links, onAdd }) {
  const p = usePopover()
  const issues = useStore(s => s.issues)
  const documents = useStore(s => s.documents)
  const projects = useStore(s => s.projects)
  const proj = kind === 'project' ? projects.find(x => x.id === target) : null
  const has = (t, id) => links.some(l => l.type === t && l.id === id)
  const items = [
    { header: 'Issues' },
    ...issues.filter(i => (!proj || i.project === proj.id) && !has('issue', i.id)).map(i => ({ id: i.id, label: `${i.id}  ${i.title}`, icon: 'issueChip', onSelect: () => onAdd({ type: 'issue', id: i.id }) })),
    { header: 'Documents' },
    ...documents.filter(d => (!proj || d.project === proj.id || proj.resources?.includes(d.id)) && !has('doc', d.id)).map(d => ({ id: d.id, label: d.title, icon: documentMark(d), onSelect: () => onAdd({ type: 'doc', id: d.id }) })),
  ].filter((it, i, a) => !(it.header && (!a[i + 1] || a[i + 1].header)))
  return (
    <>
      <IconButton ref={p.ref} icon="link" size="sm" label="Link an issue or document" pressed={p.open} onClick={p.toggle} />
      {p.open && (items.length ? <Menu anchor={p.anchor} onClose={p.close} items={items} width={300} search placeholder="Link an issue or document…" /> : <Menu anchor={p.anchor} onClose={p.close} items={[{ id: 'n', label: 'Nothing left to link', disabled: true }]} width={220} />)}
    </>
  )
}

function HealthPill({ value, onChange }) {
  const id = HEALTH.find(h => h.id === value)?.health || 'on-track'
  return (
    <PickButton className={'ws-hpill is-' + id} width={160} label="Health" items={HEALTH.map(h => ({
      id: h.id, label: h.id, iconNode: <HealthBadge health={h.health} showLabel={false} />, checked: value === h.id, onSelect: () => onChange(h.id),
    }))}>
      <HealthBadge health={id} />
    </PickButton>
  )
}

function Posted({ u, people }) {
  const time = useTime()
  const who = people.find(p => p.id === u.who)
  return (
    <article className="ws-upd">
      <header>
        <Avatar person={who} id={u.who} size={20} /><b>{who?.name}</b><span className="wx-when">{u.time ? `${u.date}, ${u.time}` : time(whenText(u.date))}</span>
        <span className="wx-hl"><Health value={u.health} gap={8} /></span>
      </header>
      {u.style === 'bullets'
        ? <ul className="ws-bullets wx-view">{u.lines.map((l, i) => <li key={i}><div>{l}</div></li>)}</ul>
        : <div className="ws-upd-plain">{u.lines.map((l, i) => <p key={i}>{l}</p>)}</div>}
      {u.links?.length > 0 && <div className="ws-upd-chips">{u.links.map(l => <LinkChip key={l.type + l.id} link={l} />)}</div>}
    </article>
  )
}

function Comment({ c, people }) {
  const who = people.find(p => p.id === c.who)
  const time = useTime()
  return (
    <article className="ws-upd wx-comment">
      <header><Avatar person={who} id={c.who} size={20} /><b>{who?.name}</b><span className="wx-when">{time(whenText(c.time))}</span></header>
      <div className="ws-upd-plain">{c.text.split('\n').map((l, i) => <p key={i}>{l}</p>)}</div>
    </article>
  )
}

function Event({ a, people }) {
  const time = useTime()
  const who = people.find(p => p.id === a.who)
  const name = [who?.name, who?.first].find(n => n && a.text.startsWith(n + ' '))
  return (
    <div className="ws-event">
      <Avatar person={who} id={a.who} size={16} />
      <span>{name ? <><b>{name}</b>{a.text.slice(name.length)}</> : a.text}<span className="wx-when">{time(whenText(a.time))}</span></span>
    </div>
  )
}

const when = (date, time) => whenSort(String(date ?? '').startsWith('Today') ? date.replace(/^Today/, TODAY_SHORT) : time ? `${date}, ${time}` : date)

export function UpdatesTab({ kind, target, record, compose }) {
  const updates = useStore(s => s.updates)
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const draft = useStore(s => s.drafts?.[target])
  const coll = kind === 'project' ? 'projects' : 'initiatives'
  const list = updates.filter(u => u.kind === kind && u.target === target)
  const blank = () => ({ health: record.health || 'On track', by: null, lines: [{ id: uid('l'), text: '' }], links: [] })
  const [mode, setMode] = useState(draft || compose === 'update' ? 'update' : 'comment')
  const [u, setU] = useState(() => (draft ? { health: draft.health, by: draft.by, author: draft.author, lines: draft.lines.map(t => ({ id: uid('l'), text: t })), links: draft.links } : blank()))
  const [comment, setComment] = useState('')
  const commentRef = useRef(null)
  useEffect(() => {
    if (!compose) return
    if (compose === 'comment') commentRef.current?.focus()
    navigate(getRoute().path + '?tab=' + (kind === 'project' ? 'activity' : 'updates'), { replace: true })
  }, [compose, kind])
  const discard = () => { setU(blank()); if (draft) update(s => { const d = { ...s.drafts }; delete d[target]; return { drafts: d } }) }
  const author = u.author || me
  const pct = kind === 'project' ? pctOf(record.counts) : null
  const prev = list[0]
  const post = () => {
    const lines = u.lines.map(l => l.text.trim()).filter(Boolean)
    if (!lines.length) { toast('Write something first'); return }
    update(s => ({ updates: [{ id: uid('u'), kind, target, who: author, ...(available('demoCalendar') ? { date: TODAY_SHORT, time: nowTime() } : { date: stamped() }), health: u.health, style: 'bullets', lines, summary: lines[0], links: u.links, ...(pct != null ? { pct } : {}) }, ...s.updates] }))
    patch(coll, target, { health: u.health })
    addActivity(coll, target, `${people.find(p => p.id === author)?.first || 'Someone'} posted ${kind === 'project' ? 'a project' : 'an initiative'} update`, author)
    discard()
    toast('Update posted')
  }
  const send = () => {
    const text = comment.trim()
    if (!text) return
    patch(coll, target, cur => ({ comments: [{ id: uid('c'), who: me, text, time: stamped('Today, ' + nowTime()) }, ...(cur.comments || [])] }))
    setComment('')
  }
  const writeWithLegan = () => actions.askLegan?.(`Draft a ${kind} update for ${record.name}`, { type: kind, id: target })

  const events = (record.activity || []).filter(a => !(list.length && / posted an? (project|initiative) update$/.test(a.text)))
  const timeline = [
    ...list.map((x, i) => ({ key: 'u' + x.id, at: when(x.date, x.time), i, node: <Posted u={x} people={people} /> })),
    ...(record.comments || []).map((c, i) => ({ key: 'c' + c.id, at: when(c.time), i, node: <Comment c={c} people={people} /> })),
    ...events.map((a, i) => ({ key: 'a' + a.id, at: when(a.time), i, node: <Event a={a} people={people} /> })),
  ].sort((a, b) => b.at - a.at || a.i - b.i)

  return (
    <div className="ws-updates">
      <section className={'ws-composer wx-' + mode} aria-label={mode === 'comment' ? 'New comment' : 'New update'}>
        <header>
          <SegmentedControl variant="pills" className="ws-cmode" label="Write" value={mode} onChange={setMode}
            options={[{ id: 'comment', label: 'Comment' }, { id: 'update', label: 'Update' }]} />
          {mode === 'update' && <HealthPill value={u.health} onChange={h => setU({ ...u, health: h })} />}
          {mode === 'update' && u.by === 'legan' && <span className="wx-by"><Icon name="vessel" size={16} />Drafted by Legan</span>}
        </header>
        {mode === 'comment' ? (
          <Textarea ref={commentRef} bare autoSize rows={2} className="ws-composer-text" placeholder="Leave a comment…" aria-label="Comment" value={comment}
            onChange={e => setComment(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send() } }} />
        ) : (
          <>
            <BulletEditor key={u.lines[0].id} lines={u.lines} autoFocus={!!compose || !!draft} placeholder={`Write ${kind === 'project' ? 'a project' : 'an initiative'} update…`} onChange={lines => setU({ ...u, lines })} />
            {pct != null && <div className="ws-since"><span>Progress since {whenText(prev?.date, { day: true }) || record.start || 'the start'}</span><b>{prev?.pct ?? 0}% → {pct}%</b></div>}
            {u.links.length > 0 && <div className="ws-upd-chips">{u.links.map(l => <LinkChip key={l.type + l.id} link={l} onRemove={() => setU({ ...u, links: u.links.filter(x => x !== l) })} />)}</div>}
          </>
        )}
        <footer>
          {mode === 'update' && <Button size="sm" className="ws-writewith" icon="agent" onClick={writeWithLegan}>Write with Legan</Button>}
          <span className="ws-cacts">
            {mode === 'update' && draft && <IconButton icon="trash" size="sm" label="Discard draft" onClick={discard} />}
            {mode === 'update' && <AddLink target={target} kind={kind} links={u.links} onAdd={l => setU({ ...u, links: [...u.links, l] })} />}
            {mode === 'comment'
              ? <Button size="sm" onClick={send}>Comment</Button>
              : <Button size="sm" onClick={post}>Post update</Button>}
          </span>
        </footer>
      </section>
      <div className="ws-timeline">{timeline.map(x => <div key={x.key} className="ws-titem">{x.node}</div>)}</div>
    </div>
  )
}
