import { useEffect, useMemo, useState } from 'react'
import { useStore } from '../../lib/store.js'
import {
  SettingsSection, SettingsCard, SettingsRow, Button, Icon, Select, Toggle, CodeBlock, Callout, Banner, Spinner, Badge, toast,
} from '../../design-system'
import { Page, Val, TextField, confirmDialog } from '../settings/kit.jsx'
import {
  AGENTS, AGENT_IDS, AGENT_STATE, agentOf, agentIssue, modelOf, computerStatus, demo, startPairing, cancelPairing,
  completePairing, disconnectComputer, setDefaultAgent, setModel, checkAgent, setComputer, demoState, demoStateOf, seenLabel,
  computerOf,
} from './model.js'
import { recheckLocal, useEngineKind } from './live.js'

// A task run's state, as the computer reports it.
export const RUN_STATUS = {
  queued: { label: 'Pending', icon: 'statusTodo' },
  running: { label: 'Running', icon: 'statusInProgress' },
  done: { label: 'Done', icon: 'statusDone' },
  failed: { label: 'Error', icon: 'alertCircle' },
  stopped: { label: 'Stopped', icon: 'close' },
}

export function arrive() {
  completePairing()
  const c = computerOf()
  if (c.status === 'online') toast(`${c.name} connected`)
}

// While a page shows the pairing code, the demo worker connects after a few seconds.
export function usePairingArrival(c) {
  useEffect(() => {
    if (c.status !== 'pairing' || !demo.autoArrive) return
    const t = setTimeout(arrive, demo.arrivalMs)
    return () => clearTimeout(t)
  }, [c.status, c.pairingCode])
}

export const connectCommand = code => `npx legan-worker connect ${code}`

export function PairingCard({ c, onCancel = cancelPairing }) {
  return (
    <div className="bs-pair">
      <p className="bs-pair-lead">Open Terminal on the computer that should run your tasks, then run this command.</p>
      <CodeBlock code={connectCommand(c.pairingCode)} filename="Terminal" />
      <div className="bs-wait" role="status" aria-live="polite">
        <Spinner size="sm" label="Waiting" />
        <div className="main">
          <div className="t">Waiting for your computer…</div>
          <div className="s">Code {c.pairingCode} works once and expires in 10 minutes.</div>
        </div>
        {onCancel && <Button kind="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  )
}

function NotConnected() {
  return (
    <SettingsSection className="s-section" title="Connect a computer">
      <SettingsCard flush>
        <div className="s-steps bs-steps">
          {[
            ['Install Claude Code or Codex', 'Sign in to it once in Terminal. Legan uses your own plan.'],
            ['Run the Legan worker', 'Legan gives you a one-line command with a pairing code.'],
            ['Keep the computer awake', 'Tasks run while the worker is online. They wait when it’s offline.'],
          ].map(([a, b], i, all) => (
            <div key={a} className={'s-step' + (i === all.length - 1 ? ' last' : '')}>
              <span className="bs-num">{i + 1}</span>
              <div><div className="a">{a}</div><div className="b">{b}</div></div>
            </div>
          ))}
        </div>
        <div className="bs-card-foot">
          <span className="bs-foot-note">Needs macOS, Windows or Linux with Node.js 20 or newer.</span>
          <Button kind="primary" onClick={startPairing}>Connect computer</Button>
        </div>
      </SettingsCard>
    </SettingsSection>
  )
}

function Header({ c }) {
  const status = computerStatus(c)
  const text = {
    online: <>Online<span className="s-meta-gap" />{c.os}<span className="s-meta-gap" />Legan worker {c.worker}</>,
    offline: <>Offline<span className="s-meta-gap" />Last seen {seenLabel(c.lastSeenAt)}</>,
    error: <>Worker online<span className="s-meta-gap" />Can’t run {AGENTS[c.agent].label} tasks</>,
    pairing: <>Pairing again</>,
  }[status]
  return (
    <div className="s-brand bs-head">
      <span className="s-icon-box"><Icon name="bsComputer" size={18} /></span>
      <div style={{ marginTop: 1.5 }}>
        <h1>{c.name}</h1>
        <p><span className={'s-live' + (status === 'online' ? '' : ' off') + (status === 'error' ? ' bs-err' : '')} />{text}</p>
      </div>
    </div>
  )
}

function Offline({ c }) {
  return (
    <div className="bs-problem">
      <Banner tone="pending" icon="clock">Tasks wait in Pending until {c.name} is back online.</Banner>
      <p className="bs-pair-lead">To reconnect, open Terminal on {c.name} and run:</p>
      <CodeBlock code="npx legan-worker start" filename="Terminal" />
    </div>
  )
}

const wait = ms => new Promise(ok => setTimeout(ok, ms))

// The worker on this computer looks again. The demo computer always finds the agent fixed.
function CheckAgain({ id }) {
  const [busy, setBusy] = useState(false)
  const label = AGENTS[id].label
  const check = async () => {
    setBusy(true)
    const was = agentOf(computerOf(), id).state
    if (computerOf().local) await recheckLocal()
    else await wait(1200).then(() => checkAgent(id))
    setBusy(false)
    const now = agentOf(computerOf(), id)
    toast(now.state !== 'ready' ? `${label}: ${AGENT_STATE[now.state].label}` : was === 'sandbox' ? `${label} can write files now` : `${label} ${now.version} found`)
  }
  return (
    <Button kind="primary" loading={busy} onClick={check} aria-label={`Check ${label} again`}>
      {busy ? 'Checking' : 'Check again'}
    </Button>
  )
}

function AgentIssue({ c, id }) {
  const issue = agentIssue(c, id)
  const others = AGENT_IDS.filter(o => o !== id && agentOf(c, o).state === 'ready')
  const other = others[0] && AGENTS[others[0]].label
  const label = AGENTS[id].label
  const blocking = c.agent === id
  return (
    <div className="bs-issue" role="group" aria-label={issue.title}>
      <Callout tone={blocking ? 'error' : 'pending'} icon="alertCircle" title={issue.title}>{issue.text}</Callout>
      <ol className="bs-fix">
        {issue.steps.map((s, i) => (
          <li key={s.title}>
            <span className="bs-num">{i + 1}</span>
            <div className="main">
              <div className="a">{s.title}</div>
              <div className="b">{s.text}</div>
              {s.command && <CodeBlock code={s.command} filename="Terminal" />}
            </div>
          </li>
        ))}
      </ol>
      <div className="bs-issue-foot">
        <span className="bs-foot-note">
          {other ? `${other} still works. ` : ''}Tasks set to {label} wait until this is fixed.
        </span>
        <span className="bs-issue-actions">
          {blocking && other && (
            <Button onClick={() => { setDefaultAgent(others[0]); toast(`New tasks use ${other}`) }}>Use {other} for new tasks</Button>
          )}
          <CheckAgain id={id} />
        </span>
      </div>
    </div>
  )
}

function AgentRow({ c, id, connected }) {
  const a = AGENTS[id]
  const st = agentOf(c, id)
  const state = AGENT_STATE[st.state]
  const model = modelOf(c, id)
  const options = a.models.includes(model) ? a.models : [model, ...a.models]
  const description = !connected ? 'Detected when the computer connects'
    : st.state === 'missing' ? 'Not found on this computer'
    : `Version ${st.version}` + (st.state === 'outdated' ? `, needs ${a.min} or newer` : '')
  const label = (
    <span className="bs-agent-name">
      {a.label}
      {connected && <span className={'bs-agent-state ' + st.state}><Badge dot tone={state.tone} />{state.label}</span>}
    </span>
  )
  return (
    <>
      <SettingsRow label={label} description={description}>
        <Select variant="field" value={model.value} ariaLabel={`${a.label} model`} width={260} align="end" style={{ width: 170 }}
          options={options}
          onChange={(v, o) => {
            // Picking the worker's default clears the choice, so the run names no model and the worker's default applies.
            setModel(id, a.models.some(m => m.value === v) ? v : undefined)
            toast(`${a.label} tasks use ${o.label}`)
          }} />
      </SettingsRow>
      {connected && c.status === 'online' && st.state !== 'ready' && <AgentIssue c={c} id={id} />}
    </>
  )
}

function AgentSection({ c }) {
  const connected = !!c.name && c.status !== 'not_connected' && c.status !== 'pairing'
  return (
    <SettingsSection className="s-section" title="Agents">
      <SettingsCard flush>
        <SettingsRow label="Default agent" description="New tasks use this. You can pick the other agent on any task.">
          <Select variant="field" value={c.agent} ariaLabel="Default agent" width={200} style={{ width: 170 }}
            options={AGENT_IDS.map(value => ({ value, label: AGENTS[value].label }))}
            onChange={v => { setDefaultAgent(v); toast(`New tasks use ${AGENTS[v].label}`) }} />
        </SettingsRow>
        {AGENT_IDS.map(id => <AgentRow key={id} c={c} id={id} connected={connected} />)}
        <SettingsRow label="Working folder" description="Each task gets its own folder here.">
          <TextField value={c.folder} label="Working folder" placeholder="~/Legan" normalize={v => v.trim().replace(/\/+$/, '')}
            validate={v => !v ? 'Enter a folder.' : /^(~|\/|[A-Za-z]:\\)/.test(v) ? '' : 'Use a full path, like ~/Legan.'}
            onCommit={folder => { setComputer({ folder }); toast('Working folder saved') }} />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

function Permissions({ c }) {
  const set = changes => setComputer({ permissions: { ...c.permissions, ...changes } })
  return (
    <SettingsSection className="s-section" title="What Legan may do">
      <SettingsCard flush>
        <SettingsRow label="Read and write files" description={`Only inside task folders in ${c.folder}`}>
          <Toggle size="lg" checked={c.permissions.files} onChange={v => set({ files: v })} label="Read and write files" />
        </SettingsRow>
        <SettingsRow label="Search the web" description="For research, sources and citations">
          <Toggle size="lg" checked={c.permissions.web} onChange={v => set({ web: v })} label="Search the web" />
        </SettingsRow>
        <SettingsRow label="Run shell commands" description="Not allowed in the beta"><Val strong>Blocked</Val></SettingsRow>
        <SettingsRow label="Open files outside task folders" description="Legan never reads the rest of your computer"><Val strong>Blocked</Val></SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

const clockTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const dayName = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
function startedLabel(run) {
  const at = new Date(run.startedAt)
  if (run.state === 'queued') return 'Queued'
  if (run.state === 'running') return 'Started ' + clockTime.format(at)
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5)
  return (days === 0 ? 'Today' : days === 1 ? 'Yesterday' : dayName.format(at)) + ' ' + clockTime.format(at)
}
function durationLabel(run) {
  if (!run.endedAt && run.durationMs == null) return ''
  const total = Math.max(1, Math.round((run.durationMs ?? Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000))
  return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, '0')}s`
}

// The latest runs of every task, newest first. Each opens its task.
function Runs() {
  const tasks = useStore(s => s.tasks)
  const projects = useStore(s => s.betaProjects)
  const runs = useMemo(() => tasks.flatMap(task => task.runs.map(run => ({ task, run })))
    .sort((a, b) => b.run.startedAt.localeCompare(a.run.startedAt)).slice(0, 5), [tasks])
  return (
    <SettingsSection className="s-section" title="Recent runs">
      <SettingsCard flush>
        {runs.length === 0 && <div className="bs-none">No runs yet. Tasks you hand over appear here.</div>}
        {runs.map(({ task, run }) => {
          const status = RUN_STATUS[run.state]
          const duration = durationLabel(run)
          return (
            <a key={run.id} className="bs-run" href={'#/beta/task/' + task.id}>
              <span className="bs-run-ico" title={status.label}><Icon name={status.icon} /></span>
              <div className="main">
                <div className="a">{task.title}</div>
                <div className="b">{run.state === 'failed' ? run.error : projects.find(p => p.id === task.project)?.name ?? 'No project'}</div>
              </div>
              <span className="bs-run-meta">
                <span className={'bs-run-status ' + run.state}>{status.label}</span>
                <span>{duration ? `${startedLabel(run)}, ${duration}` : startedLabel(run)}</span>
              </span>
            </a>
          )
        })}
      </SettingsCard>
    </SettingsSection>
  )
}

export function confirmDisconnect(c) {
  confirmDialog({
    title: `Disconnect ${c.name}?`, danger: true, confirm: 'Disconnect',
    body: `Legan stops running tasks on this computer. Pending tasks wait until you connect a computer again. Files in ${c.folder} stay where they are.`,
    onConfirm: () => { disconnectComputer(); toast('Computer disconnected') },
  })
}

// The worker on this computer: Legan found it by itself, so there is nothing to pair or disconnect.
function LocalConnection({ c }) {
  const [busy, setBusy] = useState(false)
  const check = async () => {
    setBusy(true)
    await recheckLocal()
    setBusy(false)
    toast('Checked Claude Code and Codex again')
  }
  return (
    <SettingsSection className="s-section" title="Connection">
      <SettingsCard flush>
        <SettingsRow label="Legan worker on this computer" description={`Found when you opened Legan${c.connectedAt ? ', ' + c.connectedAt : ''}. Stop the worker to disconnect.`}>
          <Button loading={busy} onClick={check}>Check again</Button>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

function Connection({ c }) {
  return (
    <SettingsSection className="s-section" title="Connection">
      <SettingsCard flush>
        <SettingsRow label="Paired" description={`Since ${c.connectedAt}`}>
          <Button onClick={startPairing}>Pair again</Button>
        </SettingsRow>
        <SettingsRow label="Disconnect this computer" description="Running tasks stop. Files stay on your computer.">
          <Button onClick={() => confirmDisconnect(c)}>Disconnect</Button>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

const DEMO_STATES = [
  { value: 'not_connected', label: 'Not connected' },
  { value: 'pairing', label: 'Pairing' },
  { value: 'online', label: 'Online' },
  { value: 'offline', label: 'Offline' },
  { value: 'cli_missing', label: 'No agent found' },
  { value: 'version_old', label: 'Claude Code too old' },
  { value: 'codex_sandbox', label: 'Codex sandbox blocked' },
]

export function DemoControls({ c, states = true }) {
  return (
    <aside className="bs-demo" aria-label="Demo controls">
      <div className="bs-demo-head"><span>Demo controls</span><span>Not in the product</span></div>
      <div className="bs-demo-row">
        {states && <Select size="sm" value={demoStateOf(c)} options={DEMO_STATES} ariaLabel="Computer state" width={180}
          onChange={v => demoState(v)} />}
        {c.status === 'pairing' && <Button size="sm" kind="primary" onClick={arrive}>Simulate connection</Button>}
      </div>
    </aside>
  )
}

function Checking() {
  return (
    <SettingsSection className="s-section" title="Connect a computer">
      <SettingsCard flush>
        <div className="bs-pair"><div className="bs-wait" role="status"><Spinner size="sm" label="Looking" />
          <div className="main"><div className="t">Looking for Legan on this computer</div></div></div></div>
      </SettingsCard>
    </SettingsSection>
  )
}

export function Computer() {
  const c = useStore(s => s.betaSetup.computer)
  const kind = useEngineKind()
  usePairingArrival(c)
  const connected = !!c.name && c.status !== 'not_connected'
  // Until the app knows whether a worker runs here, offering a pairing code could pair a made-up computer.
  const checking = kind === 'checking' && c.status === 'not_connected'
  return (
    <Page title={connected ? undefined : 'Computer'} sub={connected ? undefined : 'Legan runs your tasks with Claude Code or Codex on your own computer.'}>
      {connected && <Header c={c} />}
      {checking && <Checking />}
      {c.status === 'not_connected' && !checking && <NotConnected />}
      {c.status === 'pairing' && (
        <SettingsSection className="s-section" title={connected ? 'Pair again' : 'Pair this computer'}>
          <SettingsCard flush><PairingCard c={c} /></SettingsCard>
        </SettingsSection>
      )}
      {c.status === 'offline' && <Offline c={c} />}
      <AgentSection c={c} />
      <Permissions c={c} />
      {connected && <Runs />}
      {connected && c.local && <LocalConnection c={c} />}
      {connected && !c.local && c.status !== 'pairing' && <Connection c={c} />}
      {!c.local && <DemoControls c={c} />}
    </Page>
  )
}
