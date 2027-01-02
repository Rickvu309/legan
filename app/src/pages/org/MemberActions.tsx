import { useState } from 'react'
import type { Person } from '../../../../shared/index.ts'
import { ConfirmDialog, confirmDialog, openDialog, Stack, Text, toast, Toggle } from '../../design-system/index.ts'
import { api, remote } from '../../lib/remote/index.ts'
import { getState, useStore } from '../../lib/store.ts'
import { personRole } from '../../lib/teamState.ts'
import { leavingBehind, memberAction, membershipError } from './membership.ts'

const changing = new Set<string>()

export const revisionOf = (person: Person) => remote()?.copy('people', person.id)?.rev

export const roleNote = (person: Person): string => person.role === 'Admin' ? 'Changing to Member withdraws their invitations.' : 'Admins can invite and remove people.'

export const roleNotice = (person: Person) => <p className="member-role-notice">{roleNote(person)}</p>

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
  const left = ([['Teams without a lead', lost.teams], ['Projects without a lead', lost.projects], ['Private teams without members', lost.empty]] as const).filter(([, names]) => names.length)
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
    <ConfirmDialog width={460} tone="danger" title={leave ? 'Leave ' + workspace.name + '?' : 'Remove ' + person.name + '?'}
      confirm={leave ? 'Leave workspace' : 'Remove member'} confirmDisabled={!allowed} onConfirm={confirm} onClose={() => close()}>
      <Stack gap={4}>
        <Stack>
          <Text as="p">{leave ? 'You’ll need a new invitation to return. Your unfinished jobs stop.' : person.name + ' loses access to ' + workspace.name + '. Their unfinished jobs stop.'}</Text>
          {person.role === 'Admin' && <Text as="p">{leave ? 'Your' : 'Their'} open invitations are withdrawn.</Text>}
          <Text as="p">{leave ? 'Your work stays, but nobody can open your private documents.' : 'Their work stays, but nobody can open their private documents.'}</Text>
        </Stack>
        {left.length > 0 && <Stack as="dl" gap={2}>
          {left.map(([label, names]) => <Stack key={label} gap={0.5}>
            <Text as="dt" tone="muted" size="xs">{label}</Text>
            <Text as="dd" tone="heading">{names.join(', ')}</Text>
          </Stack>)}
        </Stack>}
        {changed && <Text as="p" role="alert" tone="error">Membership changed. Close and check again.</Text>}
      </Stack>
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

export const showsFactory = (state: ReturnType<typeof getState>) =>
  state.workspaceInvites !== undefined && state.workspaceFactoryMembers === true && (state.workspace.role === 'Owner' || state.workspace.role === 'Admin')

export function FactoryCell({ person, tabIndex, size = 'sm' }: { person: Person; tabIndex?: number; size?: 'sm' | 'lg' }) {
  const editable = useStore(s => memberAction(s.workspace.role, s.session.me, person.id) === 'manage')
  const [saving, setSaving] = useState<boolean | null>(null)
  const role = personRole(person, true)
  if (role === 'Owner' || role === 'Admin') return <span className="mem-muted">Always on</span>
  if (role !== 'Member') return null
  const on = saving ?? person.factory === true
  const change = async (next: boolean) => {
    if (saving !== null || !editable) return
    const revision = revisionOf(person)
    if (!next && !await confirmDialog({ title: `Turn off Factory for ${person.name}?`, confirm: 'Turn off Factory', tone: 'danger',
      body: <Stack>
        <Text as="p">Their waiting and running Factory work stops.</Text>
        <Text as="p">Their finished work stays.</Text>
      </Stack> })) return
    setSaving(next)
    try {
      await api().members.setFactory(person.id, next, revision)
      if (revision === undefined) setSaving(null)
    } catch (error) {
      setSaving(null)
      toast(membershipError(error))
    }
  }
  return <span className="mem-factory" aria-busy={saving !== null || undefined} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <Toggle size={size} checked={on} disabled={!editable || saving !== null} tabIndex={tabIndex} label={`Factory for ${person.name}`} onChange={next => void change(next)} />
    {saving !== null && <span className="mem-muted" role="status">Saving…</span>}
  </span>
}
