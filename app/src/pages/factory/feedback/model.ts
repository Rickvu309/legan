import type { Feedback, FeedbackStatus, FeedbackTheme, FeedbackType, FeedbackView, PriorityId } from '../../../../../shared/index.ts'
import type { Tone } from '../../../design-system/components/data-display/Tag/Tag.tsx'
import { quoteOf } from './words.ts'

export type Place = 'new' | 'themed' | 'planned' | 'done' | 'dismissed'

export const PLACES: readonly Place[] = ['new', 'themed', 'planned', 'done', 'dismissed']

export const PLACE: Record<Place, { words: string; tone: Tone; icon: string }> = {
  new: { words: 'New', tone: 'warning', icon: 'inbox' },
  themed: { words: 'In a theme', tone: 'neutral', icon: 'views' },
  planned: { words: 'Planned', tone: 'info', icon: 'calendar' },
  done: { words: 'Done', tone: 'success', icon: 'checkCircle' },
  dismissed: { words: 'Dismissed', tone: 'neutral', icon: 'close' },
}

export const STATUSES: readonly FeedbackStatus[] = ['new', 'planned', 'done', 'dismissed']

export const TYPES: readonly FeedbackType[] = ['bug', 'request', 'question', 'praise', 'other']

export const TYPE: Record<FeedbackType, { words: string; tone: Tone }> = {
  bug: { words: 'Bug', tone: 'danger' },
  request: { words: 'Request', tone: 'info' },
  question: { words: 'Question', tone: 'progress' },
  praise: { words: 'Praise', tone: 'success' },
  other: { words: 'Other', tone: 'neutral' },
}

export const SOURCES = ['Email', 'Call', 'Chat', 'Meeting', 'Survey', 'App review', 'Support', 'Social'] as const

export const typeOf = (type: string): FeedbackType => type in TYPE ? type as FeedbackType : 'other'

export function placeOf(item: Pick<Feedback, 'status'>, theme: Pick<FeedbackTheme, 'status'> | null | undefined): Place {
  if (item.status === 'dismissed') return 'dismissed'
  if (!theme) return item.status in PLACE ? item.status : 'new'
  return theme.status === 'new' ? 'themed' : theme.status
}

export type Item = Feedback & { name: string; place: Place; of: FeedbackTheme | null }

export type ThemeRow = FeedbackTheme & { name: string; said: Feedback[]; people: number; back: number }

export const joinItems = (feedback: readonly Feedback[], themes: readonly FeedbackTheme[]): Item[] => {
  const byId = new Map(themes.map(theme => [theme.id, theme]))
  return feedback.map(item => {
    const of = item.theme ? byId.get(item.theme) ?? null : null
    return { ...item, name: item.title, of, place: placeOf(item, of) }
  })
}

export const newestFirst = (a: Feedback, b: Feedback): number => b.receivedAt.localeCompare(a.receivedAt) || b.key.localeCompare(a.key, 'en', { numeric: true })

const personOf = (item: Feedback): string => item.from.trim().toLowerCase() || item.id

export function joinThemes(themes: readonly FeedbackTheme[], feedback: readonly Feedback[]): ThemeRow[] {
  const members = new Map<string, Feedback[]>()
  for (const item of feedback) if (item.theme && item.status !== 'dismissed') members.set(item.theme, [...(members.get(item.theme) ?? []), item])
  return themes.map(theme => {
    const said = (members.get(theme.id) ?? []).toSorted(newestFirst)
    const { statusAt } = theme
    return {
      ...theme, name: theme.title, said, people: new Set(said.map(personOf)).size,
      back: theme.status === 'done' && statusAt ? said.filter(item => item.receivedAt > statusAt).length : 0,
    }
  })
}

export const counted = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

export const saidBy = ({ said, people }: Pick<ThemeRow, 'said' | 'people'>): string =>
  said.length ? `${counted(said.length, 'quote')} from ${counted(people, 'person', 'people')}` : 'No feedback yet'

const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase()

export function matches(search: string, parts: readonly string[]): boolean {
  const query = fold(search).trim()
  if (!query) return true
  const text = fold(parts.join('\n'))
  return query.split(/\s+/).every(word => text.includes(word))
}

export const itemText = (item: Item): string[] => [item.key, item.title, quoteOf(item), ...item.body.map(block => 'text' in block ? block.text ?? '' : ''), item.from, item.source, item.of?.title ?? '']

export const themeText = (theme: ThemeRow): string[] => [theme.key, theme.title, ...theme.body.map(block => 'text' in block ? block.text ?? '' : '')]

type Facet<T> = (row: T) => readonly string[]

export const NOTHING = '-'

export const ITEM_FACETS: Record<string, Facet<Item>> = {
  status: item => [item.place],
  theme: item => [item.of?.id ?? NOTHING],
  type: item => [typeOf(item.type)],
  source: item => [item.source || NOTHING],
  from: item => [item.from || NOTHING],
  label: item => item.labels.length ? item.labels : [NOTHING],
}

export const THEME_FACETS: Record<string, Facet<ThemeRow>> = {
  status: theme => [theme.status],
  type: theme => [typeOf(theme.type)],
  priority: theme => [theme.priority],
  assignee: theme => [theme.assignee ?? NOTHING],
  label: theme => theme.labels.length ? theme.labels : [NOTHING],
}

export const filtered = <T>(rows: readonly T[], filters: FeedbackView['filters'], facets: Record<string, Facet<T>>): T[] =>
  rows.filter(row => Object.entries(filters).every(([id, values]) => !values.length || !facets[id] || facets[id](row).some(value => values.includes(value))))

const RANK: Record<PriorityId, number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 }

const words = (a: string, b: string): number => a ? b ? a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }) : -1 : b ? 1 : 0

type Order<T> = (a: T, b: T) => number

export const ITEM_SORTS: Record<string, Order<Item>> = {
  received: (a, b) => a.receivedAt.localeCompare(b.receivedAt),
  title: (a, b) => words(a.title, b.title),
  from: (a, b) => words(a.from, b.from),
  source: (a, b) => words(a.source, b.source),
  type: (a, b) => TYPES.indexOf(typeOf(a.type)) - TYPES.indexOf(typeOf(b.type)),
  theme: (a, b) => words(a.of?.title ?? '', b.of?.title ?? ''),
}

export const THEME_SORTS: Record<string, Order<ThemeRow>> = {
  said: (a, b) => a.said.length - b.said.length,
  title: (a, b) => words(a.title, b.title),
  type: (a, b) => TYPES.indexOf(typeOf(a.type)) - TYPES.indexOf(typeOf(b.type)),
  priority: (a, b) => RANK[a.priority] - RANK[b.priority],
  updated: (a, b) => (a.updatedAt ?? a.createdAt).localeCompare(b.updatedAt ?? b.createdAt),
}

export function sorted<T extends { key: string }>(rows: readonly T[], { sort, direction }: Pick<FeedbackView, 'sort' | 'direction'>, orders: Record<string, Order<T>>): T[] {
  const order = orders[sort] ?? (() => 0)
  const by = direction === 'desc' ? -1 : 1
  return rows.toSorted((a, b) => by * order(a, b) || b.key.localeCompare(a.key, 'en', { numeric: true }))
}
