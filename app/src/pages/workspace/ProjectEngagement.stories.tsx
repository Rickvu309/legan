import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Doc, Issue, ProjectFile } from '../../../../shared/index.ts'
import { api } from '../../lib/remote/index.ts'
import { navigate } from '../../lib/router.ts'
import { getState, update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'

const meta = {
  title: 'Pages/Project engagement',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ID = 'q1-launch'
const LONG_DECK = 'Chiến_lược_thâm_nhập_thị_trường_Đông_Nam_Á_' + 'phiên_bản_cuối_cùng_'.repeat(8)
const LONG_FILE = 'Bao_cao_tai_chinh_hop_nhat_da_kiem_toan_nam_2026_va_ke_hoach_ngan_sach_2027_ban_ky_so.xlsx'
const LONG_ISSUE = 'Rà soát toàn bộ giả định về tăng trưởng, giá bán và chi phí mở rộng của từng quốc gia trước cuộc họp hội đồng quản trị ngày 15 tháng 1'

const file = (id: string, name: string, kind: string, more: Partial<ProjectFile> = {}): ProjectFile => ({ id, name, kind, size: 184320, addedAt: '2026-12-16', addedBy: 'me', usedByLegan: true, text: 'ok', ...more })
const made = (id: string, title: string, more: Partial<Doc> = {}): Doc => ({ id, title, owner: null, createdBy: 'legan', project: ID, team: 'mkt', visibility: 'Marketing', updated: 'Jan 14', body: [{ id: id + '-b', type: 'p', text: title }], ...more })
const issue = (n: number, status: string, title = `Interview customer ${n}`): Partial<Issue> => ({ id: `MKT-${200 + n}`, title, status: status as Issue['status'], due: 'Jan 20' })

const FILES = [file('f-list', 'Customer list.csv', 'csv'), file('f-report', 'Launch report 2026.pdf', 'pdf'), file('f-price', 'Pricing.xlsx', 'xlsx', { usedByLegan: false })]
const MADE = [made('q1-launch-plan', 'Q1 launch plan', { kind: 'deck', updated: 'Jan 15' }), made('launch-readiness', 'Launch readiness report')]
const WORK = [issue(1, 'todo'), issue(2, 'in-progress'), issue(3, 'backlog'), issue(4, 'in-review')]

type Engagement = { files?: ProjectFile[]; documents?: Doc[]; work?: Partial<Issue>[]; resources?: string[] }

const engage = ({ files = [], documents = [], work = [], resources = [] }: Engagement) => () => update(s => {
  const base = s.issues.find(i => i.project === ID && !i.parent)!
  return {
    projects: s.projects.map(p => p.id === ID ? { ...p, files, resources } : p),
    documents: [...documents, ...s.documents.filter(d => d.project !== ID || resources.includes(d.id))],
    issues: [...work.map(w => ({ ...base, ...w })), ...s.issues.filter(i => i.project !== ID)],
  }
})

async function sections(canvasElement: HTMLElement) {
  const c = within(canvasElement)
  const section = async (name: string) => within(await c.findByRole('region', { name }))
  return { made: await section('Deliverables'), work: await section('Work'), sources: await section('Sources') }
}

const inside = (el: Element, box: Element) => {
  const a = el.getBoundingClientRect(), b = box.getBoundingClientRect()
  return a.left >= b.left - 1 && a.right <= b.right + 1
}

export const ProjectEngagementEmpty: Story = {
  ...page('/project/' + ID, { setup: engage({}) }), name: 'Project engagement with nothing yet',
  play: async ({ canvasElement }) => {
    const { made, work, sources } = await sections(canvasElement)
    await expect(made.getByText(/^Reports, decks and files/)).toBeVisible()
    await expect(work.getByText(/^Open issues/)).toBeVisible()
    await expect(sources.getByRole('button', { name: /^Add the files Legan should read/ })).toBeVisible()
    await expect(sources.queryByText(/Legan reads/)).toBeNull()
  },
}

export const ProjectEngagementTypical: Story = {
  ...page('/project/' + ID, { setup: engage({ files: FILES, documents: MADE, work: WORK, resources: ['q1-brief'] }) }), name: 'Project engagement with 3 files',
  play: async ({ canvasElement }) => {
    const { made, work, sources } = await sections(canvasElement)
    await expect(made.getByRole('link', { name: /^Q1 launch plan.*Deck by Legan, Jan 15/ })).toHaveAttribute('href', expect.stringContaining('/document/q1-launch-plan'))
    await expect(made.getByRole('link', { name: /^Launch readiness report.*Document by Legan, Jan 14/ })).toBeVisible()
    await expect(work.getByText('4 open')).toBeVisible()
    await expect(work.queryByRole('link', { name: 'View all' })).toBeNull()
    await expect(work.getAllByRole('listitem').map(row => row.querySelector('.issue-key')!.textContent)).toEqual(['MKT-204', 'MKT-202', 'MKT-201', 'MKT-203'])
    await expect(sources.getByText('4, Legan reads 3')).toBeVisible()
    await userEvent.click(sources.getByRole('button', { name: /^Customer list\.csv/ }))
    const preview = within(await screen.findByRole('dialog', { name: 'Customer list.csv' }))
    await userEvent.click(preview.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Customer list.csv' })).toBeNull())
  },
}

const keepFromLegan = () => {
  engage({ files: FILES, resources: ['q1-brief', 'legal-memo'], documents: [made('legal-memo', 'Legal memo', { project: null, team: 'cl', visibility: 'Client work' })] })()
  update(s => ({ settings: { ...s.settings, agent: { ...s.settings.agent, enabled: true, teams: ['mkt'] } } }))
}

export const ProjectEngagementKeptFromLegan: Story = {
  ...page('/project/' + ID, { setup: keepFromLegan }), name: 'Project engagement counts only what Legan gets',
  play: async ({ canvasElement }) => {
    const { sources } = await sections(canvasElement)
    await expect(sources.getByRole('button', { name: 'Legal memo' })).toBeVisible()
    await expect(sources.getByText('5, Legan reads 3')).toBeVisible()
  },
}

export const ProjectEngagementMany: Story = {
  ...page('/project/' + ID, { setup: engage({
    files: Array.from({ length: 40 }, (_, i) => file('f-' + i, `Expert call ${i + 1}.pdf`, 'pdf')),
    documents: Array.from({ length: 8 }, (_, i) => made('made-' + i, `Market report ${i + 1}`)),
    work: Array.from({ length: 8 }, (_, i) => issue(i, 'todo')),
  }) }), name: 'Project engagement with 40 files',
  play: async ({ canvasElement }) => {
    const { made, work, sources } = await sections(canvasElement)
    await expect(made.getAllByRole('link')).toHaveLength(6)
    await expect(made.getByRole('button', { name: 'Show all 8' })).toBeVisible()
    await expect(work.getAllByRole('listitem')).toHaveLength(5)
    await expect(work.getByRole('link', { name: 'View all' })).toHaveAttribute('href', expect.stringContaining('tab=issues'))
    await expect(sources.getAllByRole('button', { name: /^Expert call/ })).toHaveLength(6)
    await userEvent.click(sources.getByRole('button', { name: 'Show all 40' }))
    await expect(sources.getAllByRole('button', { name: /^Expert call/ })).toHaveLength(40)
    await userEvent.click(sources.getByRole('button', { name: 'Show fewer' }))
    await expect(sources.getAllByRole('button', { name: /^Expert call/ })).toHaveLength(6)
  },
}

export const ProjectEngagementLongNames: Story = {
  ...page('/project/' + ID, { setup: engage({ files: [file('f-long', LONG_FILE, 'xlsx'), file('f-short', 'Q.csv', 'csv')], documents: [made('long-deck', LONG_DECK, { kind: 'deck' }), made('short', 'Q')], work: [issue(1, 'todo', LONG_ISSUE)] }) }),
  name: 'Project engagement keeps long names inside the page',
  play: async ({ canvasElement }) => {
    const { made, work, sources } = await sections(canvasElement)
    const main = canvasElement.querySelector('.ws-pmain')!.parentElement!
    const body = canvasElement.querySelector('.panel-body')!
    await expect(body.scrollWidth - body.clientWidth).toBe(0)
    const rows = [...made.getAllByRole('link'), ...work.getAllByRole('listitem'), ...sources.getAllByRole('button', { name: /^(Bao|Q)/ })]
    for (const row of rows) await expect(inside(row, main)).toBe(true)
    const title = made.getByRole('link', { name: /Deck by Legan, Jan 14/ }).querySelector('.reslink-title')!
    await expect(title.scrollWidth, 'the long deck name is cut').toBeGreaterThan(title.clientWidth)
    const note = title.parentElement!.querySelector('.reslink-sub')!
    await expect(note.clientWidth, 'who made the deck and when stays whole').toBeGreaterThan(0)
    await expect(note.scrollWidth).toBeLessThanOrEqual(note.clientWidth)
  },
}

const RESULT_AT = (minute: number) => new Date(2027, 0, 14, 9, minute).toISOString()
const deliveredByIssue = () => {
  engage({ documents: [made('q1-memo', 'Launch memo', { updated: 'Jan 14', updatedAt: RESULT_AT(5) })], work: [issue(1, 'done')] })()
  const entry = { kind: 'comment' as const, who: 'legan', session: 'ses-result', replies: [] }
  update(s => ({ activity: { ...s.activity, 'MKT-201': [
    { ...entry, id: 'act-first', run: 'run-first', at: RESULT_AT(1), attach: [{ fileId: 'file_story_first', path: 'Customer calls.csv', name: 'Customer calls.csv' }] },
    { ...entry, id: 'act-memo', run: 'run-first', at: RESULT_AT(5), attach: [], document: 'q1-memo', version: 1 },
    { ...entry, id: 'act-last', run: 'run-last', at: RESULT_AT(9), attach: [{ fileId: 'file_story_report', path: 'report.md', name: 'report.md' }, { fileId: 'file_story_last', path: LONG_FILE, name: LONG_FILE }] },
  ] } }))
}

export const ProjectEngagementDelivered: Story = {
  ...page('/project/' + ID, { setup: deliveredByIssue }), name: 'Project engagement lists the files its issues delivered with the documents, newest first',
  play: async ({ canvasElement }) => {
    const { made } = await sections(canvasElement)
    const titles = () => [...canvasElement.querySelectorAll('.ws-pdeliv .reslink-title')].map(el => el.textContent)
    await waitFor(() => expect(titles()).toEqual([LONG_FILE, 'Launch memo', 'Customer calls.csv']))
    await expect(made.getByRole('link', { name: /^Launch memo.*Document by Legan, Jan 14/ })).toBeVisible()
    await userEvent.click(made.getByRole('button', { name: /^Customer calls\.csv.*Spreadsheet by Legan, Jan 14/ }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Customer calls.csv' })).toBeVisible())
  },
}

export const ProjectEngagementCreateAndLink: Story = {
  ...page('/project/' + ID, { setup: engage({ files: FILES }) }), name: 'Project engagement creates under Deliverables and links under Sources',
  play: async ({ canvasElement }) => {
    const { made, sources } = await sections(canvasElement)
    await userEvent.click(sources.getByRole('button', { name: 'Add source' }))
    const menu = within(await screen.findByRole('menu', { name: 'Add source' }))
    await expect(menu.getByRole('menuitem', { name: /^Upload files…/ })).toBeInTheDocument()
    await expect(menu.getByRole('menuitem', { name: /Link a document/ })).toBeInTheDocument()
    await expect(menu.queryByRole('menuitem', { name: /New document|New deck/ })).toBeNull()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(made.getByRole('button', { name: 'New deliverable' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^New document/ }))
    const created = await waitFor(() => { const d = getState().documents.find(x => x.title === 'Untitled' && x.project === ID); expect(d).toBeDefined(); return d! })
    await expect(getState().projects.find(p => p.id === ID)!.resources).not.toContain(created.id)
    navigate('/project/' + ID)
    const after = await sections(canvasElement)
    await expect(await after.made.findByRole('link', { name: /^Untitled/ })).toHaveAttribute('href', expect.stringContaining('/document/' + created.id))
    await expect(after.sources.queryByRole('button', { name: /^Untitled/ })).toBeNull()
  },
}

const MADE_AT = '2026-12-16T09:02:00.000Z'
const madeUnopened = () => {
  engage({ documents: MADE })()
  update(s => ({ agentSessions: [{
    id: 'ses-made', issue: null, document: null, documents: ['launch-readiness'], project: ID, title: 'Write the readiness report', agent: 'claude', createdAt: MADE_AT, sessionId: null, plan: null,
    runs: [{ id: 'run-made', state: 'done', agent: 'claude', startedAt: MADE_AT, endedAt: MADE_AT }], activities: [{ id: 'run-made-end', runId: 'run-made', at: MADE_AT, type: 'response', body: 'The report is ready.' }],
  }, ...s.agentSessions] }))
}
const seenAt = () => getState().agentSessions.find(x => x.id === 'ses-made')!.seenAt

export const ProjectOpensResult: Story = {
  ...page('/project/' + ID, { setup: madeUnopened }), name: 'Opening a result from its project marks it as opened',
  play: async ({ canvasElement }) => {
    const { made } = await sections(canvasElement)
    const link = await made.findByRole('link', { name: /^Launch readiness report/ })
    await expect(seenAt(), 'the project alone does not open it').toBeUndefined()
    await userEvent.click(link)
    await waitFor(() => expect(seenAt()).toBe(MADE_AT))
  },
}

export const ProjectSourceText: Story = {
  ...page('/project/' + ID, { setup: engage({ files: FILES.map((f, i) => i === 2 ? f : { ...f, fileId: f.id, text: 'waiting' }) }) }),
  beforeEach: () => {
    const files = api().files
    const original = files.text
    files.text = async id => ({ status: id === 'f-list' ? 'unread' : 'ok', lines: [] })
    return () => { files.text = original }
  },
  name: 'The sources count and order match the text in each file',
  play: async ({ canvasElement }) => {
    const { sources } = await sections(canvasElement)
    await expect(await sources.findByText('3, Legan reads 1')).toBeVisible()
    await expect(sources.getAllByRole('button', { name: /^(Customer list|Launch report|Pricing)/ }).map(b => b.textContent?.trim().split('.')[0])).toEqual(['Launch report 2026', 'Pricing', 'Customer list'])
  },
}

const retrySource = (status: 'unread' | 'ok'): Story => {
  const files = Array.from({ length: 7 }, (_, i) => file('source-' + i, 'Source ' + (i + 1) + '.pdf', 'pdf',
    i === 6 ? { text: 'waiting', fileId: 'retry-' + status } : i === 5 && status === 'ok' ? { text: 'failed' } : {}))
  let calls = 0
  return {
    ...page('/project/' + ID, { setup: engage({ files }) }),
    beforeEach: () => {
      const store = api().files
      const original = store.text
      calls = 0
      store.text = async () => {
        if (++calls === 1) throw new Error('offline')
        return { status, lines: [] }
      }
      return () => { store.text = original }
    },
    play: async ({ canvasElement }) => {
      const { sources } = await sections(canvasElement)
      await waitFor(() => expect(calls).toBe(1))
      await expect(sources.queryByRole('button', { name: /^Source 7/ })).toBeNull()
      await userEvent.click(sources.getByRole('button', { name: 'Show all 7' }))
      await waitFor(() => expect(sources.getByRole('button', { name: /^Source 7/ })).toHaveTextContent(status === 'ok' ? 'used by Legan' : 'Upload it again later'))
      await expect(await sources.findByText('7, Legan reads 6')).toBeVisible()
      await expect(sources.getAllByRole('button', { name: /^Source / })[5]).toHaveTextContent(status === 'ok' ? 'Source 7' : 'Source 6')
      await expect(calls).toBe(2)
      await expect(getState().projects.find(p => p.id === ID)?.files?.[6]?.text).toBe('waiting')
    },
  }
}

export const SourceCountOnRetry = retrySource('unread')
export const SourceOrderOnRetry = retrySource('ok')
