import { Fragment, use, type ComponentProps, type ReactNode } from 'react'
import type { AgentId, Computer as ComputerRecord, ThisComputer } from '../../../../shared/index.ts'
import { useAccounts } from '../../lib/accounts/accounts.ts'
import { useStore } from '../../lib/store.ts'
import { factoryOn } from '../../lib/available.ts'
import { SettingsSection, SettingsCard, SettingsRow, Badge, Button, Icon, Select, toast } from '../../design-system/index.ts'
import { Go, Page } from './kit.tsx'
import { AGENTS, anyAgent, computersOf, modelOf, modelsOf, workTarget } from '../../lib/agent/computer.ts'
import { setModel } from './setAgent.ts'
import { useDates } from './dates.ts'
import { openAddComputer } from './addComputer.tsx'
import { Computer, Permissions } from './thisComputer.tsx'
import { ComputerList, State } from './computerList.tsx'
import { ComputersPlace, computerLine, computerMark, seenLine } from './computerFacts.ts'
import { pickDefault } from '../../lib/defaultAgent/pickDefault.ts'
import { givenAgents, givenDefaults } from './givenAgents.ts'
import { Readable } from './readable.tsx'
import { recentText } from '../../lib/when.ts'
import { detailsMine, isShared, sharedStatus } from './sharingFacts.ts'
import './computer.css'
import { savedComputer } from './workRoutes.ts'

const NONE: ComputerRecord[] = []
const NO_MODEL = undefined as unknown as string
export const fieldPick: Pick<ComponentProps<typeof Select>, 'variant' | 'align'> = { variant: 'field', align: 'end' }

export function ComputerRows() {
  const list = useStore(s => s.computers) ?? NONE
  const { one, jobs } = use(ComputersPlace)
  return list.filter(computer => detailsMine(computer) && !isShared(computer)).map(computer => (
    <Fragment key={computer.id}>
      <Readable computer={computer} instead={<UnreadableRow computer={computer} />}><SeenRow computer={computer} to={one(computer.id)} /></Readable>
      {jobs?.(computer.id)}
    </Fragment>
  ))
}

export function ComputerState({ computer }: { computer: ComputerRecord }) {
  if (isShared(computer)) {
    const status = sharedStatus(computer)
    return <State tone={status === 'Online' ? 'review' : status === 'Paused' ? 'pending' : 'neutral'}>{status}</State>
  }
  return <PersonalState computer={computer} />
}

function PersonalState({ computer }: { computer: ComputerRecord }) {
  const { tone, label } = computerMark(computer, useAccounts(), useStore(s => s.agentAccounts))
  return <State tone={tone}>{label}</State>
}

function SeenRow({ computer, to }: { computer: ComputerRecord; to: string }) {
  const d = useDates()
  const accounts = useStore(s => s.agentAccounts)
  const list = useAccounts()
  const seen = recentText(computer.lastSeenAt) ?? d.when(computer.lastSeenAt)
  return (
    <SettingsRow className="pc-row" data-part={`computer:${computer.id}`} to={to} label={computer.name} description={seenLine(computer, { seen, accounts, list })}>
      <ComputerState computer={computer} /><Go />
    </SettingsRow>
  )
}

function ComputerRow({ computer, chosen, many, builds }: { computer: ComputerRecord; chosen: boolean; many: boolean; builds: boolean }) {
  const d = useDates()
  const accounts = useStore(s => s.agentAccounts)
  const list = useAccounts()
  const at = use(ComputersPlace)
  const seen = recentText(computer.lastSeenAt) ?? d.when(computer.lastSeenAt)
  return (
    <SettingsRow className="pc-row" data-part={`computer:${computer.id}`} to={at.one(computer.id)} icon={<Icon name="computer" size={16} />}
      label={chosen && many ? <span className="pc-name"><span>{computer.name}</span><Badge size="sm">Default</Badge></span> : computer.name}
      description={computerLine(computer, { seen, builds, accounts, list })}>
      <ComputerState computer={computer} /><Go />
    </SettingsRow>
  )
}

const UnreadableRow = ({ computer }: { computer: ComputerRecord }) => (
  <SettingsRow className="pc-row" data-part={`computer:${computer.id}`} to={use(ComputersPlace).one(computer.id)} icon={<Icon name="computer" size={16} />} label={String(computer.name)} description="Legan can’t read what this computer reported.">
    <Go />
  </SettingsRow>
)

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
  const { title = 'Agents', description = 'New work uses these unless you pick others when you start it.' } = use(ComputersPlace).defaults ?? {}
  const { target } = workTarget(c, list)
  return (
    <SettingsSection className="s-section" title={title} description={off ? 'Add a computer to choose its agent and models.' : description}>
      <SettingsCard flush>
        <SettingsRow data-part="default-agent" label="Default agent" disabled={off}>
          <Select {...fieldPick} value={c.agent} ariaLabel="Default agent" width={200} disabled={off}
            options={givenDefaults(c.agent, list)}
            onChange={v => pickDefault(v as AgentId)} />
        </SettingsRow>
        {givenAgents(list).map(id => <ModelRow key={id} c={target} id={id} off={off} list={list} />)}
      </SettingsCard>
    </SettingsSection>
  )
}

export function Computers() {
  const list = useStore(s => s.computers) ?? NONE
  const computer = useStore(s => s.computer)
  const builds = useStore(factoryOn)
  const chosen = savedComputer(computer, list)
  const { sub, add, ready, router } = use(ComputersPlace)
  const none = list.length === 0
  return (
    <Page title="Computers" docs="connectComputer" sub={sub?.list ?? `Legan does your work on these computers, with ${anyAgent()}.`} actions={!(none && ready) && !router && <Button kind={add ?? 'secondary'} icon="plus" onClick={() => openAddComputer()}>Add computer</Button>}>
      {none ? !ready && (
        <SettingsSection className="s-section">
          <ComputerList empty="No computers yet" />
        </SettingsSection>
      ) : (
        <SettingsSection className="s-section">
          <SettingsCard flush>
            {list.map(c => (
              <Readable key={c.id} computer={c} instead={<UnreadableRow computer={c} />}>
                <ComputerRow computer={c} chosen={c.id === chosen?.id} many={list.length > 1} builds={builds} />
              </Readable>
            ))}
          </SettingsCard>
        </SettingsSection>
      )}
      {ready?.(null)}
      {!(none && ready) && <Defaults off={none} list={list} />}
      {router ? <InRouter to={router(null)} /> : <Permissions builds={builds} />}
    </Page>
  )
}

export const InRouter = ({ to, name, children }: { to: string; name?: string | undefined; children?: ReactNode }) => (
  <SettingsSection className="s-section">
    <SettingsCard flush>
      {children}
      <SettingsRow data-part="router" to={to} icon={<Icon name="computer" size={16} />} label={name ? `${name} in Router` : 'Computers in Router'}
        description={name ? 'Pause it, remove it, and manage its accounts and permissions.' : 'Add, pause and remove computers, and manage their accounts and permissions.'}>
        <Go />
      </SettingsRow>
    </SettingsCard>
  </SettingsSection>
)

export function ModelsAndPermissions() {
  const list = useStore(s => s.computers) ?? NONE
  return (
    <Page title="Models and permissions" actions={!list.length && <Button kind="secondary" icon="plus" onClick={() => openAddComputer()}>Add computer</Button>}>
      <Defaults off={list.length === 0} list={list} />
      <Permissions builds={useStore(factoryOn)} />
    </Page>
  )
}

export function ComputerSettings() {
  const synced = useStore(s => computersOf(s).synced)
  return synced ? <Computers /> : <Computer />
}
