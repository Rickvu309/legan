import { isDeepStrictEqual } from 'node:util'

type Data = Readonly<Record<string, unknown>> | null
type Written = { collection: string; id: string; data: Data; before: Data }

const PLACES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  issues: { parent: 'issues', project: 'projects' },
  documents: { parent: 'documents', project: 'projects' },
  projects: { resources: 'documents' },
}
const MOVES_ALONG: Readonly<Record<string, readonly string[]>> = { issues: ['changedAt'], documents: ['team', 'visibility', 'pinnedToTeam', 'title'], projects: [] }

const fieldOf = (value: unknown, name: string): unknown => (typeof value === 'object' && value !== null ? Object.entries(value).find(([field]) => field === name)?.[1] : undefined)
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value])

export function isLetGo({ collection, data, before }: Written, gone: ReadonlySet<string>): boolean {
  const places = PLACES[collection]
  if (!places || !data || !before) return false
  const changed = [...new Set([...Object.keys(data), ...Object.keys(before)])].filter(field => !isDeepStrictEqual(data[field] ?? null, before[field] ?? null))
  const left = changed.filter(field => {
    const isGone = (id: unknown) => gone.has(`${places[field]}\0${String(id)}`)
    return field in places && (Array.isArray(before[field]) ? isDeepStrictEqual(data[field], before[field].filter(id => !isGone(id))) : isGone(before[field]) && !data[field])
  })
  return left.length > 0 && changed.every(field => left.includes(field) || MOVES_ALONG[collection]?.includes(field))
}

export function goesAlong({ collection, id, data, before }: Written, gone: ReadonlySet<string>): boolean {
  const [plain = id] = id.split('\u001f')
  const isGone = (kind: string, one: unknown) => gone.has(`${kind}\0${String(one)}`)
  const onlyLoses = (field: string, leaves: (item: unknown) => boolean) =>
    isDeepStrictEqual({ ...data, [field]: null }, { ...before, [field]: null }) && isDeepStrictEqual(data?.[field], listOf(before?.[field]).filter(item => !leaves(item)))
  if (!data) {
    if (collection === 'updates') return before?.['kind'] === 'project' && isGone('projects', before['target'])
    if (collection === 'library') return isGone('documents', before?.['doc'])
    if (collection === 'drafts') return isGone('projects', plain)
    return collection === 'activity' && isGone('issues', id)
  }
  if (collection === 'deletedDocuments') return isGone('documents', id) && fieldOf(data['doc'], 'id') === id
  if (collection === 'initiatives') return onlyLoses('projects', one => isGone('projects', one))
  if (collection !== 'storeValues') return false
  if (plain === 'pins') return onlyLoses('value', one => isGone('documents', one))
  if (plain === 'favorites') return onlyLoses('value', one => fieldOf(one, 'kind') === 'issue' && isGone('issues', fieldOf(one, 'id')))
  return plain === 'reviewsPending' && typeof data['value'] === 'number' && data['value'] < Number(before?.['value'])
}
