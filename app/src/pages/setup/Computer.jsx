import { useEffect, useState } from 'react'
import { useStore } from '../../lib/store.js'
import {
  SettingsSection, SettingsCard, SettingsRow, Button, Icon, Select, Toggle, CodeBlock, Callout, Banner, Spinner, toast,
} from '../../design-system'
import { Page, Val, TextField, confirmDialog } from '../settings/kit.jsx'
import {
  AGENTS, ERRORS, demo, startPairing, cancelPairing, completePairing, disconnectComputer, switchAgent, setComputer,
  demoState, demoStateOf, seenLabel, computerOf,
} from './model.js'

export const RUN_STATUS = {
  pending: { label: 'Pending', icon: 'statusTodo' },
  running: { label: 'Running', icon: 'statusInProgress' },
  done: { label: 'Done', icon: 'statusDone' },
  error: { label: 'Error', icon: 'alertCircle' },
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
  const live = c.status === 'online'
  const text = {
    online: <>Online<span className="s-meta-gap" />{c.os}<span className="s-meta-gap" />Legan worker {c.worker}</>,
    offline: <>Offline<span className="s-meta-gap" />Last seen {seenLabel(c.lastSeenAt)}</>,
    error: <>Worker online<span className="s-meta-gap" />Can’t run tasks</>,
    pairing: <>Pairing again</>,
  }[c.status]
  return (
    <div className="s-brand bs-head">
      <span className="s-icon-box"><Icon name="bsComputer" size={18} /></span>
      <div style={{ marginTop: 1.5 }}>
        <h1>{c.name}</h1>
        <p><span className={'s-live' + (live ? '' : ' off') + (c.status === 'error' ? ' bs-err' : '')} />{text}</p>
      </div>
    </div>
  )
}

function CheckAgain() {
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!busy) return
    const t = setTimeout(() => {
      demoState('online')
      const c = computerOf()
      toast(`${AGENTS[c.agent].label} ${c.agentVersion} found`)
    }, 1200)
    return () => clearTimeout(t)
  }, [busy])
  return <Button kind="primary" loading={busy} onClick={() => setBusy(true)}>{busy ? 'Checking' : 'Check again'}</Button>
}

function Problem({ c }) {
  if (c.status === 'offline') {
    return (
      <div className="bs-problem">
        <Banner tone="pending" icon="clock">Tasks wait in Pending until {c.name} is back online.</Banner>
        <p className="bs-pair-lead">To reconnect, open Terminal on {c.name} and run:</p>
        <CodeBlock code="npx legan-worker start" filename="Terminal" />
      </div>
    )
  }
  if (c.status === 'error') {
    const e = ERRORS[c.error](c.agent)
    return (
      <div className="bs-problem">
        <Callout tone="error" icon="alertCircle" title={e.title}>{e.text}</Callout>
        <CodeBlock code={e.command} filename="Terminal" />
        <div className="bs-row-end"><CheckAgain /></div>
      </div>
    )
  }
  return null
}

function AgentSection({ c }) {
  const a = AGENTS[c.agent]
  const model = a.models.find(m => m.value === c.model) || a.models[0]
  const found = c.agentVersion
    ? `${a.label} ${c.agentVersion}${c.error === 'version_old' ? ', needs ' + a.min + ' or newer' : ''}`
    : c.name ? 'Not found on this computer' : 'Detected when the computer connects'
  return (
    <SettingsSection className="s-section" title="Agent">
      <SettingsCard flush>
        <SettingsRow label="Agent CLI" description={found}>
          <Select variant="field" value={c.agent} ariaLabel="Agent CLI" width={200} style={{ width: 150 }}
            options={Object.entries(AGENTS).map(([value, x]) => ({ value, label: x.label }))}
            onChange={v => { switchAgent(v); toast(`Tasks will run with ${AGENTS[v].label}`) }} />
        </SettingsRow>
        <SettingsRow label="Model" description={model.description}>
          <Select variant="field" value={model.value} ariaLabel="Model" width={260} align="end" style={{ width: 150 }}
            options={a.models}
            onChange={(v, o) => { setComputer({ model: v }); toast(`New tasks use ${o.label}`) }} />
        </SettingsRow>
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

function Runs({ c }) {
  return (
    <SettingsSection className="s-section" title="Recent runs">
      <SettingsCard flush>
        {c.runs.length === 0 && <div className="bs-none">No runs yet. Tasks you hand over appear here.</div>}
        {c.runs.map(r => (
          <a key={r.id} className="bs-run" href="#/beta/tasks">
            <span className="bs-run-ico" title={RUN_STATUS[r.status].label}><Icon name={RUN_STATUS[r.status].icon} /></span>
            <div className="main">
              <div className="a">{r.task}</div>
              <div className="b">{r.status === 'error' ? r.error : r.project}</div>
            </div>
            <span className="bs-run-meta">
              <span className={'bs-run-status ' + r.status}>{RUN_STATUS[r.status].label}</span>
              <span>{r.duration ? `${r.started}, ${r.duration}` : r.started}</span>
            </span>
          </a>
        ))}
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
  { value: 'cli_missing', label: 'CLI not found' },
  { value: 'version_old', label: 'Version too old' },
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

export function Computer() {
  const c = useStore(s => s.betaSetup.computer)
  usePairingArrival(c)
  const connected = !!c.name && c.status !== 'not_connected'
  return (
    <Page title={connected ? undefined : 'Computer'} sub={connected ? undefined : 'Legan runs your tasks with Claude Code or Codex on your own computer.'}>
      {connected && <Header c={c} />}
      {c.status === 'not_connected' && <NotConnected />}
      {c.status === 'pairing' && (
        <SettingsSection className="s-section" title={connected ? 'Pair again' : 'Pair this computer'}>
          <SettingsCard flush><PairingCard c={c} /></SettingsCard>
        </SettingsSection>
      )}
      {connected && c.status !== 'pairing' && <Problem c={c} />}
      <AgentSection c={c} />
      <Permissions c={c} />
      {connected && <Runs c={c} />}
      {connected && c.status !== 'pairing' && <Connection c={c} />}
      <DemoControls c={c} />
    </Page>
  )
}
