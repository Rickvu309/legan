import type { AgentSignature, InboxItem } from '../../../../shared/index.ts'
import { useDisplayPeople } from '../presentation.ts'
import './byline.css'

export const AGENT_ICON = 'connection'

export const byline = (person: string, agent?: AgentSignature): string => (agent ? `${agent.name} for ${person}` : person)

export const Byline = ({ person, agent }: { person: string; agent: AgentSignature }) => <><span className="byline-agent">{agent.name}</span> for {person}</>

export function NoteLine({ note: { who, agent, line } }: { note: Pick<InboxItem, 'who' | 'agent' | 'line'> }) {
  const people = useDisplayPeople()
  return agent ? <><Byline person={people.find(p => p.id === who)?.name ?? who} agent={agent} />: {line}</> : line
}
