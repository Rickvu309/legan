import type { OrgPerson, Person } from '../../../../shared/index.ts'

export function personRole(person: Pick<Person, 'id' | 'role'>, shared: boolean) {
  return shared && person.id === 'mv' ? 'Owner' : person.role
}

const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

export function joinedDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? shortDate.format(date) : value
}

type Named = Pick<Person, 'id' | 'name'>

export function personFacts(person: Pick<Person, 'joined'>, info: Partial<OrgPerson> | undefined, people: readonly Named[]): { joined: string | null; reportsTo: Named | 'None' | null } {
  return {
    joined: joinedDate(person.joined || info?.joined || '') || null,
    reportsTo: info?.reportsTo === null ? 'None' : people.find(one => one.id === info?.reportsTo) ?? null,
  }
}
