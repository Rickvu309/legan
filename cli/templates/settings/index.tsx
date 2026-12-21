import { useId } from 'react'
import {
  EmptyState, Panel, Select, SettingsCard, SettingsPage, SettingsRow,
  SettingsSection, Stack, Toggle, toast,
} from '../../design-system/index.ts'
import type { AppState } from '../../lib/store.ts'
import { useStore } from '../../lib/store.ts'
import { prefsOf, setPrefs } from './data.ts'
import feature from './feature.json' with { type: 'json' }

type Team = AppState['teams'][number]

const CADENCE_OPTIONS = [
  { value: 'daily', label: 'Daily summary' },
  { value: 'weekly', label: 'Weekly summary' },
  { value: 'off', label: 'Off' },
]

export const routes = [
  { path: feature.to, area: 'home', layout: 'home', Component: __FEATURE__Page },
]

function __FEATURE__Page() {
  const prefix = useId()
  const teams = useStore(state => state.teams)
  const prefs = useStore(prefsOf)
  const count = teams.filter(team => prefs.teams.includes(team.id)).length

  function setDigest(digest: string) {
    setPrefs(prefs => ({ ...prefs, digest }))
    const option = CADENCE_OPTIONS.find(item => item.value === digest)
    toast('Summary cadence set to ' + (option?.label || digest))
  }

  function toggleMentions(mentions: boolean) {
    setPrefs(prefs => ({ ...prefs, mentions }))
    toast(mentions ? 'Direct mention alerts enabled' : 'Direct mention alerts muted')
  }

  function toggleTeam(team: Team, checked: boolean) {
    setPrefs(prefs => ({
      ...prefs,
      teams: checked ? [...prefs.teams, team.id] : prefs.teams.filter(id => id !== team.id),
    }))
    toast((checked ? 'Enabled ' : 'Disabled ') + feature.label.toLowerCase() + ' for ' + team.name)
  }

  return (
    <Panel title={feature.label}>
      <Stack padding={4}>
        <SettingsPage title={feature.label}
          description={'Manage ' + feature.label.toLowerCase() + ' delivery and team defaults.'}>
          <SettingsSection title="Delivery">
            <SettingsCard>
              <SettingsRow label="Summary cadence" description="How often workspace updates are sent."
                control={(
                  <Select variant="field" ariaLabel="Summary cadence" options={CADENCE_OPTIONS}
                    value={prefs.digest} onChange={setDigest} />
                )} />
              <SettingsRow label="Direct mentions" description="Notify immediately when someone mentions you."
                htmlFor={prefix + '-mentions'}
                control={(
                  <Toggle id={prefix + '-mentions'} label="Direct mentions"
                    checked={prefs.mentions} onChange={toggleMentions} />
                )} />
            </SettingsCard>
          </SettingsSection>
          <SettingsSection title="Teams" description={'Enabled for ' + count + ' of ' + teams.length}>
            {teams.length === 0 ? (
              <EmptyState variant="compact" title="No teams yet"
                text="Create a team to configure team-level preferences." />
            ) : (
              <SettingsCard>
                {teams.map(team => (
                  <SettingsRow key={team.id} label={team.name} htmlFor={prefix + '-' + team.id}
                    control={(
                      <Toggle id={prefix + '-' + team.id} label={team.name}
                        checked={prefs.teams.includes(team.id)}
                        onChange={checked => toggleTeam(team, checked)} />
                    )} />
                ))}
              </SettingsCard>
            )}
          </SettingsSection>
        </SettingsPage>
      </Stack>
    </Panel>
  )
}
