import type { Person, PersonRole } from '../../../../shared/index.ts'

type Roster = { people: readonly Pick<Person, 'id'>[]; me: string }

const alone = ({ people, me }: Roster) => people.every(person => person.id === me)

export function ownerAlone(workspace: { role?: string }, roster: Roster) {
  return workspace.role === 'Owner' && alone(roster)
}

export const saysWhatTheySee = (roster: Roster & { role: PersonRole }): boolean =>
  roster.role !== 'Guest' && alone(roster)

export const invitationWarning = 'Colleagues can read work, including earlier work, about projects, issues and documents they can open. Your own chats with Legan stay with you.'

export function invitationName(name: string, email?: string) {
  const fold = (value: string) => value.normalize('NFC').toLowerCase().replace(/[\s._-]/g, '')
  return email && fold(name) === fold(email.split('@')[0]!) ? '' : name
}

export const needsName = (soleOwner: boolean, pending: number | null) => soleOwner && pending === 0
