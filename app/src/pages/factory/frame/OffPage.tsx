import { useEffect, useState } from 'react'
import { Crumbs, Panel, SettingsCard, SettingsPage, SettingsRow, Toggle, toast } from '../../../design-system/index.ts'
import { useAccounts } from '../../../lib/accounts/accounts.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { hasFactory } from '../../../lib/available.ts'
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

type Access = { mayUse: boolean; mayEnable: boolean }

const OWNER: Access = { mayUse: true, mayEnable: true }
const GIVEN: Access = { mayUse: true, mayEnable: false }

function useAccess(): Access | null {
  const [access, setAccess] = useState<Access | null>(null)
  const mine = useStore(hasFactory)
  const role = useStore(s => s.workspace.role)
  const shared = useStore(s => s.workspace.isShared)
  const known = !mine || (shared && role && role !== 'Owner')
  useEffect(() => {
    if (known) return
    let here = true
    factoryApi().access().then(
      ({ mayUse, mayEnable = true }) => { if (here) setAccess({ mayUse: mayUse ?? mayEnable, mayEnable }) },
      error => { if (here) setAccess(error instanceof ApiError && (error.status === 403 || error.status === 404) ? { mayUse: false, mayEnable: false } : OWNER) },
    )
    return () => { here = false }
  }, [known])
  if (!known) return access
  return mine ? GIVEN : { mayUse: false, mayEnable: false }
}

export function OffPage() {
  const workspace = useStore(s => s.workspace.name)
  const closed = useStore(s => s.workspaceFactoryMembers === false)
  const access = useAccess()
  const accounts = useAccounts()
  const title = access ? (access.mayUse ? 'Factory is off' : 'You don’t have Factory') : 'Factory'
  const description = access?.mayUse
    ? `${access.mayEnable ? `Turn it on for every project in ${workspace}.` : `Ask the Owner to turn it on for ${workspace}.`} ${needs(accounts)}`
    : access && (closed ? `In ${workspace}, only the Owner can use Factory for now.` : `Ask the Owner or an Admin of ${workspace} to turn it on for you.`)
  return (
    <Panel title={<Crumbs items={[{ label: workspace, to: TASK_APP }, { label: 'Factory' }]} />}>
      <SettingsPage className="fac-off" title={title} aria-busy={access === null || undefined} description={description ?? undefined}>
        {access?.mayUse && access.mayEnable && (
          <SettingsCard flush>
            <SettingsRow icon="facWorkOrders" label="Enable Factory"><Toggle size="lg" checked={false} label="Enable Factory" onChange={turnOn} /></SettingsRow>
          </SettingsCard>
        )}
      </SettingsPage>
    </Panel>
  )
}
