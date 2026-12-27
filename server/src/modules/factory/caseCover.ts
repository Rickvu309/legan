import type { Criterion, CriterionLink, FactorySuggestion } from '../../../../shared/index.ts'

type Cover = { criterion: Criterion; cases: string[]; suggested: string[] }

export function coverOf(requirement: string, criteria: readonly Criterion[], cases: readonly { key: string; links: readonly CriterionLink[] }[], suggestions: readonly FactorySuggestion[]): Cover[] {
  const cover: Cover[] = criteria.map(criterion => ({ criterion, cases: [], suggested: [] }))
  if (!cover.length) return cover
  const byId = Map.groupBy(cover, one => one.criterion.id)
  const add = (links: readonly CriterionLink[], field: 'cases' | 'suggested', value: string) => {
    const seen = links.length > 1 ? new Set<string>() : undefined
    for (const link of links) {
      if (link.requirement !== requirement || seen?.has(link.criterion)) continue
      seen?.add(link.criterion)
      for (const one of byId.get(link.criterion) ?? []) one[field].push(value)
    }
  }
  for (const { key, links } of cases) add(links, 'cases', key)
  for (const { state, record } of suggestions) if (state === 'open' && record?.checks) add(record.checks, 'suggested', record.title)
  return cover
}

export function coverText(cover: readonly Cover[]): string {
  if (!cover.length) return ''
  if (cover.every(one => !one.cases.length && !one.suggested.length)) return 'Test cases for these criteria: none yet.'
  const lines = cover.map(({ cases, suggested }, i) => {
    const parts = [...cases, ...suggested.map(title => `“${title}”, which you suggested and the person hasn’t accepted`)]
    return `${i + 1}. ${parts.join('; ') || 'none'}`
  })
  return `Test cases for each criterion above:\n${lines.join('\n')}`
}

export function leftText(key: string, cover: readonly Cover[]): string {
  const none = cover.filter(one => !one.cases.length && !one.suggested.length)
  if (!none.length) return `Every criterion of ${key} has a test case or an open suggestion for one.`
  return `Criteria of ${key} that still have neither a test case nor a suggestion:\n${none.map(one => `- ${one.criterion.text}`).join('\n')}`
}
