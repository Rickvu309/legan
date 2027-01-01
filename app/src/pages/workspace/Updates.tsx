import { commentKey, confirmDiscard, editUpdateKey, openUpdate, receiveUpdate, remainingDraft, savedUpdate, updateDetails, updateKey } from './activityDrafts.ts'
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type MouseEvent } from 'react'
import type { ActivityNote, HealthLabel, Person, Project, Update, UpdateLink } from '../../../../shared/index.ts'
import { ActionMenu, HealthBadge, Avatar, Button, confirmDialog, Dialog, Icon, IconButton, Menu, openDialog, SegmentedControl, Textarea, Tooltip, toast, useCut, usePopover } from '../../design-system/index.ts'
import { readUpdate, writeUpdate } from '../../lib/activity/index.ts'
import { saveDraft, useDraft } from '../../lib/drafts.ts'
import { useTime } from '../../lib/presentation.ts'
import { actions } from '../../shell/actions.ts'
import { getRoute, hrefTo, navigate } from '../../lib/router.ts'
import { besideOthers, may } from '../../lib/rights/rights.ts'
import { getState, patch, remove, uid, update, useStore } from '../../lib/store.ts'
import { HEALTH, Health, pctOf } from './common.tsx'
import { TODAY_SHORT, nowTime } from './kit/dates.ts'
import { PickButton } from './kit/pick.tsx'
import { stamped, whenSort, whenText } from '../../lib/when.ts'
import { available } from '../../lib/available.ts'
import { documentMark } from '../../lib/documentMark.ts'
import { documentRole } from './documents/index.ts'
import { whenSaved } from '../../lib/saved/saved.ts'

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

type BulletLine = { id: string; text: string }

type FocusRequest = { id: string; pos: 'start' | 'end' }

type UpdatesRecord = Pick<Project, 'name' | 'health' | 'start' | 'counts' | 'activity'> & { comments?: ActivityNote[] }

type UpdatesTabProps = {
  kind: 'project' | 'initiative'
  target: string
  record: UpdatesRecord
  compose?: string | null | undefined
}

export function addActivity(coll: 'projects' | 'initiatives', id: string, text: string, who?: string): void {
  update(s => {
    const me = who || s.session.me
    return { [coll]: s[coll].map(x => (x.id === id ? { ...x, activity: [{ id: uid('act'), who: me, text, time: stamped('Today, ' + nowTime()) }, ...(x.activity || [])] } : x)) }
  })
}

function BulletEditor({ lines, onChange, autoFocus, placeholder }: { lines: BulletLine[]; onChange: (lines: BulletLine[]) => void; autoFocus: boolean; placeholder: string }) {
  const refs = useRef<Record<string, HTMLDivElement | null>>({})
  const focusReq = useRef<FocusRequest | null>(autoFocus ? { id: lines[lines.length - 1]!.id, pos: 'end' } : null)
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
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(r)
  })
  const caret = (el: HTMLElement): number => {
    const sel = getSelection()!
    if (!sel.rangeCount) return 0
    const r = sel.getRangeAt(0)
    const pre = r.cloneRange()
    pre.selectNodeContents(el)
    pre.setEnd(r.startContainer, r.startOffset)
    return pre.toString().length
  }
  const set = (id: string, text: string): void => onChange(lines.map(l => (l.id === id ? { ...l, text } : l)))
  const onKey = (e: KeyboardEvent<HTMLDivElement>, l: BulletLine, i: number): void => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    const el = e.currentTarget
    if (e.key === 'Enter') {
      e.preventDefault()
      const at = caret(el)
      const nl = { id: uid('l'), text: l.text.slice(at) }
      onChange([...lines.slice(0, i), { ...l, text: l.text.slice(0, at) }, nl, ...lines.slice(i + 1)])
      focusReq.current = { id: nl.id, pos: 'start' }
    } else if (e.key === 'Backspace' && caret(el) === 0 && getSelection()!.isCollapsed && i > 0) {
      e.preventDefault()
      const prev = lines[i - 1]!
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

function Line({ l, reg, onInput, onKey, ph }: { l: BulletLine; reg: (el: HTMLDivElement | null) => void; onInput: (text: string) => void; onKey: (e: KeyboardEvent<HTMLDivElement>) => void; ph: string }) {
  const ref = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => { if (ref.current && ref.current.textContent !== l.text) ref.current.textContent = l.text }, [l.text])
  return (
    <li>
      <div ref={el => { ref.current = el; reg(el) }} data-ph={ph} contentEditable="plaintext-only" suppressContentEditableWarning role="textbox" aria-label="Update line"
        onInput={e => onInput(e.currentTarget.textContent)} onKeyDown={onKey}
        onPaste={e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\n/g, ' ')) }} />
    </li>
  )
}

function LinkChip({ link, onRemove }: { link: UpdateLink; onRemove?: () => void }) {
  const issues = useStore(s => s.issues)
  const documents = useStore(s => s.documents)
  const session = useStore(s => s.session)
  const doc = link.type === 'doc' ? documents.find(d => d.id === link.id && documentRole(d, session)) : undefined
  const issue = link.type === 'issue' ? issues.find(i => i.id === link.id) : undefined
  const gone = link.type === 'doc' && !doc
  const removeAndFocus = (e: MouseEvent<HTMLButtonElement>): void => {
    const chip = e.currentTarget.closest('.ws-lchip')!
    const near = chip.nextElementSibling || chip.previousElementSibling
    const field = chip.closest('.ws-composer')?.querySelector<HTMLElement>('[role=textbox]')
    const target = near?.querySelector<HTMLElement>('a, button') || field
    target?.focus()
    onRemove?.()
  }
  const label = link.type === 'issue' ? link.id : gone ? 'A document you can’t open' : doc?.title
  const [labelRef, cut] = useCut<HTMLSpanElement>()
  return (
    <span className={'ws-lchip' + (gone ? ' wx-gone' : '')}>
      {gone
        ? <span className="ws-lchip-body"><Icon name="docChip" />{label}</span>
        : <Tooltip label={cut && label ? label : ''}><a className="ws-lchip-body" href={hrefTo((link.type === 'issue' ? '/issue/' : '/document/') + link.id)} title={issue?.title}>
          <Icon name={link.type === 'issue' ? 'issueChip' : documentMark(doc)} /><span ref={labelRef} className="ws-pill-text">{label}</span>
        </a></Tooltip>}
      {onRemove && <IconButton size="xs" icon="close" aria-label={gone ? 'Remove the link to a document you can’t open' : 'Remove ' + label} onClick={removeAndFocus} />}
    </span>
  )
}

function AddLink({ target, kind, links, onAdd }: { target: string; kind: string; links: UpdateLink[]; onAdd: (link: UpdateLink) => void }) {
  const p = usePopover<HTMLButtonElement>()
  const issues = useStore(s => s.issues)
  const documents = useStore(s => s.documents)
  const session = useStore(s => s.session)
  const projects = useStore(s => s.projects)
  const proj = kind === 'project' ? projects.find(x => x.id === target) : null
  const has = (t: UpdateLink['type'], id: string): boolean => links.some(l => l.type === t && l.id === id)
  const items: MenuItem[] = [
    { header: 'Issues' },
    ...issues.filter(i => (!proj || i.project === proj.id) && !has('issue', i.id)).map(i => ({ id: i.id, label: `${i.id}  ${i.title}`, icon: 'issueChip', onSelect: () => onAdd({ type: 'issue', id: i.id }) })),
    { header: 'Documents' },
    ...documents.filter(d => documentRole(d, session) && (!proj || d.project === proj.id || proj.resources?.includes(d.id)) && !has('doc', d.id)).map(d => ({ id: d.id, label: d.title, icon: documentMark(d), onSelect: () => onAdd({ type: 'doc', id: d.id }) })),
  ].filter((it: MenuItem, i: number, a: MenuItem[]) => !(it.header && (!a[i + 1] || a[i + 1]!.header)))
  return (
    <>
      <IconButton ref={p.ref} icon="link" size="sm" label="Link an issue or document" pressed={p.open} onClick={p.toggle} />
      {p.open && (items.length ? <Menu anchor={p.anchor} onClose={p.close} items={items} width={300} search placeholder="Link an issue or document…" /> : <Menu anchor={p.anchor} onClose={p.close} items={[{ id: 'n', label: 'Nothing left to link', disabled: true }]} width={220} />)}
    </>
  )
}

function HealthPill({ value, onChange }: { value: string; onChange: (health: HealthLabel) => void }) {
  const id = HEALTH.find(h => h.id === value)?.health || 'on-track'
  return (
    <PickButton className={'ws-hpill is-' + id} width={160} label="Health" items={HEALTH.map(h => ({
      id: h.id, label: h.id, iconNode: <HealthBadge health={h.health} showLabel={false} />, checked: value === h.id, onSelect: () => onChange(h.id),
    }))}>
      <HealthBadge health={id} />
    </PickButton>
  )
}

function EditProjectUpdate({ update, close }: { update: Update; close: () => void }) {
  const key = editUpdateKey(update.target, update.id)
  const [draft, keep] = useDraft(key)
  const original = update.lines.join('\n')
  const [text, setText] = useState(() => readUpdate(draft)?.lines.join('\n') ?? original)
  const field = useRef<HTMLTextAreaElement>(null)
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean)
  const write = (next: string) => {
    setText(next)
    keep(next === original ? '' : writeUpdate({ lines: next.split('\n'), links: [], by: null, author: update.who }))
  }
  const save = () => {
    if (!lines.length) return
    whenSaved(() => patch('updates', update.id, { lines, summary: lines[0]! }), () => {
      if (getState().composerDrafts?.[key] === draft) saveDraft(key, '')
      toast('Update saved')
    })
    close()
  }
  return <Dialog title="Edit update" onClose={close} initialFocus={field} footer={<>
    <Button onClick={close}>Close</Button>
    <Button kind="primary" onClick={save} disabled={!lines.length}>Save changes</Button>
  </>}>
    <div className="dialog-body"><Textarea ref={field} bordered rows={5} aria-label="Update text" value={text} onChange={e => write(e.target.value)} /></div>
  </Dialog>
}

function Posted({ u, people }: { u: Update; people: Person[] }) {
  const time = useTime()
  const who = people.find(p => p.id === u.who)
  const me = useStore(s => s.session.me)
  const role = useStore(s => s.workspace.role)
  const canEdit = u.kind === 'project' && u.who === me
  const canDelete = canEdit || (u.kind === 'project' && (role === 'Owner' || role === 'Admin'))
  const removeUpdate = () => void confirmDialog({
    title: 'Delete this update?', confirm: 'Delete update', tone: 'danger',
    onConfirm: () => whenSaved(() => remove('updates', u.id), () => {
      saveDraft(editUpdateKey(u.target, u.id), '')
      toast('Update deleted')
    }),
  })
  return (
    <article className="ws-upd">
      <header>
        <Avatar person={who} id={u.who} size={20} /><b>{who?.name}</b><span className="wx-when">{u.time ? `${u.date}, ${u.time}` : time(whenText(u.date))}</span>
        <span className="wx-hl"><Health value={u.health} gap={8} /></span>
        {canDelete && <ActionMenu label="Update options" items={[
          ...(canEdit ? [{ id: 'edit', label: 'Edit update…', icon: 'edit', onSelect: () => openDialog(close => <EditProjectUpdate update={u} close={close} />) }] : []),
          { id: 'delete', label: 'Delete update…', icon: 'trash', onSelect: removeUpdate },
        ]} />}
      </header>
      {u.style === 'bullets'
        ? <ul className="ws-bullets wx-view">{u.lines.map((l, i) => <li key={i}><div>{l}</div></li>)}</ul>
        : <div className="ws-upd-plain">{u.lines.map((l, i) => <p key={i}>{l}</p>)}</div>}
      {u.links?.length > 0 && <div className="ws-upd-chips">{u.links.map(l => <LinkChip key={l.type + l.id} link={l} />)}</div>}
    </article>
  )
}

function Comment({ c, people }: { c: ActivityNote; people: Person[] }) {
  const who = people.find(p => p.id === c.who)
  const time = useTime()
  return (
    <article className="ws-upd wx-comment">
      <header><Avatar person={who} id={c.who} size={20} /><b>{who?.name}</b><span className="wx-when">{time(whenText(c.time))}</span></header>
      <div className="ws-upd-plain">{c.text.split('\n').map((l, i) => <p key={i}>{l}</p>)}</div>
    </article>
  )
}

function Event({ a, people }: { a: ActivityNote; people: Person[] }) {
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

const when = (date: string | undefined, time?: string): number => whenSort(String(date ?? '').startsWith('Today') ? date!.replace(/^Today/, TODAY_SHORT) : time ? `${date}, ${time}` : date)

function Composer({ kind, target, record, compose, prev, people }: UpdatesTabProps & { prev: Update | undefined; people: Person[] }) {
  const me = useStore(s => s.session.me)
  const draft = useStore(s => s.drafts?.[target])
  const coll = kind === 'project' ? 'projects' : 'initiatives'
  const [comment, setComment] = useDraft(commentKey(kind, target))
  const [saved, save] = useDraft(updateKey(kind, target))
  const [current, setEditor] = useState(() => openUpdate(saved, draft))
  const editor = receiveUpdate(current, draft)
  if (editor !== current) setEditor(editor)
  const u = editor.form
  const { health, author } = updateDetails(u, record.health, me)
  const hasUpdate = !!draft || (editor.touched && !!saved)
  const touches = useStore(s => kind === 'project' || may('initiatives', 'change', s))
  const [picked, setMode] = useState(compose === 'comment' ? 'comment' : hasUpdate || compose === 'update' ? 'update' : 'comment')
  const mode = touches ? picked : 'update'
  const setU = (form: typeof u) => {
    const next = { ...editor, form, touched: true }
    const text = savedUpdate(next)
    setEditor(next)
    if (text !== saved) save(text)
  }
  const commentRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!compose) return
    if (compose === 'comment') commentRef.current?.focus()
    navigate(getRoute().path + '?tab=' + (kind === 'project' ? 'activity' : 'updates'), { replace: true })
  }, [compose, kind])
  const discard = () => {
    const remaining = remainingDraft(editor, draft)
    setEditor(openUpdate('', remaining))
    if (saved) save('')
    if (draft && !remaining) update(s => {
      if (s.drafts[target] !== draft) return {}
      const drafts = { ...s.drafts }
      delete drafts[target]
      return { drafts }
    })
  }
  const askToDiscard = (e: MouseEvent<HTMLButtonElement>) => {
    if (!confirmDiscard(editor, draft)) return discard()
    const composer = e.currentTarget.closest('.ws-composer')
    void confirmDialog({ title: 'Discard this draft?', body: 'This can’t be undone.', confirm: 'Discard draft', tone: 'danger', onConfirm: discard })
      .then(sure => { if (sure) composer?.querySelector<HTMLElement>('[role=textbox]')?.focus() })
  }
  const beside = useStore(besideOthers)
  const pct = kind === 'project' && !(beside && prev && prev.pct == null) ? pctOf(record.counts) : null
  const post = () => {
    const lines = u.lines.map(l => l.text.trim()).filter(Boolean)
    if (!lines.length) { toast('Write something first'); return }
    whenSaved(() => {
      update(s => ({ updates: [{ id: uid('u'), kind, target, who: author, ...(available('demoCalendar') ? { date: TODAY_SHORT, time: nowTime() } : { date: stamped('') }), health, style: 'bullets', lines, summary: lines[0]!, links: u.links, ...(pct != null && !beside ? { pct } : {}) }, ...s.updates] }))
      if (touches && (kind === 'initiative' || available('localProjectUpdates'))) {
        patch(coll, target, { health })
        addActivity(coll, target, `${people.find(p => p.id === author)?.first || 'Someone'} posted ${kind === 'project' ? 'a project' : 'an initiative'} update`, author)
      }
      discard()
    }, () => toast('Update posted'))
  }
  const send = () => {
    const text = comment.trim()
    if (!text) return
    patch(coll, target, cur => ({ comments: [{ id: uid('c'), who: me, text, time: stamped('Today, ' + nowTime()) }, ...((cur as UpdatesRecord).comments || [])] }) as Partial<Project>)
    setComment('')
  }
  const writeWithLegan = () => actions.askLegan?.(`Draft a ${kind} update for ${record.name}`, { type: kind, id: target })

  return (
    <section className={'ws-composer wx-' + mode} aria-label={mode === 'comment' ? 'New comment' : 'New update'}>
      <header>
        {touches && <SegmentedControl variant="pills" className="ws-cmode" label="Write" value={mode} onChange={setMode}
          options={[{ id: 'comment', label: mode !== 'comment' && comment.trim() ? 'Comment (draft)' : 'Comment' }, { id: 'update', label: mode !== 'update' && hasUpdate ? 'Update (draft)' : 'Update' }]} />}
        {mode === 'update' && <HealthPill value={health} onChange={h => setU({ ...u, health: h })} />}
        {mode === 'update' && u.by === 'legan' && <span className="wx-by"><Icon name="vessel" size={16} />Drafted by Legan</span>}
      </header>
      {mode === 'comment' ? (
        <Textarea ref={commentRef} bare autoSize rows={2} className="ws-composer-text" placeholder="Leave a comment…" aria-label="Comment" value={comment}
          onChange={e => setComment(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send() } }} />
      ) : (
        <>
          <BulletEditor key={u.lines[0]!.id} lines={u.lines} autoFocus={!!compose} placeholder={`Write ${kind === 'project' ? 'a project' : 'an initiative'} update…`} onChange={lines => setU({ ...u, lines })} />
          {pct != null && <div className="ws-since"><span>Progress since {whenText(prev?.date, { day: true, mid: true }) || record.start || 'the start'}</span><b>{prev?.pct ?? 0}% → {pct}%</b></div>}
          {u.links.length > 0 && <div className="ws-upd-chips">{u.links.map(l => <LinkChip key={l.type + l.id} link={l} onRemove={() => setU({ ...u, links: u.links.filter(x => x !== l) })} />)}</div>}
        </>
      )}
      <footer>
        {mode === 'update' && <Button size="sm" className="ws-writewith" icon="agent" onClick={writeWithLegan}>Write with Legan</Button>}
        <span className="ws-cacts">
          {mode === 'update' && hasUpdate && <IconButton icon="trash" size="sm" label="Discard draft" onClick={askToDiscard} />}
          {mode === 'update' && <AddLink target={target} kind={kind} links={u.links} onAdd={l => setU({ ...u, links: [...u.links, l] })} />}
          {mode === 'comment'
            ? <Button size="sm" onClick={send}>Comment</Button>
            : <Button size="sm" onClick={post}>Post update</Button>}
        </span>
      </footer>
    </section>
  )
}

export function UpdatesTab({ kind, target, record, compose }: UpdatesTabProps) {
  const updates = useStore(s => s.updates)
  const people = useStore(s => s.people)
  const list = updates.filter(u => u.kind === kind && u.target === target)
  const events = (record.activity || []).filter(a => !(list.length && / posted an? (project|initiative) update$/.test(a.text)))
  const timeline = [
    ...list.map((x, i) => ({ key: 'u' + x.id, at: when(x.date, x.time), i, node: <Posted u={x} people={people} /> })),
    ...(record.comments || []).map((c, i) => ({ key: 'c' + c.id, at: when(c.time), i, node: <Comment c={c} people={people} /> })),
    ...events.map((a, i) => ({ key: 'a' + a.id, at: when(a.time), i, node: <Event a={a} people={people} /> })),
  ].sort((a, b) => b.at - a.at || a.i - b.i)

  return (
    <div className="ws-updates">
      <Composer kind={kind} target={target} record={record} compose={compose} prev={list[0]} people={people} />
      <div className="ws-timeline">{timeline.map(x => <div key={x.key} className="ws-titem">{x.node}</div>)}</div>
    </div>
  )
}
