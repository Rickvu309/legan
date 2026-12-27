import type { Person } from '../../../../shared/index.ts'

export function personNamesById(people: readonly Pick<Person, 'id' | 'name'>[]) {
  const names = new Map<string | null, string>()
  for (const person of people) if (!names.has(person.id)) names.set(person.id, person.name)
  return names
}
