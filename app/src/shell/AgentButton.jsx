import { Button } from '../design-system'
import { useStore } from '../lib/store.js'
import { actions } from './actions.js'

export function AgentButton({ context, onOpen, className = '' }) {
  const open = useStore(s => !!s.agentPanel)
  const toggle = () => open ? actions.askLegan?.() : context ? actions.askLegan?.(undefined, context) : onOpen ? onOpen() : actions.askLegan?.()
  return (
    <Button className={'as-agent-trigger ' + className} icon="agent" aria-label="Agent"
      aria-expanded={open} aria-controls={open ? 'legan-agent' : undefined} onClick={toggle}>
      <span className="agent-label">Agent</span>
    </Button>
  )
}
