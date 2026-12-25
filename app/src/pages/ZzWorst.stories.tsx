import type { StoryObj } from '@storybook/react-vite'
import { update, type AppState } from '../lib/store.ts'
import type { Block, IssueFile } from '../../../shared/index.ts'
import { demoComputer } from '../lib/agent/computer.ts'
import { addPaintedDeck, paintedSample, serve } from '../lib/remote/testing/paintedDeck.ts'
import { demoDocs } from './workspace/documents/documentTemplates.ts'
import { putBackFiles } from './assist/keptUploads.ts'
import { newRun, patchRun } from './assist/runs.ts'
import { frameReady, inFrame, page, pageParameters, pressing } from './StoryPage.tsx'

export default { title: 'Pages/Zz worst', id: 'pages-zz-worst', tags: ['!autodocs'], parameters: pageParameters }

const LONG = 'Công văn đề nghị Sở Kế hoạch và Đầu tư gia hạn giấy chứng nhận đăng ký doanh nghiệp, kèm biên bản họp Hội đồng thành viên và phương án điều chỉnh vốn điều lệ cho cả ba chi nhánh ở Đà Nẵng, Cần Thơ, Huế'
const FILE = 'BienBanNghiemThuThangMayToaNhaPhiaBacHarborPointBanCuoiCungDaKyVaDongDauGuiKhachHang20261224v'
const ago = (m: number) => new Date(Date.now() - m * 60000).toISOString()
const made = { team: 'mkt', draft: false, issue: null, owner: null, pinned: false, project: 'q1-launch', createdBy: 'legan', updatedAt: ago(9), updatedBy: 'legan', body: [] }

const memo = (fields: Record<string, string>, title: string) => () => update(s => {
  const cv = demoDocs(Date.now()).find(d => d.id === 'lease-memo')!
  return { documents: [{ ...made, id: 'memo', title, owner: s.session.me, template: 'legal-memo', fields, guidelines: cv.guidelines, body: cv.blocks as Block[], visibility: 'Advisory', revision: 1, revisions: [], updated: 'Jan 15', group: 'week', touched: Date.now() }, ...s.documents] } as Partial<AppState>
})
export const MemoLong: StoryObj = page('/document/memo', { setup: memo({ to: LONG, from: 'Aleksandra Wiśniewska-Kowalczyk, bartholomew.fitzgerald@northwind-industries-holdings.example.com', date: '25/12/2026', re: LONG }, LONG) })
export const MemoShort: StoryObj = page('/document/memo', { setup: memo({ to: 'J', from: '', date: '1/1/2027', re: '' }, 'J') })

const deck = (id: string, count: number, title: string, notes: string) => page('/document/' + id, {
  setup: () => { addPaintedDeck(id); update(s => ({ documents: s.documents.map(d => d.id === id ? { ...d, title } : d) })) },
  beforeEach: () => {
    const slides = Array.from({ length: count }, (_, i) => ({ ...paintedSample.slides[i % 4]!, id: 'z' + i, title: title && `${title} ${i + 1}`, notes }))
    const server = serve({ [`/documents/${id}/slides`]: () => ({ body: { ...paintedSample, slides } }) })
    return () => server.restore()
  },
})
export const DeckLong: StoryObj = deck('deck-long', 120, LONG, (LONG + '. ').repeat(12))
export const DeckOne: StoryObj = deck('deck-one', 1, '', '')

const kept = (n: number, name: string, more: Partial<IssueFile> = {}): IssueFile => ({ fileId: 'zf' + n, name, size: 4096, text: 'ok', lineCount: 80, truncated: false, ...more })
export const Files: StoryObj = page('/workbench', { setup: () => {
  update(s => ({ documents: [{ ...made, id: 'zdoc', title: LONG }, ...s.documents], composerDrafts: { ...s.composerDrafts, 'work:sources': 'zdoc ADV-84' } } as Partial<AppState>))
  putBackFiles('work', [kept(1, FILE + '11.docx'), kept(2, FILE + '12.docx'), kept(3, 'a.pdf', { text: 'failed' }), kept(4, FILE + '13.heic', { text: 'unsupported' }), kept(5, 'Ữ.pdf', { text: 'none' }), ...Array.from({ length: 15 }, (_, i) => kept(10 + i, `Hợp đồng thuê số ${i + 1}.pdf`))])
} })

const manyDocs = () => update(s => ({ documents: [...Array.from({ length: 1284 }, (_, i) => ({ ...made, id: 'zd' + i, title: `${LONG} ${i + 1}` })), ...s.documents], issues: s.issues.map(i => ({ ...i, title: LONG })) } as Partial<AppState>))
export const AddMenu: StoryObj = { ...page('/workbench', { setup: manyDocs }), decorators: [pressing(/^Add to chat$/)] }

const sent = () => {
  manyDocs()
  update(s => ({
    computer: { ...demoComputer(), ...s.computer, status: 'online' },
    agentRuns: [{ id: 'zrun', session: 'zses', state: 'done', issue: null, document: null, sources: Array.from({ length: 14 }, (_, i) => 'zd' + i), inputs: Array.from({ length: 36 }, (_, i) => ({ fileId: 'zi' + i, path: `inputs/${i % 5 ? FILE + i : i}.docx`, text: i % 3 ? 'ok' : 'failed' })) }, ...(s.agentRuns ?? [])],
    agentSessions: [{ id: 'zses', issue: null, document: null, documents: [], project: null, title: LONG, creator: s.session.me, createdAt: ago(30), seenAt: ago(1), agent: 'claude', sessionId: 'zses', plan: null, folder: 'z',
      runs: [{ id: 'zrun', state: 'done', startedAt: ago(30), endedAt: ago(25), agent: 'claude', model: 'sonnet' }],
      activities: [{ id: 'z-ask', runId: 'zrun', at: ago(30), type: 'prompt', body: LONG }, { id: 'z-end', runId: 'zrun', at: ago(25), type: 'response', body: 'Xong.' }] }, ...s.agentSessions],
  } as Partial<AppState>))
}
export const SentFiles: StoryObj = { ...page('/workbench/zses', { setup: sent }), decorators: [pressing(/^36 files/)] }
export const SentDocs: StoryObj = { ...page('/workbench/zses', { setup: sent }), decorators: [pressing(/more documents$/)] }

const steps = () => {
  const id = newRun({ prompt: LONG })
  patchRun(id!, { messages: [
    { id: 'u', role: 'user', text: LONG, at: ago(300) },
    { id: 'a', role: 'agent', worked: 100_000, text: 'Xong.', steps: Array.from({ length: 2400 }, (_, i) => ({ id: 's' + i, tool: i % 2 ? 'Read' : 'Bash', title: i % 2 ? `Read ${FILE}${i}.docx` : 'Ran a command', detail: LONG, status: i % 7 ? 'done' : 'failed' })) },
  ] as never })
  return '/workbench/' + id
}
export const Steps: StoryObj = { ...page('/workbench', { setup: steps }), decorators: [pressing(/^Worked for/)] }

function scan(doc: Document) {
  const win = doc.defaultView!, out = new Set<string>()
  if (doc.documentElement.scrollWidth > win.innerWidth) out.add(`PAGE ${doc.documentElement.scrollWidth}>${win.innerWidth}`)
  for (const el of doc.body.querySelectorAll<HTMLElement>('*')) {
    const box = el.getBoundingClientRect()
    if (box.width < 2 || box.height < 2 || el.closest('.sr-only')) continue
    const css = win.getComputedStyle(el), name = `${el.tagName}.${String(el.getAttribute('class')).slice(0, 40)}`
    const text = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim())
    if (text && box.right > win.innerWidth + 1) out.add(`OUT ${name} ${Math.round(box.right)}`)
    if (text && css.overflowX !== 'visible' && el.scrollWidth - el.clientWidth > 1) out.add(`CUT ${name}`)
    if (text && css.webkitLineClamp !== 'none' && el.scrollHeight - el.clientHeight > 1) out.add(`CLAMP ${name}`)
  }
  return [...out].join(' ;; ')
}
const shot = (id: string, width: number, ready: string): StoryObj => ({
  ...inFrame('pages-zz-worst--' + id, width, id),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-zz-worst--' + id, d => d.querySelector(ready), 20000)
    await new Promise(done => setTimeout(done, 2500))
    throw new Error(`SHOT ${id} ${width} :: ${scan(doc)}`)
  },
})
export const ShotAWide = shot('memo-long', 1300, '.ws-tfields')
export const ShotANarrow = shot('memo-long', 320, '.ws-tfields')
export const ShotBNarrow = shot('memo-short', 320, '.ws-tfields')
export const ShotCWide = shot('deck-long', 1300, '.dk-canvas')
export const ShotCNarrow = shot('deck-long', 320, '.dk-canvas')
export const ShotDNarrow = shot('deck-one', 320, '.dk-canvas')
export const ShotDWide = shot('deck-one', 1300, '.dk-canvas')
export const ShotEWide = shot('files', 1300, '.as-sources')
export const ShotENarrow = shot('files', 320, '.as-sources')
export const ShotFWide = shot('add-menu', 1300, '.as-attach')
export const ShotFNarrow = shot('add-menu', 320, '.as-attach')
export const ShotGWide = shot('sent-files', 1300, '[role=menu]')
export const ShotGNarrow = shot('sent-files', 320, '[role=menu]')
export const ShotHNarrow = shot('sent-docs', 320, '[role=menu]')
export const ShotIWide = shot('steps', 1300, '.as-tools')
export const ShotINarrow = shot('steps', 320, '.as-tools')
