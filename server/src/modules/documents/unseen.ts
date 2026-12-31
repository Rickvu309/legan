import { inOrder } from './inOrder.ts'
import type { DocumentBody } from './model.ts'

export function withUnseen(read: DocumentBody, { body, shown }: { body: DocumentBody; shown: DocumentBody }): DocumentBody {
  const seen = new Set(shown)
  const taken = new Set([...body, ...read].map(({ id }) => id))
  const unseen = new Set(body.flatMap(block => (seen.has(block) ? [] : [block.id])))
  let made = 0
  const next = read.map(block => {
    if (!unseen.has(block.id)) return block
    while (taken.has(`md${++made}`)) continue
    return { ...block, id: `md${made}` }
  })
  const { same, instead } = inOrder(shown.map(({ id }) => id), next.map(({ id }) => id))
  const places = new Map([...instead, ...same].map(([now, was]) => [shown[was], now]))
  const after = new Map<number, DocumentBody>()
  let last = -1
  for (const block of body) {
    if (seen.has(block)) last = places.get(block) ?? last
    else after.set(last, [...after.get(last) ?? [], block])
  }
  return [...after.get(-1) ?? [], ...next.flatMap((block, at) => [block, ...after.get(at) ?? []])]
}
