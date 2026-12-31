import { newId, type Clock, type Tx } from '../../platform/index.ts'
import { entersTeam, moveInTeam, profileWrite, projectWrite, roleWrite, teamFeedWrite, teamWrite, viewWrite } from './changeRights.ts'
import type { Rule } from './documentWrites.ts'
import type { Mutation, MutationResult, Policy, Reader } from './index.ts'
import { applyBatch, isRecordId } from './mutate.ts'
import { recordTooLarge } from './limits.ts'
import { namedElsewhere } from './namedPlaces.ts'
import { PEOPLE_COLLECTION } from './members.ts'
import { readsFor } from './policy.ts'
import { projectFilesIn } from './projectWrites.ts'
import { readOne } from './read.ts'
import { placesOf, storedPerson } from './reading.ts'
import type { Rights } from './rights.ts'
import { teamPlace } from './teamAccess.ts'
import type { teamIdentifiersIn } from './teamIdentifier.ts'
import { gateIn } from './visible.ts'
import { ISSUES_COLLECTION } from './work.ts'

type Data = Readonly<Record<string, unknown>>
type Membership = NonNullable<Awaited<ReturnType<Parameters<typeof gateIn>[2]>>>
type Change = Parameters<typeof profileWrite>[3]
type Decision = ReturnType<typeof profileWrite>
type Asked = { m: Mutation; change: Change; stored: Data | null; rev: number; isGone: boolean }

export const TEAMS = 'teams' as const
export const PROJECTS = 'projects' as const
export const VIEWS: readonly string[] = ['savedViews', 'orgViews']
export const FEED = 'teamActivity'
const ROLE_COLLECTIONS: readonly string[] = ['labels', 'labelGroups', 'labelMeta', 'templates', 'documentTemplates', 'documentGuidelines', 'deckTemplates']
const RULED: readonly string[] = [PEOPLE_COLLECTION, TEAMS, PROJECTS, ...VIEWS, FEED, ...ROLE_COLLECTIONS]
const FEED_RULES: ReadonlyMap<string, Policy> = new Map([[FEED, { owner: 'workspace', reads: readsFor(FEED) }]])
const REMOVES: Change = { op: 'delete' }
const HOLDS_NOTHING = { issues: false, projects: false }

export const isRuled = (collection: string) => RULED.includes(collection)

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)

export function placeWritesIn(tx: Tx, reader: Reader, membership: Membership, run: readonly Mutation[], claim: ReturnType<typeof teamIdentifiersIn>) {
  const { workspace } = reader
  const actor = { ...reader, role: membership.role, sole: membership.sole }
  let opened: ReturnType<typeof gateIn> | undefined
  const gate = () => (opened ??= gateIn(tx, reader, async () => membership))
  const files = projectFilesIn(tx, reader, gate)
  const namedIds = new Map<string, ReturnType<typeof namedElsewhere>>()
  const changedTeams = new Map<string, { id: string; before: Data }>()

  let teams: ReturnType<typeof readTeams> | undefined
  const teamsNow = () => (teams ??= readTeams())

  async function readTeams() {
    const { rows } = await tx.query<{ id: string; data: unknown }>('select id, data from workspace_records where account_id = $1 and collection = $2 and not deleted', [workspace, TEAMS])
    const placeOf = placesOf(workspace).teams
    return new Map(rows.flatMap(({ id, data }) => {
      const place = placeOf(data)
      return place ? [[id, place] as const] : []
    }))
  }

  async function isNamedElsewhere(collection: typeof TEAMS | typeof PROJECTS, id: string) {
    const isAsked = (m: Mutation) => m.op === 'put' && m.collection === collection && isRecordId(m.id)
    const named = namedIds.get(collection) ?? namedElsewhere(tx, reader, collection, [...new Set(run.filter(isAsked).map(m => m.id))])
    namedIds.set(collection, named)
    return (await named).has(id)
  }

  async function heldIn(field: 'team' | 'project', id: string) {
    const { rows } = await tx.query<{ collection: string }>(
      'select distinct collection from workspace_records where account_id = $1 and collection = any($2::text[]) and not deleted and data ->> $3::text = $4',
      [workspace, [ISSUES_COLLECTION, PROJECTS], field, id],
    )
    return { issues: rows.some(row => row.collection === ISSUES_COLLECTION), projects: rows.some(row => row.collection === PROJECTS) }
  }

  async function mayRead({ m, stored, rev, isGone }: Asked) {
    const record = stored && { collection: m.collection, id: m.id, data: stored, rev, deleted: false }
    return !!record && !!(await (await gate())?.filter([record], new Set(isGone ? [record] : [])))?.length
  }

  async function decisionOn(asked: Asked, isRemoved = false): Promise<Decision> {
    const { m: { collection, id }, change, stored, rev } = asked
    const holds = (field: 'team' | 'project') => (change.op === 'delete' && stored && !isRemoved ? heldIn(field, id) : HOLDS_NOTHING)
    if (collection === PEOPLE_COLLECTION) return profileWrite(actor, id, stored, change)
    if (collection === TEAMS) return teamWrite(actor, id, stored, change, await holds('team'))
    if (collection === PROJECTS) return projectWrite(actor, stored && await files.seen(id, stored, rev), change, await teamsNow(), await holds('project'))
    if (collection === FEED) return teamFeedWrite(actor, change, await mayRead(asked))
    if (ROLE_COLLECTIONS.includes(collection)) return roleWrite(actor, collection, stored, change, await teamsNow(), await mayRead(asked))
    return viewWrite(actor, stored, change, await mayRead(asked))
  }

  function teamJoin(m: Mutation, stored: Data | null): Mutation {
    if (m.collection !== TEAMS || m.op !== 'patch' || m.data?.['joined'] !== true || Object.keys(m.data).length !== 1) return m
    const team = teamPlace(stored)
    if (!team || stored?.['archived']) return m
    const members = [...team.members, storedPerson(workspace, reader.person)]
    if (!entersTeam(actor, stored, { ...stored, members })) return m
    return { ...m, from: { ...m.from, members: team.members }, data: { members } }
  }

  const rule: Rule = async (request, { row, last, pending }) => {
    if (!isRuled(request.collection)) return { m: request }
    if (!row && (request.op !== 'put' || request.baseRev)) return { refused: 'not_found' }
    const stored = row?.deleted ? await last() : row?.data ?? null
    if (row && !stored) return { refused: 'not_found' }
    const m = teamJoin(request, stored)
    const data = isData(m.data) ? m.data : null
    const asked: Asked = { m, change: m.op === 'delete' ? REMOVES : { op: m.op, data: data ?? {} }, stored, rev: row?.rev ?? 0, isGone: !!row?.deleted }
    if (row?.deleted) {
      const removed = await decisionOn({ ...asked, change: REMOVES }, true)
      if (removed.kind === 'refused') return { refused: removed.as === 'missing' ? 'not_found' : m.op === 'put' ? 'forbidden' : 'deleted' }
      if (m.op !== 'put') return { refused: 'deleted' }
    }
    const decision = await decisionOn(asked)
    if (decision.kind === 'refused' && decision.as === 'missing') return { refused: 'not_found' }
    if (!row && actor.role !== 'Owner' && (m.collection === TEAMS || m.collection === PROJECTS) && await isNamedElsewhere(m.collection, m.id)) return { refused: 'not_found' }
    if (decision.kind === 'refused') return { refused: 'forbidden' }
    if (m.op === 'delete' || !data) return { m }
    if (m.collection === TEAMS) {
      const refused = await claim(m.id, decision.fields['key'], row?.deleted ? undefined : row?.data?.['key'])
      if (refused) return { refused }
      if (stored) changedTeams.set(m.mutationId, { id: m.id, before: stored })
    }
    if (m.collection === PROJECTS && stored && row) return files.kept(m, decision.fields, stored, row, pending)
    return { m: { ...m, data: decision.fields } as Mutation }
  }

  async function writeEntries(clock: Clock, rights: Rights, results: readonly MutationResult[]) {
    for (const result of results) {
      const team = result.status === 'applied' ? changedTeams.get(result.mutationId) : undefined
      const next = result.status === 'applied' ? result.record.data : null
      const move = team && next && moveInTeam(actor, team.before, next)
      if (!move) continue
      const stored = (await readOne(tx, workspace, FEED, team.id))?.data?.['value']
      const now = clock.now().getTime()
      const line = { id: newId('ta', now), who: storedPerson(workspace, reader.person), text: `${move} the team`, sub: next['name'], time: 'Now' }
      const lines = [line, ...(Array.isArray(stored) ? stored : [])]
      while (lines.length > 1 && recordTooLarge({ value: lines })) lines.pop()
      const [written] = await applyBatch(tx, clock, FEED_RULES, rights, workspace, 'server:workspace', [{ mutationId: `workspace:feed:${newId('mut', now)}`, op: 'put', collection: FEED, id: team.id, data: { value: lines } }], 'workspace')
      if (written?.status !== 'applied') throw new Error('The line of a person who joined or left a team was not written.')
    }
  }

  return { rule, writeEntries }
}
