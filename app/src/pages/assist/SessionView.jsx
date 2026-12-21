import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityItem, Avatar, Badge, Button, Callout, Composer, DURATION, Dialog, Icon, IconButton, Menu, ResourceLink, StatusIcon, copyWithToast, exitGhost, openDialog, toast, usePopover,
} from '../../design-system'
import { hrefTo, navigate } from '../../lib/router.js'
import { getState, useStore } from '../../lib/store.js'
import { sourceOf } from '../../lib/triage.js'
import { feedTime } from '../../lib/feed.js'
import { useTime } from '../../lib/presentation.js'
import { agentDocument, agentIssue } from './access.js'
import { AGENT_NAME, DOING, STATE_LABEL, isLive, latestRun, runSeconds, sessionState, stateLine, thread } from '../../lib/agent/agentSession.js'
import { COMPUTERS_LABEL, computersOf, modelName } from '../../lib/agent/computer.js'
import { COMPUTER_LINK, caughtUp, followUp, pendingOf, pendingSession, readSessionFile, runAgain, sessionFiles, stopWork } from './sessions.js'
import { checkingOn, computerList, waitingForComputer, waitingOf } from './waiting.js'
import { pendingRerun, withRerun } from './rerun.js'
import { useDraft } from './drafts.js'
import { REPLY_REASON, discardReply, focusReply, holdReplyBox, keyOf, replyDraftKey, retryReply, unsentReply, usePendingReply, useReplySending, withReply } from './replies.js'
import { runDocuments, unversionedDocuments, useSessionDocuments } from './sessionDocuments.js'
import { personOf, requestReview, useRunChangeCount } from '../workspace/documents/index.js'
import { PromptBubble, Shimmer, ToolsFold, WorkedFor } from './chat.jsx'
import { SentWith } from './SentWith.jsx'
import { Markdown } from './Markdown.jsx'
import { useLiveSession } from '../../lib/remote/index.js'
import './icons.js'
import './session.css'
import { documentMark } from '../../lib/documentMark.js'

const TONE = { pending: 'neutral', active: 'accent', awaitingInput: 'pending', error: 'error', complete: 'review', stale: 'neutral', stopping: 'neutral', stopped: 'neutral', lost: 'pending', interrupted: 'neutral' }

const lowerFirst = text => text.charAt(0).toLowerCase() + text.slice(1)

export function useSessionOrPending(id) {
  const session = useStore(s => (id ? s.agentSessions.find(x => x.id === id) : null))
  const pending = useStore(s => (id ? pendingOf(s, id) : null))
  return session && caughtUp(session, pending) ? session : pending ? pendingSession(id, pending) : null
}

export function useWaiting(session) {
  const agentRuns = useStore(s => s.agentRuns)
  return waitingOf(latestRun(session), agentRuns)
}

export function SessionBadge({ session: stored }) {
  const rerun = useStore(s => s.rerunning?.[stored.id] ?? null)
  const session = withRerun(stored, rerun)
  const waiting = useWaiting(session)
  return waiting
    ? <Badge tone="pending" className="ses-badge">{STATE_LABEL.waiting}</Badge>
    : <Badge tone={TONE[sessionState(session)]} className="ses-badge">{STATE_LABEL[sessionState(session)]}</Badge>
}

export function sessionMenuItems(session) {
  const run = latestRun(session)
  const answer = session.activities.findLast(a => a.type === 'response' && !a.signal)
  const agent = run && [AGENT_NAME[run.agent], modelName(run.model)].filter(Boolean).join(', ')
  return [
    agent && { header: agent },
    pendingRerun(session, getState().rerunning?.[session.id]) ? null : isLive(run)
      ? { id: 'stop', label: 'Stop', icon: 'asStop', onSelect: () => stopWork(session.id) }
      : { id: 'again', label: 'Run again', icon: 'asUp', onSelect: () => runAgain(session.id) },
    { id: 'work', label: 'Open in Work', icon: 'asOpenOut', onSelect: () => navigate('/workbench/' + session.id) },
    { separator: true },
    { id: 'copy', label: 'Copy response', icon: 'copy', disabled: !answer, onSelect: () => copyWithToast(answer.body, 'Response copied') },
  ].filter(Boolean)
}

export function SessionMenu({ session }) {
  const menu = usePopover()
  return (
    <>
      <IconButton ref={menu.ref} icon="more" size="sm" label="Session options" pressed={menu.open} onClick={menu.toggle} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={200} items={sessionMenuItems(session)} />}
    </>
  )
}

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

const ENDED = new Set(['response', 'error', 'elicitation'])
export function SessionActivities({ session: stored, stated = false, skipFirstPrompt = false, showRequest = false, openDocument = null, onOpenDocument = id => navigate('/document/' + id), onReply = null }) {
  const session = useLiveSession(stored)
  const reply = usePendingReply(session)
  const segments = withReply(thread(session), reply)
  const made = useRunDocuments(session)
  const last = latestRun(session)
  const live = isLive(last)
  const waiting = useWaiting(session)
  const computer = useRunComputer(last)
  const checking = useCheckingOn(last)
  const savingStatus = useSavingStatus(last, made)
  const first = skipFirstPrompt && session.activities.find(a => a.type === 'prompt')
  const request = useRequest(session, showRequest)
  const known = useRef(null)
  known.current ??= { activities: new Set(session.activities.map(keyOf)), ended: new Set(session.runs.filter(r => !isLive(r)).map(r => r.id)) }
  const seenLive = useRef(new Set())
  const fresh = key => known.current.activities.has(key) ? '' : 'arrived'
  const late = key => fresh(key) && !seenLive.current.has(key) ? 'arrived ses-late' : fresh(key)
  const openRun = openDocument && segments.findLast(({ run }) => run && made.byRun.get(run.id)?.some(item => item.id === openDocument))?.run.id
  const retry = () => {
    if (retryReply(session.id)) return
    const saved = unsentReply(session.id)
    if (saved) followUp(session.id, saved.text, { quote: saved.quote })
  }
  const discard = () => discardReply(session.id)
  const refused = useStore(s => s.refusedRuns?.[session.id] ?? null)
  const machineOf = useRunMachines()
  const back = useComputerBack(last)
  const rerun = useStore(s => s.rerunning?.[session.id] ?? null)
  const asked = pendingRerun(session, rerun)
  const shown = asked ? [...segments, { run: asked, activities: [] }] : segments
  return (
    <div className="ses-thread">
      <p className="sr-only" role="status">{savingStatus}</p>
      {request && <Request {...request} />}
      {made.loose.length > 0 && (
        <div className="ses-seg">
          {made.loose.map(item => <DocumentTurn key={item.id} item={item} open={!openRun && item.id === openDocument} onOpen={onOpenDocument} />)}
        </div>
      )}
      {shown.map(({ key, run, activities }, i) => {
        const rerunOf = j => j > 0 && shown[j]?.run && !shown[j].activities.some(a => a.type === 'prompt')
        const folded = run && rerunOf(i + 1)
        if (!run && !key) return <div key={'loose' + i} className="ses-seg">{activities.map(a => <Activity key={keyOf(a)} a={a} className={fresh(keyOf(a))} />)}</div>
        const prompts = activities.filter(a => a.type === 'prompt' && a !== first)
        const work = activities.filter(a => a.type === 'thought' || a.type === 'action')
        const kind = run && !folded && (!live || run !== last) ? endKind(run) : null
        const ending = run && seenLive.current.has(run.id)
        const endNote = kind && activities.findLast(a => ENDED.has(a.type) && a.type !== 'elicitation')
        const ended = activities.filter(a => ENDED.has(a.type) && a !== endNote && !(folded && (a.type === 'error' || a.signal)))
        const running = run && (run === asked || (live && run === last))
        if (running) for (const id of [run.id, ...work.map(keyOf)]) seenLive.current.add(id)
        const after = [
          ...(run && made.byRun.get(run.id) || []).map(item => <DocumentTurn key={'doc:' + item.id} item={item} open={run.id === openRun && item.id === openDocument} onOpen={onOpenDocument} />),
          ...(isSaving(run, made) ? [<SavingTurn key="doc:saving" run={run} />] : []),
          ...(isNotKept(run, made) ? [<NotKeptTurn key="doc:saving" />] : []),
          ...ended.map(a => <Activity key={keyOf(a)} a={a} answered={a !== session.activities.at(-1)} className={late(keyOf(a))} onReply={onReply} />),
          ...kind ? [<RunEnd key="end" kind={kind} run={run} a={endNote} className={endNote ? late(keyOf(endNote)) : ''}
            onAgain={run === last && !asked && (run.state !== 'lost' || back) ? () => runAgain(session.id) : null} refused={run === last ? refused : null} />] : [],
        ]
        const again = rerunOf(i) && (run.claimedAt ?? run.startedAt)
        let tries = 1
        while (rerunOf(i - tries + 1) && i - tries >= 0) tries++
        const before = again && shown[i - 1].run
        const tried = before ? triedLine(before, shown[i - 1].activities.findLast(a => a.type === 'error' || (a.type === 'response' && a.signal)), tries - 1, machineOf(before)) + ' ' : ''
        return (
          <div key={again ? 'again:' + shown[i - 1].run?.id : key ?? keyOf(run)} className="ses-seg">
            {again && <p className="ses-rerun">{tried}Ran again at {timeOf(again)}{machineOf(run) ? ` on ${machineOf(run)}` : ''}{tried && '.'}</p>}
            {run && !prompts.length && !again && <SentWith session={session} run={run} />}
            {prompts.map((a, n) => <Activity key={keyOf(a)} a={a} className={fresh(keyOf(a))} onRetry={retry} onDiscard={discard} sent={run && n === prompts.length - 1 ? { session, run } : null} />)}
            {!run
              ? activities[0].reply !== 'failed' && <RunWork items={[]} live reply={activities[0].reply} />
              : running
              ? <RunWork items={work} run={run} live stated={stated} fresh={fresh} waiting={waiting} computer={computer} checking={run === last ? checking : null} after={after} />
              : (
                <RunWork run={run} after={after} fold={work.length > 0 && (
                  <WorkedFor seconds={runSeconds(run)} stopped={run.state === 'stopped'} ending={ending} arrived={!ending && !known.current.ended.has(run.id)}>
                    <RunWork items={work} run={run} />
                  </WorkedFor>
                )} />
              )}
          </div>
        )
      })}
    </div>
  )
}

function useRequest(session, show) {
  const issue = useStore(s => show && session.issue ? s.issues.find(i => i.id === session.issue) ?? null : null)
  const feed = useStore(s => show && session.issue ? s.activity?.[session.issue] ?? null : null)
  const myEmail = useStore(s => s.people.find(p => p.id === s.session.me)?.email ?? null)
  const firstRun = session.runs[0]
  if (!issue || !firstRun || session.activities.some(a => a.type === 'prompt' && a.runId === firstRun.id)) return null
  const description = issue.description?.trim()
  const channel = issue.source ? sourceOf(issue.source.kind) : null
  const sender = issue.source && issue.source.from !== myEmail ? issue.source.name || issue.source.from : null
  const via = channel ? `${channel.via.charAt(0).toUpperCase()}${channel.via.slice(1)}${sender ? ' from ' + sender : ''}` : description ? `${issue.id} ${issue.title}` : issue.id
  const files = (feed?.find(e => e.source)?.attach ?? []).map(f => f.name ?? f.path).filter(Boolean)
  return { text: description || issue.title, via, icon: channel?.icon ?? 'issues', files }
}

function Request({ text, via, icon, files }) {
  return (
    <div className="ses-prompt ses-request">
      <span className="ses-request-via"><Icon name={icon} size={14} /><span className="ses-request-text">{via}</span></span>
      <PromptBubble text={text} files={files} />
    </div>
  )
}

const stepOf = a => ({ id: a.id, title: a.action.label, detail: a.action.detail, status: a.action.state === 'failed' ? 'error' : 'done' })

function Waiting({ waiting, stated }) {
  return (
    <Callout tone="pending" icon="server" title={stated ? null : waiting.label} className="ses-callout ses-waiting" role="status">
      {waiting.reason && <p>{waiting.reason}</p>}
      <Button size="sm" onClick={() => navigate(COMPUTER_LINK)}>{waiting.cause === 'no_computer' ? 'Connect a computer' : 'Open ' + COMPUTERS_LABEL}</Button>
    </Callout>
  )
}

const END_ACTION = { stopped: 'Continue', interrupted: 'Continue', failed: 'Try again', lost: 'Run again' }
const endKind = run => run.state === 'stopped' ? (run.interrupted === true ? 'interrupted' : 'stopped') : run.state === 'failed' || run.state === 'lost' ? run.state : null
const timeOf = at => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

function useRunMachines() {
  const named = useStore(s => {
    const list = computersOf(s).list
    return JSON.stringify((s.agentRuns ?? []).map(r => [r.id, list.find(c => c.id === (r.machine ?? r.requestedMachine))?.name]).filter(([, name]) => name))
  })
  const names = useMemo(() => new Map(JSON.parse(named)), [named])
  return run => names.get(run.id) ?? null
}

function useComputerBack(run) {
  return useStore(s => {
    if (run?.state !== 'lost') return false
    const record = s.agentRuns?.find(r => r.id === run.id)
    const id = record?.machine ?? record?.requestedMachine ?? run.requestedMachine
    const list = computersOf(s).list
    const own = id && list.find(c => c.id === id)
    return own ? own.status === 'online' : list.some(c => c.status === 'online')
  })
}

const ORDINAL = ['First', 'Second', 'Third', 'Fourth', 'Fifth']
const tryName = n => ORDINAL[n - 1] ? ORDINAL[n - 1] + ' try' : 'Try ' + n

function triedLine(run, end, n, machine) {
  const at = timeOf(end?.at ?? run.endedAt ?? run.lostAt ?? run.startedAt)
  const where = machine ?? 'its computer'
  const kind = endKind(run)
  if (kind === 'lost') return `${tryName(n)} lost contact with ${where} at ${at}.`
  if (kind === 'failed' && (end?.reason ?? run.reason) === 'runner_restarted') return `${tryName(n)} stopped at ${at} when ${where} restarted.`
  if (kind === 'failed') return `${tryName(n)} couldn’t finish at ${at}.`
  if (kind === 'interrupted') return `${tryName(n)} stopped before finishing at ${at}.`
  if (kind === 'stopped') return `You stopped the ${tryName(n).toLowerCase()} at ${at}.`
  return `${tryName(n)} finished at ${at}.`
}

const againLabel = (kind, run, a) => (a?.reason ?? run.reason) === 'runner_restarted' ? END_ACTION.lost : END_ACTION[kind]

function RunEnd({ kind, run, a, onAgain, refused, className = '' }) {
  return (
    <div className={'ses-end ' + className} data-end={kind}>
      {kind === 'lost' ? (
        <div className="ses-end-lost">
          <p className="ses-end-title">{a?.title ?? STATE_LABEL.lost}{(a?.at ?? run.lostAt) && <time className="ses-end-time" dateTime={a?.at ?? run.lostAt}>{timeOf(a?.at ?? run.lostAt)}</time>}</p>
          {a?.body && <p className="ses-note">{a.body}</p>}
        </div>
      ) : kind === 'failed' ? (
        <Activity a={{ type: 'error', ...a, body: a?.body ?? run.error, retry: undefined }} />
      ) : (
        <p className="ses-note">{kind === 'interrupted' ? 'Stopped before finishing.' : 'You stopped this run.'}</p>
      )}
      {(onAgain || kind === 'lost') && (
        <div className="ses-end-actions">
          {onAgain && <Button size="sm" onClick={onAgain}>{againLabel(kind, run, a)}</Button>}
          {kind === 'lost' && <a className="ses-end-link" href={hrefTo(COMPUTER_LINK)}>Open {COMPUTERS_LABEL}</a>}
        </div>
      )}
      {refused && <p className="ses-end-refused" role="alert">{refused}</p>}
    </div>
  )
}

const REPLY_STATUS = { sending: 'Sending…', sent: 'Sending…' }

function useRunComputer(run) {
  return useStore(s => {
    if (run?.state !== 'queued') return null
    const id = s.agentRuns?.find(r => r.id === run.id)?.requestedMachine ?? run.requestedMachine
    return id ? computersOf(s).list.find(c => c.id === id)?.name ?? null : null
  })
}

export function useCheckingOn(run) {
  const agentRuns = useStore(s => s.agentRuns)
  const computers = useStore(computerList)
  return checkingOn(run, agentRuns, computers)
}

function runLine(run, now, computer, checking) {
  if (run.sending) return { text: 'Sending…' }
  if (run.state === 'stopping') return { text: stateLine('stopping'), state: true }
  if (checking) return { text: waitingForComputer(checking) }
  if (run.state === 'queued') return computer ? { text: `Sent to ${computer}` } : run.requestId ? { text: 'Sent' } : { text: stateLine('pending'), state: true }
  return now ? { text: now.label, detail: now.detail || null, moving: true } : { text: stateLine('active'), moving: true, state: true }
}

const STATUS_EXIT = [[null, [{ opacity: 1 }, { opacity: 0 }]]]

function useStatusExit(live) {
  const box = useRef(null)
  const status = useRef(null)
  const shown = useRef(null)
  useLayoutEffect(() => {
    if (live) { shown.current = status.current; return }
    const gone = shown.current
    shown.current = null
    if (gone) exitGhost(gone, STATUS_EXIT, DURATION.fast, { place: ghost => box.current?.append(ghost) })
  })
  return { box, status }
}

function RunWork({ items = [], run = null, live = false, stated = false, fresh = () => '', waiting = null, computer = null, checking = null, reply = null, fold = null, after = [] }) {
  const exit = useStatusExit(live)
  const active = live ? items.filter(a => a.type === 'action' && a.action.state === 'active') : []
  const parts = []
  for (const a of items) {
    if (active.includes(a)) continue
    const prev = parts.at(-1)
    if (a.type === 'thought') parts.push(a)
    else if (Array.isArray(prev)) prev.push(a)
    else parts.push([a])
  }
  const now = active.at(-1)?.action
  const line = reply ? { text: REPLY_STATUS[reply] } : live && !waiting ? runLine(run, now, computer, checking) : null
  const shown = stated && line?.state ? null : line
  return (
    <div ref={exit.box} className="ses-work">
      {fold}
      {[
        ...parts.map(p => Array.isArray(p)
          ? <ToolsFold key={p[0].id} steps={p.map(stepOf)} flat={!live} className={fresh(p[0].id)} />
          : <Activity key={keyOf(p)} a={p} className={fresh(keyOf(p))} />),
        ...after,
      ]}
      {live && waiting && <Waiting waiting={waiting} stated={stated} />}
      {live && shown && (
        <div ref={exit.status} className="ses-status">
          <Shimmer still={!line.moving} detail={line.detail} className={run?.state === 'stopping' ? 'is-stopping' : ''}>{line.text}</Shimmer>
        </div>
      )}
    </div>
  )
}

function Activity({ a, answered = false, className = '', onRetry, onDiscard, sent = null, onReply }) {
  switch (a.type) {
    case 'prompt': return (
      <div className={'ses-prompt ' + className}>
        <PromptBubble text={a.body} files={a.files} connection={a.connection} mark={a.reply === 'failed' && <Icon name="alertCircle" size={16} className="ses-prompt-alert" />} />
        {sent && <SentWith session={sent.session} run={sent.run} />}
        {a.reply && (
          <div className="ses-prompt-row ses-prompt-note" aria-live="polite">
            {a.reply === 'failed' && (
              <>
                <span>{a.note || a.reason ? `Not sent. ${a.note ?? REPLY_REASON[a.reason]}` : 'Not sent.'}</span>
                <Button size="sm" variant="ghost" onClick={onRetry}>Try again</Button>
                <Button size="sm" variant="ghost" onClick={onDiscard}>Discard</Button>
              </>
            )}
          </div>
        )}
      </div>
    )
    case 'thought': return <div className={'ses-thought ' + className}><Markdown text={a.body} breaks /></div>
    case 'response': return a.signal === 'stop'
      ? <p className={'ses-note ' + className}>{a.body}</p>
      : <div className={'ses-response ' + className}><Markdown text={a.body} breaks /></div>
    case 'error': return (
      <Callout tone="error" title={a.title ?? (a.reason === 'sandbox' ? 'Codex can’t write files on this computer' : 'Legan couldn’t finish')} className={'ses-callout ' + className}>
        <p>{a.body}</p>
        {a.reason === 'sandbox' && <Button size="sm" onClick={() => navigate('/settings/agents/computer')}>Fix in This computer</Button>}
        {a.retry && <Button size="sm" onClick={a.retry}>Try again</Button>}
      </Callout>
    )
    case 'elicitation': return answered
      ? <div className={'ses-response ' + className}><Markdown text={a.body} breaks /></div>
      : (
        <Callout tone="pending" icon="agent" title="Legan needs your input" className={'ses-callout ' + className}>
          <p>{a.body}</p>
          <div className="ses-callout-actions">
            {a.link && <Button size="sm" kind="primary" onClick={() => navigate(a.link.to)}>{a.link.label}</Button>}
            {onReply && <Button size="sm" aria-label="Reply to this question" onClick={() => onReply(a)}>Reply</Button>}
          </div>
        </Callout>
      )
    default: return null
  }
}

const sizes = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const fileSize = bytes => typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0 ? undefined : bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${sizes.format(bytes / 1024)} KB` : `${sizes.format(bytes / 1048576)} MB`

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

export function SessionSources({ session }) {
  const settings = useStore(s => s.settings)
  const people = useStore(s => s.people)
  const me = useStore(s => s.session)
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const documents = useStore(s => s.documents)
  const issues = useStore(s => s.issues)
  const state = { settings, people, session: me, teams, projects }
  const items = (session.sources ?? []).map(id => {
    const doc = documents.find(d => d.id === id && agentDocument(state, d))
    if (doc) return { id, title: doc.title, icon: documentMark(doc), to: '/document/' + id }
    const issue = issues.find(i => i.id === id && agentIssue(state, i))
    return issue && { id, title: issue.id + ' ' + issue.title, icon: 'issues', to: '/issue/' + id }
  }).filter(Boolean)
  if (!items.length) return null
  return (
    <section className="ses-files" aria-label="Sources">
      <div className="ses-label">Sources <span>{items.length}</span></div>
      <div className="ses-file-list">
        {items.map(x => <ResourceLink key={x.id} block icon={x.icon} title={x.title} onClick={() => navigate(x.to)} />)}
      </div>
    </section>
  )
}

function useRunDocuments(session) {
  const docs = useSessionDocuments(session)
  const versions = useStore(s => s.documentVersions)
  return useMemo(() => {
    const ran = new Set(session.runs.map(r => r.id))
    const all = runDocuments(docs, versions)
    const byRun = new Map([...all].filter(([run]) => ran.has(run)))
    const placed = new Set([...byRun.values()].flat().map(x => x.id))
    const rest = unversionedDocuments(docs.filter(d => !placed.has(d.id)), session)
    for (const [run, items] of rest.byRun) byRun.set(run, [...(byRun.get(run) ?? []), ...items])
    return { byRun, loose: rest.loose }
  }, [docs, versions, session.runs, session.activities])
}

const KIND = { document: { label: 'Document', icon: 'docRow' }, deck: { label: 'Deck', icon: 'deck' } }

const updated = item => item.n != null && item.applied && !item.created && !item.restored

function turnLine(item, changes, restorer) {
  const kind = KIND[item.kind].label
  if (item.n == null) return [kind, item.did]
  if (item.restored) return [kind, 'Replaced', `${restorer} restored version ${item.restored.from}`]
  if (item.used) return [kind, 'Applied', `${restorer} used version ${item.n}`]
  if (!item.applied) return [kind, `Kept as version ${item.n}`, !item.why && 'Not applied'].filter(Boolean)
  if (item.created) return [kind, 'Created', `Version ${item.n}`]
  return [kind, 'Updated', changes > 0 && `${changes} ${changes === 1 ? 'change' : 'changes'}`, `Version ${item.n}`].filter(Boolean)
}

const isSaving = (run, made) => !!run?.saving && run.state === 'done' && !made.byRun.get(run.id)?.length
const isNotKept = (run, made) => !!run?.notKept && !run.saving && run.state === 'done' && !made.byRun.get(run.id)?.length
const savingLine = computer => computer ? waitingForComputer(computer) : 'Saving the result…'
const NOT_SAVED = 'The result wasn’t saved as a document.'
const savedList = new Intl.ListFormat('en', { type: 'conjunction' })

function useSavingOn(run) {
  return useCheckingOn(run ? { ...run, state: 'running' } : null)
}

function SavingTurn({ run }) {
  const computer = useSavingOn(run)
  return (
    <div className="ses-doc is-saving">
      <span className="ses-doc-icon" aria-hidden="true"><Icon name="docRow" size={16} /></span>
      <span className="ses-doc-main"><span className="ses-doc-title">{savingLine(computer)}</span></span>
    </div>
  )
}

function NotKeptTurn() {
  return (
    <div className="ses-doc is-not-kept">
      <span className="ses-doc-main"><span className="ses-doc-title">{NOT_SAVED}</span></span>
    </div>
  )
}

function useSavingStatus(last, made) {
  const watched = useRef(null)
  const saving = isSaving(last, made)
  const notKept = isNotKept(last, made)
  const computer = useSavingOn(saving ? last : null)
  useEffect(() => { if (saving || notKept) watched.current = last.id })
  if (saving) return savingLine(computer)
  if (notKept) return NOT_SAVED
  const landed = last && watched.current === last.id ? made.byRun.get(last.id) ?? [] : []
  return landed.length ? `${savedList.format(landed.map(item => item.title || 'Untitled'))} saved` : ''
}

export function DocumentTurn({ item, open = false, onOpen }) {
  const kind = KIND[item.kind]
  const changes = useRunChangeCount(item.id, updated(item) ? item.n : null)
  const restorer = useStore(s => {
    const by = item.restored ?? item.used
    if (!by) return null
    const { person, name } = personOf(by.by, s.people, s.session.me)
    if (person && person.id === s.session.me) return 'You'
    return person ? name : 'A former member'
  })
  const line = turnLine(item, changes, restorer)
  const choose = () => {
    if (changes > 0) requestReview(item.id, item.n)
    onOpen(item.id)
  }
  const compare = () => {
    requestReview(item.id, item.n)
    onOpen(item.id)
  }
  return (
    <>
      {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
      <button type="button" className={'ses-doc' + (open ? ' is-open' : '')} aria-current={open || undefined} onClick={choose}>
        <span className="ses-doc-icon" aria-hidden="true"><Icon name={kind.icon} size={16} /></span>
        <span className="ses-doc-main">
          <span className="ses-doc-title">{item.title || 'Untitled'}</span>
          <span className="ses-doc-line">{line.map(part => <span key={part}>{part}</span>)}</span>
          {!item.applied && !item.used && item.why && <span className="ses-doc-why">{item.why}</span>}
        </span>
      </button>
      {!item.applied && !item.used && item.why && <Button size="sm" kind="ghost" className="ses-doc-act" onClick={compare}>Compare with the current text</Button>}
    </>
  )
}

export function SessionFiles({ session }) {
  const files = useSessionFiles(session)
  if (!files.length) return null
  return (
    <section className="ses-files" aria-label="Files">
      <div className="ses-label">Files <span>{files.length}</span></div>
      <div className="ses-file-list">
        {files.map(f => <ResourceLink key={f.name} block icon="file" title={f.name} subtitle={fileSize(f.size)} onClick={() => openSessionFile(session, f.name)} />)}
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

export function SessionReply({ session, placeholder = 'Reply to Legan…' }) {
  const [text, setText] = useDraft(replyDraftKey(session.id))
  const me = useStore(s => s.session.me)
  const run = latestRun(session)
  const live = isLive(run)
  const sending = useReplySending(session)
  const box = useRef(null)
  useEffect(() => holdReplyBox(session.id, box), [session.id])
  const send = body => {
    followUp(session.id, body ?? text)
  }
  return (
    <div ref={box} className="ses-reply-box">
      <Composer variant="reply" className="ses-reply" value={text} onChange={setText} onSubmit={send} submitLabel="Reply" submitting={sending}
        leading={<Avatar id={me} size={18} />}
        placeholder={placeholder} disabled={live}
        footerRight={live && <Button size="sm" icon="asStop" onClick={() => stopWork(session.id)}>Stop</Button>} />
    </div>
  )
}

export function useLatestTryTime(session, time) {
  const format = useTime()
  const last = session && latestRun(session)
  const rerun = last && session.runs.length > 1 && !session.activities.some(a => a.type === 'prompt' && a.runId === last.id)
  const at = rerun ? (isLive(last) ? null : last.endedAt ?? last.lostAt) ?? last.claimedAt ?? last.startedAt : null
  return at ? format(feedTime({ at })) : time
}

export function SessionCard({ session, time }) {
  const shown = useLatestTryTime(session, time)
  return (
    <ActivityItem actor="legan" actorName="Legan" className="ses-card" time={shown}
      action={<SessionState session={session} />}
      actions={<SessionMenu session={session} />}
      footer={<SessionReply session={session} />}>
      <SessionBody session={session} />
    </ActivityItem>
  )
}

export function SessionState({ session: stored }) {
  const rerun = useStore(s => s.rerunning?.[stored.id] ?? null)
  const session = withRerun(stored, rerun)
  const state = sessionState(session)
  const waiting = useWaiting(session)
  const checking = useCheckingOn(latestRun(session))
  if (waiting) return <span className="ses-state" data-state="waiting">is {lowerFirst(waiting.label)}</span>
  if (checking) return <span className="ses-state" data-state="waiting">is {lowerFirst(waitingForComputer(checking))}</span>
  return <span className="ses-state" data-state={state}>{DOING[state]}</span>
}

export function SessionBody({ session, skipFirstPrompt = false }) {
  return (
    <div className="ses-body" data-session={session.id}>
      <SessionPlan plan={session.plan} />
      <SessionActivities session={session} stated skipFirstPrompt={skipFirstPrompt} onReply={() => focusReply(session.id)} />
      <SessionFiles session={session} />
    </div>
  )
}
