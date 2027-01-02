import type { PersonRole } from '../../../../shared/index.ts'
import { besideOthers } from '../../lib/rights/rights.ts'
import { uid, type AppState } from '../../lib/store.ts'

export function joinTeam(s: AppState, id: string, me: string, join: boolean): Partial<AppState> {
  const team = s.teams.find(one => one.id === id)
  if (!join && !team?.members) return {}
  const membersOf = (list: readonly string[]) => join ? [...new Set([...list, me])] : list.filter(m => m !== me)
  const teams = s.teams.map(t => t.id === id ? { ...t, joined: join, ...(t.members && { members: membersOf(t.members) }) } : t)
  if (!team?.members || besideOthers(s)) return { teams }
  return {
    teams,
    people: s.people.map(p => p.id === me ? { ...p, teams: join ? [...new Set([...p.teams, id])] : p.teams.filter(x => x !== id) } : p),
    teamActivity: { ...s.teamActivity, [id]: [{ id: uid('ta'), who: me, text: join ? 'joined the team' : 'left the team', sub: team?.name ?? '', time: 'Now' }, ...(s.teamActivity?.[id] || [])] },
  }
}

export const startTeam = (s: AppState, id: string, members: readonly string[]): Partial<AppState> => besideOthers(s) ? {} : {
  people: s.people.map(p => members.includes(p.id) ? { ...p, teams: [...new Set([...p.teams, id])] } : p),
  teamActivity: { ...s.teamActivity, [id]: [] },
}

type Switched = ReadonlyMap<string, boolean>
type Access = { people: { id: string; role: PersonRole; teams?: string[] }[]; teams: { id: string; members?: string[] }[] }

const listed = (list: readonly string[], id: string, isIn: boolean) => (list.includes(id) === isIn ? list : isIn ? [...list, id] : list.filter(one => one !== id))

export function accessSaved<S extends Access>({ people, teams }: S, id: string, me: string, switched: Switched): Pick<S, 'people' | 'teams'> {
  const known = new Set(teams.filter(team => team.members).map(team => team.id))
  const inTeams = (own: readonly string[]) => [...switched].filter(([team]) => known.has(team)).reduce<readonly string[]>((list, [team, isIn]) => listed(list, team, isIn), own)
  return {
    people: people.map(person => (person.id === id ? { ...person, teams: inTeams(person.teams ?? []) } : person)),
    teams: teams.map(team => {
      const isIn = switched.get(team.id)
      return isIn === undefined || !team.members ? team : { ...team, members: listed(team.members, id, isIn), ...(id === me && { joined: isIn }) }
    }),
  } as Pick<S, 'people' | 'teams'>
}
