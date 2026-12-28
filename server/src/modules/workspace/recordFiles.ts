import { parseId } from '../../platform/index.ts'

type Data = Readonly<Record<string, unknown>>
type Target = { kind: 'issue' | 'project' | 'document', id: string }
type Links = { target: Target, previous: string[], next: string[] }

const object = (value: unknown): value is Data => !!value && typeof value === 'object' && !Array.isArray(value)
const valid = (id: unknown): id is string => typeof id === 'string' && !!id && id.trim() === id && !id.includes('\0') && id.isWellFormed()

function links(collection: string, data: Data | null) {
  const ids = new Set<string>()
  function collect(list: unknown) {
    if (list === undefined) return true
    if (!Array.isArray(list)) return false
    for (const item of list) {
      if (collection === 'activity' && typeof item === 'string') continue
      if (!object(item)) return false
      if (collection === 'projects') {
        const explicit = 'fileId' in item
        const id = parseId('file', explicit ? item['fileId'] : item['id'])
        if (id) ids.add(id)
        else if (explicit) return false
        continue
      }
      if (collection === 'documents' && item['type'] !== 'picture') continue
      const file = collection === 'documents' ? item['file'] : item['fileId']
      if (!valid(file)) return false
      ids.add(file)
    }
    return true
  }
  if (!data) return []
  if (collection === 'activity') {
    if (!collect(data['attach'])) return false
    const replies = data['replies']
    if (replies !== undefined && (!Array.isArray(replies) || !replies.every(reply => object(reply) && collect(reply['attach'])))) return false
  } else if (!collect(data[collection === 'documents' ? 'body' : 'files'])) return false
  return [...ids]
}

export function recordFiles(collection: string, id: string, before: Data | null, after: Data | null): Links | false | null {
  if (!['issues', 'projects', 'activity', 'documents'].includes(collection)) return null
  const next = links(collection, after)
  if (!next) return false
  const previous = links(collection, before) || []
  if (!previous.length && !next.length) return null
  if (collection === 'activity') {
    const issue = next.length ? after?.['issue'] : before?.['issue']
    if (!valid(issue)) return false
    return { target: { kind: 'issue', id: issue }, previous: issue === before?.['issue'] ? previous : [], next }
  }
  const kind = collection === 'documents' ? 'document' : collection === 'projects' ? 'project' : 'issue'
  return { target: { kind, id }, previous, next }
}
