import type { Person, Team } from '../../../../shared/index.ts'

export function teamMemberships(teams: readonly Pick<Team, 'id' | 'members' | 'archived'>[]) {
  const live = teams.filter(team => !team.archived)
  const counts = new Map<string, number>()
  for (const team of live) {
    for (const id of new Set(team.members)) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return { live, teamsOf: (person: Pick<Person, 'id'>) => counts.get(person.id) ?? 0 }
}
