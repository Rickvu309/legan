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
import { useMyComputers, useMyHubPlan, useMyHubUses, useMyHubs, useMySetup } from './mine.ts'
import { HUB_SETUP, hubPath } from './moved.ts'

const Setup = ({ at, moves }: { at: string | undefined; moves: boolean }) => (
  <SettingsCard flush>
    <SettingsRow className="pc-row" label={at ? moves ? 'Your new hub isn’t ready yet' : 'Your hub isn’t ready yet' : 'One set of accounts for several computers'} description={at ? 'Legan keeps what you chose, so you can go on where you stopped.' : 'A hub keeps your AI accounts on one computer. It’s useful when you want several computers to use those accounts over Tailscale.'}>
      <Button size="sm" to={at ? hubPath(at) : HUB_SETUP}>{at ? 'Continue setup' : 'Set up a hub'}</Button>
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
  const setup = useMySetup()
  const plan = useMyHubPlan()
  const accounts = useStore(s => s.agentAccounts)
  const { open: mayHave } = useMayHaveHub(!hubs.length && !setup && computers.length > 0)
  const starts = !!setup || (!hubs.length && computers.length > 0 && mayHave)
  if (!hubs.length && !uses.length && !starts) return null
  return (
    <SettingsSection className="s-section" title="Hub">
      {(hubs.length > 0 || uses.length > 0) && (
        <SettingsCard flush>
          {hubs.map(hub => <HubRow key={hub.id} hub={hub} view={hubView(hub, computers, undefined, signInsOn(hub, accounts))} />)}
          {uses.map(use => <UsedHubRow key={use.id} use={use} />)}
        </SettingsCard>
      )}
      {starts && <Setup at={setup} moves={!!plan?.from} />}
    </SettingsSection>
  )
}
