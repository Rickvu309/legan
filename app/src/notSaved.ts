export type RefusedChange = { op: 'put' | 'patch' | 'delete'; collection: string; id: string; data?: Record<string, unknown> | null }

export type RefusingClient = { onRefused(fn: (change: RefusedChange, reason?: string) => void): () => void }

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
  ['projects', ['name', 'status', 'comments']],
  ['documents', ['title', 'parent', 'body', 'slides', 'design']],
])

const WHY = new Map([
  ['too_large', 'It’s too large. Make it smaller, then try again.'],
  ['deleted', 'It was deleted.'],
  ['not_found', 'It was deleted.'],
  ['server_owned', 'It can’t be changed here.'],
])

const isToldElsewhere = ({ op, collection, data }: RefusedChange): boolean => {
  const fields = TOLD_ELSEWHERE.get(collection)
  return !!fields && op !== 'delete' && (op === 'put' || fields.some(field => field in (data ?? {})))
}

function whatFailed(change: RefusedChange, nameOf: Naming): string | null {
  const { op, collection, id, data } = change
  if (collection === 'storeValues') return VALUES.has(id) ? `Your change to ${VALUES.get(id)} wasn’t saved.` : null
  const kind = KINDS.get(collection)
  if (!kind || isToldElsewhere(change)) return null
  const name = nameOf(collection, id) ?? data?.['name'] ?? data?.['title']
  const named = typeof name === 'string' && name ? `the ${kind} “${name}”` : `this ${kind}`
  if (op === 'patch') return `Your change to ${named} wasn’t saved.`
  return `${named.replace('t', 'T')} wasn’t ${op === 'delete' ? 'deleted' : 'saved'}.`
}

export function tellNotSaved(client: RefusingClient, nameOf: Naming, say: (text: string) => void): () => void {
  let waiting: { change: RefusedChange; reason: string | undefined }[] = []
  const tell = () => {
    const [first, ...others] = waiting.flatMap(({ change, reason }) => {
      const failed = whatFailed(change, nameOf)
      return failed ? [[failed, WHY.get(reason ?? '')].filter(Boolean).join(' ')] : []
    })
    waiting = []
    if (first) say(others.length ? `${others.length + 1} changes weren’t saved.` : first)
  }
  return client.onRefused((change, reason) => {
    waiting.push({ change, reason })
    if (waiting.length === 1) queueMicrotask(tell)
  })
}
