import type { OrgPerson, Person } from '../../../../shared/index.ts'

type Named = Pick<Person, 'id' | 'name'>

export function personFacts(person: Pick<Person, 'joined'>, info: Partial<OrgPerson> | undefined, people: readonly Named[]): { joined: string | null; reportsTo: Named | 'None' | null } {
  return {
    joined: person.joined || info?.joined || null,
    reportsTo: info?.reportsTo === null ? 'None' : people.find(one => one.id === info?.reportsTo) ?? null,
  }
}
