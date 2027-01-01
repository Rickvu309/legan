import type { Original } from './keptExtras.ts'

export const TOGETHER = 'Both messages are in the reply box now. They go together, with the AI that the box shows.'

const aiOf = ({ pick, agent, model, machineId }: Original): string =>
  JSON.stringify([pick?.agent ?? agent, pick?.model ?? model, pick?.source, pick?.source ? pick.account : null, pick?.machine ?? machineId].map(value => value ?? null))

export function joinChoices(held: Original | undefined, next: Original | undefined): { original: Original | undefined; isOtherAi: boolean; document: string | null } {
  if (!held || !next) return { original: held ?? next, isOtherAi: false, document: null }
  const document = next.documentId && next.documentId !== held.documentId ? next.documentId : null
  return {
    original: !held.documentId && document ? { ...held, documentId: document } : held,
    isOtherAi: aiOf(held) !== aiOf(next),
    document: held.documentId ? document : null,
  }
}
