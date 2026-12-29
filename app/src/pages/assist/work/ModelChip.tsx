import { Button, Icon, Menu, ModelLogo, Tooltip, WorkSpinner, useCut, usePopover } from '../../../design-system/index.ts'
import { type ComponentProps, type ReactNode } from 'react'
import type { AgentId, AgentSession } from '../../../../../shared/index.ts'
import { navigate } from '../../../lib/router.ts'
import { update } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { MODELS } from '../data.ts'
import { COMPUTER_LINK } from '../sessions.ts'
import { AGENTS, AGENT_IDS, knowsAgent, modelName, modelOf, modelShortName, modelsOf } from '../../../lib/agent/computer.ts'
import { AccountLine, usesHeader } from '../AccountLine.tsx'
import { useWorkTarget, type WillUse } from '../workTarget.ts'
import { startPick } from '../pick.ts'
import { chosenModel, modelRows, needsSetup, sentModel } from '../runModel.ts'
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
  chosen?: ReturnType<typeof useWorkTarget>['chosen']
  agentIds: AgentId[]
  runsWith: AgentId
  runs: ReturnType<typeof modelOf>
  target: Parameters<typeof modelsOf>[0]
  offered: boolean
  uses?: WillUse | null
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

export function ModelChip({ chat, chatModel, existing, issueId, checking, chosen, agentIds, runsWith, runs, target, offered, uses = null, usual, onPick, onAdd, measureChecking }: ModelChipProps) {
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
  const items = [...usesHeader(uses), ...agentIds.flatMap(id => [
    { header: AGENTS[id].label },
    ...modelRows(target, id, runsWith, runs).map(m => ({
      id: `${id}-${m.value}`, label: m.label, disabled: !knowsAgent(id), iconNode: <ModelLogo model={m.value} agent={id} />, radio: true, checked: runsWith === id && runs.value === m.value,
      onSelect: () => onPick(id, m.value),
    })),
  ]), ...(needsSetup(agentIds) ? [{ id: 'setup', label: 'Set up an agent…', icon: 'computer', onSelect: onAdd }] : [])]
  return (
    <DockChip lead={<ModelLogo model={offered ? runs.value : usual.name} agent={runsWith} />} label={offered ? runs.short ?? modelShortName(runs.value) ?? runs.label : usual.chip}
      aria={`Model: ${offered ? runs.label : usual.name}`} items={items} />
  )
}

function choiceOn({ synced, chosen, target, agentIds }: Pick<ReturnType<typeof useWorkTarget>, 'synced' | 'chosen' | 'target' | 'agentIds'>, pick: ModelPick) {
  const runsWith = [pick?.agent, target.agent].find((id): id is AgentId => !!id && (agentIds.includes(id) || !knowsAgent(id))) ?? agentIds[0] ?? target.agent ?? AGENT_IDS[0]!
  const models = modelsOf(target, runsWith)
  const runs = chosenModel(target, runsWith, pick?.agent === runsWith ? pick.model : null)
  const model = sentModel({ target, agentIds }, runsWith, runs)
  const fallback = modelOf(target, runsWith)
  const known = models.some(m => m.value === fallback.value)
  const usual = known ? { chip: modelShortName(fallback.value) ?? fallback.label, name: modelName(fallback.value) ?? fallback.label } : { chip: AGENTS[runsWith].label, name: AGENTS[runsWith].label }
  return { chosen, agentIds, runsWith, runs, target, offered: model !== null, usual, checking: synced && !!chosen && !chosen.lastSeenAt, agent: runsWith, model }
}

type AskedPick = { pick: ModelPick; only?: 'claude'; about?: Omit<Parameters<typeof useWorkTarget>[0], 'kind' | 'pick'> }

const ownPick = ({ pick, only }: AskedPick) => (pick?.agent && (!only || pick.agent === only) ? { agent: pick.agent, model: pick.model ?? null } : null)

const useAsked = (asked: AskedPick) => useWorkTarget({ ...asked.about, kind: asked.only ? 'factory_chat' : 'chat', pick: startPick(ownPick(asked)) })

export const PickAccountLine = (asked: AskedPick) => <AccountLine uses={useAsked(asked).uses} />

export function PickModelChip({ onPick, ...asked }: AskedPick & { onPick: ModelChipProps['onPick'] }) {
  const { only } = asked
  const own = ownPick(asked)
  const found = useAsked(asked)
  const choice = choiceOn(only ? { ...found, target: { ...found.target, agent: only }, agentIds: found.agentIds.filter(id => id === only) } : found, own)
  const onAdd = () => (actions.addComputer ? actions.addComputer() : navigate(COMPUTER_LINK))
  return <ModelChip {...choice} uses={found.uses} onPick={onPick} onAdd={onAdd} />
}
