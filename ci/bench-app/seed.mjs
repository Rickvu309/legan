const VERBS = ['Draft', 'Review', 'Send', 'Check', 'Prepare', 'Confirm', 'Share', 'Update', 'Plan', 'Approve']
const NOUNS = ['client memo', 'term sheet', 'board pack', 'market sizing', 'due diligence list', 'valuation model', 'engagement letter', 'risk register', 'fund report', 'investor update']
const STATUSES = ['backlog', 'todo', 'in-progress', 'in-review', 'done']
const PRIORITIES = ['none', 'urgent', 'high', 'medium', 'low']
const WORDS = 'the fund closed its second round after the board reviewed the valuation model and the client asked for a shorter memo with clear risks next steps owners dates and a summary of the market sizing that the team built from public filings and interviews'.split(' ')

export const LONG_DOC = 'bench-long'
export const DECK = 'bench-deck'

const sentence = (seed, words) => {
  const out = []
  for (let i = 0; i < words; i++) out.push(WORDS[(seed * 7 + i * 13) % WORDS.length])
  const text = out.join(' ')
  return text.charAt(0).toUpperCase() + text.slice(1) + '.'
}

export function longBody(sections) {
  const blocks = []
  let n = 0
  const id = () => 'bb' + n++
  for (let s = 0; s < sections; s++) {
    blocks.push({ id: id(), type: 'h', level: 2, text: `${s + 1}. ${NOUNS[s % 10]} findings` })
    for (let p = 0; p < 5; p++) blocks.push({ id: id(), type: 'p', text: [0, 1, 2, 3].map(k => sentence(s * 31 + p * 7 + k, 18)).join(' ') })
    for (let b = 0; b < 4; b++) blocks.push({ id: id(), type: 'li', text: sentence(s * 11 + b, 10) })
    if (s % 4 === 3) blocks.push({ id: id(), type: 'table', rows: [['Item', 'Owner', 'Due'], ...[0, 1, 2, 3].map(r => [NOUNS[(s + r) % 10], 'mv', `Jan ${r + 2}`])] })
  }
  return blocks
}

export function deckSlides(count) {
  const layouts = ['title', 'action', 'chart', 'twoColumn', 'table', 'section']
  return Array.from({ length: count }, (_, i) => {
    const layout = i === 0 ? 'title' : layouts[1 + ((i - 1) % 5)]
    const slide = { id: 'bs' + i, layout, title: `${NOUNS[i % 10]}: ${sentence(i, 8)}`, body: sentence(i + 3, 24), notes: '', source: 'Source: company filings, 2025' }
    if (layout === 'chart') slide.chart = { label: 'Revenue', unit: 'bn VND', series: ['Q1', 'Q2', 'Q3', 'Q4'].map((label, k) => ({ label, value: 100 + ((i * 37 + k * 19) % 90) })) }
    if (layout === 'twoColumn') slide.columns = [{ heading: 'Today', text: sentence(i, 20) }, { heading: 'Next', text: sentence(i + 1, 20) }]
    if (layout === 'table') slide.table = { columns: ['Fund', 'IRR', 'TVPI'], rows: [0, 1, 2, 3].map(r => [`Fund ${r + 1}`, `${12 + r}%`, `1.${r + 3}x`]) }
    return slide
  })
}

export function records({ team, me, issues, documents, sections, slides }) {
  const out = []
  const now = new Date().toISOString()
  for (let i = 0; i < issues; i++) {
    const day = 1 + (i % 28)
    out.push({ collection: 'issues', id: `${team.key}-${1000 + i}`, data: {
      id: `${team.key}-${1000 + i}`, team: team.id, title: `${VERBS[i % 10]} the ${NOUNS[(i * 7) % 10]} #${i}`, status: STATUSES[(i * 3) % 5], priority: PRIORITIES[i % 5],
      assignee: i % 4 === 3 ? null : me, creator: me, labels: [], project: null, due: `Jan ${day}`, dueSort: day, subscribed: false, created: `Jan ${day}`,
    } })
  }
  for (let i = 0; i < documents; i++) {
    out.push({ collection: 'documents', id: `bench-doc-${i}`, data: { id: `bench-doc-${i}`, title: `${NOUNS[i % 10]} notes ${i}`, owner: me, team: team.id, body: longBody(1), updated: `Jan ${1 + (i % 28)}`, group: 'earlier' } })
  }
  out.push({ collection: 'documents', id: LONG_DOC, data: { id: LONG_DOC, title: 'Fund III diligence report', owner: me, team: team.id, body: longBody(sections), updated: 'Jan 2', group: 'week', updatedAt: now, touched: Date.parse(now) } })
  out.push({ collection: 'documents', id: DECK, data: { id: DECK, kind: 'deck', title: 'Fund III board deck', owner: me, team: team.id, slides: deckSlides(slides), updated: 'Jan 2', group: 'week', updatedAt: now, touched: Date.parse(now) } })
  return out
}

export const words = blocks => blocks.reduce((sum, b) => sum + (b.text ? b.text.split(/\s+/).length : 0) + (b.rows ? b.rows.flat().join(' ').split(/\s+/).length : 0), 0)
