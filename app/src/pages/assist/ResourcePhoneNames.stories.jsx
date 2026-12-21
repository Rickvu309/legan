import { expect, userEvent, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.jsx'
import { update } from '../../lib/store.js'
import { transport } from '../../lib/agent/agentTransport.js'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.js'

export default {
  title: 'Pages/Resource phone names',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const LONG_DOC = 'Biên bản họp hội đồng quản trị về kế hoạch mở rộng thị trường'
const LONG_ISSUE = 'Rà soát hợp đồng thuê văn phòng chi nhánh Hà Nội trước khi gia hạn'
const UNBROKEN = 'BaoCaoTaiChinh_Quy4_2026_ChiNhanhHaNoi_BanCuoiCung_DaDuyet.xlsx'
const at = minute => '2026-12-18T02:' + String(minute).padStart(2, '0') + ':00.000Z'

const longNames = () => update(s => ({
  documents: s.documents.map(d => d.id === 'q1-brief' ? { ...d, title: LONG_DOC } : d),
  issues: s.issues.map(i => i.id !== 'MKT-84' ? i : {
    ...i, title: LONG_ISSUE,
    files: [{ fileId: 'file-phone-names', id: 'file-phone-names', name: UNBROKEN, kind: 'xlsx', size: 2048, addedAt: 'Jan 12', addedBy: 'ln', usedByLegan: true, text: 'ok' }],
  }),
}))

const addSession = (id, extra = {}) => update(s => ({
  agentSessions: [{
    id, issue: 'MKT-84', document: null, documents: [], project: null, title: 'Kế hoạch ra mắt', creator: s.session.me,
    createdAt: at(40), seenAt: at(41), agent: 'claude', sessionId: id, plan: null, folder: 'work-' + id,
    runs: [{ id: id + '-r1', state: 'done', startedAt: at(40), endedAt: at(41), agent: 'claude', model: 'sonnet' }],
    activities: [
      { id: id + '-ask', runId: id + '-r1', at: at(40), type: 'prompt', body: 'Khi nào gửi thư ra mắt?' },
      { id: id + '-end', runId: id + '-r1', at: at(41), type: 'response', body: 'Gửi vào 15 tháng 1.' },
    ],
    ...extra,
  }, ...s.agentSessions],
}))

const withSessionFile = () => {
  const files = transport.files
  transport.files = async () => [{ name: UNBROKEN, size: 2048, modified: at(41) }]
  return () => { transport.files = files }
}

export const ResourcePhoneNamesSession = {
  ...page('/workbench/ses-phone-names', { now: atClock(STORY_NOW), beforeEach: withSessionFile, setup: () => { longNames(); addSession('ses-phone-names', { sources: ['q1-brief', 'MKT-84'] }); return '/workbench/ses-phone-names' } }),
  name: 'Resource phone names, a session',
}

export const ResourcePhoneNamesPanel = {
  ...page('/issue/MKT-84', { now: atClock(STORY_NOW), beforeEach: withSessionFile, setup: () => {
    longNames()
    addSession('ses-phone-panel')
    update({ agentPanel: { key: 'panel-phone-names', path: '/issue/MKT-84', issue: 'MKT-84', session: 'ses-phone-panel' } })
    return '/issue/MKT-84'
  } }),
  name: 'Resource phone names, the agent panel',
}

export const ResourcePhoneNamesIssue = {
  ...page('/issue/MKT-84', { now: atClock(STORY_NOW), setup: () => { longNames(); return '/issue/MKT-84' } }),
  name: 'Resource phone names, an issue',
}

const box = el => el.getBoundingClientRect()
const middle = el => { const r = box(el); return (r.top + r.bottom) / 2 }
const rangeOf = el => { const r = el.ownerDocument.createRange(); r.selectNodeContents(el); return r }
const whole = title => rangeOf(title).getBoundingClientRect().width <= title.clientWidth + 1 / 64 && title.scrollWidth <= title.clientWidth
const pitchOf = title => {
  const tops = [...new Set([...rangeOf(title).getClientRects()].map(r => Math.round(r.top * 4) / 4))].sort((a, b) => a - b)
  return tops.length < 2 ? 0 : (tops.at(-1) - tops[0]) / (tops.length - 1)
}
const LONG = [LONG_DOC, 'MKT-84 ' + LONG_ISSUE, UNBROKEN]
const longRows = (scope, selector) => [...scope.querySelectorAll(selector)].filter(row => row.getClientRects().length).filter(row => LONG.includes(row.querySelector('.reslink-title')?.textContent))

const linesOf = title => {
  const doc = title.ownerDocument
  const walk = doc.createTreeWalker(title, 4)
  const chars = []
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    for (let i = 0; i < node.length; i++) {
      const range = doc.createRange()
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      chars.push({ ch: node.data[i], top: range.getClientRects()[0]?.top ?? null })
    }
  }
  const breaks = []
  let last = null
  chars.forEach((c, i) => {
    if (c.top == null) return
    if (last != null && c.top > last + 2) breaks.push({ before: chars.slice(0, i).map(x => x.ch).join(''), next: c.ch })
    last = c.top
  })
  return breaks
}
const wordBreak = ({ before, next }) => /\s$|@$|\/\/$/.test(before) || '+-_./'.includes(next)

async function namesWhole(doc, rows, label) {
  for (const row of rows) {
    const title = row.querySelector('.reslink-title')
    const name = label + ', ' + title.textContent.slice(0, 14)
    const style = doc.defaultView.getComputedStyle(title)
    const line = parseFloat(style.lineHeight)
    const size = parseFloat(style.fontSize)
    await expect(whole(title), name + ' shows its whole text, ' + rangeOf(title).getBoundingClientRect().width.toFixed(1) + 'px in ' + title.clientWidth + 'px').toBe(true)
    for (const line of linesOf(title)) await expect(wordBreak(line), name + ': a line starts mid-word, between "' + line.before.slice(-12) + '" and "' + line.next + '"').toBe(true)
    await expect(pitchOf(title) / size, name + ': its lines are ' + pitchOf(title).toFixed(1) + 'px apart at ' + size + 'px text').toBeGreaterThanOrEqual(1.4)
    const first = box(title).top + line / 2
    await expect(Math.abs(middle(row.querySelector('.reslink-icon')) - first), name + ': its icon sits on the first line').toBeLessThanOrEqual(1)
    const remove = row.querySelector('.reslink-remove')
    if (remove) await expect(Math.abs(middle(remove) - first), name + ': its × sits on the first line').toBeLessThanOrEqual(1)
    const sub = row.querySelector('.reslink-sub')
    if (sub) await expect(box(sub).top, name + ': its note sits under the name').toBeGreaterThanOrEqual(box(title).bottom - 1)
    await expect(box(row).right, name + ' ends inside its list').toBeLessThanOrEqual(box(row.parentElement.closest('.ses-file-list, .iss-file, [role=list]') ?? row.parentElement).right + 0.5)
  }
}

async function namesOneLine(doc, rows, label) {
  for (const row of rows) {
    const title = row.querySelector('.reslink-title')
    await expect(box(title).height, label + ', ' + title.textContent.slice(0, 14) + ' keeps one line').toBeLessThanOrEqual(parseFloat(doc.defaultView.getComputedStyle(title).lineHeight) + 1)
  }
}

const LINE = 360
const listOf = row => row.classList.contains('is-plain') ? row : row.closest('.ses-file-list')

async function namesFit(doc, rows, label, width) {
  await expect(rows.length, label + ': its long names are on the page').toBeGreaterThan(0)
  const narrow = rows.filter(row => box(listOf(row)).width < LINE)
  if (width < 1000) await expect(narrow.length, label + ': every list is under ' + LINE + 'px, ' + rows.map(row => box(listOf(row)).width.toFixed(0)).join('/')).toBe(rows.length)
  await namesWhole(doc, narrow, label)
  await namesOneLine(doc, rows.filter(row => !narrow.includes(row)), label)
}

const SESSION = 'pages--resource-phone-names-session'
const PANEL = 'pages--resource-phone-names-panel'
const ISSUE = 'pages--resource-phone-names-issue'

const sessionAt = width => ({
  ...inFrame(SESSION, width, 'Resource phone names, a session at ' + width + 'px'),
  name: 'A session’s sources and files at ' + width + 'px ' + (width < 1000 ? 'wrap their whole names' : 'wrap only where the list is narrow'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, SESSION, found => !!found.querySelector('main, [role=main], .as-session, body > div'), 15000)
    const frame = within(doc.body)
    if (longRows(doc, '.ses-file-list .reslink').length < 3) await userEvent.click(await frame.findByRole('button', { name: 'Session details' }))
    await waitFor(() => expect(longRows(doc, '.ses-file-list .reslink').length).toBeGreaterThanOrEqual(3), { timeout: 8000 })
    const rows = longRows(doc, '.ses-file-list .reslink')
    await namesFit(doc, rows, 'session details at ' + width, width)
  },
})

const panelAt = width => ({
  ...inFrame(PANEL, width, 'Resource phone names, the agent panel at ' + width + 'px'),
  name: 'The agent panel’s session files at ' + width + 'px ' + (width < 1000 ? 'wrap their whole names' : 'wrap only where the list is narrow'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, PANEL, found => !!found.querySelector('.ap-session .ses-file-list .reslink'), 15000)
    const rows = longRows(doc.querySelector('.ap-session'), '.ses-file-list .reslink')
    await namesFit(doc, rows, 'agent panel at ' + width, width)
  },
})

const issueAt = width => ({
  ...inFrame(ISSUE, width, 'Resource phone names, an issue at ' + width + 'px'),
  name: 'An issue’s files at ' + width + 'px ' + (width < 1000 ? 'wrap their whole names' : 'wrap only where the list is narrow'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, ISSUE, found => !!found.querySelector('.iss-file .reslink'), 15000)
    const rows = longRows(doc, '.iss-file .reslink')
    await namesFit(doc, rows, 'issue files at ' + width, width)
  },
})

export const ResourcePhoneNamesSessionAt320 = sessionAt(320)
export const ResourcePhoneNamesSessionAt390 = sessionAt(390)
export const ResourcePhoneNamesSessionAt1440 = sessionAt(1440)
export const ResourcePhoneNamesPanelAt320 = panelAt(320)
export const ResourcePhoneNamesPanelAt390 = panelAt(390)
export const ResourcePhoneNamesPanelAt1440 = panelAt(1440)
export const ResourcePhoneNamesIssueAt320 = issueAt(320)
export const ResourcePhoneNamesIssueAt390 = issueAt(390)
export const ResourcePhoneNamesIssueAt1440 = issueAt(1440)
