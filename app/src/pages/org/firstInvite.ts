import type { Person, PersonRole } from '../../../../shared/index.ts'

export const saysWhatTheySee = ({ people, me, role }: { people: readonly Pick<Person, 'id'>[]; me: string; role: PersonRole }): boolean =>
  role !== 'Guest' && people.every(person => person.id === me)

export const invitationWarning = 'Colleagues can read work, including earlier work, about projects, issues and documents they can open. Your own chats with Legan stay with you.'

export function invitationName(name: string, email?: string) {
  const fold = (value: string) => value.normalize('NFC').toLowerCase().replace(/[\s._-]/g, '')
  return email && fold(name) === fold(email.split('@')[0]!) ? '' : name
}

export const needsName = (role: string | undefined, alone: boolean, pending: number) =>
  role === 'Owner' && alone && pending === 0
