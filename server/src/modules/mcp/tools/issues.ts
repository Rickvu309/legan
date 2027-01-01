import { z } from 'zod'
import { ToolRefused, type Tx } from '../../../platform/index.ts'
import { WORKSPACE_LIMITS, type MutationResult, type WorkspaceHandle } from '../../workspace/index.ts'
import { factLine, fenced, lineOf, shownFact, type Marked } from '../kinds/facts.ts'
import { namedIn } from '../kinds/matching.ts'
import { createNames } from '../kinds/names.ts'
import { oneLine } from '../names.ts'
import { MISSING, type WriteScope } from '../scope.ts'
import type { AgentTool, Outcome, ToolParts, WriteCall, WriteTool } from '../types.ts'

const LISTED = 10
const LONGEST_NAME = 200
const MOST_LABELS = 50
const MOST_FINISHED = 1_000
const LONGEST_TITLE = WORKSPACE_LIMITS.titleChars
const FIRST = 'triage'
const OPEN = [FIRST, 'backlog', 'todo', 'in-progress', 'in-review'] as const
const FINISHED = ['done', 'canceled'] as const
const PRIORITIES = ['none', 'urgent', 'high', 'medium', 'low'] as const
const MANY = { team: 'Teams', project: 'Projects', label: 'Labels', person: 'People' } as const

const NO_TEAM = 'There is no team here in which an issue can be made.'
const ONLY_TRIAGE = 'This connection may only suggest, so a new issue starts in triage. Leave status out, or give triage.'
const NAME_A_TEAM = 'This connection can’t make an issue in the team of that parent, so name the team and project of the issue.'
const NAME_A_PROJECT = 'This connection only reaches some projects, so name the project of the issue.'
const ONLY_SUGGESTS = 'This connection may only suggest, so it can’t change an issue. Use comment to write on the issue what should change.'
const NEEDS_ID = 'To change an issue, give its id. A new issue takes labels, and no expected, add_labels or remove_labels.'
const NOT_FINISHED = 'status: A new issue can’t be done or canceled. Make it first, then change it.'
const NO_TITLE = 'Give the issue a title.'
const NOTHING_ASKED = 'Say what to change: give at least one field beside the id.'
const STAYS_IN_TEAM = 'An issue that is there stays in its team. Leave team out.'
const LABELS_ONE_BY_ONE = 'To change the labels of an issue that is there, give add_labels or remove_labels, so that a label somebody else added stays.'
const BOTH_WAYS = 'The same label stands in add_labels and in remove_labels. Give it in one of the two.'
const READ_FIRST = 'This would replace text that is there, and somebody may have changed it. Read the issue, then give the revision that you read as expected. Nothing was changed.'
const KEEPS_A_PROJECT = 'This connection only reaches some projects, so the issue has to stay in one of them.'
const LOOP = 'This parent is the issue itself or stands somewhere under it, so nothing was changed. Choose another parent.'
const TOO_MANY = `More than ${MOST_FINISHED.toLocaleString('en-US')} open issues under this one would be done too, which is more than one call can do, so nothing was changed. Finish parts of the tree first: give done to issues further down, then to this one.`
const FIELD_NAMES: Readonly<Record<string, string>> = {
  title: 'title', description: 'description', status: 'status', priority: 'priority', assignee: 'assignee', labels: 'labels', team: 'team', project: 'project', parent: 'parent',
  due: 'due', dueDate: 'due', dueFull: 'due', dueSort: 'due', files: 'files',
}

function changedSince(expected: number, { rev, fields }: NonNullable<Awaited<ReturnType<WorkspaceHandle['forAgents']['changedSince']>>>): string {
  if (!fields) return `This issue never had revision ${expected}. It is at revision ${rev} now, so nothing was changed. Read it again, then call again.`
  const names = [...new Set(fields.flatMap(field => FIELD_NAMES[field] ?? []))]
  const since = names.length ? `Since revision ${expected} these fields changed: ${names.join(', ')}.` : `None of the fields that this tool names is different from revision ${expected}.`
  return `This issue is at revision ${rev} now, so nothing was changed. ${since} Read it again, then call again with expected ${rev}.`
}

const noSuch = (what: string, asked: string): string => `There is no ${what} “${oneLine(asked)}” here, or this connection can’t open it.`

const listOf = (what: keyof typeof MANY, all: readonly Marked[]): string =>
  factLine(all.length > LISTED ? `${MANY[what]}, ${LISTED} of ${all.length}` : MANY[what], all.slice(0, LISTED))

function chooser(what: keyof typeof MANY, all: readonly Marked[]): (asked: string) => string {
  const namedAs = namedIn(all, ({ id, name }) => [id, name])
  return asked => {
    const named = namedAs(asked)
    const one = named.find(({ id }) => id === asked) ?? (named.length === 1 ? named[0] : undefined)
    if (one) return one.id
    throw new ToolRefused(named.length ? `More than one ${what} is named “${oneLine(asked)}”. Give the id. ${listOf(what, named)}` : `${noSuch(what, asked)} ${listOf(what, all)}`)
  }
}

const madeIn = ({ records: [made] }: Outcome): string => String(made?.id)
const goneNow = (what: string): string => `${what}, but it is no longer there, or this connection can’t open it now.`

function outcomeOf(kind: 'issue' | 'comment', id: string, result: MutationResult | undefined, facts: Outcome['facts'] = {}): Outcome {
  if (result?.status !== 'applied') throw new Error(`A new ${kind} of an agent was not written.`)
  return { records: [{ kind, id, before: null, after: result.record.rev }], facts }
}

async function openIn(scope: WriteScope, ids: readonly string[]): Promise<ReadonlySet<string>> {
  return new Set(await scope.keep(ids, id => ({ issues: [id] })))
}

export function issuesTools({ platform: { db }, identity: { canBeSeen }, records }: Pick<ToolParts, 'platform' | 'identity' | 'records'>): readonly AgentTool[] {
  const { isOutside, namesIn, openProjects } = createNames(records)
  const { forAgents } = records

  async function projectsIn(tx: Tx, scope: WriteScope) {
    const open = await openProjects(tx, scope)
    const teamOf = new Map((await records.list(scope.grant.workspace, 'projects', { ids: [...open.keys()], fields: ['team'], tx })).map(({ id, data }) => [id, data?.team]))
    return { all: [...open.values()], teamOf }
  }

  async function placesIn(tx: Tx, scope: WriteScope) {
    const teams = (await forAgents.teamsForIssues(tx, scope.grant)).map(({ id, data }) => ({ id, name: data?.name ?? id, outside: false }))
    const { all, teamOf } = await projectsIn(tx, scope)
    const projects = all.filter(({ id }) => teams.some(team => team.id === teamOf.get(id)))
    return { teams: scope.grant.projects === 'all' ? teams : teams.filter(({ id }) => projects.some(project => teamOf.get(project.id) === id)), projects, teamOf }
  }

  const labelsIn = async (tx: Tx, { grant }: WriteScope, isAsked: boolean) => chooser('label', isAsked ? [...(await namesIn(tx, grant, 'labels')).values()] : [])

  async function personFor(tx: Tx, { grant }: WriteScope, place: Parameters<typeof forAgents.assignees>[2], asked: string): Promise<string> {
    const mayRead = await forAgents.assignees(tx, grant, place)
    const people = [...(await namesIn(tx, grant, 'people')).values()].filter(({ id }) => mayRead(id))
    return asked === 'me' ? records.storedPerson(grant) : chooser('person', people)(asked)
  }

  const named = z.string().trim().max(LONGEST_NAME).refine(canBeSeen, 'Give an id or a name.')
  const issueInput = {
    id: named.optional().describe('Id of the issue to change, such as LEG-12. Leave it out to create one.'),
    expected: z.int().min(1).optional().describe('With id: the revision that read gave. If the issue has changed since, nothing is changed and you hear which fields did. Needed to replace a title or a description that is there.'),
    title: z.string().trim().max(LONGEST_TITLE, `This title is too long. The most is ${LONGEST_TITLE} characters.`).regex(/^[^\r\n]*$/, 'Give the title on one line.').refine(canBeSeen, NO_TITLE).optional().describe('Needed for a new issue.'),
    description: z.string().optional().describe('Markdown. It is kept as you write it. With id it replaces the whole description.'),
    team: named.optional().describe('Only for a new issue. Id or name. Left out: the team of the project or parent, or else the first one.'),
    project: named.nullable().optional().describe('Id or name, or null for none. Left out of a new issue: the project of the parent. An issue that is there can only go to a project of its team.'),
    parent: named.nullable().optional().describe('Id of the issue above this one, or null for none.'),
    status: z.enum([...OPEN, ...FINISHED]).optional().describe('Left out of a new issue: backlog. A new issue can’t be done or canceled, and one of a connection that may only suggest always starts in triage. Done also finishes every open issue under it.'),
    priority: z.enum(PRIORITIES).optional(),
    assignee: named.nullable().optional().describe('Id or name, me for the person of this connection, or null for nobody.'),
    labels: z.array(named).max(MOST_LABELS).optional().describe('Only for a new issue. Ids or names of labels that exist.'),
    add_labels: z.array(named).max(MOST_LABELS).optional().describe('Only with id. Labels to add. The others stay.'),
    remove_labels: z.array(named).max(MOST_LABELS).optional().describe('Only with id. Labels to take away. The others stay.'),
    due: z.iso.date().nullable().optional().describe('Such as 2027-01-31, or null for none.'),
  }
  type GivenIssue = Parameters<WriteTool<typeof issueInput>['write']>[0]
  const issueFacts = { change: ['changed', 'unchanged'], finished: 'number', left: 'number' } as const

  async function created(tx: Tx, scope: WriteScope, call: WriteCall, { expected, add_labels, remove_labels, title, team, project, parent, status, assignee, labels, ...words }: Omit<GivenIssue, 'id'>): Promise<Outcome> {
    if (expected !== undefined || add_labels || remove_labels) throw new ToolRefused(NEEDS_ID)
    if (title === undefined) throw new ToolRefused(`title: ${NO_TITLE}`)
    const { grant } = scope
    const isSuggested = grant.level === 'suggest'
    if (isSuggested && status && status !== FIRST) throw new ToolRefused(ONLY_TRIAGE)
    if (FINISHED.some(one => one === status)) throw new ToolRefused(NOT_FINISHED)
    const places = await placesIn(tx, scope)
    const inTeam = team === undefined ? undefined : chooser('team', places.teams)(team)
    const inProject = project && chooser('project', inTeam ? places.projects.filter(({ id }) => places.teamOf.get(id) === inTeam) : places.projects)(project)
    if (parent && !(await openIn(scope, [parent])).size) throw new ToolRefused(noSuch('parent', parent))
    const labelOf = await labelsIn(tx, scope, !!labels?.length)
    const issue = await forAgents.issueFrom(tx, grant, {
      ...words, title, team: inTeam, project: inProject, parent, status: isSuggested ? FIRST : status, labels: labels?.map(labelOf), ...(assignee === null && { assignee }),
    }, grant.projects === 'all' ? undefined : new Set(places.teams.map(({ id }) => id)))
    if (!issue && (parent || !places.teams.length)) throw new ToolRefused(places.teams.length ? `${NAME_A_TEAM} ${listOf('team', places.teams)}` : NO_TEAM)
    if (!issue || (grant.projects !== 'all' && !issue.project)) throw new ToolRefused(`${NAME_A_PROJECT} ${listOf('project', places.projects)}`)
    if (assignee) issue.assignee = await personFor(tx, scope, issue, assignee)
    const [id, result] = await scope.change({ projects: issue.project ? [issue.project] : [], issues: parent ? [parent] : [] }, async newId => {
      const made = await newId('issues', { team: issue.team })
      return [made, await forAgents.createIssue(tx, grant, call.actor.agent, { key: call.key, id: made, issue, line: await newId('activity') })] as const
    })
    return outcomeOf('issue', id, result)
  }

  async function changed(tx: Tx, scope: WriteScope, call: WriteCall, id: string, { expected, team, labels, ...asked }: Omit<GivenIssue, 'id'>): Promise<Outcome> {
    const { grant } = scope
    if (grant.level === 'suggest') throw new ToolRefused(ONLY_SUGGESTS)
    if (team !== undefined) throw new ToolRefused(STAYS_IN_TEAM)
    if (labels) throw new ToolRefused(LABELS_ONE_BY_ONE)
    if (Object.values(asked).every(value => value === undefined)) throw new ToolRefused(NOTHING_ASKED)
    const held = await forAgents.heldIssue(tx, grant.workspace, id)
    await scope.require({ issues: [id] })
    if (!held?.data) throw new ToolRefused(MISSING)
    const differs = expected === undefined ? null : await forAgents.changedSince(tx, grant.workspace, 'issues', id, expected)
    if (expected !== undefined && differs) throw new ToolRefused(changedSince(expected, differs))
    const { data: stored, rev } = held
    const { project, parent, assignee, add_labels = [], remove_labels = [], ...plain } = asked

    let inProject = project
    if (project) {
      const { all, teamOf } = await projectsIn(tx, scope)
      inProject = chooser('project', all.filter(one => !stored.team || one.id === stored.project || teamOf.get(one.id) === stored.team))(project)
    }
    if (inProject === null && grant.projects !== 'all') throw new ToolRefused(KEEPS_A_PROJECT)
    const aboveNow = parent === null && stored.parent && !(await openIn(scope, [stored.parent])).size ? undefined : parent
    if (parent) {
      if (!(await openIn(scope, [parent])).size) throw new ToolRefused(noSuch('parent', parent))
      if (await forAgents.isAtOrUnder(tx, grant.workspace, parent, id)) throw new ToolRefused(LOOP)
    }
    const labelOf = await labelsIn(tx, scope, add_labels.length + remove_labels.length > 0)
    const [labelsAdded, labelsRemoved] = [[...new Set(add_labels.map(labelOf))], [...new Set(remove_labels.map(labelOf))]]
    if (labelsAdded.some(label => labelsRemoved.includes(label))) throw new ToolRefused(BOTH_WAYS)
    const place = { team: stored.team, project: inProject === undefined ? stored.project : inProject }
    const change = await forAgents.issueChange(tx, grant, id, stored, {
      ...plain, project: inProject, parent: aboveNow, assignee: assignee ? await personFor(tx, scope, place, assignee) : assignee, labelsAdded, labelsRemoved,
    })
    if (!Object.keys(change.data).length) return { records: [{ kind: 'issue', id, before: rev, after: rev }], facts: { change: 'unchanged' } }
    if (change.replacesText && expected === undefined) throw new ToolRefused(READ_FIRST)
    const { finishes, left } = change.data.status === 'done' ? await forAgents.openBelow(tx, grant, id, ids => openIn(scope, ids)) : { finishes: [], left: 0 }
    if (finishes.length > MOST_FINISHED) throw new ToolRefused(TOO_MANY)
    const results = await scope.change({ issues: [id, ...(parent ? [parent] : []), ...finishes], projects: inProject ? [inProject] : [] }, newId =>
      forAgents.changeIssue(tx, grant, call.actor.agent, { key: call.key, id, change, finishes, newLine: () => newId('activity') }))
    return {
      records: results.map((result, at) => {
        const one = at ? finishes[at - 1] : id
        if (one === undefined || result?.status !== 'applied') throw new Error('A change of an agent to an issue was not written.')
        return { kind: 'issue', id: one, before: result.record.rev - 1, after: result.record.rev }
      }),
      facts: { change: 'changed', finished: finishes.length, left },
    }
  }

  const saveIssue: WriteTool<typeof issueInput> = {
    name: 'save_issue', title: 'Create or change an issue', app: 'office', level: 'suggest', writes: true, destructive: false, idempotent: true, input: issueInput, facts: issueFacts,
    words: 'Create an issue, or change the one whose id you give. A new one needs only a title. With id, only the fields that you give are changed, and the rest stays as people left it. A connection that may only suggest can create issues in triage, but can’t change one. The history of the issue shows people what you did, except for new text, which is marked as outside text.',
    write: ({ id, ...given }, call) => call.save((tx, scope) => (id === undefined ? created(tx, scope, call, given) : changed(tx, scope, call, id, given))),
    answer: (outcome, call) => db.tx(async tx => {
      const id = madeIn(outcome)
      const { change, finished, left } = outcome.facts
      const [row] = await (await call.scopeIn(tx)).list('issues', { ids: [id] })
      if (!row?.data) return { text: goneNow(change === 'unchanged' ? `${id} needed no change` : `${id} was ${change ?? 'created'}`), data: { id, ...(change !== undefined && { change }), missing: true } }
      const { title, status, team, project, assignee, parent } = row.data
      const outside = isOutside(row.data)
      const facts = Object.entries({ team, project, parent, assignee }).flatMap(([name, value]) => (value ? [{ own: `${name} ${value}` }] : []))
      const hasMoved = change !== undefined && row.rev !== outcome.records[0]?.after
      const said = [
        ...(change === 'unchanged' ? ['The issue already was like this, so nothing changed.'] : []),
        ...(finished ? [`Open issues under it that are done now too: ${finished}.`] : []),
        ...(left ? [`Open issues under it that were not finished and stay open: ${left}. They, or an issue above them, are closed to this connection or already done or canceled.`] : []),
        ...(hasMoved ? ['Somebody has changed it since. Read it again before you change it.'] : []),
      ]
      return {
        text: [lineOf(`${id} ${change ?? 'created'}`, status, ...facts, { own: `revision ${row.rev}` }), fenced(oneLine(title, LONGEST_TITLE), outside, ' '), ...said].join('\n'),
        data: {
          id, rev: row.rev, title, status: shownFact(status), team, project: project ?? null, parent: parent ?? null, assignee, outside,
          ...(change !== undefined && { change, finished: finished ?? 0, left: left ?? 0 }), ...(hasMoved && { changed_since: true }),
        },
      }
    }),
  }

  const commentInput = {
    issue: named.describe('Id of the issue, such as LEG-12.'),
    text: z.string().refine(canBeSeen, 'Write something in the comment.').describe('It is shown as you write it.'),
  }
  const comment: WriteTool<typeof commentInput> = {
    name: 'comment', title: 'Comment', app: 'office', level: 'suggest', writes: true, destructive: false, idempotent: true, input: commentInput, facts: { issue: 'id' },
    words: 'Add a comment to an issue. People see that you wrote it, and its text is marked as outside text. It starts no work of Legan.',
    write: ({ issue, text }, call) => call.save(async (tx, scope) => {
      const [id, { added, marked }] = await scope.change({ issues: [issue] }, async newId => {
        const made = await newId('activity')
        return [made, await forAgents.comment(tx, scope.grant, call.actor.agent, { key: call.key, id: made, issue, text })] as const
      })
      const outcome = outcomeOf('comment', id, added, { issue })
      return marked?.status === 'applied' ? { ...outcome, records: [...outcome.records, { kind: 'issue', id: issue, before: marked.record.rev - 1, after: marked.record.rev }] } : outcome
    }),
    answer: (outcome, call) => db.tx(async tx => {
      const id = madeIn(outcome)
      const issue = String(outcome.facts['issue'])
      const { grant, keep } = await call.scopeIn(tx)
      const [row] = await keep(await records.list(grant.workspace, 'activity', { ids: [id], tx }), () => ({ issues: [issue] }))
      if (!row) return { text: goneNow(`The comment ${id} was added to ${issue}`), data: { id, issue, missing: true } }
      return { text: lineOf(`Comment ${id} added`, { own: `on ${issue}` }, { own: `revision ${row.rev}` }), data: { id, issue, rev: row.rev } }
    }),
  }

  return [saveIssue, comment]
}
