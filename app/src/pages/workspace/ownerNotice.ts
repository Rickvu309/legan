import type { Person } from '../../../../shared/index.ts'

export function ownerNotice(wanted: unknown, owner: unknown, people: readonly Pick<Person, 'id' | 'first'>[]): string {
  const [mine, now] = [wanted, owner].map(id => people.find(person => person.id === id)?.first ?? 'someone else')
  return `Owner is ${now}, not ${mine}`
}
