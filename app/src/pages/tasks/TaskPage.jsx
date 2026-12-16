import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  Button, Callout, Composer, Crumbs, EmptyState, Icon, Menu, Panel, PropertyList, PropertyRow, PropertySection, Row, RunStep, SkeletonRow,
  StatusIcon, Text,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { update, useStore } from '../../lib/store.js'
import { AGENT_NAME, STATUS_LABEL, folderOf, isLive, latestRun, runSeconds, thread } from './model.js'
import { runner } from './live.js'
import {
  OwnerMark, STATUS_ICON, agentOptions, cost, engineLabel, fileSize, ownerLabel, seconds, tokens, useEngine, useProject, useWhen,
} from './parts.jsx'
import { Markdown } from './Markdown.jsx'
import { transport } from './transport.js'

const STEP_STATUS = { active: 'running', done: 'done', failed: 'error' }
const TEXT_FILE = /\.(md|markdown|txt|csv|json|html?|xml|ya?ml|log)$/i
const MARKDOWN = /\.(md|markdown)$/i

export function TaskPage({ params }) {
  const task = useStore(s => s.tasks.find(t => t.id === params.id))
  if (!task) {
    return (
      <Panel title={<Crumbs items={[{ label: 'Tasks', to: '/beta/tasks' }, { label: 'Not found' }]} />}>
        <EmptyState title="Task not found" text="It was removed or never existed.">
          <Button kind="primary" onClick={() => navigate('/beta/tasks')}>Back to Tasks</Button>
        </EmptyState>
      </Panel>
    )
  }
  return <TaskDetail key={task.id} task={task} />
}

function TaskDetail({ task }) {
  const started = task.runs.length > 0
  const crumbs = <Crumbs items={[{ label: 'Tasks', to: '/beta/tasks' }, { label: <span className="tk-crumb-title">{task.title}</span> }]} />
  return (
    <Panel title={crumbs} className="tk-page" bodyClassName="tk-body">
      <div className="tk-grid">
        <div className="tk-main">
          <Text as="h1" variant="title" tone="heading" className="tk-title">{task.title}</Text>
          {task.request && <Request text={task.request} />}
          <FromChannels task={task} />
          {started ? <>
            <Outputs task={task} />
            <Written task={task} />
            <Conversation task={task} />
            <FollowUp task={task} />
          </> : <>
            <Handoff task={task} />
            <Written task={task} />
          </>}
        </div>
        <aside className="tk-side" aria-label="Task details"><Properties task={task} /></aside>
      </div>
    </Panel>
  )
}

// A long request folds to a few lines, so the outputs and the run stay in view.
const LONG_REQUEST = 600

function Request({ text }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const long = text.length > LONG_REQUEST || text.split('\n').length > 8
  return <>
    <Text as="p" id={id} variant="reading" className={'tk-request' + (long && !open ? ' is-folded' : '')}>{text}</Text>
    {long && (
      <Button size="sm" kind="ghost" className="tk-request-more" aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Show less' : 'Show more'}
      </Button>
    )}
  </>
}

function Handoff({ task }) {
  const mine = task.owner === 'me'
  const done = task.status === 'done'
  const title = mine ? (done ? 'You finished this task' : 'You’re handling this task') : 'Legan hasn’t started yet'
  return (
    <section className="tk-handoff" aria-label="Hand to Legan">
      <Text as="h2" weight="medium" tone="heading">{title}</Text>
      <Text as="p" size="sm" tone="muted">
        {mine ? 'Want help? ' : ''}Legan works on it with {AGENT_NAME[task.agent]}. You watch each step, read the files it saves here, then ask for changes.
      </Text>
      <Button kind="primary" onClick={() => runner.start(task.id)}>{mine ? 'Hand to Legan' : 'Start now'}</Button>
    </section>
  )
}

const CHANNEL = { email: { label: 'email', icon: 'mail' }, telegram: { label: 'Telegram', icon: 'send' } }

// The email and Telegram messages that started or continued this task.
function FromChannels({ task }) {
  const messages = useStore(s => s.channelMessages)
  const mine = useMemo(() => messages.filter(m => m.task === task.id), [messages, task.id])
  const when = useWhen()
  const heading = useId()
  if (!mine.length) return null
  const channels = [...new Set(mine.map(m => m.channel))].map(c => CHANNEL[c].label)
  return (
    <section className="tk-linked" aria-labelledby={heading}>
      <header className="tk-section-head">
        <Text as="h2" id={heading} weight="medium" tone="heading">From {channels.join(' and ')}</Text>
        <Text variant="caption" tone="muted">{mine.length}</Text>
      </header>
      <div className="tk-linked-rows">
        {mine.map(m => (
          <Row key={m.id} className="tk-linked-row" title={m.subject || m.text.split('\n')[0]} href={'#/beta/channels/message/' + m.id}
            leading={<Icon name={CHANNEL[m.channel].icon} />}
            trailing={<Text variant="caption" tone="muted" className="tk-linked-meta">{m.fromName || m.from}, {when(m.receivedAt)}</Text>} />
        ))}
      </div>
    </section>
  )
}

// The documents and decks written for this task, and shortcuts to start one in its project.
function Written({ task }) {
  const docs = useStore(s => s.betaDocs)
  const decks = useStore(s => s.decks)
  const heading = useId()
  const items = useMemo(() => [
    ...docs.filter(d => d.task === task.id).map(d => ({ id: d.id, title: d.title, to: '/beta/doc/' + d.id, icon: 'docRow', kind: 'Document' })),
    ...decks.filter(d => d.task === task.id).map(d => ({ id: d.id, title: d.title, to: '/beta/deck/' + d.id, icon: 'file', kind: 'Deck' })),
  ], [docs, decks, task.id])
  const prefill = '?' + new URLSearchParams({ ...(task.project && { project: task.project }), task: task.id })
  return (
    <section className="tk-linked" aria-labelledby={heading}>
      <header className="tk-section-head">
        <Text as="h2" id={heading} weight="medium" tone="heading">Documents and decks</Text>
        {items.length > 0 && <Text variant="caption" tone="muted">{items.length}</Text>}
        <span className="spacer" />
        <Button size="sm" kind="ghost" icon="plus" href={'#/beta/doc/new' + prefill}>New document</Button>
        <Button size="sm" kind="ghost" icon="plus" href={'#/beta/deck/new' + prefill}>New deck</Button>
      </header>
      {items.length === 0 ? <p className="tk-none">Documents and decks written for this task show up here.</p> : (
        <div className="tk-linked-rows">
          {items.map(d => (
            <Row key={d.id} className="tk-linked-row" title={d.title} href={'#' + d.to} leading={<Icon name={d.icon} />}
              trailing={<>
                <Text variant="caption" tone="muted" className="tk-linked-meta">{d.kind}</Text>
                {/* A button, so it sits above the row's stretched title link. */}
                <Button size="sm" onClick={() => navigate(d.to)} aria-label={'Open ' + d.title}>Open</Button>
              </>} />
          ))}
        </div>
      )}
    </section>
  )
}

function Outputs({ task }) {
  const run = latestRun(task)
  const folder = folderOf(task)
  const finished = run.steps.filter(s => s.state !== 'active').length
  const [files, setFiles] = useState(null)
  const [picked, setPicked] = useState(null)
  const heading = useId()
  // Read the folder again whenever a step finishes or the run ends, so new files show up while Legan works.
  useEffect(() => {
    let current = true
    transport.files(folder).then(list => current && setFiles(list), () => current && setFiles([]))
    return () => { current = false }
  }, [folder, run.id, run.state, finished])
  const file = files?.find(f => f.name === picked) ?? files?.[0]
  const took = seconds(runSeconds(run))
  const caption = isLive(run) ? null
    : run.costUsd != null ? `Last run took ${took} and cost ${cost(run.costUsd)}`
      : run.tokens ? `Last run took ${took} and used ${tokens(run.tokens)}`
        : `Last run ended after ${took}`
  return (
    <section className="tk-outputs" aria-labelledby={heading}>
      <header className="tk-section-head">
        <Text as="h2" id={heading} weight="medium" tone="heading">Outputs</Text>
        {files?.length > 0 && <Text variant="caption" tone="muted">{files.length}</Text>}
        <span className="spacer" />
        {caption && <Text variant="caption" tone="muted">{caption}</Text>}
      </header>
      {files === null ? <SkeletonRow /> : files.length === 0 ? (
        <p className="tk-none">{isLive(run) ? 'Files Legan saves show up here while it works.'
          : run.state === 'done' ? 'Legan didn’t save a file this time. To get one, ask below, for example “Save it as memo.md”.'
            : 'No files in this task’s folder yet.'}</p>
      ) : <>
        <ul className="tk-files" aria-label="Files">
          {files.map(f => (
            <li key={f.name}>
              <button type="button" className="tk-file" aria-pressed={f.name === file.name} onClick={() => setPicked(f.name)}>
                <Icon name="file" />
                <span className="tk-file-name">{f.name}</span>
                <span className="tk-file-meta">{fileSize(f.size)}</span>
              </button>
            </li>
          ))}
        </ul>
        <FilePreview folder={folder} file={file} />
      </>}
    </section>
  )
}

function FilePreview({ folder, file }) {
  const [view, setView] = useState({ name: null })
  const readable = TEXT_FILE.test(file.name)
  useEffect(() => {
    if (!readable) return
    let current = true
    transport.readFile(folder, file.name).then(
      text => current && setView({ name: file.name, text }),
      error => current && setView({ name: file.name, error: error.message }),
    )
    return () => { current = false }
  }, [folder, file.name, file.modified, readable])
  const ready = view.name === file.name
  return (
    <div className="tk-preview" role="region" aria-label={'Preview of ' + file.name} tabIndex={0}>
      {!readable ? <p className="tk-none">Preview shows text and Markdown files. Open {file.name} from the task folder.</p>
        : !ready ? <SkeletonRow />
          : view.error ? <p className="tk-none">{view.error}</p>
            : MARKDOWN.test(file.name) ? <Markdown text={view.text} /> : <pre className="tk-preview-text">{view.text}</pre>}
    </div>
  )
}

function Conversation({ task }) {
  const entries = thread(task)
  return (
    <section className="tk-thread" aria-label="Conversation">
      {entries.map((entry, i) => <RunEntry key={entry.run.id} task={task} {...entry} latest={i === entries.length - 1} />)}
    </section>
  )
}

// Ticks once a second while the run is live, so the elapsed time stays current.
function useNow(live) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!live) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [live])
  return now
}

function RunEntry({ task, run, ask, reply, latest }) {
  const live = isLive(run)
  const now = useNow(live)
  const [open, setOpen] = useState(null)
  const [stopping, setStopping] = useState(false)
  const shown = open ?? (live || (latest && run.state !== 'done'))
  const time = seconds(runSeconds(run, now))
  const heading = {
    queued: 'Waiting to start',
    running: `Working for ${time}`,
    done: `Worked for ${time}`,
    failed: `Failed after ${time}`,
    stopped: `Stopped after ${time}`,
  }[run.state]
  const stop = () => {
    setStopping(true)
    runner.stop(run.id).catch(() => setStopping(false))
  }
  const steps = run.steps.length
  return (
    <article className={'tk-run is-' + run.state} aria-label={heading}>
      {ask && <div className="tk-ask"><div className="tk-bubble">{ask.text}</div></div>}
      <div className="tk-run-head">
        {steps > 0 ? (
          <button type="button" className="tk-run-toggle" aria-expanded={shown} onClick={() => setOpen(!shown)}>
            <span className={live ? 'tk-shimmer' : ''}>{heading}</span>
            <span className="tk-run-count">{steps === 1 ? '1 step' : `${steps} steps`}</span>
            <Icon name="caretRight" className={'tk-caret' + (shown ? ' open' : '')} />
          </button>
        ) : <span className={'tk-run-label' + (live ? ' tk-shimmer' : '')}>{heading}</span>}
        <span className="spacer" />
        <Text variant="caption" tone="muted" className="tk-run-agent">{AGENT_NAME[run.agent]}{run.model && `, ${run.model}`}</Text>
        {live && <Button size="sm" onClick={stop} loading={stopping}>Stop</Button>}
      </div>
      {shown && steps > 0 && (
        <div className="tk-steps">
          {run.steps.map(s => <RunStep key={s.id} title={s.label} detail={s.detail} status={STEP_STATUS[s.state]} />)}
        </div>
      )}
      {reply && <div className={'tk-reply' + (live ? ' is-live' : '')}><Markdown text={reply.text} breaks /></div>}
      {run.state === 'failed' && (run.reason === 'sandbox'
        ? <Callout tone="error" title={run.error}>
          Codex’s Linux sandbox uses bubblewrap, and AppArmor on this computer stops it from starting. <a href="#/beta/setup/computer">Setup shows how to allow it</a>, then run again.
        </Callout>
        : <Callout tone="error" title="This run failed">{run.error}</Callout>)}
      {latest && !live && (
        <div className="tk-run-foot">
          {run.reason === 'sandbox' && run.agent !== 'claude' && (
            <Button size="sm" kind="primary" onClick={() => runner.start(task.id, { agent: 'claude' })}>Run with Claude Code instead</Button>
          )}
          <Button size="sm" onClick={() => runner.start(task.id)}>Run again</Button>
        </div>
      )}
    </article>
  )
}

function FollowUp({ task }) {
  const [text, setText] = useState('')
  const busy = isLive(latestRun(task))
  const send = () => {
    const message = text.trim()
    if (!message || busy) return
    setText('')
    runner.start(task.id, { ask: message })
  }
  // Enter sends and Shift+Enter starts a new line. The Composer also sends with Cmd+Enter.
  const onKeyDownCapture = e => {
    if (e.key !== 'Enter' || e.shiftKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing || e.target.tagName !== 'TEXTAREA') return
    e.preventDefault()
    e.stopPropagation()
    send()
  }
  return (
    <div className="tk-composer" onKeyDownCapture={onKeyDownCapture}>
      <Composer variant="comment" value={text} onChange={setText} onSubmit={send} disabled={busy}
        placeholder="Ask Legan for a change…" submitLabel="Send" />
      {busy && <Text as="p" variant="caption" tone="muted" className="tk-composer-note">You can send a message when this run ends.</Text>}
    </div>
  )
}

// The person sets the status, for example Done on a task they handled themselves. Legan sets it while it runs.
function StatusRow({ task }) {
  const row = useRef(null)
  const [open, setOpen] = useState(false)
  const pick = status => update(s => ({ tasks: s.tasks.map(t => t.id === task.id ? { ...t, status } : t) }))
  const items = Object.entries(STATUS_LABEL).map(([id, label]) => ({
    id, label, iconNode: <StatusIcon status={STATUS_ICON[id]} />, radio: true, checked: id === task.status, onSelect: () => pick(id),
  }))
  return <>
    <PropertyRow ref={row} icon={<StatusIcon status={STATUS_ICON[task.status]} />} label="Status" aria-haspopup="menu" aria-expanded={open}
      disabled={isLive(latestRun(task))} onClick={() => setOpen(!open)}>{STATUS_LABEL[task.status]}</PropertyRow>
    {open && <Menu anchor={row.current} onClose={() => setOpen(false)} items={items} label="Status" width={200} />}
  </>
}

// The agent for the next run. It can change between runs, not during one.
function AgentRow({ task }) {
  const info = useEngine()
  const row = useRef(null)
  const [open, setOpen] = useState(false)
  const pick = agent => update(s => ({ tasks: s.tasks.map(t => t.id === task.id ? { ...t, agent } : t) }))
  const items = agentOptions(info).map(o => ({
    id: o.value, label: o.label, icon: o.icon, disabled: o.disabled, radio: true, checked: o.value === task.agent,
    trail: o.description && <span className="tk-menu-note">{o.description}</span>, onSelect: () => pick(o.value),
  }))
  return <>
    <PropertyRow ref={row} icon="agent" label="Runs with" aria-haspopup="menu" aria-expanded={open}
      disabled={isLive(latestRun(task))} onClick={() => setOpen(!open)}>{AGENT_NAME[task.agent]}</PropertyRow>
    {open && <Menu anchor={row.current} onClose={() => setOpen(false)} items={items} label="Runs with" width={280} />}
  </>
}

function Properties({ task }) {
  const project = useProject(task.project)
  const info = useEngine()
  const when = useWhen()
  return (
    <PropertyList>
      <PropertySection title="Properties">
        <StatusRow task={task} />
        <PropertyRow icon={<OwnerMark owner={task.owner} />} label="Owner">{ownerLabel(task.owner)}</PropertyRow>
        {project
          ? <PropertyRow icon="project" label="Project" onClick={() => navigate('/beta/project/' + project.id)}>{project.name}</PropertyRow>
          : <PropertyRow icon="project" label="Project" placeholder="No project" />}
        <PropertyRow icon="clock" label="Created">{when(task.createdAt)}</PropertyRow>
      </PropertySection>
      <PropertySection title="Legan">
        <AgentRow task={task} />
        <PropertyRow icon="connection" label="Engine" title={engineLabel(info)}>{info.kind === 'local' ? 'This computer' : engineLabel(info)}</PropertyRow>
      </PropertySection>
    </PropertyList>
  )
}
