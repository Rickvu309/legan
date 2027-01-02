import { Button, EmptyState, Panel, SettingsCard, SettingsPage, SettingsRow, Spinner, Stack, useHotkey } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { endDate, InvitationActions, ShareInstructions, type usePendingInvitations } from './Invitations.tsx'
import { factoryOf } from './memberRows.ts'
import { PlaceCrumbs } from './PlaceCrumbs.tsx'

export function InvitationSettings({ id, list, retry }: { id: string } & ReturnType<typeof usePendingInvitations>) {
  const factory = useStore(s => s.workspaceFactoryMembers === true)
  const workspace = useStore(s => s.workspace.name)
  useHotkey('escape', () => navigate('/members'))
  const item = Array.isArray(list) ? list.find(one => one.id === id) : undefined
  if (!item) return (
    <Panel className="account-page" title={<PlaceCrumbs below="Invitation" />} aria-busy={list === 'loading' || undefined}>
      {list === 'loading' ? <Stack padding={8} align="center"><Spinner label="Loading the invitation" /></Stack>
        : list === 'failed' ? <EmptyState title="Couldn’t load the invitation" text="Check your connection, then try again."><Button kind="primary" onClick={retry}>Try again</Button></EmptyState>
        : <EmptyState title="This invitation is closed" text="It was accepted or withdrawn, or it expired."><Button kind="primary" to="/members">View members</Button></EmptyState>}
    </Panel>
  )
  return (
    <Panel className="account-page" title={<PlaceCrumbs below={item.address} />}>
      <SettingsPage title={item.address} description={`Invited to ${workspace}, and hasn’t joined yet.`}>
        <SettingsCard flush>
          <SettingsRow label="Role" control={item.role} />
          {factory && <SettingsRow label="Factory" control={factoryOf(item.role, item.factory)} />}
          <SettingsRow label="Invited by" control={item.inviter || 'Unknown'} />
          <SettingsRow label="Expires" control={<time className="setlist-value" dateTime={item.ends}>{endDate.format(new Date(item.ends))}</time>} />
        </SettingsCard>
        <div className="mem-share"><ShareInstructions address={item.address} /><InvitationActions item={item} detail /></div>
      </SettingsPage>
    </Panel>
  )
}
