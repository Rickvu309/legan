import type { Need as Listed } from '../../../../shared/index.ts'
import type { AccountId } from '../../platform/index.ts'
import type { NeedsHandle } from '../needs/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { hiddenAmong } from './hidden.ts'
import { fit, safeTitle, short, tokens } from './words.ts'

export type Need = Pick<Listed, 'id' | 'reason' | 'title' | 'key' | 'step'> & { place?: string; issue?: string | null; hidden?: true }

export type FullNeed = Listed & { place?: string; hidden?: true }

export type FullReader = { list(accountId: AccountId): Promise<FullNeed[]>; zone: NeedsHandle['zone'] }

export type NeedsReader = { list(accountId: AccountId): Promise<Need[]>; zone: NeedsHandle['zone'] }

const GROUPS: ReadonlyArray<{ heading: string; reasons: ReadonlyArray<Need['reason']> }> = [
  { heading: 'Needs you', reasons: ['waiting', 'failed', 'due'] },
  { heading: 'Working', reasons: ['working'] },
  { heading: 'Done lately', reasons: ['finished'] },
]
const MOST_SHOWN = 8

type Records = Pick<WorkspaceHandle, 'list' | 'leganMayRead'>

type Work = Pick<RunsHandle, 'latest'>

export type Behind = { issues: readonly string[]; documents: readonly string[] }

export async function behindNeeds(records: Records, work: Work, accountId: AccountId, rows: readonly Pick<Listed, 'id' | 'issue' | 'session' | 'run'>[]): Promise<(id: string) => Behind> {
  const ids = [...new Set(rows.flatMap(row => row.session ?? []))]
  const [sessions, runs] = await Promise.all([
    ids.length ? records.list(accountId, 'agentSessions', { ids, fields: ['issue', 'document', 'documents'] }) : [],
    rows.some(row => row.run) ? work.latest(accountId) : [],
  ])
  const chats = new Map(sessions.map(({ id, data }) => [id, data]))
  const runOf = new Map(runs.map(run => [run.id as string, run]))
  const behind = new Map(rows.map(({ id, issue, session, run }) => {
    const chat = session ? chats.get(session) : null
    const last = run ? runOf.get(run) : null
    return [id, { issues: [...new Set([issue ?? [], chat?.issue ?? [], last?.issueId ?? []].flat())], documents: [...new Set([chat?.document ?? [], chat?.documents ?? [], last?.documentId ?? []].flat())] }]
  }))
  return id => behind.get(id) ?? { issues: [], documents: [] }
}

export async function closedAmong(records: Records, accountId: AccountId, about: readonly Behind[]): Promise<(one: Behind) => boolean> {
  const issues = [...new Set(about.flatMap(one => one.issues))]
  const [known, documents] = await Promise.all([
    issues.length ? records.list(accountId, 'issues', { ids: issues, fields: ['importedPrivate', 'project'] }) : [],
    hiddenAmong(records, accountId, about.flatMap(one => one.documents)),
  ])
  const open = new Set(known.filter(({ data }) => data && records.leganMayRead(data)).map(({ id }) => id))
  return one => one.issues.some(id => !open.has(id)) || one.documents.some(id => documents.has(id))
}

async function hiddenNeeds(records: Records, work: Work, accountId: AccountId, rows: readonly Listed[]): Promise<(id: string) => boolean> {
  const behind = await behindNeeds(records, work, accountId, rows)
  const isClosed = await closedAmong(records, accountId, rows.map(row => behind(row.id)))
  return id => isClosed(behind(id))
}

export const moreInLegan = (hidden: number): string => `${hidden} more in Legan`

export const readNeeds = (needs: Pick<NeedsHandle, 'list' | 'zone'>, records: Records, work: Work): FullReader => ({
  zone: needs.zone,
  async list(accountId) {
    const listed = await needs.list(accountId)
    const isHidden = await hiddenNeeds(records, work, accountId, listed)
    const rows = listed.map((row, i) => (isHidden(row.id) ? { ...row, id: `hidden:${i}`, path: '', title: '', key: null, project: null, step: '', issue: null, session: null, run: null, hidden: true as const } : row))
    const ids = [...new Set(rows.flatMap(row => (row.key === null && row.project ? [row.project] : [])))]
    const names = new Map((ids.length ? await records.list(accountId, 'projects', { ids, fields: ['name'] }) : []).map(({ id, data }) => [id, data?.name]))
    return rows.map(row => {
      const place = row.key === null && row.project ? names.get(row.project) : undefined
      return place ? { ...row, place } : row
    })
  },
})

function lineOf({ key, title, place, step }: Need): string {
  const about = [key, safeTitle(title) || 'Untitled', place && `in ${safeTitle(place)}`].filter(Boolean).join(' ')
  const next = short(safeTitle(step), 80)
  return next ? `${/[?!…]$/.test(about) ? about : `${about.replace(/[.:;,]+$/, '')}:`} ${next}` : about
}

export const shownIn = <N extends Need>(needs: readonly N[]): N[] => GROUPS.flatMap(({ reasons }) => needs.filter(need => !need.hidden && reasons.includes(need.reason)).slice(0, MOST_SHOWN))

function groupsOf(needs: readonly Need[], bullet: string, most: number): string[] {
  const hidden = needs.filter(need => need.hidden).length
  return [...GROUPS.flatMap(({ heading, reasons }) => {
    const here = needs.filter(need => !need.hidden && reasons.includes(need.reason))
    const more = here.length - most
    return here.length ? [[heading, ...here.slice(0, most).map(need => `${bullet} ${lineOf(need)}`), ...(more > 0 ? [`and ${more} more`] : [])].join('\n')] : []
  }), ...(hidden ? [moreInLegan(hidden)] : [])]
}

export function nowText(needs: readonly Need[] | null): string {
  if (!needs) return 'I can’t read your work right now. Open Legan to see it.'
  return groupsOf(needs, '•', MOST_SHOWN).join('\n\n') || 'Nothing is working, and nothing waits for you.'
}

export function nowWithin(needs: readonly Need[], cap: number): string {
  for (let most = MOST_SHOWN; most > 1; most--) {
    const text = groupsOf(needs, '-', most).join('\n')
    if (tokens(text) <= cap) return text
  }
  return fit(groupsOf(needs, '-', 1).join('\n'), cap)
}
