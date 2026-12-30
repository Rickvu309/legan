export type RefusedChange = { op: string; collection: string; id: string; data?: unknown }
export type RefusedInfo = { message?: string | undefined; quiet?: boolean; told?: boolean }
export type Refused = { id: string; name: string; text: string; message: string }
type Data = Record<string, unknown>

const TYPED = ['title', 'name', 'description', 'text', 'body', 'note', 'message', 'instructions', 'prompt', 'question', 'content', 'summary']
const ALONGSIDE = ['storeOrder', 'auditLog', 'labelMeta', 'teamActivity']
const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)

function alongside({ collection, data }: RefusedChange): boolean {
  if (ALONGSIDE.includes(collection)) return true
  if (collection !== 'activity' || !isData(data)) return false
  const lines = Array.isArray(data['value']) ? data['value'] : [data]
  return lines.every(line => isData(line) && line['kind'] === 'event')
}

function wordsIn(data: unknown): string {
  if (!isData(data)) return ''
  const from = isData(data['value']) ? data['value'] : data
  const list = (field: string) => (Array.isArray(from[field]) ? from[field] as unknown[] : [])
  const [comment] = list('comments')
  const typed = [...TYPED.map(field => from[field]), ...list('lines'), isData(comment) && comment['text']]
  return typed.flatMap(value => (typeof value === 'string' && value.trim() ? [value.trim()] : [])).filter((text, i, all) => all.indexOf(text) === i).join('\n\n')
}

const nameIn = (data: unknown): string => {
  const from = isData(data) && isData(data['value']) ? data['value'] : data
  const name = isData(from) ? from['title'] ?? from['name'] : null
  return typeof name === 'string' ? name : ''
}

export function refusedTogether(changes: readonly { change: RefusedChange; info: RefusedInfo }[]): Refused[] {
  const said = changes.filter(({ change, info }) => !info.quiet && !info.told && change.collection !== 'auditLog')
  const main = said.filter(({ change }) => !alongside(change))
  const shown = main.length ? main : said.slice(0, 1)
  const rows = new Map<string, Refused>()
  for (const { change, info } of shown) {
    const id = change.collection + ':' + change.id
    const old = rows.get(id)
    const text = change.op === 'delete' ? '' : wordsIn(change.data)
    rows.set(id, { id, name: nameIn(change.data) || old?.name || '', text: [old?.text, text].filter(Boolean).join('\n\n'), message: info.message ?? old?.message ?? '' })
  }
  return [...rows.values()]
}

export function refusedNotice(count: number, only: Refused | undefined): string {
  if (count > 1) return '<n> changes weren’t saved.'
  if (only?.message) return only.message
  return only?.text ? 'Your change wasn’t saved. Your text is kept so you can copy it.' : 'Your change wasn’t saved.'
}
