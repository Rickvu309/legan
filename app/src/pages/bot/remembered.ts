import type { BotClosedFact, BotFact, BotFacts } from '../../../../shared/index.ts'

export type Remembered = { key: string; now: BotFact | null; older: BotClosedFact[] }

export function remembered({ facts, closed }: Pick<BotFacts, 'facts' | 'closed'>): Remembered[] {
  const before = new Map(closed.map(one => [one.replacedBy, one]))
  const olderThan = (id: string): BotClosedFact[] => {
    const older = before.get(id)
    return older ? [older, ...olderThan(older.id)] : []
  }
  const list = [
    ...facts.map(now => ({ now, older: olderThan(now.id) })),
    ...closed.filter(one => one.replacedBy === null).map(one => ({ now: null, older: [one, ...olderThan(one.id)] })),
  ].map(one => ({ ...one, first: one.older.at(-1) ?? one.now }))
  return list
    .toSorted((a, b) => (b.first?.savedAt ?? '').localeCompare(a.first?.savedAt ?? ''))
    .map(({ first, ...one }) => ({ key: first?.id ?? '', ...one }))
}

export type Edit = { one: Remembered; at: number }

export function withEdits(shown: readonly Remembered[], list: readonly Remembered[], edits: readonly Edit[]): Remembered[] {
  const kept = [...shown]
  for (const { one, at } of edits) {
    const listed = list.find(({ key }) => key === one.key)
    const row = listed?.now ? listed : one
    const place = kept.findIndex(({ key }) => key === one.key)
    if (place < 0) kept.splice(at, 0, row)
    else kept[place] = row
  }
  return kept
}
