import { Button } from '../design-system'
import { useStore } from '../lib/store.js'
import { actions } from './actions.js'

// The same trigger anchors the drawer and receives focus when it closes.
export function AgentButton({ onOpen, className = '' }) {
  const open = useStore(s => !!s.agentPanel)
  const toggle = () => open || !onOpen ? actions.askLegan?.() : onOpen()
  return (
    <Button className={'as-agent-trigger ' + className} icon="agent" aria-label="Agent"
      aria-expanded={open} aria-controls={open ? 'legan-agent' : undefined} onClick={toggle}>
      <span className="agent-label">Agent</span>
    </Button>
  )
}
