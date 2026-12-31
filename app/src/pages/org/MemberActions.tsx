import { useState } from 'react'
import type { Person } from '../../../../shared/index.ts'
import { ConfirmDialog, openDialog, toast } from '../../design-system/index.ts'
import { api, remote } from '../../lib/remote/index.ts'
import { getState, useStore } from '../../lib/store.ts'
import { leavingBehind, memberAction, membershipError } from './membership.ts'

const changing = new Set<string>()

export const revisionOf = (person: Person) => remote()?.copy('people', person.id)?.rev

export function roleNotice(person: Person) {
  return <p className="member-role-notice">{person.role === 'Admin'
    ? 'As a Member, they can’t manage members, and open invitations they sent stop working.'
    : 'As an Admin, they can invite people, change roles and remove members.'}</p>
}

export function roleItems(person: Person) {
  const revision = revisionOf(person)
  return (['Admin', 'Member'] as const).map(role => ({
    id: role, label: role, checked: person.role === role, disabled: changing.has(person.id),
    onSelect: async () => {
      const state = getState()
      if (role === person.role || changing.has(person.id) || memberAction(state.workspace.role, state.session.me, person.id) !== 'manage') return
      changing.add(person.id)
      try {
        await api().members.setRole(person.id, role, revision)
        toast('Role changed to ' + role)
      } catch (error) {
        toast(membershipError(error))
      } finally {
        changing.delete(person.id)
      }
    },
  }))
}

function Departure({ person, revision, leave, close }: { person: Person; revision: number | undefined; leave: boolean; close: () => void }) {
  const workspace = useStore(s => s.workspace)
  const me = useStore(s => s.session.me)
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const [busy, setBusy] = useState(false)
  const lost = leavingBehind(person.id, teams, projects)
  const current = useStore(s => s.people.find(p => p.id === person.id))
  const changed = !busy && (!current || current.name !== person.name || current.role !== person.role || revisionOf(person) !== revision)
  const allowed = !changed && memberAction(workspace.role, me, person.id) === (leave ? 'leave' : 'manage')
  const confirm = async () => {
    if (!allowed || busy) return
    setBusy(true)
    try {
      await api().members.remove(person.id, revision)
      if (leave) location.replace('/')
      else toast('Member removed')
    } catch (e) {
      setBusy(false)
      throw new Error(membershipError(e), { cause: e })
    }
  }
  return (
    <ConfirmDialog width={460} tone="danger" title={leave ? 'Leave workspace?' : 'Remove ' + person.name + '?'}
      confirm={leave ? 'Leave workspace' : 'Remove'} confirmDisabled={!allowed} onConfirm={confirm} onClose={() => close()}>
      <div className="member-departure">
        <p>{leave ? 'You lose' : person.name + ' loses'} access to {workspace.name} right away.{leave && ' To come back, you need a new invitation.'}</p>
        <p>{leave ? 'Your unfinished jobs stop and your computers disconnect from this workspace.' : 'Their unfinished jobs stop and their computers disconnect from this workspace.'}</p>
        <p>Issues, projects and documents stay. {leave ? 'Documents only you could open stay closed unless you rejoin.' : 'Documents only they could open stay closed unless they rejoin.'}</p>
        {person.role === 'Admin' && <p>{leave ? 'Open invitations you sent stop working.' : 'Open invitations they sent stop working.'}</p>}
        {lost.teams.length > 0 && <p><strong>Teams without a lead</strong><br />{lost.teams.join(', ')}</p>}
        {lost.projects.length > 0 && <p><strong>Projects without a lead</strong><br />{lost.projects.join(', ')}</p>}
        {lost.empty.length > 0 && <p><strong>Private teams without members</strong><br />{lost.empty.join(', ')}</p>}
        {changed && <p role="alert">Membership changed. Close this dialog and check the member again.</p>}
      </div>
    </ConfirmDialog>
  )
}

export function memberItems(person: Person) {
  const state = getState()
  const action = memberAction(state.workspace.role, state.session.me, person.id)
  if (action === 'none') return []
  const revision = revisionOf(person)
  const leave = action === 'leave'
  return [
    ...leave ? [] : [{ id: 'role', label: 'Change role', icon: 'edit', submenu: roleItems(person), submenuProps: { footer: roleNotice(person) } }],
    { id: 'remove', label: leave ? 'Leave workspace' : 'Remove from workspace', icon: 'trash', danger: true,
      onSelect: () => openDialog(close => <Departure person={person} revision={revision} leave={leave} close={close} />) },
  ]
}
