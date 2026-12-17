import { useStore } from '../../lib/store.js'
import { api } from '../../lib/remote/index.js'
import { SettingsSection, SettingsCard, SettingsRow, Badge, Button, Icon, Select, EmptyState, toast } from '../../design-system'
import { Page, MetaGap, RowMenu, confirmDialog } from './kit.jsx'
import { AGENTS, AGENT_IDS, chosenComputer, computersOf, modelOf, setComputer, setDefaultAgent, setModel } from '../../lib/agent/computer.js'
import { useDates } from './channels.js'
import { openAddComputer } from './addComputer.jsx'
import { Computer, Permissions } from './thisComputer.jsx'
import './computer.css'

const NONE = []
const PROBLEMS = { signed_out: 'not signed in', sandbox: 'can’t start its sandbox', outdated: 'needs an update', missing: 'not found' }
const fieldPick = { variant: 'field', align: 'end' }

function agentProblems(computer) {
  const agents = computer.agents ?? NONE
  if (!agents.some(a => AGENTS[a.id])) return 'No Claude Code or Codex found'
  const problems = agents.filter(a => AGENTS[a.id] && a.problem).map(a => `${AGENTS[a.id].label} ${PROBLEMS[a.problem] ?? a.problem}`)
  return problems.length ? problems.join(', ') : null
}

function removeComputer(computer) {
  confirmDialog({
    title: `Remove “${computer.name}”?`, danger: true, confirm: 'Remove computer',
    body: 'Legan stops sending work to this computer and signs it out. To use it again, add it with a new command.',
    onConfirm: async () => {
      try {
        await api().machines.remove(computer.id)
      } catch (error) {
        if (error.status !== 404) return toast(error.network ? 'Legan can’t be reached right now. Try again.' : error.message || 'Legan couldn’t remove this computer. Try again.', { tone: 'error' })
      }
      toast(`“${computer.name}” removed`)
    },
  })
}

function ComputerRow({ computer, chosen, many }) {
  const d = useDates()
  const online = computer.status === 'online'
  const status = online ? 'Online' : computer.lastSeenAt ? `Last seen ${d.when(computer.lastSeenAt)}` : 'Not connected yet'
  const problems = agentProblems(computer)
  const use = () => { setComputer({ machine: computer.id }); toast(`New work runs on “${computer.name}”`) }
  return (
    <SettingsRow icon={<Icon name="sComputer" size={16} />} label={chosen && many ? <span className="pc-name">{computer.name}<Badge size="sm">Default</Badge></span> : computer.name}
      description={<><span className={'s-live' + (online ? '' : ' off')} />{status}<MetaGap />{computer.os}{problems && <><MetaGap />{problems}</>}</>}>
      <RowMenu label={`Actions for ${computer.name}`} items={[
        ...(many ? [{ id: 'use', label: 'Make default', disabled: chosen, onSelect: use }] : []),
        { id: 'remove', label: 'Remove computer', icon: 'trash', danger: true, onSelect: () => removeComputer(computer) },
      ]} />
    </SettingsRow>
  )
}

function ModelRow({ c, id }) {
  const a = AGENTS[id]
  const model = modelOf(c, id)
  const options = a.models.includes(model) ? a.models : [model, ...a.models]
  return (
    <SettingsRow label={`${a.label} model`} description={model.description}>
      <Select {...fieldPick} value={model.value} ariaLabel={`${a.label} model`} width={260} options={options}
        onChange={(v, o) => {
          setModel(id, a.models.some(m => m.value === v) ? v : undefined)
          toast(`${a.label} uses ${o.label}`)
        }} />
    </SettingsRow>
  )
}

function Defaults() {
  const c = useStore(s => s.computer)
  return (
    <SettingsSection className="s-section" title="Agents" description="New work uses these unless you pick others when you start it">
      <SettingsCard flush>
        <SettingsRow label="Default agent" description="Work you start with Legan uses this agent">
          <Select {...fieldPick} value={c.agent} ariaLabel="Default agent" width={200}
            options={AGENT_IDS.map(value => ({ value, label: AGENTS[value].label }))}
            onChange={v => { setDefaultAgent(v); toast(`Legan uses ${AGENTS[v].label}`) }} />
        </SettingsRow>
        {AGENT_IDS.map(id => <ModelRow key={id} c={c} id={id} />)}
      </SettingsCard>
    </SettingsSection>
  )
}

export function Computers() {
  const list = useStore(s => s.computers) ?? NONE
  const computer = useStore(s => s.computer)
  const chosen = chosenComputer(computer, list)
  const add = <Button icon="plus" onClick={openAddComputer}>Add computer</Button>
  return (
    <Page title="Computers" sub="Legan does your work on these computers, with Claude Code or Codex" actions={list.length > 0 && add}>
      {list.length === 0 ? (
        <SettingsSection className="s-section">
          <SettingsCard>
            <EmptyState title="No computers yet" text="Add a computer with Claude Code or Codex. Legan does your work there, on your own plan.">
              <Button kind="primary" icon="plus" onClick={openAddComputer}>Add computer</Button>
            </EmptyState>
          </SettingsCard>
        </SettingsSection>
      ) : (
        <SettingsSection className="s-section">
          <SettingsCard flush>
            {list.map(c => <ComputerRow key={c.id} computer={c} chosen={c.id === chosen?.id} many={list.length > 1} />)}
          </SettingsCard>
        </SettingsSection>
      )}
      <Defaults />
      <Permissions />
    </Page>
  )
}

export function ComputerSettings() {
  const synced = useStore(s => computersOf(s).synced)
  return synced ? <Computers /> : <Computer />
}
