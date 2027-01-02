import { use } from 'react'
import type { Computer } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { AGENTS, AGENT_IDS } from '../../lib/agent/computer.ts'
import { Icon, SettingsCard, SettingsRow, SettingsSection } from '../../design-system/index.ts'
import { Go } from './kit.tsx'
import { State } from './computerList.tsx'
import { ComputersPlace } from './computerFacts.ts'
import { AnswerButtons, FixFirst } from './sharing.tsx'
import { asksAnswer, isShared, listLine, requestLine } from './sharingFacts.ts'

const NONE: Computer[] = []

const runs = (computer: Computer) => AGENT_IDS.filter(id => computer.agents?.some(agent => agent.id === id)).map(id => AGENTS[id].label)

function sharedState(computer: Computer) {
  if (computer.pausedAt) return <State tone="neutral">Paused</State>
  return computer.status === 'online' ? <State tone="review">Online</State> : <State tone="neutral">Offline</State>
}

function RequestRow({ computer }: { computer: Computer }) {
  const workspace = useStore(s => s.workspace.name)
  const name = useStore(s => s.people.find(person => person.id === computer.connectedBy)?.name) ?? 'Somebody'
  return <>
    <SettingsRow className="pc-row" data-part={`share-request:${computer.id}`} icon={<Icon name="people" size={16} />} label={requestLine(name, computer.name, computer.shareRequest!, workspace)}>
      <AnswerButtons computer={computer} name={computer.name} />
    </SettingsRow>
    {computer.shareBlock && <div className="share-row-fix"><FixFirst block={computer.shareBlock} /></div>}
  </>
}

function SharedRow({ computer }: { computer: Computer }) {
  const { one, jobs } = use(ComputersPlace)
  const can = runs(computer)
  const description = [listLine(computer.audience), can.length ? can.join(', ') : null].filter(Boolean).join('. ')
  return <>
    <SettingsRow className="pc-row" data-part={`computer:${computer.id}`} to={one(computer.id)} icon={<Icon name="computer" size={16} />} label={String(computer.name)} description={description && `${description}.`}>
      {sharedState(computer)}<Go />
    </SettingsRow>
    {jobs?.(computer.id)}
  </>
}

export function SharedComputers() {
  const list = useStore(s => s.computers) ?? NONE
  const asked = list.filter(asksAnswer)
  const shared = list.filter(isShared)
  if (!asked.length && !shared.length) return null
  return (
    <SettingsSection className="s-section" title="Shared computers">
      <SettingsCard flush>
        {asked.map(computer => <RequestRow key={`asked:${computer.id}`} computer={computer} />)}
        {shared.map(computer => <SharedRow key={computer.id} computer={computer} />)}
      </SettingsCard>
    </SettingsSection>
  )
}
