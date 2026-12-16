// The deck templates a new deck starts from. Each is a list of slides in SlideView's layouts.
export function deckTemplates() {
  return [
    {
      id: 'storyline', name: 'Consulting storyline', description: 'Answer first, then the evidence and a clear ask.',
      slides: [
        { layout: 'title', title: '', body: 'Client name\nPurpose of the meeting\nMonth and year' },
        { layout: 'action', title: 'State the answer in one sentence', body: 'First supporting reason\nSecond supporting reason\nThird supporting reason', source: 'Source: name the data and the year' },
        { layout: 'section', title: 'Section name', body: 'What this section proves' },
        {
          layout: 'chart', title: 'Say what the chart shows, not what it is', body: 'One-line takeaway',
          chart: { label: 'Metric, unit', unit: '', series: [{ label: '2024', value: 40 }, { label: '2025', value: 55 }, { label: '2026', value: 70 }] },
          source: 'Source: name the data and the year',
        },
        { layout: 'action', title: 'The decision we need today', body: 'Decision\nOwner and date\nNext checkpoint' },
      ],
    },
    {
      id: 'diligence', name: 'Due diligence', description: 'Recommendation, financials, risks and conditions.',
      slides: [
        { layout: 'title', title: 'Due diligence report', body: 'Target company\nPrepared for the investment committee\nDraft' },
        { layout: 'action', title: 'Recommendation and valuation range', body: 'Investment thesis\nKey risk\nConditions' },
        {
          layout: 'chart', title: 'Revenue trend in one sentence', body: 'Driver of growth',
          chart: { label: 'Revenue', unit: '', series: [{ label: 'Y1', value: 60 }, { label: 'Y2', value: 72 }, { label: 'Y3', value: 85 }] },
          source: 'Source: audited accounts',
        },
        { layout: 'twoColumn', title: 'Strengths outweigh the main risks', columns: [{ heading: 'Strengths', text: 'Strength\nStrength' }, { heading: 'Risks', text: 'Risk\nRisk' }] },
      ],
    },
    {
      id: 'board', name: 'Board update', description: 'Results against plan, issues and decisions needed.',
      slides: [
        { layout: 'title', title: 'Board update', body: 'Company\nQuarter' },
        { layout: 'table', title: 'Results against plan', table: { columns: ['Metric', 'Plan', 'Actual', 'Gap'], rows: [['Revenue', '', '', ''], ['EBITDA', '', '', '']] } },
        { layout: 'action', title: 'Decisions needed from the board', body: 'Decision one\nDecision two' },
      ],
    },
    { id: 'blank', name: 'Blank', description: 'One title slide. Add the rest yourself.', slides: [{ layout: 'title', title: '', body: '' }] },
  ]
}
