import type { AgentSignature, InboxItem } from '../../../../shared/index.ts'
import { useDisplayPeople } from '../presentation.ts'
import { Icon } from '../../design-system/index.ts'
import './byline.css'

export const AGENT_ICON = 'connection'

export const AgentMark = ({ size }: { size: number }) => <span className="byline-mark" style={{ width: size, height: size }}><Icon name={AGENT_ICON} size={size > 18 ? 16 : 12} /></span>

export const byline = (person: string, agent?: AgentSignature): string => (agent ? `${agent.name} for ${person}` : person)

export const Byline = ({ person, agent }: { person: string; agent: AgentSignature }) => <><span className="byline-agent">{agent.name}</span> for {person}</>

export function NoteLine({ note: { who, agent, line } }: { note: Pick<InboxItem, 'who' | 'agent' | 'line'> }) {
  const people = useDisplayPeople()
  return agent ? <><Byline person={people.find(p => p.id === who)?.name ?? who} agent={agent} />: {line}</> : line
}
