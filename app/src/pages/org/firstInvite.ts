import type { Person, PersonRole } from '../../../../shared/index.ts'

export const saysWhatTheySee = ({ people, me, role }: { people: readonly Pick<Person, 'id'>[]; me: string; role: PersonRole }): boolean =>
  role !== 'Guest' && people.every(person => person.id === me)
