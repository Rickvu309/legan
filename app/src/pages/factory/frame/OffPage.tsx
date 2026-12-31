import { useEffect, useState } from 'react'
import { Crumbs, Panel, SettingsCard, SettingsPage, SettingsRow, Toggle, toast } from '../../../design-system/index.ts'
import { useAccounts } from '../../../lib/accounts/accounts.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { update, useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { needs } from './needs.ts'
import { TASK_APP } from './paths.ts'
import '../settings/settings.css'

const setFactory = (enabled: boolean) => update(s => ({ settings: { ...s.settings, features: { ...s.settings.features, factory: { ...s.settings.features?.factory, enabled } } } }))

function turnOn() {
  setFactory(true)
  toast('Factory enabled', { action: 'Undo', onAction: () => setFactory(false), replaceKey: 'factory-on' })
}

function useMayEnable(): boolean | null {
  const [may, setMay] = useState<boolean | null>(null)
  const role = useStore(s => s.workspace.role)
  const shared = useStore(s => s.workspace.isShared)
  useEffect(() => {
    if (shared && role && role !== 'Owner') { setMay(false); return }
    let here = true
    factoryApi().access().then(
      ({ mayEnable = true }) => { if (here) setMay(mayEnable) },
      error => { if (here) setMay(!(error instanceof ApiError && (error.status === 403 || error.status === 404))) },
    )
    return () => { here = false }
  }, [shared, role])
  return may
}

export function OffPage() {
  const workspace = useStore(s => s.workspace.name)
  const may = useMayEnable()
  const accounts = useAccounts()
  return (
    <Panel title={<Crumbs items={[{ label: workspace, to: TASK_APP }, { label: 'Factory' }]} />}>
      <SettingsPage className="fac-off" title="Factory is off" aria-busy={may === null || undefined}
        {...(may !== null && { description: `${may ? `Turn it on for every project in ${workspace}.` : `Ask someone who manages ${workspace} to turn on Factory.`} ${needs(accounts)}` })}>
        {may && (
          <SettingsCard flush>
            <SettingsRow icon="facWorkOrders" label="Enable Factory"><Toggle size="lg" checked={false} label="Enable Factory" onChange={turnOn} /></SettingsRow>
          </SettingsCard>
        )}
      </SettingsPage>
    </Panel>
  )
}
