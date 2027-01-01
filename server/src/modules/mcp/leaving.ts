import { isDeepStrictEqual } from 'node:util'

type Data = Readonly<Record<string, unknown>> | null
type Written = { collection: string; id: string; data: Data; before: Data }

const PLACES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  issues: { parent: 'issues', project: 'projects' },
  documents: { parent: 'documents', project: 'projects' },
  projects: { resources: 'documents' },
}

const fieldOf = (value: unknown, name: string): unknown => (typeof value === 'object' && value !== null ? Object.entries(value).find(([field]) => field === name)?.[1] : undefined)
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value])

function movesAlong(field: string, { collection, data, before }: Written, left: readonly string[]): boolean {
  if (collection === 'issues') return field === 'changedAt'
  if (collection !== 'documents' || !left.includes('project')) return false
  return field === 'visibility' ? data?.[field] === 'Restricted' && before?.[field] !== 'Only you' : ['team', 'pinnedToTeam'].includes(field) && (data?.[field] ?? null) === null
}

export function isLetGo(one: Written, gone: ReadonlySet<string>): boolean {
  const { collection, data, before } = one
  const places = PLACES[collection]
  if (!places || !data || !before) return false
  const changed = [...new Set([...Object.keys(data), ...Object.keys(before)])].filter(field => !isDeepStrictEqual(data[field] ?? null, before[field] ?? null))
  const left = changed.filter(field => {
    const isGone = (id: unknown) => gone.has(`${places[field]}\0${String(id)}`)
    return field in places && (Array.isArray(before[field]) ? isDeepStrictEqual(data[field], before[field].filter(id => !isGone(id))) : isGone(before[field]) && !data[field])
  })
  return left.length > 0 && changed.every(field => left.includes(field) || movesAlong(field, one, left))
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
    return collection === 'activity' && isGone('issues', id) && !before?.['issue'] && Array.isArray(before?.['value'])
  }
  if (collection === 'deletedDocuments') return isGone('documents', id) && fieldOf(data['doc'], 'id') === id
  if (collection === 'initiatives') return onlyLoses('projects', one => isGone('projects', one))
  if (collection !== 'storeValues') return false
  if (plain === 'pins') return onlyLoses('value', one => isGone('documents', one))
  if (plain === 'favorites') return onlyLoses('value', one => fieldOf(one, 'kind') === 'issue' && isGone('issues', fieldOf(one, 'id')))
  return plain === 'reviewsPending' && [...gone].some(key => key.startsWith('issues\0')) && typeof data['value'] === 'number' && data['value'] < Number(before?.['value'])
}
