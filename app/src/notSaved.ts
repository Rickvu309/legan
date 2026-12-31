import { wasTold } from './lib/told/told.ts'

export type RefusedChange = { op: 'put' | 'patch' | 'delete'; collection: string; id: string; data?: Record<string, unknown> | null; baseRev?: number }

export type RefusingClient = { onRefused(fn: (change: RefusedChange, reason?: string, info?: { quiet?: boolean; told?: boolean }) => void): () => void }

export type Naming = (collection: string, id: string) => string | null

const KINDS = new Map([
  ['labels', 'label'],
  ['labelGroups', 'label group'],
  ['savedViews', 'view'],
  ['initiatives', 'initiative'],
  ['updates', 'update'],
  ['templates', 'template'],
  ['documentTemplates', 'template'],
  ['teams', 'team'],
  ['issues', 'issue'],
  ['projects', 'project'],
  ['documents', 'document'],
])

const VALUES = new Map([['settings', 'Settings'], ['favorites', 'Favorites']])

const TOLD_ELSEWHERE = new Map([
  ['issues', ['title', 'status', 'description', 'priority', 'assignee']],
  ['projects', ['name', 'status']],
  ['documents', ['body', 'slides', 'design']],
])

const BY_LEGAN = ['updated', 'touched', 'viewed']

const AGAIN = 'Reload the page, then try again.'

const why = (reason: string | undefined, collection: string): string => {
  if (reason === 'too_large') return 'It’s too large. Make it smaller, then try again.'
  const kind = KINDS.get(collection)
  return kind && (reason === 'deleted' || reason === 'not_found') ? `The ${kind} was deleted.` : AGAIN
}

const isToldElsewhere = ({ op, collection, data, baseRev }: RefusedChange): boolean => {
  const fields = TOLD_ELSEWHERE.get(collection)
  if (!fields || op === 'delete') return false
  return op === 'put' ? collection !== 'documents' && !baseRev : fields.some(field => field in (data ?? {}))
}

const isByLegan = ({ op, collection, data }: RefusedChange): boolean =>
  collection === 'documents' && op === 'patch' && Object.keys(data ?? {}).every(field => BY_LEGAN.includes(field))

function whatFailed(change: RefusedChange, nameOf: Naming): string | null {
  const { op, collection, id, data } = change
  if (collection === 'storeValues') return VALUES.has(id) ? `Your change to ${VALUES.get(id)} wasn’t saved.` : null
  const kind = KINDS.get(collection)
  if (!kind || wasTold(change) || isToldElsewhere(change) || isByLegan(change)) return null
  const name = nameOf(collection, id) ?? data?.['name'] ?? data?.['title']
  const named = typeof name === 'string' && name ? `the ${kind} “${name}”` : `this ${kind}`
  if (op === 'patch') return `Your change to ${named} wasn’t saved.`
  return `${named.replace('t', 'T')} wasn’t ${op === 'delete' ? 'deleted' : 'saved'}.`
}

export function tellNotSaved(client: RefusingClient, nameOf: Naming, say: (text: string) => void): () => void {
  let waiting: { change: RefusedChange; reason: string | undefined; info: { told?: boolean } | undefined }[] = []
  const tell = () => {
    const [first, ...others] = waiting.flatMap(({ change, reason, info }) => {
      if (info?.told) return []
      const failed = whatFailed(change, nameOf)
      return failed ? [`${failed} ${why(reason, change.collection)}`] : []
    })
    waiting = []
    if (first) say(others.length ? `${others.length + 1} changes weren’t saved. ${AGAIN}` : first)
  }
  return client.onRefused((change, reason, info) => {
    if (info?.quiet) return
    waiting.push({ change, reason, info })
    if (waiting.length === 1) queueMicrotask(tell)
  })
}
