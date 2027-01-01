import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { ToolRefused, type Tx } from '../../../platform/index.ts'
import type { Project } from '../../../../../shared/index.ts'
import { WORKSPACE_LIMITS, type MutationResult } from '../../workspace/index.ts'
import { chooser, listOf } from '../kinds/choosing.ts'
import { describedIn } from '../kinds/described.ts'
import { fenced, lineOf, printed, shownFact, type Marked } from '../kinds/facts.ts'
import { createNames } from '../kinds/names.ts'
import { oneLine } from '../names.ts'
import { MISSING, type Named, type WriteScope } from '../scope.ts'
import type { AgentTool, Outcome, ToolParts, WriteTool } from '../types.ts'
import { LEFT_OUT } from './documents.ts'

const LONGEST_NAME = 200
const LONGEST_TITLE = WORKSPACE_LIMITS.titleChars
const LONGEST_SUMMARY = 1_000
const LONGEST_DESCRIPTION = 100_000
const LONGEST_LINE = 2_000
const MOST_MILESTONES = 200
const FIRST_DAY = '1000-01-01'
const STATUSES = ['backlog', 'planned', 'active', 'completed', 'canceled'] as const
const PRIORITIES = ['none', 'urgent', 'high', 'medium', 'low'] as const
const HEALTHS = ['On track', 'At risk', 'Off track'] as const

const SOME_PROJECTS = 'This connection only reaches the projects that were chosen for it, so it can’t create one. The person can let it reach all projects in Legan, in Settings under connected apps.'
const NO_TEAM = 'There is no team here in which a project can be made.'
const EARLY = 'The target date is before the start date, so nothing was saved. Give a target date on or after the start.'
const ALONE = 'Updates of a project can’t be posted in a workspace with several people yet, so nothing was saved. Leave update out.'
const NEEDS_ID = 'To change a project or post an update, give its id. A new project takes a name, labels and members, and no expected, update, add_ or remove_ fields.'
const ONE_BY_ONE = 'To change the labels or members of a project that is there, give add_labels, remove_labels, add_members or remove_members, so that what somebody else added stays.'
const BOTH_WAYS = 'The same label or person is to be added and removed. Give it in one of the two.'
const LEAD_STAYS = 'The lead is always a member. Change or remove the lead first.'
const READ_FIRST = 'This would replace or remove something that is there, and somebody may have changed it. Read the project, then give the revision that you read as expected. Nothing was changed.'
const MOVED = 'Somebody changed the description at the same moment, so nothing was saved. Read the project again, then call again.'
const TEAMLESS = 'This project has no team, so this change is not allowed here and nothing was changed. Give it a team, or ask its lead or a member to make the change.'
const NAMED: readonly string[] = ['name', 'summary', 'description', 'status', 'priority', 'lead', 'members', 'start', 'target', 'team', 'labels', 'milestones']

const facts = { change: ['created', 'changed', 'unchanged'], update: 'boolean', no_image: 'boolean', no_rule: 'boolean', no_note: 'boolean', no_html: 'boolean', no_link: 'boolean', no_language: 'boolean' } as const
const SAID = { created: 'Made the project', changed: 'Saved the project', unchanged: 'The project already says this, so nothing changed' }

type Stored = { id: string; rev: number; data: Project }

function changedWords(now: { rev: number; fields: readonly string[] | null }, expected: number): string {
  if (!now.fields) return `This project never had revision ${expected}. It is at revision ${now.rev} now, so nothing was changed. Read it again, then call again.`
  const names = [...new Set(now.fields.map(field => (field === 'descriptionBody' ? 'description' : field)))].filter(field => NAMED.includes(field))
  const since = names.length ? `Since revision ${expected} these fields changed: ${names.join(', ')}.` : `None of the fields that this tool names is different from revision ${expected}.`
  return `This project is at revision ${now.rev} now, so nothing was changed. ${since} Read it again, then call again with expected ${now.rev}.`
}

const held = (ids: readonly string[] | undefined, names: ReadonlyMap<string, Marked>): Marked[] => (ids ?? []).map(id => names.get(id) ?? { id, name: '', outside: false })

function changedList(stored: readonly string[] | undefined = [], added: readonly string[] = [], removed: readonly string[] = []): string[] | undefined {
  if (added.some(id => removed.includes(id))) throw new ToolRefused(BOTH_WAYS)
  return added.length || removed.length ? [...stored, ...added].filter(id => !removed.includes(id)) : undefined
}

function replacesText(stored: Project, { milestones, ...change }: Partial<Project>): boolean {
  const names = milestones && new Map(milestones.map(({ id, name }) => [id, name]))
  return (['name', 'summary'] as const).some(field => change[field] !== undefined && stored[field]?.trim()) || (!!names && (stored.milestones ?? []).some(({ id, name }) => names.get(id) !== name))
}

function revOf(result: MutationResult | undefined, project: Pick<Project, 'team'>): number | null {
  if (!result || result.status === 'duplicate') throw new Error('A project of an agent was not written once.')
  if (result.status === 'refused' && result.reason === 'forbidden' && !project.team) throw new ToolRefused(TEAMLESS)
  return result.status === 'applied' ? result.record.rev : null
}

export function projectsTools({ platform: { db }, identity: { canBeSeen }, records, documents }: Pick<ToolParts, 'platform' | 'identity' | 'records' | 'documents'>): readonly AgentTool[] {
  const { isOutside, namesIn, openProjects } = createNames(records)
  const { forAgents } = records

  const named = z.string().trim().min(1).max(LONGEST_NAME)
  const line = z.string().trim().regex(/^[^\r\n]*$/, 'Give it on one line.')
  const title = line.max(LONGEST_TITLE, `This name is too long. The most is ${LONGEST_TITLE} characters.`).refine(canBeSeen, 'Give it a name.')
  const [people, tags] = [z.array(named).max(100), z.array(named).max(50)]
  const day = z.iso.date().refine(asked => asked >= FIRST_DAY, 'Give a year from 1000 on.').nullable().optional()
  const input = {
    id: named.optional().describe('The project to change. Leave it out to make a new one.'),
    expected: z.int().min(1).optional().describe('With id: the revision that read gave. If the project has changed since, nothing is changed and you hear which fields did. Needed to replace a name, summary, description or milestone name that is there, and to remove a milestone.'),
    name: title.optional().describe('One line. Needed for a new project.'),
    summary: line.max(LONGEST_SUMMARY).optional().describe('One line.'),
    description: z.string().max(LONGEST_DESCRIPTION, `This description is too long. The most is ${LONGEST_DESCRIPTION} characters.`).optional().describe('The whole description in Markdown, with everything that should stay.'),
    status: z.enum(STATUSES).optional().describe('Left out for a new project: backlog.'),
    priority: z.enum(PRIORITIES).optional(),
    lead: named.nullable().optional().describe('Id or name, or me for the person of this connection. The lead is always a member. Null removes the lead.'),
    members: people.optional().describe('Only for a new project. Ids or names, or me.'),
    add_members: people.optional().describe('Only with id. People to add. The others stay.'),
    remove_members: people.optional().describe('Only with id. People to take out. The others stay.'),
    start: day.describe('Such as 2027-01-31. Null clears it.'),
    target: day.describe('Such as 2027-03-31, on or after the start. Null clears it.'),
    team: named.optional().describe('Id or name. A project in a closed team can only be opened by the people of that team.'),
    labels: tags.optional().describe('Only for a new project. Ids or names of labels that exist.'),
    add_labels: tags.optional().describe('Only with id. Labels to add. The others stay.'),
    remove_labels: tags.optional().describe('Only with id. Labels to take away. The others stay.'),
    milestones: z.array(z.strictObject({
      id: named.optional().describe('Id or name of a milestone that is there. Leave it out to add one.'),
      name: title.optional().describe('Needed for a new milestone. With id: its new name.'),
      date: day,
      done: z.boolean().optional(),
      remove: z.literal(true).optional().describe('With id: takes the milestone out. Needs expected.'),
    })).min(1).max(50).optional().describe('Only the milestones to add or change. The others stay as they are.'),
    update: z.strictObject({
      lines: z.array(line.min(1).max(LONGEST_LINE)).min(1).max(50).refine(lines => lines.some(canBeSeen), 'Write something in the update.').describe('Each line is one point.'),
      health: z.enum(HEALTHS).optional().describe('Left out: the health that the project has.'),
    }).optional().describe('Posts a project update for a project that is there.'),
  }
  type Given = Parameters<WriteTool<typeof input>['write']>[0]
  type Body = Awaited<ReturnType<typeof documents.forAgents.written>>['body']
  type LinkBlock = Extract<Body[number], { ref: string }>

  const NOTHING: { body: Body; shown: Body } = { body: [], shown: [] }
  const hasContent = (block: Body[number]) => block.type !== 'p' || !!block.text.trim()
  const isLink = (block: Body[number]): block is LinkBlock => block.type === 'issue' || block.type === 'doc'

  async function storedIn(tx: Tx, workspace: WriteScope['grant']['workspace'], id: string): Promise<Stored> {
    const row = await records.get(workspace, 'projects', id, { tx })
    if (!row?.data) throw new ToolRefused(MISSING)
    return { id, rev: row.rev, data: { ...row.data, id } }
  }

  async function teamsIn(tx: Tx, scope: WriteScope): Promise<Marked[]> {
    const teams = (await forAgents.teamsForIssues(tx, scope.grant)).map(({ id, data }) => ({ id, name: data?.name ?? id, outside: false }))
    if (scope.grant.projects === 'all') return teams
    const open = await openProjects(tx, scope)
    const reached = new Set((await records.list(scope.grant.workspace, 'projects', { ids: [...open.keys()], fields: ['team'], tx })).map(({ data }) => data?.team))
    return teams.filter(({ id }) => reached.has(id))
  }

  function milestonesAsked(project: Project | null, asked: NonNullable<Given['milestones']>): NonNullable<Given['milestones']> {
    const stored = new Map((project?.milestones ?? []).map(one => [one.id, one]))
    const milestoneOf = chooser('milestone', [...stored.values()].map(({ id, name }) => ({ id, name: oneLine(name), outside: isOutside(project ?? {}) })))
    const taken = new Set<string>()
    const resolved = asked.map(one => {
      if (one.id === undefined) {
        if (one.name === undefined || one.remove) throw new ToolRefused('A new milestone needs a name, and one to remove needs its id. Nothing was saved.')
        return one
      }
      const id = milestoneOf(one.id)
      if (taken.has(id)) throw new ToolRefused(`The milestone “${oneLine(one.id)}” is named twice, so nothing was saved. Give all its changes at once.`)
      taken.add(id)
      return { ...one, id }
    })
    const added = resolved.filter(({ id }) => id === undefined).length
    if (added && stored.size + added > MOST_MILESTONES) throw new ToolRefused(`A project can have at most ${MOST_MILESTONES} milestones from an agent, so nothing was saved.`)
    return resolved
  }

  async function askedIn(tx: Tx, { grant }: WriteScope, project: Project | null, given: Given, teams: readonly Marked[], team: string | null) {
    const { name, summary, status, priority, lead, members, add_members: joining, remove_members: leaving, start, target, labels, add_labels: added, remove_labels: removed, milestones } = given
    if (forAgents.endsEarly(project, { start, target })) throw new ToolRefused(EARLY)
    const mayRead = await forAgents.assignees(tx, grant, { team, project: null })
    const known = lead || [members, joining, leaving].some(asked => asked?.length) ? await namesIn(tx, grant, 'people') : new Map<string, Marked>()
    const choosePerson = chooser('person', [...known.values()].filter(({ id }) => mayRead(id)))
    const me = records.storedPerson(grant)
    const personOf = (asked: string) => (asked === 'me' ? me : choosePerson(asked))
    const allLabels = [labels, added, removed].some(asked => asked?.length) ? await namesIn(tx, grant, 'labels') : new Map<string, Marked>()
    const labelOf = chooser('label', [...allLabels.values()])
    const memberOf = chooser('person', held(project?.members, known))
    const leads = lead ? personOf(lead) : lead
    const chosen = project ? changedList(project.members, joining?.map(personOf), leaving?.map(asked => (asked === 'me' ? me : memberOf(asked)))) : members?.map(personOf)
    const leadNow = leads === undefined ? project?.lead : leads
    if (leaving?.length && leadNow && chosen && !chosen.includes(leadNow)) throw new ToolRefused(LEAD_STAYS)
    const teamNow = project?.team || null
    if (project && team !== teamNow) {
      const couldRead = await forAgents.assignees(tx, grant, { team: teamNow, project: null })
      const stays = [leads === undefined ? project.lead : null, ...(chosen ?? project.members ?? [])].filter(id => id !== null)
      const left = [...new Set(stays)].filter(id => couldRead(id) && !mayRead(id))
      if (left.length) {
        const names = await namesIn(tx, grant, 'people')
        throw new ToolRefused(`Not everybody of this project can open that team, so nothing was saved. Take them out in the same call, or choose another team. ${listOf('person', left.flatMap(id => names.get(id) ?? []))}`)
      }
    }
    const first = await forAgents.firstNames(tx, grant, [me, ...(leads ? [leads] : [])])
    const inTeam = teams.find(({ id }) => id === team)
    return {
      by: first.get(me) ?? 'Someone',
      asked: {
        name, summary, status, priority, start, target, members: chosen, labels: project ? changedList(project.labels, added?.map(labelOf), removed?.map(chooser('label', held(project.labels, allLabels)))) : labels?.map(labelOf), ...(milestones && { milestones: milestonesAsked(project, milestones) }),
        lead: leads === null || leads === undefined ? leads : { id: leads, first: first.get(leads) ?? 'someone' }, ...(given.team !== undefined && inTeam && { team: inTeam }),
      },
    }
  }

  const saveProject: WriteTool<typeof input> = {
    name: 'save_project', title: 'Create or change a project', app: 'office', level: 'act', writes: true, destructive: false, idempotent: true, input, facts,
    words: 'Creates a project, or changes one that is there: only what you give is changed. It can also post a project update. The answer tells the id, the revision and the milestones. People see that you made the change, and your text is marked as outside text. It doesn’t delete projects.',
    async write(given, call) {
      const { id, expected, name, description, update } = given
      if (id === undefined && [expected, update, given.add_members, given.remove_members, given.add_labels, given.remove_labels].some(one => one !== undefined)) throw new ToolRefused(NEEDS_ID)
      if (id !== undefined && (given.members || given.labels)) throw new ToolRefused(ONE_BY_ONE)
      if (id === undefined && name === undefined) throw new ToolRefused('A new project needs a name. To change one that is there, give its id.')
      if (id !== undefined && !Object.entries(given).some(([field, value]) => field !== 'id' && field !== 'expected' && value !== undefined)) throw new ToolRefused('Say what to change in the project.')
      const reader = { workspace: call.actor.workspace, person: call.actor.person }
      const seen = description === undefined ? null : id === undefined ? NOTHING : await db.tx(async tx => {
        const scope = await call.scopeIn(tx)
        await scope.require({ projects: [id] })
        const { data } = await storedIn(tx, scope.grant.workspace, id)
        const body = describedIn(data)
        const links = body.filter(isLink)
        const open = new Set<Body[number]>(links.length ? await scope.keep(links, ({ type, ref }): Named => ({ [type === 'issue' ? 'issues' : 'documents']: [ref] })) : [])
        return { body, shown: body.filter(block => !isLink(block) || open.has(block)) }
      })
      const written = description === undefined ? null : await documents.forAgents.written(reader, seen, { text: description })
      const links: Named = written?.links ?? {}
      const outcome = (record: Outcome['records'][number], change: keyof typeof SAID, more: Outcome['records'] = []): Outcome =>
        ({ records: [record, ...more], facts: { change, ...(more.length && { update: true }), ...Object.fromEntries((written?.dropped ?? []).map(kind => [`no_${kind}`, true])) } })

      if (id === undefined) return call.save(async (tx, scope) => {
        const { grant } = scope
        if (grant.projects !== 'all') throw new ToolRefused(SOME_PROJECTS)
        return scope.change(links, async newId => {
          const teams = await teamsIn(tx, scope)
          const usual = (await forAgents.teamsForIssues(tx, grant)).find(({ data }) => data?.joined)?.id ?? teams[0]?.id
          const team = given.team === undefined ? usual : chooser('team', teams)(given.team)
          const inTeam = teams.find(one => one.id === team)
          if (!inTeam || name === undefined) throw new ToolRefused(NO_TEAM)
          const { by, asked } = await askedIn(tx, scope, null, given, teams, inTeam.id)
          const project = forAgents.projectFrom(grant, by, { ...asked, name, team: inTeam, body: written?.body })
          const next = await newId('projects', { name })
          const result = await forAgents.createProject(tx, grant, call.actor.agent, { key: call.key, id: next, project })
          return outcome({ kind: 'project', id: next, before: null, after: revOf(result, project) }, 'created')
        })
      })

      return call.save((tx, scope) => scope.change({ ...links, projects: [id] }, async newId => {
        const { grant } = scope
        const changed = expected === undefined ? null : await forAgents.changedSince(tx, grant.workspace, 'projects', id, expected)
        if (changed && expected !== undefined) throw new ToolRefused(changedWords(changed, expected))
        const stored = await storedIn(tx, grant.workspace, id)
        if (seen && !isDeepStrictEqual(describedIn(stored.data), seen.body)) throw new ToolRefused(MOVED)
        if (update && !(await forAgents.takesUpdates(tx, grant))) throw new ToolRefused(ALONE)
        const teams = await teamsIn(tx, scope)
        const team = given.team === undefined ? stored.data.team || null : chooser('team', teams)(given.team)
        const { by, asked } = await askedIn(tx, scope, stored.data, given, teams, team)
        const body = written && !isDeepStrictEqual(written.body, seen?.body) ? written.body : undefined
        const change = forAgents.projectChange(by, stored.data, { ...asked, body })
        if (expected === undefined && (replacesText(stored.data, change.data) || (body && seen?.shown.some(hasContent)))) throw new ToolRefused(READ_FIRST)
        if (!update && !Object.keys(change.data).length) return outcome({ kind: 'project', id, before: stored.rev, after: stored.rev }, 'unchanged')
        const posted = update && await forAgents.updateFrom(tx, grant, stored.data, { id: await newId('updates'), lines: update.lines, health: update.health })
        const [saved, news] = await forAgents.changeProject(tx, grant, call.actor.agent, { key: call.key, stored: { collection: 'projects', deleted: false, ...stored }, by, change, update: posted })
        return outcome({ kind: 'project', id, before: stored.rev, after: revOf(saved, stored.data) }, 'changed', posted && [{ kind: 'update', id: posted.id, before: null, after: revOf(news, stored.data) }])
      }))
    },
    answer: ({ records: [record], facts: { change, update, ...others } }, call) => db.tx(async tx => {
      const id = String(record?.id)
      const said = change === 'created' || change === 'unchanged' ? SAID[change] : SAID.changed
      const [row] = await (await call.scopeIn(tx)).list('projects', { ids: [id] })
      if (!row?.data) return { text: `${said}, but ${id} is no longer there, or this connection can’t open it now.`, data: { id, change, missing: true } }
      const { name, status, priority, team, lead = null, members = [], labels = [], start = '', target = '', milestones = [] } = row.data
      const outside = isOutside(row.data)
      const leftOut = Object.entries(LEFT_OUT).flatMap(([field, words]) => (others[field] ? [words] : []))
      const hasMoved = row.rev !== record?.after
      const [from, until] = [start, target].map(forAgents.dayOf)
      const items = milestones.map(one => ({ id: one.id, name: oneLine(one.name, LONGEST_TITLE), date: forAgents.dayOf(one.date), done: one.done }))
      return {
        text: [
          lineOf('project', { id }, status, team ? { own: `team ${team}` } : null, lead ? { own: `lead ${lead}` } : null, from ? { own: `start ${from}` } : null, until ? { own: `target ${until}` } : null, { own: `revision ${row.rev}` }),
          fenced(oneLine(name, LONGEST_TITLE), outside, ' '), `${said}${update ? ', and posted the update' : ''}.`,
          ...items.map(one => `Milestone ${printed([{ id: one.id, name: one.name, outside }])}${one.date && `, ${one.date}`}${one.done ? ', done' : ''}`),
          ...(leftOut.length ? [`Not in the description: ${leftOut.join('; ')}.`] : []), ...(hasMoved ? ['Somebody has changed it since. Read it again before you change it.'] : []),
        ].join('\n'),
        data: {
          id, rev: row.rev, change, name, status: shownFact(status), priority: shownFact(priority), team: team || null, lead, members, labels, start: from, target: until, milestones: items, outside,
          ...(update && { update: true }), ...(leftOut.length && { left_out: leftOut }), ...(hasMoved && { changed_since: true }),
        },
      }
    }),
  }

  return [saveProject]
}
