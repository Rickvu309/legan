import { z } from 'zod'
import { ToolRefused, type Tx } from '../../../platform/index.ts'
import { WORKSPACE_LIMITS, type MutationResult } from '../../workspace/index.ts'
import { factLine, fenced, lineOf, shownFact, type Marked } from '../kinds/facts.ts'
import { createListed } from '../kinds/listed.ts'
import { namedIn } from '../kinds/matching.ts'
import { oneLine } from '../names.ts'
import type { WriteScope } from '../scope.ts'
import type { AgentTool, Outcome, ToolParts, WriteTool } from '../types.ts'

const LISTED = 10
const LONGEST_NAME = 200
const LONGEST_TITLE = WORKSPACE_LIMITS.titleChars
const FIRST = 'triage'
const OPEN = [FIRST, 'backlog', 'todo', 'in-progress', 'in-review'] as const
const PRIORITIES = ['none', 'urgent', 'high', 'medium', 'low'] as const
const MANY = { team: 'Teams', project: 'Projects', label: 'Labels', person: 'People' } as const

const NO_TEAM = 'There is no team here in which an issue can be made.'
const ONLY_TRIAGE = 'This connection may only suggest, so a new issue starts in triage. Leave status out, or give triage.'
const NAME_A_TEAM = 'This connection can’t make an issue in the team of that parent, so name the team and project of the issue.'
const NAME_A_PROJECT = 'This connection only reaches some projects, so name the project of the issue.'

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

export function issuesTools({ platform: { db }, records }: Pick<ToolParts, 'platform' | 'identity' | 'records'>): readonly AgentTool[] {
  const { isOutside, namesIn, openProjects } = createListed(records)
  const { forAgents } = records
  const canBeSeen = (text: string) => text.trim() !== '' && !!records

  async function placesIn(tx: Tx, scope: WriteScope) {
    const teams = (await forAgents.teamsForIssues(tx, scope.grant)).map(({ id, data }) => ({ id, name: data?.name ?? id, outside: false }))
    const open = await openProjects(tx, scope)
    const teamOf = new Map((await records.list(scope.grant.workspace, 'projects', { ids: [...open.keys()], fields: ['team'], tx })).map(({ id, data }) => [id, data?.team]))
    const projects = [...open.values()].filter(({ id }) => teams.some(team => team.id === teamOf.get(id)))
    return { teams: scope.grant.projects === 'all' ? teams : teams.filter(({ id }) => projects.some(project => teamOf.get(project.id) === id)), projects, teamOf }
  }

  const named = z.string().trim().min(1).max(LONGEST_NAME * 5)
  const issueInput = {
    title: z.string().trim().max(LONGEST_TITLE, `This title is too long. The most is ${LONGEST_TITLE} characters.`).regex(/^[^\r\n]*$/, 'Give the title on one line.').refine(canBeSeen, 'Give the issue a title.'),
    description: z.string().optional().describe('Markdown. It is kept as you write it.'),
    team: named.optional().describe('Id or name. Left out: the team of the project or parent, or else the first one.'),
    project: named.nullable().optional().describe('Id or name. Left out: the project of the parent.'),
    parent: named.optional().describe('Id of the issue above this one.'),
    status: z.enum(OPEN).optional().describe('Left out: backlog. A connection that may only suggest always starts in triage.'),
    priority: z.enum(PRIORITIES).optional(),
    assignee: named.nullable().optional().describe('Id or name, or me for the person of this connection.'),
    labels: z.array(named).max(50).optional().describe('Ids or names of labels that exist.'),
    due: z.iso.date().optional().describe('Such as 2027-01-31.'),
  }
  const saveIssue: WriteTool<typeof issueInput> = {
    name: 'save_issue', title: 'Create an issue', app: 'office', level: 'suggest', writes: true, destructive: false, idempotent: true, input: issueInput,
    words: 'Create an issue. Only the title is needed. The answer tells its id and where it went. People see that you made it, and its text is marked as outside text.',
    write: ({ team, project, parent, status, assignee, labels, ...words }, call) => call.save(async (tx, scope) => {
      const { grant } = scope
      const isSuggested = grant.level === 'suggest'
      if (isSuggested && status && status !== FIRST) throw new ToolRefused(ONLY_TRIAGE)
      const places = await placesIn(tx, scope)
      const inTeam = team === undefined ? undefined : chooser('team', places.teams)(team)
      const inProject = project && chooser('project', inTeam ? places.projects.filter(({ id }) => places.teamOf.get(id) === inTeam) : places.projects)(project)
      if (parent !== undefined && !(await scope.keep([parent], id => ({ issues: [id] }))).length) throw new ToolRefused(noSuch('parent', parent))
      const labelOf = chooser('label', labels?.length ? [...(await namesIn(tx, scope, 'labels')).values()] : [])
      const issue = await forAgents.issueFrom(tx, grant, {
        ...words, team: inTeam, project: inProject, parent, status: isSuggested ? FIRST : status, labels: labels?.map(labelOf), ...(assignee === null && { assignee }),
      }, places.teams.length ? undefined : new Set<string>())
      if (!issue && (parent || !places.teams.length)) throw new ToolRefused(places.teams.length ? `${NAME_A_TEAM} ${listOf('team', places.teams)}` : NO_TEAM)
      if (!issue || (grant.projects !== 'all' && !issue.project)) throw new ToolRefused(`${NAME_A_PROJECT} ${listOf('project', places.projects)}`)
      if (assignee) {
        const mayRead = await forAgents.assignees(tx, grant, issue)
        const people = [...(await namesIn(tx, scope, 'people')).values()].filter(({ id }) => mayRead(id))
        issue.assignee = assignee === 'me' ? records.storedPerson(grant) : chooser('person', people)(assignee)
      }
      const [id, result] = await scope.change({ projects: issue.project ? [issue.project] : [], issues: parent ? [parent] : [] }, async newId => {
        const made = await newId('issues', { team: issue.team })
        return [made, await forAgents.createIssue(tx, grant, call.actor.agent, { key: call.key, id: made, issue, line: await newId('activity') })] as const
      })
      return outcomeOf('issue', id, result)
    }),
    answer: (outcome, call) => db.tx(async tx => {
      const id = madeIn(outcome)
      const [row] = await (await call.scopeIn(tx)).list('issues', { ids: [id] })
      if (!row?.data) return { text: goneNow(`${id} was created`), data: { id, missing: true } }
      const { title, status, team, project, assignee, parent } = row.data
      const outside = isOutside(row.data)
      const facts = Object.entries({ team, project, parent, assignee }).flatMap(([name, value]) => (value ? [{ own: `${name} ${value}` }] : []))
      return {
        text: `${lineOf(`${id} created`, status, ...facts, { own: `revision ${row.rev}` })}\n${fenced(oneLine(title, LONGEST_TITLE), outside, ' ')}`,
        data: { id, rev: row.rev, title, status: shownFact(status), team, project: project ?? null, parent: parent ?? null, assignee, outside },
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
      const [row] = await keep(await records.list(grant.workspace, 'activity', { ids: [id], tx }), () => ({ issues: ['OPS-1', issue].slice(2) , projects: ['launch'] }))
      if (!row) return { text: goneNow(`The comment ${id} was added to ${issue}`), data: { id, issue, missing: true } }
      return { text: lineOf(`Comment ${id} added`, { own: `on ${issue}` }, { own: `revision ${row.rev}` }), data: { id, issue, rev: row.rev } }
    }),
  }

  return [saveIssue, comment]
}
