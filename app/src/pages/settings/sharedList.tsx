import { use } from 'react'
import type { Computer } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { AGENTS, AGENT_IDS } from '../../lib/agent/computer.ts'
import { SettingsCard, SettingsRow, SettingsSection, Text } from '../../design-system/index.ts'
import { Go } from './kit.tsx'
import { ComputerState } from './computers.tsx'
import { ComputersPlace } from './computerFacts.ts'
import { RequestRow } from './sharing.tsx'
import { asksAnswer, isShared, listLine } from './sharingFacts.ts'

const NONE: Computer[] = []

const runs = (computer: Computer) => AGENT_IDS.filter(id => computer.agents?.some(agent => agent.id === id)).map(id => AGENTS[id].label)

function SharedRow({ computer }: { computer: Computer }) {
  const { one, jobs } = use(ComputersPlace)
  const can = runs(computer)
  const description = [listLine(computer.audience), can.length ? can.join(', ') : null].filter(Boolean).join('. ')
  return <>
    <SettingsRow className="pc-row" data-part={`computer:${computer.id}`} to={one(computer.id)} icon="computer" label={<Text tone="heading">{String(computer.name)}</Text>} description={description && <Text variant="caption" tone="muted">{description}.</Text>}>
      <ComputerState computer={computer} /><Go />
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
        {asked.map(computer => <RequestRow inList key={`asked:${computer.id}`} computer={computer} />)}
        {shared.map(computer => <SharedRow key={computer.id} computer={computer} />)}
      </SettingsCard>
    </SettingsSection>
  )
}
