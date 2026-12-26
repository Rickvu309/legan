import { use, useState } from 'react'
import type { ComponentProps } from 'react'
import type { AgentId, ThisComputer } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { factoryOn } from '../../lib/available.ts'
import {
  SettingsSection, SettingsCard, SettingsRow, Button, Icon, Select, Toggle, CodeBlock, Callout, Banner, Spinner, Badge, toast,
} from '../../design-system/index.ts'
import { Page, Val, MetaGap } from './kit.tsx'
import {
  AGENTS, AGENT_IDS, agentOf, modelOf, modelsOf, isEnabled, setEnabled, switchTo, setModel,
  checkAgent, computerOf, setComputer,
} from '../../lib/agent/computer.ts'
import { AGENT_STATE, agentIssue } from '../../lib/agent/fixes.ts'
import { recheckLocal, useEngineKind, useLocalComputer } from '../../lib/agent/computerLive.ts'
import { ComputersPlace } from './computerFacts.ts'
import './computer.css'

type EngineKind = ReturnType<typeof useEngineKind>

type Tone = ComponentProps<typeof Badge>['tone']

const NO_MODEL = undefined as unknown as string

const wait = (ms: number): Promise<unknown> => new Promise(ok => setTimeout(ok, ms))

function Device({ c, kind }: { c: ThisComputer; kind: EngineKind }) {
  const status = kind === 'preview' ? 'Sample computer for this preview' : 'Online'
  return (
    <SettingsCard className="pc-device">
      <SettingsRow icon={<Icon name="computer" size={16} />} label={c.name}
        description={<><span className={'s-live' + (kind === 'preview' ? ' off' : '')} />{status}<MetaGap />{c.os}<MetaGap />Legan worker {c.worker}</>} />
    </SettingsCard>
  )
}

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

function CheckAgain({ id }: { id: AgentId }) {
  const [busy, setBusy] = useState(false)
  const label = AGENTS[id].label
  const check = async () => {
    setBusy(true)
    const was = agentOf(computerOf(), id).state
    if (computerOf().local) await recheckLocal()
    else await wait(1200).then(() => checkAgent(id))
    setBusy(false)
    const now = agentOf(computerOf(), id)
    toast(now.state !== 'ready' ? `${label}: ${AGENT_STATE[now.state]!.label}` : was === 'sandbox' ? `${label} can write files now` : `${label} ${now.version} found`)
  }
  return <Button kind="primary" loading={busy} onClick={check} aria-label={busy ? `Checking ${label}` : `Check again for ${label}`}>{busy ? 'Checking' : 'Check again'}</Button>
}

function AgentIssue({ c, id }: { c: ThisComputer; id: AgentId }) {
  const issue = agentIssue(c, id)!
  const other = AGENT_IDS.find(o => o !== id && agentOf(c, o).state === 'ready')
  const label = AGENTS[id].label
  return (
    <div className="pc-issue" role="group" aria-label={issue.title}>
      <Callout size="sm" tone={c.agent === id && isEnabled(c, id) ? 'error' : 'pending'} icon="alertCircle" title={issue.title}>{issue.text}</Callout>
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

const statusLine = (c: ThisComputer, id: AgentId): string => {
  const a = AGENTS[id]
  const st = agentOf(c, id)
  if (st.state === 'unknown') return 'Checked when Legan runs on this computer'
  if (st.state === 'missing') return 'Not found on this computer'
  return `Version ${st.version}` + (st.state === 'outdated' ? `, needs ${agentIssue(c, id)!.needs} or newer` : '')
}
const fieldPick: Pick<ComponentProps<typeof Select>, 'variant' | 'align'> = { variant: 'field', align: 'end' }

function AgentCard({ c, id }: { c: ThisComputer; id: AgentId }) {
  const a = AGENTS[id]
  const st = agentOf(c, id)
  const state = AGENT_STATE[st.state]!
  const tone: Tone = state.tone as Tone
  const on = isEnabled(c, id)
  const model = modelOf(c, id)
  const choices: typeof model[] = modelsOf(c, id)
  const options = choices.some(m => m.value === model.value) ? choices : [model, ...choices]
  return (
    <SettingsCard flush aria-label={a.label} role="group">
      <SettingsRow label={a.label}
        description={<><span className={'pc-agent-state ' + st.state}><Badge dot tone={tone} />{state.label}</span><MetaGap />{statusLine(c, id)}</>}>
        <Toggle size="lg" checked={on} label={`${a.label} enabled`}
          onChange={v => { setEnabled(id, v); toast(v ? `Legan can use ${a.label}` : `${a.label} is off`) }} />
      </SettingsRow>
      <SettingsRow disabled={!on} label="Model" description={model.description}>
        <Select {...fieldPick} value={model.value} ariaLabel={`${a.label} model`} width={260}
          options={options}
          onChange={(v, o) => {
            setModel(id, choices.some(m => m.value === v) ? v : NO_MODEL)
            toast(`${a.label} chats use ${o.label}`)
          }} />
      </SettingsRow>
      {c.status === 'online' && st.state !== 'ready' && st.state !== 'unknown' && <AgentIssue c={c} id={id} />}
    </SettingsCard>
  )
}

function Agents({ c }: { c: ThisComputer }) {
  const enabled = AGENT_IDS.filter(id => isEnabled(c, id))
  return (
    <SettingsSection className="s-section" title="Agents" description="Legan uses one of these for each chat, on your own plan">
      <SettingsCard flush>
        <SettingsRow label="Default agent" description="Chats you start with Legan use this agent">
          <Select {...fieldPick} value={c.agent} ariaLabel="Default agent" width={200}
            options={AGENT_IDS.map(value => ({ value, label: AGENTS[value].label, disabled: !enabled.includes(value) }))}
            onChange={v => { const agent: AgentId = v as AgentId; setComputer({ agent }); toast(`Legan uses ${AGENTS[agent].label}`) }} />
        </SettingsRow>
      </SettingsCard>
      {AGENT_IDS.map(id => <AgentCard key={id} c={c} id={id} />)}
    </SettingsSection>
  )
}

export function Permissions({ builds }: { builds: boolean }) {
  const { may } = use(ComputersPlace)
  if (may) return (
    <SettingsSection className="s-section" title="What Legan may do">
      <SettingsCard flush>
        {may.map(({ label, description, allowed }) => <SettingsRow key={label} label={label} description={description}><Val strong>{allowed ? 'Allowed' : 'Blocked'}</Val></SettingsRow>)}
      </SettingsCard>
    </SettingsSection>
  )
  return (
    <SettingsSection className="s-section" title="What Legan may do">
      <SettingsCard flush>
        <SettingsRow label="Read and write files" description={builds ? 'Only inside the issue’s folder in ~/.legan/tasks, or a build’s own copy of a repository' : 'Only inside the issue’s folder in ~/.legan/tasks'}><Val strong>Allowed</Val></SettingsRow>
        <SettingsRow label="Search the web" description="For research, sources and citations, unless the issue came from a mail or holds anything forwarded, quoted or attached"><Val strong>Allowed</Val></SettingsRow>
        {builds && <SettingsRow label="Run commands for work orders" description="Only inside a copy of a repository you added, in a sandbox"><Val strong>Allowed</Val></SettingsRow>}
        <SettingsRow label="Run commands for documents and chats" description="Claude Code can’t. Codex can, inside the issue’s folder and with no network."><Val strong>Codex only</Val></SettingsRow>
        {builds && <SettingsRow label="Read files outside the repository during a build" description="Only the tools a build needs"><Val strong>Blocked</Val></SettingsRow>}
        {builds && <SettingsRow label="Use the internet during a build" description="Only your install command can. Checks you allowed to use it wait for your yes after the build."><Val strong>Blocked</Val></SettingsRow>}
        {builds && <SettingsRow label="Change your own working folder" description="A build works in its own copy and its own branch"><Val strong>Blocked</Val></SettingsRow>}
        <SettingsRow label="Open files outside the issue’s folder" description={builds ? 'A document or chat you start in the app reaches only its own folder, and the web. Codex can also read installed programs. It follows the instructions in your own Codex settings and rules, and it sees your own skills.' : 'Work you start in the app reaches only its own folder, and the web. Codex can also read installed programs. It follows the instructions in your own Codex settings and rules, and it sees your own skills.'}><Val strong>Blocked</Val></SettingsRow>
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
  const builds = useStore(factoryOn)
  useLocalComputer()
  const kind = useEngineKind()
  const local = kind === 'local' && c.local
  const known = local || (kind === 'preview' && c.status === 'online')
  return (
    <Page title="This computer" sub="Let Legan work on this computer with Claude Code or Codex">
      {known && <Device c={c} kind={kind} />}
      {kind === 'preview' && (
        <Banner className="pc-preview" icon="details">
          Preview. No Legan worker answered on this computer, so agent sessions play a recorded sample.
        </Banner>
      )}
      {(kind === 'checking' || (kind === 'local' && !c.local)) && <Checking />}
      {kind === 'preview' && !known && <NoWorker />}
      {(known || kind === 'preview') && <Agents c={c} />}
      <Permissions builds={builds} />
      {local && <LocalConnection />}
    </Page>
  )
}
