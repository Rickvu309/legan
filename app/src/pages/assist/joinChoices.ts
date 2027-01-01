import type { Original } from './keptExtras.ts'

export const TOGETHER = 'Both messages are in the reply box now. They go together, with the AI that the box shows.'

const aiOf = ({ pick, agent, model, machineId }: Original): string =>
  JSON.stringify([pick?.agent ?? agent, pick?.model ?? model, pick?.source, pick?.source ? pick.account : null, pick?.machine ?? machineId].map(value => value ?? null))

export function joinChoices(held: Original | undefined, next: Original | undefined, documentId: string | null | undefined = next?.documentId): { original: Original | undefined; isOtherAi: boolean; document: string | null } {
  if (!held) return { original: next, isOtherAi: false, document: null }
  const document = documentId && documentId !== held.documentId ? documentId : null
  return {
    original: !held.documentId && document ? { ...held, documentId: document } : held,
    isOtherAi: !next || aiOf(held) !== aiOf(next),
    document: held.documentId ? document : null,
  }
}
