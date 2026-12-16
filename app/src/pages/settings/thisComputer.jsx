import { useEffect, useState } from 'react'
import { useStore } from '../../lib/store.js'
import {
  SettingsSection, SettingsCard, SettingsRow, Button, Icon, Select, Toggle, CodeBlock, Callout, Banner, Spinner, Badge, toast,
} from '../../design-system'
import { Page, Val, TextField, confirmDialog } from './kit.jsx'
import {
  AGENTS, AGENT_IDS, AGENT_STATE, agentOf, agentIssue, modelOf, computerStatus, demo, startPairing, cancelPairing,
  completePairing, disconnectComputer, setDefaultAgent, setModel, checkAgent, setComputer, demoState, demoStateOf, seenLabel,
  computerOf,
} from './computer.js'
import { recheckLocal, useEngineKind, useLocalComputer } from './computerLive.js'
import './computer.css'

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
    <div className="pc-pair">
      <p className="pc-pair-lead">Open Terminal on the computer that should run your tasks, then run this command.</p>
      <CodeBlock code={connectCommand(c.pairingCode)} filename="Terminal" />
      <div className="pc-wait" role="status" aria-live="polite">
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
        <div className="s-steps pc-steps">
          {[
            ['Install Claude Code or Codex', 'Sign in to it once in Terminal. Legan uses your own plan.'],
            ['Run the Legan worker', 'Legan gives you a one-line command with a pairing code.'],
            ['Keep the computer awake', 'Tasks run while the worker is online. They wait when it’s offline.'],
          ].map(([a, b], i, all) => (
            <div key={a} className={'s-step' + (i === all.length - 1 ? ' last' : '')}>
              <span className="pc-num">{i + 1}</span>
              <div><div className="a">{a}</div><div className="b">{b}</div></div>
            </div>
          ))}
        </div>
        <div className="pc-card-foot">
          <span className="pc-foot-note">Needs macOS, Windows or Linux with Node.js 20 or newer.</span>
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
    <div className="s-brand pc-head">
      <span className="s-icon-box"><Icon name="sComputer" size={18} /></span>
      <div style={{ marginTop: 1.5 }}>
        <h1>{c.name}</h1>
        <p><span className={'s-live' + (status === 'online' ? '' : ' off') + (status === 'error' ? ' pc-err' : '')} />{text}</p>
      </div>
    </div>
  )
}

function Offline({ c }) {
  return (
    <div className="pc-problem">
      <Banner tone="pending" icon="clock">Tasks wait in Pending until {c.name} is back online.</Banner>
      <p className="pc-pair-lead">To reconnect, open Terminal on {c.name} and run:</p>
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
    <div className="pc-issue" role="group" aria-label={issue.title}>
      <Callout tone={blocking ? 'error' : 'pending'} icon="alertCircle" title={issue.title}>{issue.text}</Callout>
      <ol className="pc-fix">
        {issue.steps.map((s, i) => (
          <li key={s.title}>
            <span className="pc-num">{i + 1}</span>
            <div className="main">
              <div className="a">{s.title}</div>
              <div className="b">{s.text}</div>
              {s.command && <CodeBlock code={s.command} filename="Terminal" />}
            </div>
          </li>
        ))}
      </ol>
      <div className="pc-issue-foot">
        <span className="pc-foot-note">
          {other ? `${other} still works. ` : ''}Tasks set to {label} wait until this is fixed.
        </span>
        <span className="pc-issue-actions">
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
    <span className="pc-agent-name">
      {a.label}
      {connected && <span className={'pc-agent-state ' + st.state}><Badge dot tone={state.tone} />{state.label}</span>}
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
    <aside className="pc-demo" aria-label="Demo controls">
      <div className="pc-demo-head"><span>Demo controls</span><span>Not in the product</span></div>
      <div className="pc-demo-row">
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
        <div className="pc-pair"><div className="pc-wait" role="status"><Spinner size="sm" label="Looking" />
          <div className="main"><div className="t">Looking for Legan on this computer</div></div></div></div>
      </SettingsCard>
    </SettingsSection>
  )
}

export function Computer() {
  const c = useStore(s => s.computer)
  useLocalComputer()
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
      {connected && c.local && <LocalConnection c={c} />}
      {connected && !c.local && c.status !== 'pairing' && <Connection c={c} />}
      {!c.local && <DemoControls c={c} />}
    </Page>
  )
}
