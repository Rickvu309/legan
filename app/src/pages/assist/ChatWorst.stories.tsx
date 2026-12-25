import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { ChatMessage, Doc } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { addServerDocuments } from '../workspace/documents/storySetups.ts'
import { putBackFiles } from './keptUploads.ts'
import { newRun, patchRun } from './runs.ts'
import { WorkFiles } from './workFiles.tsx'

export default {
  title: 'Pages/Chat with long names',
  id: 'pages-chat-worst',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type File = Parameters<typeof WorkFiles>[0]['files'][number]

const LONG = 'BienBanNghiemThuThangMayToaNhaPhiaBacHarborPointBanCuoiCungDaKyVaDongDauGuiKhachHang20261224v12.docx'
const DECK_TITLE = 'Công văn đề nghị Sở Kế hoạch và Đầu tư gia hạn giấy chứng nhận đăng ký doanh nghiệp, kèm biên bản họp Hội đồng thành viên và phương án điều chỉnh vốn điều lệ cho cả ba chi nhánh ở Đà Nẵng, Cần Thơ, Huế'
const FILES = [
  { name: 'a.pdf', state: 'ready', text: 'failed' },
  { name: LONG, state: 'ready', text: 'unsupported' },
  { name: 'Ữ.pdf', state: 'ready', text: 'none' },
  { name: LONG, state: 'uploading', progress: 63 },
  { name: 'budget.xlsx', state: 'failed', error: 'Didn’t finish uploading. Attach it again.' },
  { name: 'agenda.pdf', state: 'ready', text: 'ok' },
].map((file, i) => ({ key: `file-${i}`, progress: 0, ...file })) as File[]

async function namesStay(row: HTMLElement) {
  await expect(row.scrollWidth, 'the files do not scroll sideways').toBeLessThanOrEqual(row.clientWidth)
  for (const chip of row.querySelectorAll<HTMLElement>('.reslink')) {
    const name = chip.querySelector<HTMLElement>('.reslink-title')!, note = chip.querySelector<HTMLElement>('.reslink-sub')
    const said = `${name.textContent} at ${row.clientWidth}px`
    if (name.textContent.length < 20) await expect(name.scrollWidth, `${said}: the name is whole`).toBeLessThanOrEqual(name.clientWidth)
    else await expect(name.clientWidth, `${said}: the start of the name is readable`).toBeGreaterThanOrEqual(100)
    if (!note) continue
    const free = chip.querySelector('.reslink-remove')!.getBoundingClientRect().left
    await expect(note.getBoundingClientRect().right, `${said}: the note stays clear of the button`).toBeLessThanOrEqual(free)
    await expect(note.scrollWidth, `${said}: the note is whole`).toBeLessThanOrEqual(note.clientWidth)
  }
}

export const FileNames: Story = {
  name: 'Attached files keep their names at every width',
  render: () => <>{[190, 230, 280, 340, 400, 460, 520, 600, 740].map(width => (
    <div key={width} style={{ width, margin: 16 }}><WorkFiles files={FILES} onRemove={() => {}} /></div>
  ))}</>,
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement).getAllByRole('group', { name: 'Attached files' })
    for (const row of rows) await namesStay(row)
    const wide = rows.at(-1)!.querySelectorAll('.reslink')
    await expect(wide[0]!.getBoundingClientRect().height, 'a note with room stays beside the name').toBe(wide[5]!.getBoundingClientRect().height)
  },
}

export const Files: Story = {
  ...page('/workbench', { setup: () => putBackFiles('work', [
    { fileId: 'file-a', name: 'a.pdf', size: 4096, text: 'failed', lineCount: 0, truncated: false },
    { fileId: 'file-b', name: LONG, size: 4096, text: 'unsupported', lineCount: 0, truncated: false },
    { fileId: 'file-c', name: 'agenda.pdf', size: 4096, text: 'ok', lineCount: 8, truncated: false },
  ]) }),
  name: 'Chat with files that cannot be read',
}
export const FilesPhone: Story = {
  ...inFrame('pages-chat-worst--files', 320, 'Files at 320px'),
  name: 'Chat with files that cannot be read at 320px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-chat-worst--files', d => d.querySelector('.as-sources .reslink'))
    await namesStay(doc.querySelector<HTMLElement>('.as-sources')!)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  },
}

export const DeckTitle: Story = {
  ...page('/document/deck-long-title', { setup: () => {
    addServerDocuments()
    update(s => ({ documents: s.documents.map(d => d.id === 'deck-run-1' ? { ...d, id: 'deck-long-title', title: DECK_TITLE } : d) }))
  } }),
  name: 'Deck with a title of several lines',
}
export const DeckTitleNarrower: Story = {
  ...inFrame('pages-chat-worst--deck-title', 1300, 'Deck at 1300px'),
  name: 'Deck with a title of several lines at 1300px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-chat-worst--deck-title', d => d.querySelector('.dk-title'))
    await doc.fonts.ready
    const title = doc.querySelector<HTMLTextAreaElement>('.dk-title')!
    const same = title.cloneNode(true) as HTMLTextAreaElement
    same.style.height = same.style.minHeight = '0'
    same.style.overflow = 'hidden'
    title.after(same)
    same.remove()
    if (same) throw new Error('picture')
    const text = same.scrollHeight
    same.remove()
    await expect(title.getBoundingClientRect().height, 'no empty line below the title').toBeLessThanOrEqual(text + 1)
  },
}

const thousands = () => {
  const id = newRun({ prompt: 'Check every contract' })!
  patchRun(id, { messages: [
    { id: 'ask', role: 'user', text: 'Check every contract', at: new Date().toISOString() },
    { id: 'end', role: 'agent', worked: 754, text: 'All contracts are checked.', steps: Array.from({ length: 2400 }, (_, i) => ({ id: `step-${i}`, tool: 'Read', title: `Read contract-${i + 1}.pdf`, status: i < 1200 ? 'error' : 'done' })) },
  ] as ChatMessage[] })
  return `/workbench/${id}`
}
export const ThousandsOfSteps: Story = {
  ...page('/workbench', { setup: thousands }),
  name: 'Chat with 2,400 tool steps',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /Worked for/ }))
    const more = await c.findByRole('button', { name: /^Show 2,?350 more$/ })
    more.scrollIntoView({ block: 'nearest' })
    await expect(more).toHaveTextContent('Show 2,350 more')
  },
}

const manyDocuments = () => update(s => ({
  documents: Array.from({ length: 1284 }, (_, i): Doc => ({ id: `many-${i}`, title: `Hợp đồng thuê số ${i + 1}`, team: 'mkt', draft: false, issue: null, owner: null, pinned: false, project: null, createdBy: 'legan', updatedAt: new Date().toISOString(), updatedBy: 'legan', body: [] })),
}))
export const ThousandsOfDocuments: Story = {
  ...page('/workbench', { setup: manyDocuments }),
  name: 'Add to chat with 1,284 documents',
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole('button', { name: 'Add to chat' }))
    await waitFor(() => expect(body.getByText('Showing 30 of 1,284. Type to narrow.')).toBeInTheDocument())
  },
}
