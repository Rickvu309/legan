import type { IssueFilter } from '../../../../shared/index.ts'

type PrefsLike = { props?: Record<string, boolean> | undefined; [key: string]: unknown }
type Lists<P, F> = { prefs?: Record<string, P> | undefined; filters?: Record<string, F> | undefined }
type Override<P, F> = { prefs?: P | undefined; filters?: F | undefined }
type SavedView = { id: string; spec?: IssueFilter[] | undefined; prefs?: PrefsLike | undefined }

const IGNORED_PREFS = ['collapsed']

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return Object.fromEntries(Object.keys(record).filter(k => record[k] !== undefined).sort().map(k => [k, canonical(record[k])]))
  }
  return value
}
const equal = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))

export const keptFilters = (filters: readonly IssueFilter[] | null | undefined): IssueFilter[] => (filters || []).filter(f => f.values?.some(v => v !== '' && v != null))

function filterKey(filters: readonly IssueFilter[] | null | undefined) {
  return keptFilters(filters)
    .map(f => ({ field: f.field, not: !!f.not, values: f.values.filter(v => v !== '' && v != null).map(String).sort() }))
    .sort((a, b) => a.field.localeCompare(b.field) || Number(a.not) - Number(b.not))
}

const shownProps = (props: Record<string, boolean> | undefined) => Object.keys(props || {}).filter(k => props![k]).sort()

function prefsDiffer(saved: PrefsLike, current: PrefsLike) {
  const keys = new Set([...Object.keys(saved), ...Object.keys(current)])
  for (const key of keys) {
    if (IGNORED_PREFS.includes(key)) continue
    if (key === 'props') {
      if (!equal(shownProps(saved.props), shownProps(current.props))) return true
      continue
    }
    if (!equal(saved[key], current[key])) return true
  }
  return false
}

export function viewChanges(view: SavedView, defaults: PrefsLike, list: Lists<PrefsLike, IssueFilter[]> | undefined): { prefs: boolean; filters: boolean; any: boolean } {
  const scope = 'view:' + view.id
  const savedPrefs = { ...defaults, ...view.prefs }
  const prefsOverride = list?.prefs?.[scope]
  const filtersOverride = list?.filters?.[scope]
  const prefs = !!prefsOverride && prefsDiffer(savedPrefs, { ...savedPrefs, ...prefsOverride })
  const filters = !!filtersOverride && !equal(filterKey(view.spec), filterKey(filtersOverride))
  return { prefs, filters, any: prefs || filters }
}

export function overrideOf<P, F>(list: Lists<P, F> | undefined, scope: string): Override<P, F> {
  return { prefs: list?.prefs?.[scope], filters: list?.filters?.[scope] }
}

export function withOverride<P, F>(list: Lists<P, F> | undefined, scope: string, { prefs, filters }: Override<P, F>): { prefs: Record<string, P>; filters: Record<string, F> } {
  const put = <T>(obj: Record<string, T> | undefined, value: T | undefined): Record<string, T> => {
    const next = { ...obj }
    if (value === undefined) delete next[scope]
    else next[scope] = value
    return next
  }
  return { ...list, prefs: put(list?.prefs, prefs), filters: put(list?.filters, filters) }
}
