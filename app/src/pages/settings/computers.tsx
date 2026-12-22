import type { ComponentProps } from 'react'
import type { AgentId, Computer as ComputerRecord, ThisComputer } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { api } from '../../lib/remote/index.ts'
import { SettingsSection, SettingsCard, SettingsRow, Badge, Button, Icon, Select, toast } from '../../design-system/index.ts'
import { Page, RowMenu, confirmDialog } from './kit.tsx'
import { AGENTS, AGENT_IDS, chosenComputer, computersOf, modelOf, modelsOf, setComputer, setModel, workTarget } from '../../lib/agent/computer.ts'
import { useDates } from './channels.ts'
import { openAddComputer } from './addComputer.tsx'
import { Computer, Permissions } from './thisComputer.tsx'
import { ComputerList, State, readiness } from './computerList.tsx'
import { recentText } from '../../lib/when.ts'
import './computer.css'

type Failure = { status?: number; network?: boolean; message?: string }

const NONE: ComputerRecord[] = []
const NO_MODEL = undefined as unknown as string
const fieldPick: Pick<ComponentProps<typeof Select>, 'variant' | 'align'> = { variant: 'field', align: 'end' }

function removeComputer(computer: ComputerRecord): void {
  confirmDialog({
    title: `Remove “${computer.name}”?`, danger: true, confirm: 'Remove computer',
    body: 'Legan stops sending work to this computer and signs it out. To use it again, add it with a new command.',
    onConfirm: async () => {
      try {
        await api().machines.remove(computer.id)
      } catch (error) {
        const failure: Failure = error as Failure
        if (failure.status !== 404) {
          toast(failure.network ? 'Legan can’t be reached right now. Try again.' : failure.message || 'Legan couldn’t remove this computer. Try again.', { tone: 'error' })
          return
        }
      }
      toast(`“${computer.name}” removed`)
    },
  })
}

function rowNote(computer: ComputerRecord, d: ReturnType<typeof useDates>) {
  if (computer.status === 'online') return (
    <>
      <span className="pc-line">{computer.os}</span>
      {AGENT_IDS.map(id => {
        const line = readiness(computer, id)
        return <span key={id} className="pc-line pc-ready"><Badge dot tone={line.ok ? 'review' : 'pending'} /><span>{line.text}</span></span>
      })}
    </>
  )
  if (!computer.lastSeenAt) return <span className="pc-line">Not connected yet</span>
  return (
    <>
      <span className="pc-line">Last seen {recentText(computer.lastSeenAt) ?? d.when(computer.lastSeenAt)}</span>
      <span className="pc-line">Wake it, or start Legan on it again.</span>
    </>
  )
}

function ComputerRow({ computer, chosen, many }: { computer: ComputerRecord; chosen: boolean; many: boolean }) {
  const d = useDates()
  const online = computer.status === 'online'
  const use = () => { setComputer({ machine: computer.id }); toast(`New work runs on “${computer.name}”`) }
  return (
    <SettingsRow className="pc-row" icon={<Icon name="computer" size={16} />} label={chosen && many ? <span className="pc-name">{computer.name}<Badge size="sm">Default</Badge></span> : computer.name}
      description={rowNote(computer, d)}>
      {online ? <State tone="review">Online</State> : <State tone="neutral">Offline</State>}
      <RowMenu label={`Actions for ${computer.name}`} items={[
        ...(many ? [{ id: 'use', label: 'Make default', disabled: chosen, onSelect: use }] : []),
        { id: 'remove', label: 'Remove computer', icon: 'trash', danger: true, onSelect: () => removeComputer(computer) },
      ]} />
    </SettingsRow>
  )
}

const hasAgent = (list: ComputerRecord[], id: AgentId): boolean => list.some(c => c.agents?.some(a => a.id === id))

function ModelRow({ c, id, off, list }: { c: Pick<ThisComputer, 'agents' | 'models'>; id: AgentId; off: boolean; list: ComputerRecord[] }) {
  const a = AGENTS[id]
  const model = modelOf(c, id)
  const choices: typeof model[] = modelsOf(c, id)
  const options = choices.some(m => m.value === model.value) ? choices : [model, ...choices]
  const none = !off && list.some(x => x.lastSeenAt) && !hasAgent(list, id)
  return (
    <SettingsRow label={`${a.label} model`} description={none ? `No computer has ${a.label} yet.` : model.description} disabled={off || none}>
      <Select {...fieldPick} value={model.value} ariaLabel={`${a.label} model`} width={260} options={options} disabled={off || none}
        onChange={(v, o) => {
          setModel(id, choices.some(m => m.value === v) ? v : NO_MODEL)
          toast(`${a.label} uses ${o.label}`)
        }} />
    </SettingsRow>
  )
}

function Defaults({ off, list }: { off: boolean; list: ComputerRecord[] }) {
  const c = useStore(s => s.computer)
  const { target } = workTarget(c, list)
  return (
    <SettingsSection className="s-section" title="Agents" description={off ? 'Add a computer to choose its agent and models.' : 'New work uses these unless you pick others when you start it.'}>
      <SettingsCard flush>
        <SettingsRow label="Default agent" description="Work you start with Legan uses this agent." disabled={off}>
          <Select {...fieldPick} value={c.agent} ariaLabel="Default agent" width={200} disabled={off}
            options={AGENT_IDS.map(value => ({ value, label: AGENTS[value].label }))}
            onChange={v => { const agent: AgentId = v as AgentId; setComputer({ agent }); toast(`Legan uses ${AGENTS[agent].label}`) }} />
        </SettingsRow>
        {AGENT_IDS.map(id => <ModelRow key={id} c={target} id={id} off={off} list={list} />)}
      </SettingsCard>
    </SettingsSection>
  )
}

export function Computers() {
  const list = useStore(s => s.computers) ?? NONE
  const computer = useStore(s => s.computer)
  const chosen = chosenComputer(computer, list)
  return (
    <Page title="Computers" docs="connectComputer" sub="Legan does your work on these computers, with Claude Code or Codex." actions={<Button icon="plus" onClick={() => openAddComputer()}>Add computer</Button>}>
      {list.length === 0 ? (
        <SettingsSection className="s-section">
          <ComputerList empty="No computer yet" />
        </SettingsSection>
      ) : (
        <SettingsSection className="s-section">
          <SettingsCard flush>
            {list.map(c => <ComputerRow key={c.id} computer={c} chosen={c.id === chosen?.id} many={list.length > 1} />)}
          </SettingsCard>
        </SettingsSection>
      )}
      <Defaults off={list.length === 0} list={list} />
      <Permissions />
    </Page>
  )
}

export function ComputerSettings() {
  const synced = useStore(s => computersOf(s).synced)
  return synced ? <Computers /> : <Computer />
}
