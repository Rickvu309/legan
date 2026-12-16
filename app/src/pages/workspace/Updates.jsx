import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { HealthBadge, Avatar, Button, Icon, Menu, toast, usePopover } from '../../design-system'
import { getRoute, navigate } from '../../lib/router.js'
import { patch, uid, update, useStore } from '../../lib/store.js'
import { HEALTH, Health, PickButton, TODAY_SHORT, nowTime } from './common.jsx'

export function addActivity(coll, id, text, who) {
  update(s => {
    const me = who || s.session.me
    return { [coll]: s[coll].map(x => (x.id === id ? { ...x, activity: [{ id: uid('act'), who: me, text, time: 'Today, ' + nowTime() }, ...(x.activity || [])] } : x)) }
  })
}

function BulletEditor({ lines, onChange, autoFocus }) {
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
        <Line key={l.id} l={l} reg={el => { refs.current[l.id] = el }} onInput={t => set(l.id, t)} onKey={e => onKey(e, l, i)} ph={i === 0 ? 'What changed since the last update?' : ''} />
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
  const label = link.type === 'issue' ? link.id : doc?.title
  return (
    <span className="ws-lchip">
      <a href={(link.type === 'issue' ? '#/issue/' : '#/document/') + link.id} title={issue?.title}>
        <Icon name={link.type === 'issue' ? 'issueChip' : 'docChip'} />{label}
      </a>
      {onRemove && <button aria-label={'Remove ' + label} onClick={onRemove}><Icon name="close" /></button>}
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
    ...documents.filter(d => (!proj || d.project === proj.id || proj.resources?.includes(d.id)) && !has('doc', d.id)).map(d => ({ id: d.id, label: d.title, icon: 'docChip', onSelect: () => onAdd({ type: 'doc', id: d.id }) })),
  ].filter((it, i, a) => !(it.header && (!a[i + 1] || a[i + 1].header)))
  return (
    <>
      <button ref={p.ref} className="ws-lchip wx-add" onClick={p.toggle} aria-label="Add a link"><Icon name="plus" />Link</button>
      {p.open && (items.length ? <Menu anchor={p.anchor} onClose={p.close} items={items} width={300} search placeholder="Link an issue or document…" /> : <Menu anchor={p.anchor} onClose={p.close} items={[{ id: 'n', label: 'Nothing left to link', disabled: true }]} width={220} />)}
    </>
  )
}

function HealthPill({ value, onChange }) {
  return (
    <PickButton className="ws-hpill" width={160} items={HEALTH.map(h => ({ id: h.id, label: h.id, iconNode: <HealthBadge health={h.health} dotSize={8} showLabel={false} />, checked: value === h.id, onSelect: () => onChange(h.id) }))} align="end" label="Health">
      <Health value={value} gap={6} /><Icon name="caretDown" />
    </PickButton>
  )
}

function Posted({ u, people }) {
  const who = people.find(p => p.id === u.who)
  return (
    <article className="ws-upd">
      <header>
        <Avatar person={who} id={u.who} size={20} /><b>{who?.name}</b><span className="wx-when">{u.time ? `${u.date}, ${u.time}` : u.date}</span>
        <span className="wx-hl"><Health value={u.health} gap={8} /></span>
      </header>
      {u.style === 'bullets'
        ? <ul className="ws-bullets wx-view">{u.lines.map((l, i) => <li key={i}><div>{l}</div></li>)}</ul>
        : <div className="ws-upd-plain">{u.lines.map((l, i) => <p key={i}>{l}</p>)}</div>}
      {u.links?.length > 0 && <div className="ws-upd-chips">{u.links.map(l => <LinkChip key={l.type + l.id} link={l} />)}</div>}
    </article>
  )
}

// The Updates tab for a project or an initiative: composer, newest update, earlier ones.
export function UpdatesTab({ kind, target, record, compose }) {
  const updates = useStore(s => s.updates)
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const draft = useStore(s => s.drafts?.[target])
  const list = updates.filter(u => u.kind === kind && u.target === target)
  const blank = () => ({ health: record.health, by: null, lines: [{ id: uid('l'), text: '' }], links: [] })
  const [c, setC] = useState(() => (draft ? { health: draft.health, by: draft.by, author: draft.author, lines: draft.lines.map(t => ({ id: uid('l'), text: t })), links: draft.links } : compose ? blank() : null))
  // "Write first update" elsewhere opens the composer once; a reload or Back shows the tab as it is.
  useEffect(() => { if (compose) navigate(getRoute().path + '?tab=' + (kind === 'project' ? 'activity' : 'updates'), { replace: true }) }, [compose, kind])
  const open = c
  const close = () => { setC(null); if (draft) update(s => { const d = { ...s.drafts }; delete d[target]; return { drafts: d } }) }
  const members = record.members?.length || 1
  const notify = kind === 'project' ? `Notifies ${members} project ${members === 1 ? 'member' : 'members'}` : `Notifies ${people.length} ${people.length === 1 ? 'person' : 'people'}`
  const post = () => {
    const lines = open.lines.map(l => l.text.trim()).filter(Boolean)
    if (!lines.length) { toast('Write something first'); return }
    update(s => ({ updates: [{ id: uid('u'), kind, target, who: open.author || me, date: TODAY_SHORT, time: nowTime(), health: open.health, style: 'bullets', lines, summary: lines[0], links: open.links }, ...s.updates] }))
    patch(kind === 'project' ? 'projects' : 'initiatives', target, { health: open.health })
    addActivity(kind === 'project' ? 'projects' : 'initiatives', target, `${people.find(p => p.id === (open.author || me))?.first || 'Someone'} posted ${kind === 'project' ? 'a project' : 'an initiative'} update`, open.author || me)
    close()
    toast('Update posted')
  }
  const author = people.find(p => p.id === (open?.author || me))
  const [first, ...rest] = list
  return (
    <div className="ws-updates">
      {!open && first && <Button className="ws-newupd" kind="secondary" icon="plus" onClick={() => setC(blank())}>New update</Button>}
      {open && (
        <article className="ws-upd wx-composer">
          <header>
            <Avatar person={author} size={20} /><b>{author?.name}</b>
            {open.by === 'legan' && <span className="wx-by"><Icon name="vessel" size={18} />Drafted by Legan</span>}
            <HealthPill value={open.health} onChange={h => setC({ ...open, health: h })} />
          </header>
          <BulletEditor lines={open.lines} autoFocus onChange={lines => setC({ ...open, lines })} />
          <div className="ws-upd-chips">
            {open.links.map(l => <LinkChip key={l.type + l.id} link={l} onRemove={() => setC({ ...open, links: open.links.filter(x => x !== l) })} />)}
            <AddLink target={target} kind={kind} links={open.links} onAdd={l => setC({ ...open, links: [...open.links, l] })} />
          </div>
          <footer>
            <span>{notify}</span>
            <Button kind="ghost" onClick={close}>Cancel</Button>
            <Button kind="primary" onClick={post}>Post update</Button>
          </footer>
        </article>
      )}
      {!open && first && <Posted u={first} people={people} />}
      {!open && !first && <button type="button" className="ws-firstupd" onClick={() => setC(blank())}><Icon name="edit" />Write first {kind} update</button>}
      {(open ? list : rest).length > 0 && <h3 className="ws-earlier">Earlier</h3>}
      {(open ? list : rest).map(u => <Posted key={u.id} u={u} people={people} />)}
    </div>
  )
}
