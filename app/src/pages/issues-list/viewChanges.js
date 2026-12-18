const IGNORED_PREFS = ['collapsed']

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).filter(k => value[k] !== undefined).sort().map(k => [k, canonical(value[k])]))
  }
  return value
}
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))

export const keptFilters = filters => (filters || []).filter(f => f.values?.some(v => v !== '' && v != null))

function filterKey(filters) {
  return keptFilters(filters)
    .map(f => ({ field: f.field, not: !!f.not, values: f.values.filter(v => v !== '' && v != null).map(String).sort() }))
    .sort((a, b) => a.field.localeCompare(b.field) || Number(a.not) - Number(b.not))
}

const shownProps = props => Object.keys(props || {}).filter(k => props[k]).sort()

function prefsDiffer(saved, current) {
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

export function viewChanges(view, defaults, list) {
  const scope = 'view:' + view.id
  const savedPrefs = { ...defaults, ...view.prefs }
  const prefsOverride = list?.prefs?.[scope]
  const filtersOverride = list?.filters?.[scope]
  const prefs = !!prefsOverride && prefsDiffer(savedPrefs, { ...savedPrefs, ...prefsOverride })
  const filters = !!filtersOverride && !equal(filterKey(view.spec), filterKey(filtersOverride))
  return { prefs, filters, any: prefs || filters }
}

export function overrideOf(list, scope) {
  return { prefs: list?.prefs?.[scope], filters: list?.filters?.[scope] }
}

export function withOverride(list, scope, { prefs, filters }) {
  const put = (obj, value) => {
    const next = { ...obj }
    if (value === undefined) delete next[scope]
    else next[scope] = value
    return next
  }
  return { ...list, prefs: put(list?.prefs, prefs), filters: put(list?.filters, filters) }
}
