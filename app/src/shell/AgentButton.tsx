import { Button, IconButton, Tooltip, useHasRail, useHotkey } from '../design-system/index.ts'
import { useStore } from '../lib/store.ts'
import { actions } from './actions.ts'
import type { AppState } from '../lib/store.ts'

type AgentContext = NonNullable<AppState['workDraft']>

type AgentButtonProps = { context?: AgentContext; onOpen?: () => void; className?: string }

export function AgentButton({ context, onOpen, className = '' }: AgentButtonProps) {
  const open = useStore(s => !!s.agentPanel)
  const rail = useHasRail()
  const toggle = () => open ? actions.askLegan?.() : context ? actions.askLegan?.(undefined, context) : onOpen ? onOpen() : actions.askLegan?.()
  useHotkey('mod+j', toggle, { allowInInput: true })
  if (!rail) return <IconButton icon="sidebar" className="as-agent-trigger fac-agent" label="Agent" keys="Mod J" aria-expanded={open} aria-controls={open ? 'legan-agent' : undefined} onClick={toggle} />
  return (
    <Tooltip label="Agent" keys="Mod J">
      <Button className={'as-agent-trigger ' + className} icon="agent" aria-label="Agent"
        aria-expanded={open} aria-controls={open ? 'legan-agent' : undefined} onClick={toggle}>
        <span className="agent-label">Agent</span>
      </Button>
    </Tooltip>
  )
}
