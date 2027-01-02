import type { Hub } from '../../../../shared/index.ts'
import { Icon, SettingsCard, SettingsRow, SettingsSection } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import { hubView, signInsOn, type HubView } from './hubFacts.ts'
import { lastUse } from './countsLater.ts'
import { State } from './hubParts.tsx'
import { thisWeek, weekLine } from './hubTokens.ts'
import { useCountsAfter, useHubWeek, type WeekRead } from './hubUsage.tsx'
import { UsedHubRow } from './hubUsed.tsx'
import { useMyComputers, useMyHubUses, useMyHubs } from './mine.ts'
import { hubPath } from './moved.ts'

const withRequests = ({ state, line }: HubView, { answer }: WeekRead): string => state === 'online' && answer?.week ? `${line} ${weekLine(answer.week)}`.trim() : line

function HubRow({ hub, view }: { hub: Hub; view: HubView }) {
  const { id, name, tone, label } = view
  const week = useHubWeek(id, thisWeek(), 'usage', `${useCountsAfter(lastUse(hub.callers, hub.guests))}`)
  return <SettingsRow className="pc-row" to={hubPath(id)} label={`Hub on ${name}`} description={withRequests(view, week)}><State tone={tone} label={label} /><Icon name="chevronRight" /></SettingsRow>
}

export function HubHome() {
  const computers = useMyComputers()
  const hubs = useMyHubs()
  const uses = useMyHubUses()
  const accounts = useStore(s => s.agentAccounts)
  if (hubs.length < 2 && !uses.length) return null
  return (
    <SettingsSection className="s-section" title="Hubs">
      <SettingsCard flush>
        {hubs.map(hub => <HubRow key={hub.id} hub={hub} view={hubView(hub, computers, undefined, signInsOn(hub, accounts))} />)}
        {uses.map(use => <UsedHubRow key={use.id} use={use} />)}
      </SettingsCard>
    </SettingsSection>
  )
}
