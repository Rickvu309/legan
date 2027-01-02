import { parseId } from '../../platform/index.ts'

type Data = Readonly<Record<string, unknown>>
const DRAFTS = { blueprints: 'factory', requirements: 'factory', workOrders: 'factory', feedbackThemes: 'factory' } as const
const KINDS = { issues: 'issue', activity: 'issue', projects: 'project', documents: 'document', feedback: 'feedback', testResults: 'testResult', ...DRAFTS } as const
type Target = { kind: typeof KINDS[keyof typeof KINDS], id: string }
type Links = { target: Target, previous: string[], next: string[] }

const keeps = (collection: string): collection is keyof typeof KINDS => Object.hasOwn(KINDS, collection)
const hasPictures = (collection: string) => collection === 'documents' || Object.hasOwn(DRAFTS, collection)
export const marksHeld = (collection: string) => !Object.hasOwn(DRAFTS, collection)
const object = (value: unknown): value is Data => !!value && typeof value === 'object' && !Array.isArray(value)
const valid = (id: unknown): id is string => typeof id === 'string' && !!id && id.trim() === id && !id.includes('\0') && id.isWellFormed()

export function filesOf(collection: string, data: Data | null): { ids: string[], isWhole: boolean } {
  const ids = new Set<string>()
  let isWhole = true
  function read(item: unknown) {
    if (collection === 'activity' && typeof item === 'string') return
    if (!object(item)) isWhole = false
    else if (collection === 'projects') {
      const explicit = 'fileId' in item
      const id = parseId('file', explicit ? item['fileId'] : item['id'])
      if (id) ids.add(id)
      else if (explicit) isWhole = false
    } else if (!hasPictures(collection) || item['type'] === 'picture') {
      const file = hasPictures(collection) ? item['file'] : item['fileId']
      if (valid(file)) ids.add(file)
      else isWhole = false
    }
  }
  function collect(list: unknown) {
    if (Array.isArray(list)) list.forEach(read)
    else if (list !== undefined) isWhole = false
  }
  if (!data || !keeps(collection)) return { ids: [], isWhole }
  if (collection === 'activity') {
    collect(data['attach'])
    const replies = data['replies'] ?? []
    if (Array.isArray(replies)) for (const reply of replies) collect(object(reply) ? reply['attach'] : null)
    else isWhole = false
  } else collect(data[hasPictures(collection) ? 'body' : 'files'])
  return { ids: [...ids], isWhole }
}

export function recordFiles(collection: string, id: string, before: Data | null, after: Data | null): Links | false | null {
  if (!keeps(collection)) return null
  const { ids: next, isWhole } = filesOf(collection, after)
  const { ids: previous, isWhole: wasWhole } = filesOf(collection, before)
  if (!isWhole && wasWhole) return false
  if (!previous.length && !next.length) return null
  if (collection === 'activity') {
    const issue = next.length ? after?.['issue'] : before?.['issue']
    if (!valid(issue)) return false
    return { target: { kind: 'issue', id: issue }, previous: issue === before?.['issue'] ? previous : [], next }
  }
  return { target: { kind: KINDS[collection], id }, previous, next }
}
