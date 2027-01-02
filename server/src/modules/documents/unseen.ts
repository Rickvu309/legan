import { nextNumber } from './docxText.ts'
import { inOrder } from './inOrder.ts'
import type { Block, DocumentBody } from './model.ts'

function hiddenStarts(body: DocumentBody, shown: DocumentBody): (block: Block) => Block {
  const seen = new Set(shown)
  const held = new Map<string, { block: Block; number: number }>()
  let number = 0
  let isAfterUnseen = false
  for (const block of body) {
    if (seen.has(block)) {
      number = nextNumber(number, block)
      if (isAfterUnseen && block.type === 'ol' && block.start !== undefined) held.set(block.id, { block, number })
    }
    isAfterUnseen = !seen.has(block)
  }
  return block => {
    const was = held.get(block.id)
    return was && block.type === 'ol' && (block.start ?? 1) === was.number ? was.block : block
  }
}

export function withUnseen(read: DocumentBody, { body, shown }: { body: DocumentBody; shown: DocumentBody }): DocumentBody {
  const seen = new Set(shown)
  const taken = new Set([...body, ...read].map(({ id }) => id))
  const unseen = new Set(body.flatMap(block => (seen.has(block) ? [] : [block.id])))
  let made = 0
  const withStart = hiddenStarts(body, shown)
  const next = read.map(block => {
    if (!unseen.has(block.id)) return withStart(block)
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
