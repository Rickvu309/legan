import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Icon, IconButton, Avatar, StatusIcon, statusLabel, priorityLabel, EmptyState, Button, Menu, Tooltip, openDialog, toast, useHotkey, Panel, Crumbs } from '../../design-system'
import { useStore, getState, patch, insert, remove, update, uid } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { actions } from '../../shell/actions.js'
import './icons.js'
import './issue.css'
import { PriIcon, StatusMenu, PriorityMenu, AssigneeMenu, LabelsMenu, ProjectMenu, DueDateMenu } from './menus.jsx'
import { FilePreview } from './FilePreview.jsx'
import { clock, personName, setStatus, toggleLabel, nextIssueId } from './lib.js'

function useAutosize(value) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px' }
  }, [value])
  return ref
}

const copy = (text, message) => {
  try { navigator.clipboard?.writeText(text) } catch { /* clipboard unavailable */ }
  toast(message)
}

export function IssuePage({ params }) {
  const issue = useStore(s => s.issues.find(i => i.id === params.id))
  if (!issue) {
    return (
      <Panel title="Issue not found">
        <EmptyState title="Issue not found" text={`${params.id} was moved or never existed.`}>
          <Button kind="primary" onClick={() => navigate('/issues')}>Back to Home</Button>
        </EmptyState>
      </Panel>
    )
  }
  return <IssueView key={issue.id} issue={issue} />
}

function IssueView({ issue }) {
  const id = issue.id
  const teams = useStore(s => s.teams)
  const people = useStore(s => s.people)
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const issues = useStore(s => s.issues)
  const feed = useStore(s => s.activity[id])
  const stars = useStore(s => s.issueStars)
  const files = useStore(s => s.issueFiles)
  const documents = useStore(s => s.documents)
  const meId = useStore(s => s.session.me)
  const team = teams.find(t => t.id === issue.team)
  const project = projects.find(p => p.id === issue.project)
  const assignee = people.find(p => p.id === issue.assignee)
  const starred = stars.includes(id)
  const done = issue.status === 'done'
  const children = useMemo(() => issues.filter(i => i.parent === id).sort((a, b) => parseInt(a.id.split('-')[1]) - parseInt(b.id.split('-')[1])), [issues, id])
  const doneCount = children.filter(c => c.status === 'done').length
  const [subOpen, setSubOpen] = useState(false)
  const [menu, setMenu] = useState(null)
  const refs = { status: useRef(null), priority: useRef(null), assignee: useRef(null), labels: useRef(null), project: useRef(null), due: useRef(null) }
  const openMenu = kind => setMenu(m => m?.kind === kind ? null : { kind, el: refs[kind].current })
  const shut = () => setMenu(null)

  useHotkey('s', () => openMenu('status'))
  useHotkey('p', () => openMenu('priority'))
  useHotkey('a', () => openMenu('assignee'))
  useHotkey('l', () => openMenu('labels'))
  useHotkey('d', () => openMenu('due'))

  const [title, setTitle] = useState(issue.title)
  const [desc, setDesc] = useState(issue.description || '')
  useEffect(() => { setTitle(issue.title) }, [issue.title])
  useEffect(() => { setDesc(issue.description || '') }, [issue.description])
  const titleRef = useAutosize(title)
  const descRef = useAutosize(desc)

  const toggleStar = () => update(s => ({ issueStars: s.issueStars.includes(id) ? s.issueStars.filter(x => x !== id) : [...s.issueStars, id] }))
  const subscribed = !!issue.subscribed
  const toggleSub = () => { patch('issues', id, { subscribed: !subscribed }); toast(subscribed ? 'Unsubscribed' : 'Subscribed') }

  const preview = name => {
    const f = files[name] || fileFromDoc(name, documents, teams, projects)
    openDialog(close => <FilePreview file={f} onClose={close} />)
  }

  const askAgent = prompt => actions.askLegan?.(prompt, { issue: id })
  const drafts = issue.drafts || []

  const issueMenu = useRef(null)
  const headBtn = menu?.kind === 'issue' && menu.el
  const crumb = (
    <Crumbs
      items={[{ label: team?.name ?? 'Issues', to: team ? `/team/${team.id}` : '/issues' }, { label: <><span>{id}</span><span style={{ marginLeft: 8 }}>{issue.title}</span></> }]}
      after={<>
        <IconButton icon="star" label={starred ? 'Remove from favorites' : 'Add to favorites'} className={'star' + (starred ? ' on' : '')} onClick={toggleStar} />
        <IconButton ref={issueMenu} icon="more" label="Issue options" pressed={!!headBtn} onClick={() => setMenu(m => m?.kind === 'issue' ? null : { kind: 'issue', el: issueMenu.current })} />
      </>} />
  )

  const addSub = () => { setSubOpen(true); actions.newIssue?.({ parent: id, team: issue.team, project: issue.project }) }

  const dupIssue = () => {
    const nid = nextIssueId(issue.team)
    insert('issues', { ...issue, id: nid, title: issue.title + ' (copy)', status: 'backlog', creator: meId, parent: issue.parent ?? null, drafts: [], reviewers: [], draft: false, links: issue.links || [] }, true)
    update(s => ({ activity: { ...s.activity, [nid]: [{ id: uid('act'), kind: 'event', who: meId, text: `duplicated ${id}`, time: clock() }] } }))
    toast(`${nid} created`, { action: 'View', onAction: () => navigate('/issue/' + nid) })
    navigate('/issue/' + nid)
  }

  const deleteIssue = () => {
    const kids = getState().issues.filter(i => i.parent === id).map(i => i.id)
    const savedFeed = getState().activity[id]
    kids.forEach(k => patch('issues', k, { parent: null }))
    remove('issues', id)
    navigate(team ? `/team/${team.id}/issues` : '/issues')
    toast(`${id} deleted`, {
      action: 'Undo', duration: 6000,
      onAction: () => { insert('issues', issue, true); kids.forEach(k => patch('issues', k, { parent: id })); if (savedFeed) update(s => ({ activity: { ...s.activity, [id]: savedFeed } })); navigate('/issue/' + id) },
    })
  }

  return (
    <Panel title={crumb} bodyClassName="iss-body">
      <div className="iss-tools">
        <IconButton icon="agentPanel" label="Open brief" className="surface" onClick={() => (issue.links?.[0] ? preview(issue.links[0]) : toast('No linked files'))} />
        <IconButton icon="mail" label="Drafts" className="surface" onClick={() => navigate('/review/' + id)} />
        <button className="iss-agent" onClick={() => askAgent()}><Icon name="agent" />Agent</button>
      </div>

      <div className="iss-grid">
        <div className="iss-main">
          <textarea ref={titleRef} className="iss-title" rows={1} value={title} aria-label="Title" placeholder="Issue title"
            onChange={e => setTitle(e.target.value.replace(/\n/g, ' '))}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } if (e.key === 'Escape') { setTitle(issue.title); e.currentTarget.blur() } }}
            onBlur={() => { const t = title.trim(); if (!t) setTitle(issue.title); else if (t !== issue.title) patch('issues', id, { title: t }) }} />
          <textarea ref={descRef} className="iss-desc" rows={1} value={desc} aria-label="Description" placeholder="Add description…"
            onChange={e => setDesc(e.target.value)}
            onBlur={() => { if (desc !== (issue.description || '')) patch('issues', id, { description: desc.trim() }) }} />

          {(issue.links || []).length > 0 && (
            <div className="iss-links">
              {issue.links.map(l => <button key={l} className="chip" onClick={() => preview(l)}><Icon name="docLink" />{l}</button>)}
            </div>
          )}

          <div className="iss-sub-head">
            <button className="iss-sub-toggle" aria-expanded={subOpen} disabled={!children.length} onClick={() => setSubOpen(o => !o)}>
              {children.length > 0 && <Icon name={subOpen ? 'caretDown' : 'caretRight'} />}
              <span>Sub-issues{children.length > 0 && <><span className="sep">·</span>{doneCount} of {children.length} done</>}</span>
            </button>
            <button className="iss-add" onClick={addSub}><Icon name="plusSmall" />Add sub-issue</button>
          </div>
          {subOpen && children.length > 0 && (
            <div className="iss-subs">
              {children.map(c => (
                <div key={c.id} className="iss-sub">
                  <button className="iss-sub-st halo" aria-label={`${c.id} is ${statusLabel(c.status)}. Toggle done`} onClick={() => setStatus([c.id], c.status === 'done' ? 'todo' : 'done')}>
                    <StatusIcon status={c.status} />
                  </button>
                  <a href={'#/issue/' + c.id} className="iss-sub-id">{c.id}</a>
                  <a href={'#/issue/' + c.id} className="iss-sub-title">{c.title}</a>
                  {c.assignee && <Avatar id={c.assignee} size={18} />}
                </div>
              ))}
            </div>
          )}
          <div className="iss-rule" />

          <Activity issue={issue} feed={feed || []} subscribed={subscribed} onSub={toggleSub} />
        </div>

        <aside className="iss-side">
          <Section label={done && drafts.length ? 'Sent email' : 'Drafts'} tight
            plus={!(done && drafts.length) && <button className="iss-plus" aria-label="Add draft" onClick={() => askAgent(`Draft an email for ${id}: ${issue.title}`)}><Icon name="plusSmall" /></button>}>
            {drafts.map(d => (
              <a key={d.name} href={'#/review/' + id} className="pr link"><span className="pr-ico"><Icon name="mail" /></span><span className="pr-t strong">{d.name}<span className="sep">·</span>Revision {d.revision}</span></a>
            ))}
          </Section>

          <Section label="Properties">
            <button ref={refs.status} className="pr" onClick={() => openMenu('status')}><span className="pr-ico"><StatusIcon status={issue.status} /></span><span className="pr-t strong">{statusLabel(issue.status)}</span></button>
            <a href={team ? '#/team/' + team.id : '#/issues'} className="pr link"><span className="pr-ico"><Icon name={team?.icon || 'teamClient'} /></span><span className="pr-t">{team?.name}</span></a>
            <button ref={refs.priority} className="pr" onClick={() => openMenu('priority')}>
              <span className="pr-ico"><PriIcon priority={issue.priority} /></span>
              <span className={'pr-t' + (issue.priority && issue.priority !== 'none' ? ' strong' : ' none')}>{issue.priority && issue.priority !== 'none' ? priorityLabel(issue.priority) : 'Set priority'}</span>
            </button>
            <button ref={refs.assignee} className="pr" onClick={() => openMenu('assignee')}>
              <span className="pr-ico">{assignee ? <Avatar person={assignee} size={16} /> : <Icon name="person" />}</span>
              <span className={'pr-t' + (assignee ? ' strong' : ' none')}>{assignee?.name ?? 'Assign'}</span>
            </button>
          </Section>

          {(issue.reviewers || []).length > 0 && (
            <Section label="Reviewers">
              {issue.reviewers.map(r => (
                <a key={r.person} href={'#/review/' + id} className="pr link">
                  <span className="pr-ico"><Avatar id={r.person} size={16} /></span>
                  <span className="pr-t">{personName(r.person)}</span>
                  <span className="pr-role">{r.role}</span>
                </a>
              ))}
            </Section>
          )}

          <Section label="Labels" cls="labels-sec">
            <div className="iss-labels">
              {(issue.labels || []).map(lid => {
                const l = labels.find(x => x.id === lid)
                return l && (
                  <span key={lid} className="iss-label">
                    <span className="dot" style={{ background: l.color }} />{l.name}
                    <button className="x" aria-label={`Remove ${l.name}`} onClick={() => toggleLabel([id], lid)}><Icon name="close" /></button>
                  </span>
                )
              })}
              <button ref={refs.labels} className="iss-plus" aria-label="Add label" onClick={() => openMenu('labels')}><Icon name="plusSmall" /></button>
            </div>
          </Section>

          <Section label="Project">
            <button ref={refs.project} className="pr" onClick={() => openMenu('project')}>
              <span className="pr-ico"><Icon name="project" /></span><span className={'pr-t' + (project ? '' : ' none')}>{project?.name ?? 'Add to project'}</span>
            </button>
          </Section>

          <Section label="Due date">
            <button ref={refs.due} className="pr" onClick={() => openMenu('due')}>
              <span className="pr-ico"><Icon name="calendar" /></span><span className={'pr-t' + (issue.due ? '' : ' none')}>{issue.dueFull || issue.due || 'Set due date'}</span>
            </button>
          </Section>
        </aside>
      </div>

      {menu?.kind === 'status' && <StatusMenu anchor={menu.el} onClose={shut} ids={[id]} />}
      {menu?.kind === 'priority' && <PriorityMenu anchor={menu.el} onClose={shut} ids={[id]} />}
      {menu?.kind === 'assignee' && <AssigneeMenu anchor={menu.el} onClose={shut} ids={[id]} />}
      {menu?.kind === 'labels' && <LabelsMenu anchor={menu.el} onClose={shut} ids={[id]} />}
      {menu?.kind === 'project' && <ProjectMenu anchor={menu.el} onClose={shut} ids={[id]} />}
      {menu?.kind === 'due' && <DueDateMenu anchor={menu.el} onClose={shut} ids={[id]} />}
      {menu?.kind === 'issue' && (
        <Menu anchor={menu.el} onClose={shut} width={216} items={[
          { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copy(location.origin + location.pathname + '#/issue/' + id, 'Link copied') },
          { id: 'id', label: 'Copy issue ID', icon: 'copy', onSelect: () => copy(id, 'ID copied') },
          { id: 'dup', label: 'Make a copy', icon: 'compose', onSelect: dupIssue },
          { id: 'sub', label: 'Add sub-issue', icon: 'plus', onSelect: addSub },
          { id: 'subscribe', label: subscribed ? 'Unsubscribe' : 'Subscribe', icon: 'attach', onSelect: toggleSub },
          { id: 'fav', label: starred ? 'Remove from favorites' : 'Add to favorites', icon: 'star', onSelect: toggleStar },
          { separator: true },
          { id: 'del', label: 'Delete issue', icon: 'trash', danger: true, onSelect: deleteIssue },
        ]} />
      )}
    </Panel>
  )
}

function fileFromDoc(name, documents, teams, projects) {
  const d = documents.find(x => x.title === name)
  const owner = d?.project ? projects.find(p => p.id === d.project)?.name : teams.find(t => t.id === d?.team)?.name
  return {
    name: name + '.pdf', title: name,
    meta: [owner || 'Minh Corp', d?.revision ? `Revision ${d.revision}` : 'Revision 1', d?.updated || ''].filter(Boolean),
    sections: [{ h: 'Summary', p: d ? `${name} is linked to this issue.` : 'No preview is available for this file.' }],
  }
}

function Section({ label, children, plus, tight, cls = '' }) {
  return (
    <section className={'iss-sec ' + cls + (tight ? ' tight' : '')}>
      <div className="iss-sec-h">{label}{plus}</div>
      {children}
    </section>
  )
}

/* ---------- activity ---------- */

const saveFeed = (id, fn) => update(s => ({ activity: { ...s.activity, [id]: fn(s.activity[id] || []) } }))

function Activity({ issue, feed, subscribed, onSub }) {
  const id = issue.id
  const meId = useStore(s => s.session.me)
  const [text, setText] = useState('')
  const [attach, setAttach] = useState([])
  const [open, setOpen] = useState({})
  const fileRef = useRef(null)
  const box = useAutosize(text)

  const post = () => {
    const t = text.trim()
    if (!t && !attach.length) return
    saveFeed(id, f => [...f, { id: uid('act'), kind: 'comment', who: meId, text: t, time: clock(), replies: [], attach }])
    setText(''); setAttach([])
  }
  const keyPost = e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); post() }
  }
  const pick = e => {
    const names = [...(e.target.files || [])].map(f => f.name)
    if (names.length) setAttach(a => [...new Set([...a, ...names])])
    e.target.value = ''
  }
  const reply = (cid, body, names) => saveFeed(id, f => f.map(a => a.id === cid ? { ...a, replies: [...(a.replies || []), { id: uid('act'), who: meId, text: body, time: clock(), attach: names }] } : a))

  return (
    <>
      <div className="iss-act-head">
        <h2>Activity</h2>
        <button className="iss-unsub" onClick={onSub}>{subscribed ? 'Unsubscribe' : 'Subscribe'}</button>
        {subscribed && <Avatar id={meId} size={18} />}
      </div>
      <div className="tl">
        {feed.map(a => a.kind === 'comment'
          ? <Comment key={a.id} c={a} issueId={id} open={!!open[a.id]} onToggle={() => setOpen(o => ({ ...o, [a.id]: !o[a.id] }))} onReply={reply} />
          : <Event key={a.id} a={a} />)}
      </div>
      <Composer value={text} onChange={setText} onKey={keyPost} onPost={post} boxRef={box} attach={attach} onRemove={n => setAttach(a => a.filter(x => x !== n))} onAttach={() => fileRef.current?.click()} placeholder="Leave a comment…" className="main" />
      <input ref={fileRef} type="file" multiple hidden onChange={pick} />
    </>
  )
}

function Event({ a }) {
  const gmail = a.who === 'gmail'
  const name = gmail ? 'Gmail' : personName(a.who)
  return (
    <div className="ev">
      <span className="ev-av">{gmail ? <Icon name="isGoogleG" /> : <Avatar id={a.who} size={18} />}</span>
      <span className="ev-t">
        {name} {a.text}{a.time && <><span className="sep">·</span>{a.time}</>}
        {a.link && <a className="ev-link" href={'#' + a.link.to}>{a.link.label}</a>}
      </span>
    </div>
  )
}

function Comment({ c, issueId, open, onToggle, onReply }) {
  const people = useStore(s => s.people)
  const author = people.find(p => p.id === c.who)
  const replies = c.replies || []
  const [text, setText] = useState('')
  const [attach, setAttach] = useState([])
  const fileRef = useRef(null)
  const box = useAutosize(text)
  const send = () => {
    if (!text.trim() && !attach.length) return
    onReply(c.id, text.trim(), attach); setText(''); setAttach([])
  }
  return (
    <div className={'cm' + (open ? ' open' : '')}>
      <Head who={c.who} name={personName(c.who)} time={c.time} />
      <div className="cm-body">{c.text}</div>
      {c.attach?.length > 0 && <div className="cm-files">{c.attach.map(n => <span key={n} className="ni-file"><Icon name="attach" />{n}</span>)}</div>}
      <button className="cm-toggle" aria-expanded={open} onClick={onToggle}>
        <Icon name="isCaretMini" />{open ? (replies.length ? 'Hide reply' : 'Hide') : replies.length === 0 ? 'Reply' : replies.length === 1 ? '1 reply' : `${replies.length} replies`}
      </button>
      {open && (
        <div className="cm-replies">
          {replies.map(r => (
            <div key={r.id} className="rp">
              <Head who={r.who} name={personName(r.who)} time={r.time} />
              <div className="cm-body">{r.text}</div>
              {r.attach?.length > 0 && <div className="cm-files">{r.attach.map(n => <span key={n} className="ni-file"><Icon name="attach" />{n}</span>)}</div>}
              {r.draft && (
                <div className="rp-draft">
                  <Icon name="mail" />
                  <a href={'#/review/' + issueId}>{r.draft.name}</a><i>·</i><a href={'#/review/' + issueId}>Revision {r.draft.revision}</a><i>·</i><a href={'#/review/' + issueId + '?compare=1'}>Compare edits</a>
                </div>
              )}
            </div>
          ))}
          <Composer value={text} onChange={setText} onKey={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} onPost={send} boxRef={box}
            attach={attach} onRemove={n => setAttach(a => a.filter(x => x !== n))} onAttach={() => fileRef.current?.click()} placeholder={`Reply to ${author?.first ?? 'comment'}…`} className="reply" autoFocus />
          <input ref={fileRef} type="file" multiple hidden onChange={e => { const names = [...(e.target.files || [])].map(f => f.name); if (names.length) setAttach(a => [...new Set([...a, ...names])]); e.target.value = '' }} />
        </div>
      )}
    </div>
  )
}

function Head({ who, name, time }) {
  return (
    <div className="cm-head">
      <Avatar id={who} size={20} />
      <b>{name}</b>
      <span>{time}</span>
    </div>
  )
}

function Composer({ value, onChange, onKey, onPost, boxRef, attach, onRemove, onAttach, placeholder, className, autoFocus }) {
  return (
    <div className={'cmp ' + className} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.defaultPrevented) { e.preventDefault(); onPost() } }}>
      <textarea ref={boxRef} rows={1} value={value} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus}
        onChange={e => onChange(e.target.value)} onKeyDown={onKey} />
      {attach.length > 0 && (
        <div className="cm-files">
          {attach.map(n => (
            <span key={n} className="ni-file"><Icon name="attach" />{n}
              <button aria-label={'Remove ' + n} onClick={() => onRemove(n)}><Icon name="close" /></button>
            </span>
          ))}
        </div>
      )}
      <div className="cmp-btns">
        <Tooltip label="Attach file"><button className="icon-btn" aria-label="Attach file" onClick={onAttach}><Icon name="attach" /></button></Tooltip>
        <Tooltip label="Send" keys="⌘ ↵"><button className={'icon-btn cmp-send' + (value.trim() || attach.length ? ' ready on-fill' : '')} aria-label="Send" onClick={onPost}><Icon name="send" /></button></Tooltip>
      </div>
    </div>
  )
}
