import type { DeckTemplate } from '../../../../../shared/index.ts'

export function deckTemplates(): DeckTemplate[] {
  return [
    {
      id: 'storyline', name: 'Consulting storyline', description: 'Answer first, then the evidence and a clear ask.',
      slides: [
        { layout: 'title', title: '', body: '' },
        { layout: 'action', title: '', body: '' },
        { layout: 'section', title: '', body: '' },
        { layout: 'chart', title: '', body: '', chart: { label: '', unit: '', series: [] } },
        { layout: 'action', title: 'The decision we need today', body: '' },
      ],
    },
    {
      id: 'diligence', name: 'Due diligence', description: 'Recommendation, financials, risks and conditions.',
      slides: [
        { layout: 'title', title: 'Due diligence report', body: '' },
        { layout: 'action', title: 'Recommendation and valuation range', body: '' },
        { layout: 'chart', title: '', body: '', chart: { label: 'Revenue', unit: '', series: [] } },
        { layout: 'twoColumn', title: '', columns: [{ heading: 'Strengths', text: '' }, { heading: 'Risks', text: '' }] },
      ],
    },
    {
      id: 'board', name: 'Board update', description: 'Results against plan, issues and decisions needed.',
      slides: [
        { layout: 'title', title: 'Board update', body: '' },
        { layout: 'table', title: 'Results against plan', table: { columns: ['Metric', 'Plan', 'Actual', 'Gap'], rows: [['Revenue', '', '', ''], ['EBITDA', '', '', '']] } },
        { layout: 'action', title: 'Decisions needed from the board', body: '' },
      ],
    },
    { id: 'blank', name: 'Blank', description: 'One title slide. Add the rest yourself.', slides: [{ layout: 'title', title: '', body: '' }] },
  ]
}
