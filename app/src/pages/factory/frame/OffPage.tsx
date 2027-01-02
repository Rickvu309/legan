import { useEffect, useState } from 'react'
import { Avatar, Button, Crumbs, Inline, Panel, SettingsCard, SettingsPage, SettingsRow, SettingsSection, Text, Toggle, toast } from '../../../design-system/index.ts'
import { useAccounts } from '../../../lib/accounts/accounts.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { hasFactory, officeOpen } from '../../../lib/available.ts'
import { personRole } from '../../../lib/teamState.ts'
import { useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { AccountAside } from './AccountAside.tsx'
import { setFactory, turnOnOnce, turnsItselfOn, undecided } from './factorySwitch.ts'
import { needs } from './needs.ts'
import { TASK_APP, TASK_NAME } from './paths.ts'
import '../settings/settings.css'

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

function WhoToAsk({ ownerOnly }: { ownerOnly: boolean }) {
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const shared = useStore(s => !!s.workspace.isShared || s.people.length > 1)
  const office = useStore(officeOpen)
  const contacts = people.filter(person => person.id !== me && person.name)
    .map(person => ({ person, role: personRole(person, shared) }))
    .filter(({ role }) => role === 'Owner' || (!ownerOnly && role === 'Admin'))
    .sort((a, b) => Number(b.role === 'Owner') - Number(a.role === 'Owner')).slice(0, 3)
  return (
    <SettingsSection>
      {contacts.length > 0 && <SettingsCard flush>
        {contacts.map(({ person, role }) => <SettingsRow key={person.id} size="sm"
          label={<Inline as="span"><Avatar person={person} size={24} /><Text tone="heading">{person.name}</Text></Inline>}
          control={role} />)}
      </SettingsCard>}
      {office && <Inline><Button to={TASK_APP} icon="back">Back to {TASK_NAME}</Button></Inline>}
    </SettingsSection>
  )
}

export function OffPage() {
  const workspace = useStore(s => s.workspace.name)
  const closed = useStore(s => s.workspaceFactoryMembers === false)
  const office = useStore(officeOpen)
  const turnsOn = useStore(turnsItselfOn)
  const waits = useStore(undecided)
  useEffect(() => { if (turnsOn) turnOnOnce() }, [turnsOn])
  const known = useAccess()
  const access = waits ? null : known
  const accounts = useAccounts()
  const title = access ? (access.mayUse ? 'Factory is off' : 'You don’t have Factory') : office ? 'Factory' : undefined
  const description = access?.mayUse
    ? access.mayEnable ? `Turn it on for every project in ${workspace}. ${needs(accounts)}` : `Ask the Owner to turn it on for ${workspace}.`
    : access && (closed ? `In ${workspace}, only the Owner can use Factory for now.` : `Ask the Owner or an Admin of ${workspace} to turn it on for you.`)
  return (
    <>
      <AccountAside />
      <Panel title={<Crumbs items={[...office ? [{ label: workspace, to: TASK_APP }] : [], { label: 'Factory' }]} />}>
        <SettingsPage className="fac-off" title={title} aria-busy={access === null || undefined} description={description ?? undefined}>
          {access && !access.mayEnable && <WhoToAsk ownerOnly={closed || access.mayUse} />}
          {access?.mayUse && access.mayEnable && (
            <SettingsCard flush>
              <SettingsRow icon="facWorkOrders" label="Enable Factory"><Toggle size="lg" checked={false} label="Enable Factory" onChange={turnOn} /></SettingsRow>
            </SettingsCard>
          )}
        </SettingsPage>
      </Panel>
    </>
  )
}
