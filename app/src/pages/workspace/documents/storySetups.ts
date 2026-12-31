import type { Block, BlockType } from '../../../../../shared/index.ts'
import { getState, update } from '../../../lib/store.ts'
import { deckTemplates } from './deckTemplates.ts'
import { newDeckDoc, withVersion } from './deckSlides.ts'
import { block, demoDocs } from './documentTemplates.ts'

const at = '2026-12-16T09:10:00'

export function addCongVan({ missing = false }: { missing?: boolean } = {}) {
  const cv = demoDocs(Date.UTC(2026, 11, 16, 8)).find(d => d.id === 'cong-van-gia-han')!
  const me = getState().session.me
  const fields = missing ? { ...cv.fields, number: '', recipient: '' } : cv.fields
  update(s => ({ documents: [{
    id: cv.id, title: cv.title, owner: me, pinned: false, template: cv.template, fields, guidelines: cv.guidelines, body: cv.blocks as Block[],
    project: 'q1-launch', team: 'mkt', visibility: 'Advisory', revision: 1, revisions: [{ n: 1, who: me, date: 'Jan 15, 2027', body: cv.blocks as Block[] }],
    updated: 'Jan 15', group: 'week', touched: Date.now(),
  }, ...s.documents] }))
}

export function addDeck() {
  let n = 0
  const me = getState().session.me
  const template = deckTemplates().find(t => t.id === 'storyline')!
  let deck = newDeckDoc({ id: 'market-entry-deck', template, title: 'Thâm nhập chuỗi nhà thuốc bán lẻ', me, at, newId: () => 'story-slide-' + ++n,
    place: { project: 'q1-launch', team: 'mkt', visibility: 'Advisory', updated: 'Jan 15', group: 'week', touched: Date.now() } })
  deck = { ...deck, slides: deck.slides.map((s, i) => i === 1 ? { ...s, title: 'Mua lại 51% một chuỗi nhà thuốc nhanh hơn tự xây ba năm', body: 'Đạt 200 điểm bán trong 18 tháng\nRủi ro cấp phép thấp\nVốn ban đầu khoảng 900 tỷ đồng' } : s) }
  deck = { ...deck, ...withVersion(deck, { note: 'Wrote the answer slide', by: me, at: '2026-12-16T09:40:00' }) }
  update(s => ({ documents: [deck, ...s.documents], projects: s.projects.map(p => p.id === 'q1-launch' ? { ...p, resources: [...(p.resources || []), deck.id] } : p) }))
}

export function addServerDocuments() {
  let n = 0
  const template = deckTemplates().find(t => t.id === 'storyline')!
  const { slides } = newDeckDoc({ id: 'deck-run-1', template, title: 'Land review deck', me: 'legan', at, newId: () => 'run-slide-' + ++n, place: {} })
  const made = { team: 'mkt', visibility: 'Advisory', draft: false, issue: null, owner: null, pinned: false, project: 'q1-launch', createdBy: 'legan', updatedAt: '2026-12-16T09:40:00.000Z', updatedBy: 'legan' }
  update(s => ({ documents: [
    { ...made, id: 'doc-run-1', title: 'Land rights memo', body: [block('h1' as BlockType, 'Land rights memo'), block('p', 'Land rent of 248 million VND is due on Jan 15.')] },
    { ...made, id: 'deck-run-1', kind: 'deck', title: 'Land review deck', autoTitle: false, body: [], slides },
    ...s.documents,
  ] }))
}

export function addProjectFiles() {
  update(s => ({
    projects: s.projects.map(p => p.id !== 'q1-launch' ? p : { ...p, files: [
      { id: 'f-brief', name: 'Client brief Q1.docx', kind: 'docx', size: 48213, addedAt: '2026-12-16', addedBy: 'me', usedByLegan: true,
        excerpt: ['Client brief: Tax alert', 'Goal: 248 recipients get the alert email on Jan 15 at 9:00 AM ICT.', 'Tone: warm, short, Vietnamese first.', 'Exclude anyone who unsubscribed in 2026.'] },
      { id: 'f-budget', name: 'Budget 2027.xlsx', kind: 'xlsx', size: 1310720, addedAt: '2026-12-14', addedBy: 'me', usedByLegan: false,
        excerpt: ['Item\tQ1\tQ2', 'Email\t12,000,000\t8,000,000', 'Briefing\t30,000,000\t0'] },
    ] }),
    projectUploads: [
      { id: 'up-err', fileId: 'f-x', project: 'q1-launch', name: 'Recording.mov', kind: null, size: 82000000, progress: 0, error: 'This file type isn’t supported' },
    ],
  }))
}
