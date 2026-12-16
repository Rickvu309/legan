// Settings, AI & agents, This computer: the Legan worker on this computer, and Claude Code and Codex with their status,
// whether Legan may use each and the model it runs.
import { useState } from 'react'
import { useStore } from '../../lib/store.js'
import {
  SettingsSection, SettingsCard, SettingsRow, Button, Icon, Select, Toggle, CodeBlock, Callout, Banner, Spinner, Badge, toast,
} from '../../design-system'
import { Page, Val, MetaGap } from './kit.jsx'
import {
  AGENTS, AGENT_IDS, AGENT_STATE, agentOf, agentIssue, modelOf, isEnabled, setEnabled, switchTo, setDefaultAgent, setModel,
  checkAgent, computerOf,
} from './computer.js'
import { recheckLocal, useEngineKind, useLocalComputer } from './computerLive.js'
import './computer.css'

const CRUMBS = { to: '/settings/agents', icon: 'sAgents', label: 'AI & agents', current: 'This computer' }
const wait = ms => new Promise(ok => setTimeout(ok, ms))

function Header({ c, kind }) {
  const status = kind === 'preview' ? 'Sample computer for this preview' : 'Online'
  return (
    <div className="s-brand pc-head">
      <span className="s-icon-box"><Icon name="sComputer" size={18} /></span>
      <div style={{ marginTop: 1.5 }}>
        <h1>{c.name}</h1>
        <p><span className={'s-live' + (kind === 'preview' ? ' off' : '')} />{status}<span className="s-meta-gap" />{c.os}<span className="s-meta-gap" />Legan worker {c.worker}</p>
      </div>
    </div>
  )
}

// No worker answered: the page says so and how to start one. Nothing here pretends to pair a computer.
function NoWorker() {
  return (
    <SettingsSection className="s-section" title="Start Legan on this computer">
      <SettingsCard flush>
        <ol className="pc-fix pc-steps">
          <li><span className="pc-num">1</span><div className="main">
            <div className="a">Install Claude Code or Codex</div>
            <div className="b">Sign in to it once in Terminal. Legan uses your own plan.</div>
            <CodeBlock code={AGENTS.claude.install} filename="Terminal" />
          </div></li>
          <li><span className="pc-num">2</span><div className="main">
            <div className="a">Start Legan from its app folder</div>
            <div className="b">The Legan worker runs inside the app’s dev server and starts with it.</div>
            <CodeBlock code="npm run dev" filename="Terminal" />
          </div></li>
          <li><span className="pc-num">3</span><div className="main">
            <div className="a">Open Legan from that address</div>
            <div className="b">This page finds Claude Code and Codex by itself.</div>
          </div></li>
        </ol>
      </SettingsCard>
    </SettingsSection>
  )
}

// The worker looks for the agent again. In the preview the sample computer always finds it fixed.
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
  return <Button kind="primary" loading={busy} onClick={check} aria-label={`Check ${label} again`}>{busy ? 'Checking' : 'Check again'}</Button>
}

function AgentIssue({ c, id }) {
  const issue = agentIssue(c, id)
  const other = AGENT_IDS.find(o => o !== id && agentOf(c, o).state === 'ready')
  const label = AGENTS[id].label
  return (
    <div className="pc-issue" role="group" aria-label={issue.title}>
      <Callout tone={c.agent === id && isEnabled(c, id) ? 'error' : 'pending'} icon="alertCircle" title={issue.title}>{issue.text}</Callout>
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
        <span className="pc-foot-note">{other ? `${AGENTS[other].label} still works. ` : ''}Sessions set to {label} can’t start until this is fixed.</span>
        <span className="pc-issue-actions">
          {other && (c.agent === id || isEnabled(c, id)) && (
            <Button onClick={() => { switchTo(id, other); toast(`Legan uses ${AGENTS[other].label}. ${label} is off until it works.`) }}>
              Use {AGENTS[other].label} instead
            </Button>
          )}
          <CheckAgain id={id} />
        </span>
      </div>
    </div>
  )
}

const statusLine = (c, id) => {
  const a = AGENTS[id]
  const st = agentOf(c, id)
  if (st.state === 'unknown') return 'Checked when Legan runs on this computer'
  if (st.state === 'missing') return 'Not found on this computer'
  return `Version ${st.version}` + (st.state === 'outdated' ? `, needs ${a.min} or newer` : '')
}

function AgentSection({ c, id }) {
  const a = AGENTS[id]
  const st = agentOf(c, id)
  const state = AGENT_STATE[st.state]
  const on = isEnabled(c, id)
  const model = modelOf(c, id)
  const options = a.models.includes(model) ? a.models : [model, ...a.models]
  return (
    <SettingsSection className="s-section" title={a.label}
      description={<><span className={'pc-agent-state ' + st.state}><Badge dot tone={state.tone} />{state.label}</span><MetaGap />{statusLine(c, id)}</>}>
      <SettingsCard flush>
        <SettingsRow label="Enabled" description={`Legan may run sessions with ${a.label}.`}>
          <Toggle size="lg" checked={on} label={`${a.label} enabled`}
            onChange={v => { setEnabled(id, v); toast(v ? `Legan can use ${a.label}` : `${a.label} is off`) }} />
        </SettingsRow>
        <SettingsRow disabled={!on} label="Model" description={model.description}>
          <Select variant="field" value={model.value} ariaLabel={`${a.label} model`} width={260} align="end" style={{ width: 170 }}
            options={options}
            onChange={(v, o) => {
              // Picking the worker's default clears the choice, so the run names no model and the worker's default applies.
              setModel(id, a.models.some(m => m.value === v) ? v : undefined)
              toast(`${a.label} sessions use ${o.label}`)
            }} />
        </SettingsRow>
        {c.status === 'online' && st.state !== 'ready' && st.state !== 'unknown' && <AgentIssue c={c} id={id} />}
      </SettingsCard>
    </SettingsSection>
  )
}

function Agents({ c }) {
  const enabled = AGENT_IDS.filter(id => isEnabled(c, id))
  return (
    <>
      <SettingsSection className="s-section" title="Agents">
        <SettingsCard flush>
          <SettingsRow label="Default agent" description="Sessions you start with Legan use this agent.">
            <Select variant="field" value={c.agent} ariaLabel="Default agent" width={200} style={{ width: 170 }}
              options={AGENT_IDS.map(value => ({ value, label: AGENTS[value].label, disabled: !enabled.includes(value) }))}
              onChange={v => { setDefaultAgent(v); toast(`Legan uses ${AGENTS[v].label}`) }} />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      {AGENT_IDS.map(id => <AgentSection key={id} c={c} id={id} />)}
    </>
  )
}

// What the worker allows. These are fixed in the worker, so they show as facts, not switches.
function Permissions() {
  return (
    <SettingsSection className="s-section" title="What Legan may do">
      <SettingsCard flush>
        <SettingsRow label="Read and write files" description="Only inside the issue’s folder in ~/.legan/tasks"><Val strong>Allowed</Val></SettingsRow>
        <SettingsRow label="Search the web" description="For research, sources and citations"><Val strong>Allowed</Val></SettingsRow>
        <SettingsRow label="Run shell commands" description="Not allowed in the beta"><Val strong>Blocked</Val></SettingsRow>
        <SettingsRow label="Open files outside the issue’s folder" description="Legan never reads the rest of your computer"><Val strong>Blocked</Val></SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

function LocalConnection() {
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
        <SettingsRow label="Legan worker on this computer" description="Found when you opened Legan. Stop the dev server to disconnect.">
          <Button loading={busy} onClick={check}>Check again</Button>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

function Checking() {
  return (
    <SettingsSection className="s-section" title="This computer">
      <SettingsCard flush>
        <div className="pc-wait" role="status"><Spinner size="sm" label="Looking" />
          <div className="main"><div className="t">Looking for Legan on this computer</div></div></div>
      </SettingsCard>
    </SettingsSection>
  )
}

export function Computer() {
  const c = useStore(s => s.computer)
  useLocalComputer()
  const kind = useEngineKind()
  const local = kind === 'local' && c.local
  const known = local || (kind === 'preview' && c.status === 'online')
  return (
    <Page crumbs={CRUMBS} title={known ? undefined : 'This computer'}
      sub={known ? undefined : 'Legan runs agent sessions with Claude Code or Codex on your own computer.'}>
      {known && <Header c={c} kind={kind} />}
      {kind === 'preview' && (
        <Banner className="pc-preview" icon="details">
          Preview. No Legan worker answered on this computer, so agent sessions play a recorded sample.
        </Banner>
      )}
      {(kind === 'checking' || (kind === 'local' && !c.local)) && <Checking />}
      {kind === 'preview' && !known && <NoWorker />}
      {(known || kind === 'preview') && <Agents c={c} />}
      <Permissions />
      {local && <LocalConnection />}
    </Page>
  )
}
