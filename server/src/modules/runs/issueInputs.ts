import type { Doc, Issue, Person, Project, Team } from '../../../../shared/index.ts'
import type { AccountId } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'

const LIMIT = 50
const PRIVATE: readonly string[] = ['invite', 'private']
const LISTS = ['files', 'resources', 'access']

type InputDocument = Pick<Doc, 'id'> & Partial<Pick<Doc, 'owner' | 'access' | 'visibility' | 'draft' | 'team' | 'project' | 'issue' | 'touched' | 'updatedAt'>>

export type InputState = {
  session: { me: string; alone: boolean }
  people: readonly Pick<Person, 'id' | 'role'>[]
  teams: readonly (Pick<Team, 'id'> & Partial<Pick<Team, 'access' | 'archived' | 'joined'>>)[]
  projects: readonly (Pick<Project, 'id'> & Partial<Pick<Project, 'team' | 'resources'>>)[]
  issues: readonly (Pick<Issue, 'id'> & Partial<Pick<Issue, 'project' | 'files'>>)[]
  documents: readonly InputDocument[]
}

function mayOpen({ owner, access, visibility, draft }: InputDocument, { me, alone }: InputState['session']): boolean {
  if (alone || owner === me || access?.some(entry => entry.person === me)) return true
  if (visibility === 'Only you' || draft) return false
  return !access || visibility === 'Workspace'
}

function mayUseTeam({ teams }: InputState, id: string | null | undefined): boolean {
  if (!id) return true
  const team = teams.find(one => one.id === id)
  return !!team && !team.archived && (!PRIVATE.includes(team.access ?? 'open') || !!team.joined)
}

const changedAt = ({ touched, updatedAt }: InputDocument): number => Math.max(touched || 0, Date.parse(updatedAt ?? '') || 0)

function documentsOfWork({ issues, projects, documents }: InputState, issueId: string): InputDocument[] {
  const issue = issues.find(one => one.id === issueId)
  const project = issue?.project ? projects.find(one => one.id === issue.project) : undefined
  const resources = new Set(project?.resources)
  return issue ? documents.filter(doc => doc.issue === issueId || (!!project && (doc.project === project.id || resources.has(doc.id)))) : []
}

export function issueInputs(state: InputState, issueId: string, only?: readonly string[]): { sources: string[]; files: { fileId: string }[]; leftOut: number } | null {
  const issue = state.issues.find(one => one.id === issueId)
  if (!issue || (only && !(issue.project && only.includes(issue.project)))) return null
  const role = state.people.find(one => one.id === state.session.me)?.role
  const teamOf = (doc: InputDocument) => state.projects.find(one => one.id === doc.project)?.team || doc.team
  const open = !role || role === 'Guest' ? [] : documentsOfWork(state, issueId).filter(doc => mayOpen(doc, state.session) && mayUseTeam(state, teamOf(doc)))
  const documents = only ? open.filter(doc => doc.project && only.includes(doc.project)) : open
  const latest = documents.toSorted((a, b) => Number(b.issue === issueId) - Number(a.issue === issueId) || changedAt(b) - changedAt(a))
  return {
    sources: (documents.length > LIMIT ? latest.slice(0, LIMIT) : documents).map(doc => doc.id),
    files: (issue.files ?? []).slice(-LIMIT).map(({ fileId }) => ({ fileId })),
    leftOut: open.length - documents.length,
  }
}

export async function readIssueInputs(records: WorkspaceHandle, accountId: AccountId, issueId: string, person: AccountId): Promise<InputState> {
  const list = async (collection: string, fields: readonly string[], ids?: readonly string[]) =>
    (await records.list(accountId, collection, { fields, ...(ids && { ids }) })).map(({ id, data }) => ({ ...Object.fromEntries(Object.entries(data ?? {}).filter(([field, value]) => !LISTS.includes(field) || Array.isArray(value))), id }))
  const alone = person === accountId
  const [closed, issues, projects, teams, documents, people] = await Promise.all([
    records.closedIssues(accountId, [issueId]),
    list('issues', ['project', 'files'], [issueId]),
    list('projects', ['team', 'resources']),
    list('teams', ['access', 'archived', 'joined']),
    list('documents', ['owner', 'access', 'visibility', 'draft', 'team', 'project', 'issue', 'touched', 'updatedAt']),
    alone ? [{ id: person, role: 'Admin' }] : list('people', ['role'], [person]),
  ])
  const state = { session: { me: person, alone }, people, teams, projects, issues: issues.filter(({ id }) => !closed.has(id)), documents } as InputState
  const ofWork = documentsOfWork(state, issueId)
  const [shut, isClosed] = await Promise.all([
    records.closedDocuments(accountId, ofWork.map(({ id }) => id)),
    records.closedSources({ workspace: accountId, person }, [issueId, ...ofWork.map(({ id }) => id)]),
  ])
  return { ...state, issues: state.issues.filter(({ id }) => !isClosed(id, 'issues')), documents: ofWork.filter(({ id }) => !shut.has(id) && !isClosed(id, 'documents')) }
}
