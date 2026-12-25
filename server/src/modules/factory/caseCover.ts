import type { Criterion, CriterionLink, FactorySuggestion } from '../../../../shared/index.ts'

type Cover = { criterion: Criterion; cases: string[]; suggested: string[] }

export function coverOf(requirement: string, criteria: readonly Criterion[], cases: readonly { key: string; links: readonly CriterionLink[] }[], suggestions: readonly FactorySuggestion[]): Cover[] {
  const open = suggestions.flatMap(({ state, record }) => (state === 'open' && record?.checks ? [{ title: record.title, checks: record.checks }] : []))
  return criteria.map(criterion => {
    const here = (link: CriterionLink) => link.requirement === requirement && link.criterion === criterion.id
    return {
      criterion,
      cases: cases.filter(one => one.links.some(here)).map(one => one.key),
      suggested: open.filter(one => one.checks.some(here)).map(one => one.title),
    }
  })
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
