import type { Hub } from '../../../../shared/index.ts'
import { Button, Icon, SettingsCard, SettingsRow, SettingsSection } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import { hubView, signInsOn, type HubView } from './hubFacts.ts'
import { lastUse } from './countsLater.ts'
import { State } from './hubParts.tsx'
import { thisWeek, weekLine } from './hubTokens.ts'
import { useCountsAfter, useHubWeek, type WeekRead } from './hubUsage.tsx'
import { UsedHubRow } from './hubUsed.tsx'
import { useMayHaveHub } from './mayHave.ts'
import { useMyComputers, useMyHubUses, useMyHubs } from './mine.ts'
import { HUB_SETUP, hubPath } from './moved.ts'

const Setup = () => (
  <SettingsCard flush>
    <SettingsRow className="pc-row" label="One set of accounts for several computers" description="A hub keeps your AI accounts on one computer. It’s useful when you want several computers to use those accounts over Tailscale.">
      <Button size="sm" to={HUB_SETUP}>Set up a hub</Button>
    </SettingsRow>
  </SettingsCard>
)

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
  const { open: mayHave } = useMayHaveHub(!hubs.length && computers.length > 0)
  const starts = !hubs.length && mayHave && computers.length > 0
  if (!hubs.length && !uses.length && !starts) return null
  return (
    <SettingsSection className="s-section" title="Hub">
      {(hubs.length > 0 || uses.length > 0) && (
        <SettingsCard flush>
          {hubs.map(hub => <HubRow key={hub.id} hub={hub} view={hubView(hub, computers, undefined, signInsOn(hub, accounts))} />)}
          {uses.map(use => <UsedHubRow key={use.id} use={use} />)}
        </SettingsCard>
      )}
      {starts && <Setup />}
    </SettingsSection>
  )
}
