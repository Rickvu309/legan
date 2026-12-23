import { Button, Icon, Menu, ModelLogo, Tooltip, WorkSpinner, useCut, usePopover } from '../../../design-system/index.ts'
import { useMemo, type ComponentProps, type ReactNode } from 'react'
import type { AgentId, AgentSession, Computer, ThisComputer } from '../../../../../shared/index.ts'
import { navigate } from '../../../lib/router.ts'
import { update, useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { MODELS } from '../data.ts'
import { COMPUTER_LINK } from '../sessions.ts'
import { AGENTS, AGENT_IDS, chosenComputer, modelName, modelOf, modelShortName, modelsOf, workTarget } from '../../../lib/agent/computer.ts'
import './ModelChip.css'

type MenuItems = NonNullable<ComponentProps<typeof Menu>['items']>

type MenuItem = Extract<MenuItems, readonly unknown[]>[number]

type ChipRef = (el: HTMLElement | null) => void

type DockChipProps = {
  label: string
  icon?: string
  lead?: ReactNode
  aria: string
  items: MenuItems
  width?: number
  search?: boolean
  chipRef?: ChipRef | undefined
}

type ModelPick = { agent?: AgentId | undefined; model?: string | null | undefined } | null | undefined

type ModelChipProps = {
  chat?: boolean
  chatModel?: string
  existing?: Pick<AgentSession, 'id' | 'agent'> | null | undefined
  issueId?: string | undefined
  checking?: boolean
  chosen?: ReturnType<typeof chosenComputer>
  agentIds: AgentId[]
  runsWith: AgentId
  runs: ReturnType<typeof modelOf>
  target: Parameters<typeof modelsOf>[0]
  offered: boolean
  usual: { chip: string; name: string }
  onPick: (agent: AgentId, model: string) => void
  onAdd?: () => void
  measureChecking?: ChipRef | undefined
}

export function DockChip({ label, icon, lead, aria, items, width = 240, search, chipRef }: DockChipProps) {
  const menu = usePopover()
  const [nameRef, cut] = useCut()
  const setRef = (el: HTMLElement | null) => {
    menu.ref.current = el
    if (chipRef) chipRef(el)
  }
  return <>
    <Tooltip label={cut ? label : ''}>
      <Button ref={setRef} kind="ghost" size="sm" icon={lead ? undefined : icon} className="as-model" aria-haspopup="menu" aria-expanded={menu.open}
        aria-label={aria} onClick={menu.toggle}>
        {lead}
        <span ref={nameRef} className="as-model-name">{label}</span>
        <Icon name="chevronDown" className="as-model-caret" />
      </Button>
    </Tooltip>
    {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} width={width} label={aria.split(':')[0]} search={search}
      placeholder={search ? 'Search projects…' : undefined} items={items} />}
  </>
}

const why = (header: string, action: MenuItem): MenuItem[] => [{ header }, action]

export function ModelChip({ chat, chatModel, existing, issueId, checking, chosen, agentIds, runsWith, runs, target, offered, usual, onPick, onAdd, measureChecking }: ModelChipProps) {
  if (chat) return (
    <DockChip lead={<ModelLogo model={chatModel} />} label={modelShortName(chatModel) ?? chatModel!} aria={`Model: ${chatModel}`} width={220}
      items={MODELS.map(m => ({ id: m, label: m, iconNode: <ModelLogo model={m} />, radio: true, checked: m === chatModel, onSelect: () => update({ agentModel: m }) }))} />
  )
  if (existing) return (
    <DockChip lead={<ModelLogo agent={existing.agent ?? runsWith} />} label={AGENTS[existing.agent]?.label ?? AGENTS[runsWith].label} aria={`Model: ${AGENTS[existing.agent]?.label ?? AGENTS[runsWith].label}, kept by ${issueId}`}
      items={why(`${issueId} keeps the model it started with.`, { id: 'open', label: `Open ${issueId}`, icon: 'arrowRight', onSelect: () => navigate('/workbench/' + existing.id) })} />
  )
  if (checking) return (
    <DockChip chipRef={measureChecking} lead={<span className="as-model-spin" aria-hidden="true"><WorkSpinner label="" /></span>} label="Checking agents…" aria="Model: checking agents"
      items={why('Checking what is ready on your computer…', { id: 'settings', label: 'Computer settings…', icon: 'computer', onSelect: () => navigate(COMPUTER_LINK) })} />
  )
  if (!chosen) return (
    <DockChip lead={<ModelLogo model={usual.name} agent={runsWith} />} label={usual.chip} aria={`Model: ${usual.name}`}
      items={why('Add a computer to choose a model.', { id: 'add', label: 'Add computer…', icon: 'computerAdd', onSelect: onAdd })} />
  )
  if (!agentIds.length) return (
    <DockChip icon="asModel" label="No agent ready" aria="Model: no agent ready"
      items={why('Legan can’t work on this computer yet.', { id: 'setup', label: 'Set up an agent…', icon: 'computer', onSelect: onAdd })} />
  )
  const items = agentIds.flatMap(id => [
    { header: AGENTS[id].label },
    ...modelsOf(target, id).map(m => ({
      id: `${id}-${m.value}`, label: m.label, iconNode: <ModelLogo model={m.value} agent={id} />, radio: true, checked: runsWith === id && runs.value === m.value,
      onSelect: () => onPick(id, m.value),
    })),
  ])
  return (
    <DockChip lead={<ModelLogo model={offered ? runs.value : usual.name} agent={runsWith} />} label={offered ? modelShortName(runs.value) ?? runs.label : usual.chip}
      aria={`Model: ${offered ? runs.label : usual.name}`} items={items} />
  )
}

const NO_COMPUTER: Partial<ThisComputer> = {}

export function modelChoice(computer: Partial<ThisComputer> = NO_COMPUTER, listed: Computer[] | undefined, pick: ModelPick) {
  const { synced, chosen, target, agentIds } = workTarget(computer as ThisComputer, listed)
  const runsWith = [pick?.agent, computer.agent].find((id): id is AgentId => !!id && agentIds.includes(id)) ?? agentIds[0] ?? computer.agent ?? AGENT_IDS[0]!
  const models = modelsOf(target, runsWith)
  const runs = models.find(m => pick?.agent === runsWith && m.value === pick.model) ?? modelOf(target, runsWith)
  const offered = agentIds.includes(runsWith) && models.some(m => m.value === runs.value)
  const fallback = modelOf(target, runsWith)
  const known = models.some(m => m.value === fallback.value)
  const usual = known ? { chip: modelShortName(fallback.value) ?? fallback.label, name: modelName(fallback.value) ?? fallback.label } : { chip: AGENTS[runsWith].label, name: AGENTS[runsWith].label }
  return { chosen, agentIds, runsWith, runs, target, offered, usual, checking: synced && !!chosen && !chosen.lastSeenAt, agent: runsWith, model: offered ? runs.value : null }
}

export function PickModelChip({ pick, only, onPick }: { pick: ModelPick; only?: AgentId; onPick: ModelChipProps['onPick'] }) {
  const computer = useStore(s => s.computer)
  const listed = useStore(s => s.computers)
  const choice = useMemo(() => {
    if (!only) return modelChoice(computer ?? NO_COMPUTER, listed, pick)
    const found = modelChoice({ ...computer, agent: only }, listed, pick?.agent === only ? pick : null)
    return { ...found, agentIds: found.agentIds.filter(id => id === only) }
  }, [computer, listed, pick, only])
  const onAdd = () => (actions.addComputer ? actions.addComputer() : navigate(COMPUTER_LINK))
  return <ModelChip {...choice} onPick={onPick} onAdd={onAdd} />
}
