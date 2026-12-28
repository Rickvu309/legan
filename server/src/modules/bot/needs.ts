import type { Need as Listed } from '../../../../shared/index.ts'
import { shortened, type AccountId, type Tx } from '../../platform/index.ts'
import type { NeedsHandle } from '../needs/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { hiddenAmong } from './hidden.ts'
import { fit, safeTitle, tokens } from './words.ts'

export type Need = Pick<Listed, 'id' | 'reason' | 'title' | 'key' | 'step'> & { place?: string; unnamed?: boolean; issue?: string | null; hidden?: true; behind?: Behind }

export type FullNeed = Listed & { place?: string; hidden?: true; behind?: Behind }

export type FullReader = { list(accountId: AccountId): Promise<FullNeed[]>; zone: NeedsHandle['zone'] }

export type NeedsReader = { list(accountId: AccountId): Promise<Need[]>; zone: NeedsHandle['zone'] }

const GROUPS: ReadonlyArray<{ heading: string; reasons: ReadonlyArray<Need['reason']> }> = [
  { heading: 'Needs you', reasons: ['waiting', 'failed', 'due'] },
  { heading: 'Working', reasons: ['working'] },
  { heading: 'To check', reasons: ['finished'] },
]
export const MOST_SHOWN = 8

export type Records = Pick<WorkspaceHandle, 'list' | 'closedIssues'> & Parameters<typeof hiddenAmong>[0]

export type Work = Pick<RunsHandle, 'closedRuns'>

type Listing = Pick<RunsHandle, 'latest'>

export type Behind = { issues: readonly string[]; documents: readonly string[]; runs?: readonly string[]; chat?: { session: string; project: string | null } }

export const behindNeed = (need: Need): Behind => need.behind ?? { issues: need.issue ? [need.issue] : [], documents: [] }

export async function behindNeeds(records: Records, work: Listing, accountId: AccountId, rows: readonly Pick<Listed, 'id' | 'issue' | 'session' | 'run' | 'project'>[]): Promise<(id: string) => Behind> {
  const ids = [...new Set(rows.flatMap(row => row.session ?? []))]
  const [sessions, latest] = await Promise.all([
    ids.length ? records.list(accountId, 'agentSessions', { ids, fields: ['issue', 'document', 'documents', 'sources'] }) : [],
    rows.some(row => row.run) ? work.latest(accountId) : [],
  ])
  const runOf = new Map(latest.map(run => [run.id as string, run]))
  const chats = new Map(sessions.map(({ id, data }) => [id, data]))
  const behind = new Map(rows.map(({ id, issue, session, run, project }) => {
    const chat = session ? chats.get(session) : null
    const last = run ? runOf.get(run) : null
    return [id, {
      issues: [...new Set([issue ?? [], chat?.issue ?? [], last?.issueId ?? []].flat())],
      documents: [...new Set([chat?.document ?? [], chat?.documents ?? [], chat?.sources ?? [], last?.documentId ?? [], last?.sources ?? []].flat())],
      ...(run && { runs: [run] }),
      ...(run && session && !issue && { chat: { session, project } }),
    }]
  }))
  return id => behind.get(id) ?? { issues: [], documents: [] }
}

export async function closedAmong(records: Records, work: Work, accountId: AccountId, about: readonly Behind[], tx?: Tx): Promise<(one: Behind) => boolean> {
  const issues = await records.closedIssues(accountId, about.flatMap(one => one.issues), tx ? { tx } : {})
  const documents = await hiddenAmong(records, accountId, about.flatMap(one => one.documents), tx)
  const runs = await work.closedRuns(accountId, about.flatMap(one => one.runs ?? []), tx ? { tx } : {})
  return one => one.issues.some(id => issues.has(id)) || one.documents.some(id => documents.has(id)) || (one.runs ?? []).some(id => runs.has(id))
}

export const moreInLegan = (hidden: number): string => `${hidden} more in Legan`

export const readNeeds = (needs: Pick<NeedsHandle, 'list' | 'zone'>, records: Records, work: Work & Listing): FullReader => ({
  zone: needs.zone,
  async list(accountId) {
    const listed = await needs.list(accountId)
    const behind = await behindNeeds(records, work, accountId, listed)
    const isClosed = await closedAmong(records, work, accountId, listed.map(row => behind(row.id)))
    const rows = listed.map((row, i) => (isClosed(behind(row.id)) ? { ...row, id: `hidden:${i}`, path: '', title: '', key: null, project: null, step: '', issue: null, session: null, run: null, hidden: true as const } : { ...row, behind: behind(row.id) }))
    const ids = [...new Set(rows.flatMap(row => (row.key === null && row.project ? [row.project] : [])))]
    const names = new Map((ids.length ? await records.list(accountId, 'projects', { ids, fields: ['name'] }) : []).map(({ id, data }) => [id, data?.name]))
    return rows.map(row => {
      const place = row.key === null && row.project ? names.get(row.project) : undefined
      return place ? { ...row, place } : row
    })
  },
})

type Told = { name(need: Need): string; step(need: Need): string }

const nameOf = ({ key, title }: Need): string => [key, safeTitle(title) || 'Untitled'].filter(Boolean).join(' ')

const TO_PERSON: Told = { name: nameOf, step: ({ step }) => step }

const TO_MODEL: Told = {
  name: need => {
    if (need.unnamed) return `${need.key ?? 'no id'}, name left out`
    return need.key ? nameOf(need) : `${need.behind?.runs?.length ? 'a chat, no id' : 'no id'}, “${safeTitle(need.title) || 'Untitled'}”`
  },
  step: ({ reason, step }) => (reason === 'finished' ? 'finished, ready to check' : step),
}

function lineOf(need: Need, told: Told): string {
  const { place } = need
  const about = [told.name(need), place && `in ${safeTitle(place)}`].filter(Boolean).join(' ')
  const next = shortened(safeTitle(told.step(need)), 80)
  return next ? `${/[?!…]$/.test(about) ? about : `${about.replace(/[.:;,]+$/, '')}:`} ${next}` : about
}

export const shownIn = <N extends Need>(needs: readonly N[]): N[] => GROUPS.flatMap(({ reasons }) => needs.filter(need => !need.hidden && reasons.includes(need.reason)).slice(0, MOST_SHOWN))

type Group = { heading: string; lines: readonly string[]; count: number; unnamed: number }

function groupsOf(needs: readonly Need[], bullet: string, told: Told): (most: number) => string[] {
  const hidden = needs.filter(need => need.hidden).length
  const groups = GROUPS.flatMap(({ heading, reasons }): Group[] => {
    const here = needs.filter(need => !need.hidden && reasons.includes(need.reason))
    return here.length ? [{ heading, unnamed: here.findIndex(need => need.unnamed), lines: here.slice(0, MOST_SHOWN).map(need => `${bullet} ${lineOf(need, told)}`), count: here.length }] : []
  })
  return most => [
    ...groups.map(({ heading, lines, count }) => [heading, ...lines.slice(0, most), ...(count > most ? [`and ${count - most} more`] : [])].join('\n')),
    ...(hidden ? [moreInLegan(hidden)] : []),
    ...(told === TO_MODEL && groups.some(({ unnamed }) => unnamed >= 0 && unnamed < most) ? ['Legan was not given the names left out here. The person sees them in Legan.'] : []),
  ]
}

export function nowText(needs: readonly Need[] | null): string {
  if (!needs) return 'I can’t read your work right now. Open Legan to see it.'
  return groupsOf(needs, '•', TO_PERSON)(MOST_SHOWN).join('\n\n') || 'Nothing is working, and nothing waits for you.'
}

export function nowWithin(needs: readonly Need[], cap: number): string {
  const groups = groupsOf(needs, '-', TO_MODEL)
  for (let most = MOST_SHOWN; most > 1; most--) {
    const text = groups(most).join('\n')
    if (tokens(text) <= cap) return text
  }
  return fit(groups(1).join('\n'), cap)
}
