import type { OnStretch } from '../../../../shared/index.ts'

const BOX_HOURS = 4
const BOXES_A_DAY = 24 / BOX_HOURS

export type OnBox = { from: Date; to: Date; on: number | null; unheard: boolean }

type Span = { from: number; to: number }

const shared = (a: Span, b: Span): number => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from))

export function weekOf(stretches: readonly OnStretch[], { since, now, days = 7 }: { since: string; now: Date; days?: number }): OnBox[] {
  const spans = stretches.map(({ from, to }) => ({ from: Date.parse(from), to: to === null ? now.getTime() : Date.parse(to) }))
  const unheard = spans.flatMap(({ to }, i) => {
    const next = spans[i + 1]
    return stretches[i]?.ended === 'no_internet' && next ? [{ from: to, to: next.from }] : []
  })
  const known = { from: Date.parse(since), to: now.getTime() }
  const startOf = (box: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1, box * BOX_HOURS)
  return Array.from({ length: days * BOXES_A_DAY }, (_, box) => {
    const [from, to] = [startOf(box), startOf(box + 1)]
    const seen = { from: Math.max(from.getTime(), known.from), to: Math.min(to.getTime(), known.to) }
    const length = seen.to - seen.from
    const within = (all: readonly Span[]) => all.reduce((sum, span) => sum + shared(span, seen), 0)
    return { from, to, on: length > 0 ? (within(spans) + within(unheard)) / length : null, unheard: length > 0 && within(unheard) > 0 }
  })
}

export function onSince(stretches: readonly OnStretch[]): string | null {
  let at = stretches.length - 1
  if (stretches[at]?.to !== null) return null
  while (stretches[at - 1]?.ended === 'no_internet') at--
  return stretches[at]?.from ?? null
}
