import { useEffect, useState } from 'react'
import { Crumbs, Panel, SettingsCard, SettingsPage, SettingsRow, Toggle, toast } from '../../../design-system/index.ts'
import { update, useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { TASK_APP } from './paths.ts'
import '../settings/settings.css'

const setFactory = (enabled: boolean) => update(s => ({ settings: { ...s.settings, features: { ...s.settings.features, factory: { ...s.settings.features?.factory, enabled } } } }))

function turnOn() {
  setFactory(true)
  toast('Factory enabled', { action: 'Undo', onAction: () => setFactory(false), replaceKey: 'factory-on' })
}

function useMayEnable(): boolean | null {
  const [may, setMay] = useState<boolean | null>(null)
  useEffect(() => {
    let here = true
    factoryApi().access().then(({ mayEnable = true }) => { if (here) setMay(mayEnable) }, () => { if (here) setMay(true) })
    return () => { here = false }
  }, [])
  return may
}

const NEEDS = 'You can plan right away. A build needs a Mac or a Linux computer you own, with Claude Code or Codex signed in.'

export function OffPage() {
  const workspace = useStore(s => s.workspace.name)
  const may = useMayEnable()
  return (
    <Panel title={<Crumbs items={[{ label: workspace, to: TASK_APP }, { label: 'Factory' }]} />}>
      <SettingsPage className="fac-off" title="Factory is off" aria-busy={may === null || undefined}
        {...(may !== null && { description: `${may ? `Turn it on for every project in ${workspace}.` : `Ask someone who manages ${workspace} to turn on Factory.`} ${NEEDS}` })}>
        {may && (
          <SettingsCard flush>
            <SettingsRow icon="facWorkOrders" label="Enable Factory"><Toggle size="lg" checked={false} label="Enable Factory" onChange={turnOn} /></SettingsRow>
          </SettingsCard>
        )}
      </SettingsPage>
    </Panel>
  )
}
