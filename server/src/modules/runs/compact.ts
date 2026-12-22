import type { StoredEvent } from './fold.ts'

export type Compaction = { drop: number[]; merge: StoredEvent[] }

const idOf = (event: StoredEvent): string | null => (typeof event.data['id'] === 'string' && event.data['id'] ? event.data['id'] : null)
const textOf = (event: StoredEvent): string => (typeof event.data['text'] === 'string' ? event.data['text'] : '')

function byId(events: readonly StoredEvent[], types: readonly string[]): Map<string, StoredEvent[]> {
  const groups = new Map<string, StoredEvent[]>()
  for (const event of events) {
    const id = types.includes(event.type) ? idOf(event) : null
    if (!id) continue
    const group = groups.get(id)
    if (group) group.push(event)
    else groups.set(id, [event])
  }
  return groups
}

export function compactEvents(events: readonly StoredEvent[]): Compaction {
  const drop: number[] = []
  const merge: StoredEvent[] = []
  const steps = byId(events, ['step', 'stepDone'])
  const replies = byId(events, ['text', 'textDelta'])
  for (const [id, pieces] of replies) {
    const last = pieces.at(-1)
    if (pieces.length < 3 || !last || steps.has(id) || pieces[0]?.type !== 'textDelta') continue
    drop.push(...pieces.slice(1, -1).map(e => e.seq))
    if (last.type === 'text') continue
    const body = pieces.reduce((text, e) => (e.type === 'text' ? textOf(e) : text + textOf(e)), '')
    merge.push({ ...last, type: 'text', data: { id, text: body } })
  }
  for (const [id, pieces] of byId(events, ['writeDelta'])) {
    const step = steps.get(id) ?? []
    const [first, ...rest] = pieces
    if (!first || replies.has(id) || step.length > 2 || (step[0] && (step[0].type !== 'step' || step[0].seq > first.seq))) continue
    const result = step[1]
    if (result?.data['ok'] && result.data['detail'] && typeof result.data['detail'] === 'string') {
      drop.push(...pieces.map(e => e.seq))
      continue
    }
    if (!rest.length || (result && result.seq < (rest.at(-1)?.seq ?? 0))) continue
    drop.push(...rest.map(e => e.seq))
    merge.push({ ...first, data: { id, text: pieces.map(textOf).join('') } })
  }
  return { drop, merge }
}
