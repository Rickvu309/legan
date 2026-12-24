import type { Need as Listed } from '../../../../shared/index.ts'
import type { AccountId } from '../../platform/index.ts'
import type { NeedsHandle } from '../needs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { fit, safeTitle, short, tokens } from './words.ts'

export type Need = Pick<Listed, 'id' | 'reason' | 'title' | 'key' | 'step'> & { place?: string; issue?: string | null; hidden?: true }

export type NeedsReader = { list(accountId: AccountId): Promise<Need[]>; zone: NeedsHandle['zone'] }

const GROUPS: ReadonlyArray<{ heading: string; reasons: ReadonlyArray<Need['reason']> }> = [
  { heading: 'Needs you', reasons: ['waiting', 'failed', 'due'] },
  { heading: 'Working', reasons: ['working'] },
  { heading: 'Done lately', reasons: ['finished'] },
]
const MOST_SHOWN = 8

export async function privateIssues(records: Pick<WorkspaceHandle, 'list' | 'leganMayRead'>, accountId: AccountId, rows: readonly Pick<Listed, 'issue'>[]): Promise<ReadonlySet<string>> {
  const ids = [...new Set(rows.flatMap(row => row.issue ?? []))]
  const known = ids.length ? await records.list(accountId, 'issues', { ids, fields: ['importedPrivate', 'project'] }) : []
  const readable = new Set(known.filter(({ data }) => data && records.leganMayRead(data)).map(({ id }) => id))
  return new Set(ids.filter(id => !readable.has(id)))
}

export const moreInLegan = (hidden: number): string => `${hidden} more in Legan`

export const readNeeds = (needs: Pick<NeedsHandle, 'list' | 'zone'>, records: Pick<WorkspaceHandle, 'list' | 'leganMayRead'>): NeedsReader => ({
  zone: needs.zone,
  async list(accountId) {
    const listed = await needs.list(accountId)
    const shut = await privateIssues(records, accountId, listed)
    const rows = listed.map((row, i) => (row.issue && shut.has(row.issue) ? { ...row, id: `hidden:${i}`, path: '', title: '', key: null, project: null, step: '', issue: null, session: null, run: null, hidden: true as const } : row))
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
