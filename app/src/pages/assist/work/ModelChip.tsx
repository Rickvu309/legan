import { Button, Icon, Menu, ModelLogo, Tooltip, WorkSpinner, useCut, usePopover } from '../../../design-system/index.ts'
import { type ComponentProps, type ReactNode } from 'react'
import type { AgentId, AgentSession } from '../../../../../shared/index.ts'
import { navigate } from '../../../lib/router.ts'
import { beforePick } from '../../../lib/firstPick/firstPick.ts'
import { update } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { MODELS } from '../data.ts'
import { COMPUTER_LINK } from '../sessions.ts'
import { AGENTS, knowsAgent, modelShortName, type modelOf, type modelsOf } from '../../../lib/agent/computer.ts'
import { AccountLine, usesHeader } from '../AccountLine.tsx'
import { useWorkPick, useWorkTarget, type WillUse } from '../workTarget.ts'
import { choiceOn, type ModelPick } from '../modelChoice.ts'
import { byHand, startPick, type ByHand } from '../pick.ts'
import { modelRows, needsSetup } from '../runModel.ts'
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
  away?: AgentId | null
  uses?: WillUse | null
  usual: { chip: string; name: string }
  onPick: (agent: AgentId, model: string, mark: ByHand) => void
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

export function ModelChip({ chat, chatModel, existing, issueId, checking, chosen, agentIds, runsWith, runs, target, offered, away = null, uses = null, usual, onPick, onAdd, measureChecking }: ModelChipProps) {
  if (chat) return (
    <DockChip lead={<ModelLogo model={chatModel} />} label={modelShortName(chatModel) ?? chatModel!} aria={`Model: ${chatModel}`} width={220}
      items={MODELS.map(m => ({ id: m, label: m, iconNode: <ModelLogo model={m} />, radio: true, checked: m === chatModel, onSelect: () => update({ agentModel: m }) }))} />
  )
  if (existing) return (
    <DockChip lead={<ModelLogo agent={existing.agent ?? runsWith} />} label={AGENTS[existing.agent ?? runsWith].label} aria={`Model: ${AGENTS[existing.agent ?? runsWith].label}, kept by ${issueId}`}
      items={why(`${issueId} keeps the model it started with.`, { id: 'open', label: `Open ${issueId}`, icon: 'arrowRight', onSelect: () => navigate('/work/' + existing.id) })} />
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
  const unready = away === runsWith ? `${AGENTS[runsWith].label} not ready` : null
  const items = [...usesHeader(uses), ...agentIds.flatMap(id => [
    { header: id === away ? `${AGENTS[id].label}, not ready` : AGENTS[id].label },
    ...modelRows(target, id, runsWith, runs).map(m => ({
      id: `${id}-${m.value}`, label: m.label, disabled: !knowsAgent(id), iconNode: <ModelLogo model={m.value} agent={id} />, radio: true, checked: runsWith === id && runs.value === m.value,
      onSelect: () => beforePick(null, () => onPick(id, m.value, byHand(id)), { agent: id }),
    })),
  ]), ...(needsSetup(agentIds.filter(id => id !== away)) ? [{ id: 'setup', label: 'Set up an agent…', icon: 'computer', onSelect: onAdd }] : [])]
  return (
    <DockChip lead={<ModelLogo model={offered ? runs.value : usual.name} agent={runsWith} />} label={unready ?? (offered ? runs.short ?? modelShortName(runs.value) ?? runs.label : usual.chip)}
      aria={`Model: ${unready ?? (offered ? runs.label : usual.name)}`} items={items} />
  )
}

type AskedPick = { pick?: ModelPick; only?: AgentId; about?: Omit<Parameters<typeof useWorkTarget>[0], 'kind' | 'pick'> }

const ownPick = ({ pick, only }: AskedPick) => (pick?.agent && (!only || pick.agent === only) ? { agent: pick.agent, model: pick.model ?? null, ...(pick.usualModel !== undefined && { usualModel: pick.usualModel }), ...(pick.chosen && { chosen: pick.chosen }) } : null)

function useAsked(asked: AskedPick) {
  const kind = asked.only ? 'factory_chat' : 'chat'
  const saved = useWorkPick(kind)
  const own = asked.only ? saved?.agent === asked.only ? saved : null : ownPick(asked)
  const found = useWorkTarget({ ...asked.about, kind, pick: startPick(own) })
  return { found, own }
}

export const PickAccountLine = (asked: AskedPick) => <AccountLine uses={useAsked(asked).found.uses} />

export function PickModelChip({ onPick, ...asked }: AskedPick & { onPick: ModelChipProps['onPick'] }) {
  const { only } = asked
  const { found, own } = useAsked(asked)
  const choice = choiceOn(only ? { ...found, target: { ...found.target, agent: only }, agentIds: found.agentIds.filter(id => id === only) } : found, own)
  const onAdd = () => (actions.addComputer ? actions.addComputer() : navigate(COMPUTER_LINK))
  return <ModelChip {...choice} away={found.away} uses={found.uses} onPick={onPick} onAdd={onAdd} />
}
