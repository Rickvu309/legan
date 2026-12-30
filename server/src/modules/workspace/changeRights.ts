import { isDeepStrictEqual } from 'node:util'
import type { PersonRole } from '../../../../shared/index.ts'
import { nfc } from '../../platform/whole.ts'
import type { Reader } from './index.ts'
import { personIn, placesOf, projectPlace, soleOwner } from './reading.ts'
import { isSharingWord } from './sharingWords.ts'
import { teamAccessWrite, teamPlace } from './teamAccess.ts'

type Data = Readonly<Record<string, unknown>>
type Role = PersonRole | 'Owner'
type Workspace = Reader['workspace']
type Actor = { workspace: Workspace; person: string; role: Role | null; sole: boolean }
type Change = { op: 'put' | 'patch'; data: Data } | { op: 'delete' }
type People = { members: readonly string[]; lead: string | null }
type Teams = ReadonlyMap<string, { access: string; members: readonly string[] }>
type Decision<Fields> = { kind: 'allowed'; fields: Fields } | { kind: 'refused'; as: 'missing' | 'forbidden' }

const PROFILE = ['name', 'first', 'initials', 'title', 'color', 'username']
const VISIBLE_NAME = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}\u2800\ufff9-\ufffb]/u
function validProfileName(value: unknown, max = 64): boolean {
  if (typeof value !== 'string' || !value.isWellFormed()) return false
  const name = nfc(value).replace(/\s+/g, ' ').trim()
  return name.length > 0 && name.length <= max && VISIBLE_NAME.test(name) && !/[@\p{Bidi_Control}\p{Cc}]/u.test(name) && name.toLowerCase() !== 'legan'
}
const PLAIN = ['name', 'status', 'start', 'target', 'lead', 'health', 'priority', 'summary', 'description', 'descriptionBody', 'color', 'labels', 'milestones', 'initiative']
const MARKS = ['pinned', 'starred']
const VIEW_MARKS = ['favorite']

const missing = { kind: 'refused', as: 'missing' } as const
const forbidden = { kind: 'refused', as: 'forbidden' } as const
const allowed = <Fields>(fields: Fields) => ({ kind: 'allowed', fields }) as const

const sentIn = (change: Change): Data => (change.op === 'delete' ? {} : change.data)
const after = (stored: Data | null, change: Change, sent: Data): Data => (change.op === 'patch' ? { ...stored, ...sent } : sent)
const omit = (data: Data, fields: readonly string[]): Data => Object.fromEntries(Object.entries(data).filter(([key]) => !fields.includes(key)))
const changesOnly = (before: Data, next: Data, fields: readonly string[]) => isDeepStrictEqual(omit(before, fields), omit(next, fields))
const without = (members: readonly string[], person: string) => members.filter(id => id !== person)
const isIn = (person: string, { members, lead }: People) => lead === person || members.includes(person)

function named<Place extends People>(workspace: Workspace, place: Place | null) {
  return place && { ...place, members: [...new Set(place.members.map(one => personIn(workspace, one)))].toSorted(), lead: personIn(workspace, place.lead) }
}

function withoutMarks(marks: readonly string[], ownsMarks: boolean, stored: Data | null, change: Change): Data {
  if (ownsMarks) return sentIn(change)
  const kept = change.op === 'put' ? Object.entries(stored ?? {}).filter(([key]) => marks.includes(key)) : []
  return { ...omit(sentIn(change), marks), ...Object.fromEntries(kept) }
}

export function membershipRule(actor: Actor, target: { person: string; role: Role } | null, to: Role | null): Decision<{ role: Role | null }> {
  if (!actor.role || (!target && !to)) return missing
  const leaves = target?.person === actor.person && !to
  if (actor.role === 'Guest' && !leaves) return missing
  if (target?.role === 'Owner' || to === 'Owner' || (actor.role === 'Member' && !leaves)) return forbidden
  return allowed({ role: to })
}

export function membershipWrite(...asked: Parameters<typeof membershipRule>): ReturnType<typeof membershipRule> {
  const decision = membershipRule(...asked)
  if (asked[2] === 'Guest' && decision.kind === 'allowed') return forbidden
  return decision
}

export function profileWrite(actor: Actor, person: string, stored: Data | null, change: Change): Decision<Data> {
  const isOwners = personIn(actor.workspace, person) === actor.workspace
  if (soleOwner(actor) && !(isOwners && change.op === 'delete')) return allowed(sentIn(change))
  if (!actor.role || !stored) return missing
  if (personIn(actor.workspace, person) !== actor.person) return actor.role === 'Guest' ? missing : forbidden
  const kept = change.op === 'put' && Object.hasOwn(stored, 'teams') ? { teams: stored['teams'] } : {}
  const sent = { ...omit(sentIn(change), ['teams']), ...kept }
  const next = after(stored, change, sent)
  if (change.op !== 'delete') {
    if (Object.hasOwn(sent, 'name') && !validProfileName(next['name'])) return forbidden
    if (Object.hasOwn(sent, 'first') && !validProfileName(next['first'])) return forbidden
    if (Object.hasOwn(sent, 'initials') && !validProfileName(next['initials'], 4)) return forbidden
  }
  return change.op !== 'delete' && changesOnly(omit(stored, ['teams']), omit(next, ['teams']), PROFILE) ? allowed(sent) : forbidden
}

export function roleWrite(actor: Actor, collection: string, stored: Data | null, change: Change, teams: Teams, readable: boolean): Decision<Data> {
  if (soleOwner(actor)) return allowed(sentIn(change))
  if (!actor.role || actor.role === 'Guest') return missing
  if (collection === 'labels') {
    if (!stored && change.op === 'put') return allowed(sentIn(change))
    return actor.role === 'Owner' || actor.role === 'Admin' ? allowed(sentIn(change)) : forbidden
  }
  if (actor.role !== 'Owner' && actor.role !== 'Admin') return forbidden
  if (collection === 'templates') {
    if (stored && !readable) return missing
    if (change.op !== 'delete') {
      const teamId = after(stored, change, sentIn(change))['team']
      if (teamId !== undefined && teamId !== null && teamId !== '') {
        if (typeof teamId !== 'string') return forbidden
        const team = teams.get(teamId)
        if (!team || (team.access !== 'open' && !team.members.includes(actor.person))) return forbidden
      }
    }
  }
  return allowed(sentIn(change))
}

export function teamWrite(actor: Actor, id: string, stored: Data | null, change: Change, holds: { issues: boolean; projects: boolean }): Decision<Data> {
  const { workspace, person, role } = actor
  if (soleOwner(actor)) return allowed(sentIn(change))
  if (!role || role === 'Guest' || (!stored && change.op !== 'put')) return missing
  if (!stored && isSharingWord(id)) return forbidden
  const before = named(workspace, teamPlace(stored))
  const isOpen = before?.access === 'open'
  const isInside = !!before && isIn(person, before)
  const isLead = before?.lead === person
  if (stored && role !== 'Owner' && !isOpen && !isInside) return missing
  const manages = !stored || isLead || (isOpen ? role !== 'Member' : isInside && (role === 'Owner' || !before.lead))
  if (change.op === 'delete') {
    const isFree = isOpen && role !== 'Member'
    return manages && (isFree || !(holds.issues || holds.projects)) ? allowed({}) : forbidden
  }
  const sent = omit(withoutMarks(MARKS, role === 'Owner', stored, change), ['joined'])
  const kept = Object.hasOwn(sent, 'access') || !stored || !Object.hasOwn(stored, 'access') ? {} : { access: stored['access'] }
  const setting = stored && !before ? kept : teamAccessWrite(stored, sent, manages)
  const fields = { ...sent, ...setting }
  const next = after(stored, change, fields)
  const place = named(workspace, teamPlace(next))
  if (!setting || !place) return forbidden
  const staysIn = isIn(person, place)
  if (place.access !== 'open' && !place.members.length && !place.lead) return forbidden
  if ((!before || (isOpen && place.access !== 'open')) && !staysIn) return forbidden
  const leavesList = !!before?.members.includes(person) && !place.members.includes(person)
  if (leavesList && place.lead === person) return forbidden
  if (isLead && !staysIn && !(place.lead && place.members.includes(place.lead))) return forbidden
  if (manages || !before) return allowed(fields)
  const isOwnPlace = changesOnly(omit(stored ?? {}, ['joined']), omit(next, ['joined']), ['members', 'access', ...MARKS]) &&
    isDeepStrictEqual(without(before.members, person), without(place.members, person))
  return isOwnPlace ? allowed(fields) : forbidden
}

export function entersTeam(actor: Actor, stored: Data | null, next: Data): boolean {
  const { workspace, person, role } = actor
  const before = named(workspace, teamPlace(stored))
  const now = named(workspace, teamPlace(next))
  return !soleOwner(actor) && role === 'Owner' && !!stored && before?.access !== 'open' && !(before && isIn(person, before)) && !!now && isIn(person, now)
}

export function moveInTeam(actor: Actor, stored: Data | null, next: Data): 'joined' | 'left' | null {
  const { workspace, person } = actor
  if (entersTeam(actor, stored, next)) return 'joined'
  const before = named(workspace, teamPlace(stored))
  const now = named(workspace, teamPlace(next))
  if (soleOwner(actor) || before?.access !== 'open' || !now || isIn(person, before) === isIn(person, now)) return null
  return isIn(person, now) ? 'joined' : 'left'
}

export function teamFeedWrite(actor: Actor, change: Change, mayRead: boolean): Decision<Data> {
  if (soleOwner(actor)) return allowed(sentIn(change))
  return actor.role && mayRead ? forbidden : missing
}

function stateOf(project: Data, { workspace, person }: Actor, teams: Teams) {
  const id = placesOf(workspace).projects(project)?.team
  if (id === null) return 'none'
  if (id === undefined) return 'unreadable'
  const team = teams.get(id)
  if (!team) return 'unknown'
  if (team.access === 'open') return 'open'
  return team.members.includes(person) ? 'private' : 'closed'
}

export function projectWrite(actor: Actor, stored: Data | null, change: Change, teams: Teams, holds: { issues: boolean }): Decision<Data> {
  const { workspace, person, role } = actor
  if (soleOwner(actor)) return allowed(sentIn(change))
  if (!role || (!stored && change.op !== 'put')) return missing
  const sent = withoutMarks(MARKS, role === 'Owner', stored, change)
  const next = change.op === 'delete' ? null : after(stored, change, sent)
  const from = stored && stateOf(stored, actor, teams)
  const to = next && stateOf(next, actor, teams)
  const isLost = from === 'unreadable' || from === 'unknown'
  if (from === 'closed' || (isLost && role !== 'Owner')) return missing
  if (to === 'closed' || (to === 'unknown' && next?.['team'] !== stored?.['team'])) return missing
  const before = named(workspace, projectPlace(stored))
  const isInside = !!before && isIn(person, before)
  if (role === 'Guest') return isInside ? forbidden : missing
  if (!next) return (from === 'none' && !isInside) || (from === 'private' && holds.issues) ? forbidden : allowed({})
  if (to === 'unreadable' || to === 'unknown') return forbidden
  if (sent['members'] !== undefined && !teamPlace({ members: sent['members'] })) return forbidden
  const now = named(workspace, projectPlace(next))
  if (!stored || !before || !now || from !== 'none') return to !== 'none' || (now && isIn(person, now)) ? allowed(sent) : forbidden
  if (now.lead !== before.lead && !(now.lead && now.members.includes(now.lead)) && !(isInside && !now.lead)) return forbidden
  if (isInside) return allowed(sent)
  const addsThemselves = role === 'Owner' && now.members.includes(person) && isDeepStrictEqual(without(now.members, person), before.members)
  return changesOnly(stored, next, [...PLAIN, ...MARKS, ...(addsThemselves ? ['members'] : [])]) ? allowed(sent) : forbidden
}

export function viewWrite(actor: Actor, stored: Data | null, change: Change, mayRead: boolean): Decision<Data> {
  const { workspace, person, role } = actor
  if (soleOwner(actor)) return allowed(sentIn(change))
  if (!role || role === 'Guest' || (!stored && change.op !== 'put')) return missing
  const ownerOf = (view: Data) => personIn(workspace, view['owner'] || workspace)
  const isOwn = !stored || ownerOf(stored) === person
  if (!isOwn && !mayRead) return missing
  if (change.op === 'delete') return isOwn ? allowed({}) : forbidden
  const sent = withoutMarks(VIEW_MARKS, isOwn, stored, change)
  const next = after(stored, change, sent)
  if (isOwn) return ownerOf(next) === person ? allowed(sent) : forbidden
  return changesOnly(stored, next, []) ? allowed(sent) : forbidden
}
