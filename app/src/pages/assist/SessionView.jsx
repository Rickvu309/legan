import { useEffect, useState } from 'react'
import {
  ActivityItem, Avatar, Badge, Button, Callout, Composer, Dialog, Icon, IconButton, Menu, ResourceLink, RunStep, StatusIcon, copyWithToast, openDialog, toast, usePopover,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { agentDocument, agentIssue } from './access.js'
import { AGENT_NAME, isLive, latestRun, runSeconds, sessionState, stateLabel, thread } from './agentSession.js'
import { followUp, readSessionFile, runAgain, sessionFiles, stopWork } from './sessions.js'
import { PromptBubble, Shimmer, WorkedFor } from './chat.jsx'
import { Markdown } from './Markdown.jsx'
import './icons.js'
import './session.css'

// An agent session as Linear shows one: the state, the plan, what Legan did and said, its files, and a reply box.
// SessionCard sits in an issue's activity. Workbench shows the same parts full-screen.

const TONE = { pending: 'neutral', active: 'accent', awaitingInput: 'pending', error: 'error', complete: 'review', stale: 'neutral', stopped: 'neutral' }

export function SessionBadge({ session }) {
  return <Badge tone={TONE[sessionState(session)]} className="ses-badge">{stateLabel(session)}</Badge>
}

// Stop while Legan works; Run again once it has finished, failed or stopped.
export function sessionMenuItems(session, { workbench = false } = {}) {
  const run = latestRun(session)
  const live = isLive(run)
  const answer = session.activities.findLast(a => a.type === 'response' && !a.signal)
  const agent = !workbench && run && [AGENT_NAME[run.agent], run.model].filter(Boolean).join(', ')
  return [
    agent && { header: agent },
    live
      ? { id: 'stop', label: 'Stop', icon: 'asStop', onSelect: () => stopWork(session.id) }
      : { id: 'again', label: 'Run again', icon: 'asUp', onSelect: () => runAgain(session.id) },
    !workbench && { id: 'work', label: 'Open in Work', icon: 'asOpenOut', onSelect: () => navigate('/workbench/' + session.id) },
    workbench && session.issue && { id: 'issue', label: 'Open issue', icon: 'issues', onSelect: () => navigate('/issue/' + session.issue) },
    { separator: true },
    { id: 'copy', label: 'Copy response', icon: 'copy', disabled: !answer, onSelect: () => copyWithToast(answer.body, 'Response copied') },
  ].filter(Boolean)
}

export function SessionMenu({ session, workbench }) {
  const menu = usePopover()
  return (
    <>
      <IconButton ref={menu.ref} icon="more" size="sm" label="Session options" pressed={menu.open} onClick={menu.toggle} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={200} items={sessionMenuItems(session, { workbench })} />}
    </>
  )
}

// Linear's plan checklist: each step's status, the current one highlighted.
export function SessionPlan({ plan }) {
  if (!plan?.length) return null
  const done = plan.filter(p => p.state === 'completed').length
  return (
    <section className="ses-plan" aria-label="Plan">
      <div className="ses-label">Plan <span>{done}/{plan.length}</span></div>
      <ul>
        {plan.map((item, i) => (
          <li key={i} className={'is-' + item.state}>
            <StatusIcon status={PLAN_STATUS[item.state] ?? 'todo'} size={14} />
            <span>{item.text}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
const PLAN_STATUS = { pending: 'todo', inProgress: 'in-progress', completed: 'done', canceled: 'canceled' }

// What Legan did, run by run. A finished run folds its actions under "Worked for…"; the live one shows them as they happen.
// skipFirstPrompt: the session hangs under the comment that asked, so that comment already shows the first prompt.
export function SessionActivities({ session, skipFirstPrompt = false }) {
  const segments = thread(session)
  const live = isLive(latestRun(session))
  const first = skipFirstPrompt && session.activities.find(a => a.type === 'prompt')
  return (
    <div className="ses-thread">
      {segments.map(({ run, activities }, i) => {
        const current = run && live && run === latestRun(session)
        const prompts = activities.filter(a => a.type === 'prompt' && a !== first)
        const actions = activities.filter(a => a.type === 'action')
        const ended = activities.filter(a => ['response', 'error', 'elicitation'].includes(a.type))
        if (!run) return <div key={'loose' + i} className="ses-seg">{activities.map(a => <Activity key={a.id} a={a} />)}</div>
        const active = actions.findLast(a => a.action.state === 'active')
        return (
          <div key={run.id} className="ses-seg">
            {prompts.map(a => <Activity key={a.id} a={a} />)}
            {current ? (
              <>
                {activities.filter(a => a.type === 'thought' || a.type === 'action').map(a => <Activity key={a.id} a={a} />)}
                <Shimmer key={active?.id || 'think'}>{run.state === 'queued' ? 'Starting…' : active ? active.action.label + '…' : 'Thinking…'}</Shimmer>
              </>
            ) : actions.length > 0 && (
              <WorkedFor seconds={runSeconds(run)} stopped={run.state === 'stopped'}
                steps={actions.map(a => ({ title: a.action.label, detail: a.action.detail, status: a.action.state === 'failed' ? 'error' : 'done' }))} />
            )}
            {ended.map(a => <Activity key={a.id} a={a} />)}
          </div>
        )
      })}
    </div>
  )
}

function Activity({ a }) {
  switch (a.type) {
    case 'prompt': return <div className="ses-prompt"><PromptBubble text={a.body} files={a.files} connection={a.connection} /></div>
    case 'thought': return <div className="ses-thought"><Markdown text={a.body} breaks /></div>
    case 'action': return <RunStep title={a.action.label} detail={a.action.detail} status={a.action.state === 'active' ? 'running' : a.action.state === 'failed' ? 'error' : 'done'} />
    case 'response': return a.signal === 'stop'
      ? <p className="ses-note">{a.body}</p>
      : <div className="ses-response"><Markdown text={a.body} breaks /></div>
    case 'error': return (
      <Callout tone="error" title={a.reason === 'sandbox' ? 'Codex can’t write files on this computer' : 'Legan couldn’t finish'} className="ses-callout">
        <p>{a.body}</p>
        {a.reason === 'sandbox' && <Button size="sm" onClick={() => navigate('/settings/agents/computer')}>Fix in This computer</Button>}
      </Callout>
    )
    case 'elicitation': return (
      <Callout tone="pending" icon="agent" title="Legan needs your input" className="ses-callout">
        <p>{a.body}</p>
        {a.link && <Button size="sm" kind="primary" onClick={() => navigate(a.link.to)}>{a.link.label}</Button>}
      </Callout>
    )
    default: return null
  }
}

// The header's state, as words after "Legan".
const DOING = { pending: 'is starting', active: 'is working', awaitingInput: 'needs your input', error: 'couldn’t finish', complete: 'finished', stale: 'stopped responding', stopped: 'was stopped' }

const sizes = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const fileSize = bytes => bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${sizes.format(bytes / 1024)} KB` : `${sizes.format(bytes / 1048576)} MB`

// The files the session's runs left in its folder, read again whenever a run moves on.
export function useSessionFiles(session) {
  const [files, setFiles] = useState([])
  const run = latestRun(session)
  const key = `${session.runs.length}:${run?.state}:${session.activities.length}`
  useEffect(() => {
    if (!run) return
    let current = true
    sessionFiles(session).then(list => { if (current) setFiles(list) }, () => {})
    return () => { current = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return files
}

// The documents and issues picked as sources when the session started; Legan got their text with the request.
export function SessionSources({ session }) {
  const state = useStore()
  const items = (session.sources ?? []).map(id => {
    const doc = state.documents.find(d => d.id === id && agentDocument(state, d))
    if (doc) return { id, title: doc.title, icon: 'docLink', to: '/document/' + id }
    const issue = state.issues.find(i => i.id === id && agentIssue(state, i))
    return issue && { id, title: issue.id + ' ' + issue.title, icon: 'issues', to: '/issue/' + id }
  }).filter(Boolean)
  if (!items.length) return null
  return (
    <section className="ses-files" aria-label="Sources">
      <div className="ses-label">Sources <span>{items.length}</span></div>
      <div className="ses-file-list">
        {items.map(x => <ResourceLink key={x.id} icon={x.icon} title={x.title} onClick={() => navigate(x.to)} />)}
      </div>
    </section>
  )
}

export function SessionFiles({ session }) {
  const files = useSessionFiles(session)
  if (!files.length) return null
  return (
    <section className="ses-files" aria-label="Files">
      <div className="ses-label">Files <span>{files.length}</span></div>
      <div className="ses-file-list">
        {files.map(f => <ResourceLink key={f.name} icon="file" title={f.name} subtitle={fileSize(f.size)} onClick={() => openSessionFile(session, f.name)} />)}
      </div>
    </section>
  )
}

export async function openSessionFile(session, name) {
  let text
  try {
    text = await readSessionFile(session, name)
  } catch (e) {
    return toast(e.message)
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = name.split('/').at(-1)
    a.click()
    URL.revokeObjectURL(url)
  }
  openDialog(close => (
    <Dialog title={name} width={720} onClose={close} className="ses-file-dialog"
      footer={<><Button onClick={() => copyWithToast(text, 'Copied')}>Copy</Button><Button onClick={download}>Download</Button></>}>
      <div className="ses-file-body">
        {/\.(md|markdown|txt)$/i.test(name) ? <Markdown text={text} /> : <pre>{text}</pre>}
      </div>
    </Dialog>
  ))
}

// Replying continues the session. While Legan works, the box waits.
// In the card it is Linear's "Leave a reply…" line: your avatar, the text, Stop while Legan works, send.
export function SessionReply({ session, placeholder = 'Reply to Legan…' }) {
  const [text, setText] = useState('')
  const me = useStore(s => s.session.me)
  const live = isLive(latestRun(session))
  const send = body => {
    if (followUp(session.id, body ?? text)) setText('')
  }
  return (
    <Composer variant="reply" className="ses-reply" value={text} onChange={setText} onSubmit={send} submitLabel="Reply"
      leading={<Avatar id={me} size={18} />}
      placeholder={live ? 'Legan is working…' : placeholder} disabled={live}
      footerRight={live && <Button size="sm" icon="asStop" onClick={() => stopWork(session.id)}>Stop</Button>} />
  )
}

// The session in an issue's activity, as Linear shows an agent session: "Legan is working" in the header,
// the menu (with the agent and model) at the right, then the plan, what Legan did and said, its files, and a reply line.
// time: when it joined the activity.
export function SessionCard({ session, time }) {
  return (
    <ActivityItem actor="legan" actorName="Legan" className="ses-card" time={time}
      action={<SessionState session={session} />}
      actions={<SessionMenu session={session} />}
      footer={<SessionReply session={session} />}>
      <SessionBody session={session} />
    </ActivityItem>
  )
}

export function SessionState({ session }) {
  const state = sessionState(session)
  return <span className="ses-state" data-state={state}>{DOING[state]}</span>
}

// The plan, what Legan did and said, and its files: the card's body, or Legan's reply under an @Legan comment.
export function SessionBody({ session, skipFirstPrompt = false }) {
  return (
    <div className="ses-body" data-session={session.id}>
      <SessionPlan plan={session.plan} />
      <SessionActivities session={session} skipFirstPrompt={skipFirstPrompt} />
      <SessionFiles session={session} />
    </div>
  )
}
