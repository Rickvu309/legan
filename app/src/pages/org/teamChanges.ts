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
