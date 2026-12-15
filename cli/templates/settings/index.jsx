import { useId } from 'react'
import { Panel, SettingsCard, SettingsRow, SettingsSection, Stack, Text, Toggle } from '../../design-system'
import { update, useStore } from '../../lib/store.js'
import { storeKey } from './data.js'
import feature from './feature.json'

export const routes = [
  { path: feature.to, area: 'home', layout: 'home', Component: __FEATURE__Page },
]

function __FEATURE__Page() {
  const prefix = useId()
  const teams = useStore(state => state.teams)
  const enabled = useStore(state => state[storeKey])
  const count = teams.filter(team => enabled.includes(team.id)).length

  function toggle(id, checked) {
    update(state => ({
      [storeKey]: checked ? [...state[storeKey], id] : state[storeKey].filter(key => key !== id),
    }))
  }

  return (
    <Panel title={<Text tone="heading" weight="medium" truncate>{feature.label}</Text>}>
      <Stack padding={5} style={{ maxWidth: 680, marginInline: 'auto' }}>
        <SettingsSection title="Teams" description={'Enabled for ' + count + ' of ' + teams.length}>
          <SettingsCard>
            {teams.map(team => (
              <SettingsRow key={team.id} label={team.name} htmlFor={prefix + team.id}
                control={<Toggle id={prefix + team.id} label={team.name} checked={enabled.includes(team.id)}
                  onChange={checked => toggle(team.id, checked)} />} />
            ))}
          </SettingsCard>
        </SettingsSection>
      </Stack>
    </Panel>
  )
}
