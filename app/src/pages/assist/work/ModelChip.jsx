import { Button, Icon, Menu, WorkSpinner, usePopover } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { update } from '../../../lib/store.js'
import { MODELS } from '../data.js'
import { COMPUTER_LINK } from '../sessions.js'
import { AGENTS, modelShortName } from '../../../lib/agent/computer.js'
import './ModelChip.css'

export function DockChip({ label, icon, lead, aria, items, width = 240, search, minWidth, chipRef }) {
  const menu = usePopover()
  const setRef = el => {
    menu.ref.current = el
    if (chipRef) chipRef(el)
  }
  return <>
    <Button ref={setRef} kind="ghost" size="sm" icon={lead ? undefined : icon} className="as-model" aria-haspopup="menu" aria-expanded={menu.open}
      aria-label={aria} style={{ minWidth }} onClick={menu.toggle}>
      {lead}
      <span className="as-model-name">{label}</span>
      <Icon name="chevronDown" className="as-model-caret" />
    </Button>
    {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} width={width} label={aria.split(':')[0]} search={search}
      placeholder={search ? 'Search projects…' : undefined} items={items} />}
  </>
}

const why = (header, action) => [{ header }, action]

export function ModelChip({ chat, chatModel, existing, issueId, checking, chosen, agentIds, runsWith, runs, offered, usual, onPick, onAdd, measureChecking, minWidth }) {
  if (chat) return (
    <DockChip icon="asModel" label={modelShortName(chatModel) ?? chatModel} aria={`Model: ${chatModel}`} width={220}
      items={MODELS.map(m => ({ id: m, label: m, radio: true, checked: m === chatModel, onSelect: () => update({ agentModel: m }) }))} />
  )
  if (existing) return (
    <DockChip icon="asModel" label={AGENTS[existing.agent]?.label ?? AGENTS[runsWith].label} aria={`Model: ${AGENTS[existing.agent]?.label ?? AGENTS[runsWith].label}, kept by ${issueId}`}
      items={why(`${issueId} keeps the model it started with.`, { id: 'open', label: `Open ${issueId}`, icon: 'arrowRight', onSelect: () => navigate('/workbench/' + existing.id) })} />
  )
  if (checking) return (
    <DockChip chipRef={measureChecking} lead={<span className="as-model-spin" aria-hidden="true"><WorkSpinner label="" /></span>} label="Checking agents…" aria="Model: checking agents"
      items={why(`Checking Claude Code and Codex on “${chosen.name}”…`, { id: 'settings', label: 'Computer settings…', icon: 'computer', onSelect: () => navigate(COMPUTER_LINK) })} />
  )
  if (!chosen) return (
    <DockChip icon="asModel" label={usual.chip} aria={`Model: ${usual.name}`} minWidth={minWidth}
      items={why('Add a computer to choose a model.', { id: 'add', label: 'Add computer…', icon: 'computerAdd', onSelect: onAdd })} />
  )
  if (!agentIds.length) return (
    <DockChip icon="asModel" label="No agent ready" aria="Model: no agent ready" minWidth={minWidth}
      items={why(`No agent is ready on “${chosen.name}”.`, { id: 'setup', label: 'Set up an agent…', icon: 'computer', onSelect: onAdd })} />
  )
  const items = agentIds.flatMap(id => [
    { header: AGENTS[id].label },
    ...AGENTS[id].models.map(m => ({
      id: `${id}-${m.value}`, label: m.label, radio: true, checked: runsWith === id && runs.value === m.value,
      onSelect: () => onPick(id, m.value),
    })),
  ])
  return (
    <DockChip icon="asModel" label={offered ? modelShortName(runs.value) ?? runs.label : usual.chip} minWidth={minWidth}
      aria={`Model: ${offered ? runs.label : usual.name}`} items={items} />
  )
}
