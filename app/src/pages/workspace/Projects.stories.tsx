import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.tsx'
import { addDeck, addProjectFiles, addServerDocuments } from './documents/storySetups.ts'
import { getState, update } from '../../lib/store.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import type { IssueListPrefs, ProjectFile } from '../../../../shared/index.ts'
import { icons } from '../../design-system/index.ts'

const LONG_NAME = 'Phân tích chiến lược thâm nhập thị trường Đông Nam Á cho giai đoạn 2027 đến 2030, bản sửa đổi lần thứ ba.docx'
const file = (id: string, name: string, kind: string, size: number, more: Partial<ProjectFile> = {}): ProjectFile => ({ id, name, kind, size, addedAt: '2026-12-16', addedBy: 'me', usedByLegan: true, ...more })

function addFileStates({ many = false } = {}) {
  update(s => ({
    projects: s.projects.map(p => p.id !== 'q1-launch' ? p : { ...p, files: [
      file('f-ok', 'ghi-chú-họp.txt', 'txt', 2048, { text: 'ok', excerpt: ['Họp ngày 12/12: chốt danh sách 248 người nhận.'] }),
      file('f-failed', 'hỏng.docx', 'docx', 20480, { text: 'failed' }),
      file('f-legacy', 'legacy.xls', 'xlsx', 6144, { text: 'unsupported' }),
      file('f-cut', 'sổ-cái-lớn.txt', 'txt', 51380224, { text: 'ok', truncated: true, lineCount: 26363, excerpt: Array.from({ length: 260 }, (_, i) => `Dòng ${i + 1}: 1.200.000 ₫`) }),
      file('f-photo', 'photo.png', 'img', 812000, { text: 'none' }),
      file('f-long', LONG_NAME, 'docx', 96000, { text: 'ok', excerpt: ['Mục tiêu: mở rộng sang ba thị trường.'] }),
      ...(many ? Array.from({ length: 24 }, (_, i) => file('f-many-' + i, `Hợp đồng khách hàng ${i + 1}.pdf`, 'pdf', 40000 + i * 1000, { text: 'ok' })) : []),
    ] }),
    projectUploads: [
      { id: 'up-err', fileId: 'f-x', project: 'q1-launch', name: 'Recording.mov', kind: null, size: 82000000, progress: 0, error: 'This file type isn’t supported' },
    ],
  }))
}

const meta = {
  title: 'Pages/Projects',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Initiatives: Story = page('/initiatives')
export const InitiativesDisplayOptions: Story = {
  ...page('/initiatives'),
  name: 'Initiatives, display options',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Display options' }))
    const display = within(await screen.findByRole('dialog', { name: 'Display options' }))
    await waitFor(() => expect(display.getByRole('button', { name: /^Ordering:/ })).toBeVisible())
    await userEvent.click(within(display.getByRole('group', { name: 'Display properties' })).getByRole('button', { name: 'Health' }))
    await waitFor(() => expect(c.queryByRole('columnheader', { name: 'Health' })).toBeNull())
    const heads = c.getAllByRole('columnheader').length
    const row = c.getAllByRole('row').find(r => within(r).queryAllByRole('cell').length)!
    await expect(within(row).getAllByRole('cell').length).toBe(heads)
    navigate('/projects')
    await waitFor(() => expect(c.queryByRole('table', { name: 'Initiatives' })).toBeNull())
    navigate('/initiatives')
    await c.findByRole('table', { name: 'Initiatives' })
    await expect(c.queryByRole('columnheader', { name: 'Health' })).toBeNull()
  },
}
export const InitiativeDetail: Story = { ...page('/initiative/q1-growth'), name: 'Initiative detail' }
const askToDelete = async (canvasElement: HTMLElement) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Initiative actions' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
  const dialog = within(await screen.findByRole('alertdialog', { name: 'Delete “Practice growth”?' }))
  await waitFor(() => expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus())
  return dialog
}
const practiceGrowth = () => getState().initiatives.some(one => one.id === 'q1-growth')
export const InitiativeDeleteQuestion: Story = {
  ...page('/initiative/q1-growth'),
  name: 'Initiative, a question before it is deleted',
  play: async ({ canvasElement }) => {
    const dialog = await askToDelete(canvasElement)
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await expect(practiceGrowth()).toBe(true)
    await askToDelete(canvasElement)
    await expect(practiceGrowth()).toBe(true)
  },
}
export const InitiativeDelete: Story = {
  ...page('/initiative/q1-growth'),
  name: 'Initiative, deleted after the question',
  play: async ({ canvasElement }) => {
    const dialog = await askToDelete(canvasElement)
    await userEvent.click(dialog.getByRole('button', { name: 'Delete initiative' }))
    await within(canvasElement).findByRole('table', { name: 'Initiatives' })
    await expect(practiceGrowth()).toBe(false)
  },
}
export const Projects: Story = {
  ...page('/projects'), name: 'All projects',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.pointer({ keys: '[MouseRight]', target: await c.findByText('Tax alert') })
    const menu = within(await screen.findByRole('menu'))
    await waitFor(() => expect(menu.getByRole('menuitem', { name: /Project lead/ })).toBeVisible())
    await waitFor(() => expect(menu.getByRole('menuitem', { name: /Remind me/ })).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}
export const ProjectDetail: Story = {
  ...page('/project/q1-launch'), name: 'Project overview',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /^Status In Progress/ }))
    const search = await screen.findByPlaceholderText('Change status…')
    await waitFor(() => expect(search).toBeVisible())
    await userEvent.keyboard('2')
    await c.findByRole('button', { name: /^Status Planned/ })
    await expect(c.queryByRole('complementary', { name: 'Project details' })).toBeNull()
  },
}
export const ProjectSections: Story = {
  ...page('/project/q1-launch'), name: 'Project sections',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('button', { name: 'Description' })
    const sections = [...canvasElement.querySelectorAll('.ws-pmain > section')]
    await expect(sections.length).toBeGreaterThanOrEqual(3)
    for (const section of sections) await expect(section.querySelector(':scope > .ws-psec-head button[aria-expanded]')).not.toBeNull()
    const textBottom = (node: Node) => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect().bottom }
    const resources = c.getByRole('button', { name: 'Sources' }).closest('section')!
    const description = c.getByRole('button', { name: 'Description' }).closest('section')!
    const afterResources = resources.nextElementSibling!.getBoundingClientRect().top - textBottom([...resources.querySelectorAll('.reslink-title, .ws-res-hint')].at(-1)!)
    const afterDescription = description.nextElementSibling!.getBoundingClientRect().top - textBottom([...description.querySelectorAll('.ws-b')].at(-1)!)
    await expect(Math.abs(afterDescription - afterResources)).toBeLessThanOrEqual(8)
    const milestones = c.getByRole('button', { name: 'Milestones' })
    const list = within(c.getByRole('region', { name: 'Milestones' }))
    await expect(list.getByRole('button', { name: 'Add milestone' })).toBeInTheDocument()
    await expect(list.getByText('Research and brief')).toBeVisible()
    const probe = document.createElement('i')
    probe.style.color = 'var(--accent-dot)'
    canvasElement.append(probe)
    const green = getComputedStyle(probe).color
    probe.remove()
    await expect(getComputedStyle(canvasElement.querySelector('.ws-diamond.is-done')!).fill, 'a done milestone reads as green').toBe(green)
    await userEvent.click(milestones)
    await expect(milestones).toHaveAttribute('aria-expanded', 'false')
    await expect(list.queryByText('Research and brief')).toBeNull()
  },
}
const settle = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
async function atWidth(canvasElement: HTMLElement, width: number, check: () => Promise<void>) {
  const wrap = await waitFor(() => { const w = canvasElement.querySelector<HTMLElement>('.ws-ptable-wrap'); expect(w).not.toBeNull(); return w! })
  wrap.style.width = width - 16 + 'px'
  await settle()
  try {
    await check()
  } finally {
    wrap.style.width = ''
  }
  await settle()
}

const PHONE_NAMES: Record<string, string | undefined> = {
  'q1-launch': 'Phân tích chiến lược thâm nhập thị trường Đông Nam Á cho quán cà phê ven sông',
  'q1-webinar': 'Q',
}
function phoneProjects() {
  update(s => ({ projects: s.projects.map(p => PHONE_NAMES[p.id] ? { ...p, name: PHONE_NAMES[p.id]! } : p.id === 'brand-voice' ? { ...p, lead: null, target: null as unknown as string } : p) }))
}

async function namesReadable(canvasElement: HTMLElement, min: number) {
  const table = await waitFor(() => { const t = canvasElement.querySelector<HTMLElement>('.ws-ptable table'); expect(t).not.toBeNull(); return t! })
  const wrap = table.closest('.ws-ptable-wrap')!
  await waitFor(() => expect(table.getBoundingClientRect().width).toBeLessThanOrEqual(wrap.getBoundingClientRect().width + 0.5))
  const rows = [...table.querySelectorAll('tbody .dtable-row')]
  await expect(rows.length).toBeGreaterThanOrEqual(3)
  for (const row of rows) {
    const cells = [...row.children]
    const name = cells[0]!.querySelector('.ws-lname b')!
    await expect(cells[0]!.querySelector('.ws-lname .ico')).toBeVisible()
    await expect(name).toBeVisible()
    await expect(cells[0]!.getBoundingClientRect().width).toBeGreaterThanOrEqual(min)
    await expect(name.getBoundingClientRect().width).toBeGreaterThan(0)
    for (let i = 1; i < cells.length; i++) await expect(cells[i]!.getBoundingClientRect().left).toBeGreaterThanOrEqual(cells[i - 1]!.getBoundingClientRect().right - 0.5)
    await expect(cells.at(-1)!.getBoundingClientRect().right).toBeLessThanOrEqual(wrap.getBoundingClientRect().right + 0.5)
  }
  const long = within(table).getByText(PHONE_NAMES['q1-launch']!)
  await expect(long.scrollWidth).toBeGreaterThan(long.clientWidth)
  await expect(getComputedStyle(long).textOverflow).toBe('ellipsis')
  return table
}

export const ProjectsAtPhoneWidth: Story = {
  ...page('/projects', { setup: phoneProjects }), name: 'All projects at 320 and 390 keep each name readable',
  play: async ({ canvasElement }) => {
    const wide = await waitFor(() => { const t = canvasElement.querySelector('.ws-ptable table'); expect(t).not.toBeNull(); return t! })
    const all = [...wide.querySelectorAll('thead th')].map(th => th.textContent)
    await atWidth(canvasElement, 390, async () => {
      const table = await namesReadable(canvasElement, 150)
      await expect([...table.querySelectorAll('thead th')][0]).toHaveTextContent('Name')
    })
    await atWidth(canvasElement, 320, async () => {
      const table = await namesReadable(canvasElement, 120)
      await expect([...table.querySelectorAll('thead th')].length).toBeGreaterThanOrEqual(1)
    })
    await waitFor(() => expect([...canvasElement.querySelectorAll('.ws-ptable thead th')].map(th => th.textContent)).toEqual(all))
  },
}
export const ProjectMilestonesAdd: Story = {
  ...page('/project/q1-launch'), name: 'Project milestones add',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const heading = await c.findByRole('button', { name: 'Milestones' })
    heading.focus()
    await userEvent.tab()
    const add = within(heading.closest('section')!).getByRole('button', { name: 'Add milestone' })
    await expect(add).toHaveFocus()
    await waitFor(() => expect(getComputedStyle(add).opacity).toBe('1'))
  },
}
export const ProjectResourceRows: Story = {
  ...page('/project/q1-launch', { setup: () => { addProjectFiles(); addDeck() } }), name: 'Project resource rows',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const resources = (await c.findByRole('button', { name: 'Sources' })).closest('section')!
    await within(resources).findByRole('button', { name: /^Budget 2027\.xlsx/ })
    const rows = [...resources.querySelectorAll('.reslink')]
    await expect(rows.length).toBeGreaterThanOrEqual(4)
    await expect(rows.every(row => row.classList.contains('is-plain'))).toBe(true)
    await expect(new Set(rows.map(row => row.parentElement!.closest('.ws-resdocs')))).toEqual(new Set([resources.querySelector('.ws-resdocs')]))
    await expect(resources).not.toHaveTextContent(/Drop files/)
    const error = within(resources).getByText('Can’t use .mov files')
    await expect(error.textContent.length).toBeLessThan(30)
    const grid = resources.querySelector('.ws-resdocs')!.getBoundingClientRect()
    const errorRow = error.closest('.ws-upload')!.getBoundingClientRect()
    await expect(Math.abs(errorRow.left - rows[0]!.getBoundingClientRect().left)).toBeLessThanOrEqual(1)
    await expect(Math.abs(errorRow.right - grid.right)).toBeLessThanOrEqual(1)
    await userEvent.hover(error)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(/DOCX, PDF/))
  },
}
const drag = (el: Element, type: string) => {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], dropEffect: 'none' } })
  el.dispatchEvent(event)
}
const TYPES_AND_LIMIT = 'DOCX, PDF, XLSX, CSV, PPTX, text, Markdown or images, up to 50 MB'

export const ProjectUploadTypesAndLimit: Story = {
  ...page('/project/q1-launch', { setup: () => { addProjectFiles(); addDeck() } }), name: 'Project upload says the file types and size limit',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const resources = (await c.findByRole('button', { name: 'Sources' })).closest('section')!
    await userEvent.click(within(resources).getByRole('button', { name: 'Add source' }))
    const upload = await screen.findByRole('menuitem', { name: /^Upload files…/ })
    await expect(upload).toHaveTextContent('Up to 50 MB')
    await userEvent.keyboard('{Escape}')
    drag(resources, 'dragenter')
    const zone = await waitFor(() => { const el = resources.querySelector('.ws-dropzone'); expect(el).not.toBeNull(); return el })
    await expect(zone).toHaveTextContent('Drop files to add them to')
    await expect(zone).toHaveTextContent(TYPES_AND_LIMIT)
    drag(resources, 'dragleave')
    await waitFor(() => expect(resources.querySelector('.ws-dropzone')).toBeNull())
    await userEvent.hover(within(resources).getByText('Can’t use .mov files'))
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Use DOCX, PDF, XLSX, CSV, PPTX, text, Markdown or images'))
  },
}
export const ProjectActivity: Story = {
  ...page('/project/q1-launch?tab=activity'), name: 'Project activity',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('radio', { name: 'Comment' }))
    await userEvent.type(c.getByRole('textbox', { name: 'Comment' }), 'Survey link is in the brief')
    await userEvent.click(c.getByRole('button', { name: 'Comment' }))
    await c.findByText('Survey link is in the brief')
  },
}
const goneDocumentUpdate = () => update(s => ({ updates: [{ id: 'u-gone', kind: 'project', target: 'q1-launch', who: 'ln', date: 'Jan 14', health: 'On track', style: 'plain',
  lines: ['Old notes moved into the brief.'], summary: 'Old notes moved into the brief.', links: [{ type: 'doc', id: 'gone-notes' }, { type: 'doc', id: 'q1-brief' }] }, ...s.updates] }))
export const ProjectUpdateGoneDocument: Story = {
  ...page('/project/q1-launch?tab=activity', { setup: goneDocumentUpdate }), name: 'Project update link to a deleted document',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const post = (await c.findByText('Old notes moved into the brief.')).closest<HTMLElement>('.ws-titem')!
    const chips = [...post.querySelectorAll('.ws-lchip')]
    await expect(chips.map(chip => chip.textContent.trim())).toEqual(['A document you can’t open', 'Tax alert brief'])
    await expect(chips[0]!.querySelector('a')).toBeNull()
    await expect(getComputedStyle(chips[0]!.querySelector('.ico path')!).stroke).toBe(getComputedStyle(chips[0]!).color)
    await expect(getComputedStyle(chips[1]!.querySelector('.ico path')!).stroke).not.toBe(getComputedStyle(chips[1]!).color)
    await expect(within(post).getByRole('link', { name: 'Tax alert brief' })).toBeVisible()
    await userEvent.click(c.getByRole('radio', { name: 'Comment' }))
    await c.findByRole('textbox', { name: 'Comment' })
  },
}
const goneDocumentDraft = () => update(s => ({ drafts: { ...s.drafts, 'q1-launch': { health: 'On track', by: null, author: 'me', lines: ['Old notes moved into the brief.'], links: [{ type: 'doc', id: 'gone-notes' }, { type: 'doc', id: 'q1-brief' }] } } }))
export const ProjectUpdateDraftRemovesGoneDocument: Story = {
  ...page('/project/q1-launch?tab=activity', { setup: goneDocumentDraft }), name: 'Project update draft removes a deleted document link by keyboard',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const composer = within(await c.findByRole('region', { name: 'New update' }))
    const remove = await composer.findByRole('button', { name: 'Remove the link to a document you can’t open' })
    await expect(remove).toBeVisible()
    const brief = composer.getByRole('link', { name: 'Tax alert brief' })
    brief.focus()
    await waitFor(() => expect(document.activeElement, 'focus starts on the next chip').toBe(brief))
    await userEvent.tab({ shift: true })
    await expect(document.activeElement, 'Shift+Tab reaches the gone chip remove button').toBe(remove)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(composer.queryByText('A document you can’t open')).toBeNull())
    await expect(document.activeElement, 'focus moves to the next chip').toBe(composer.getByRole('link', { name: 'Tax alert brief' }))
    await userEvent.tab()
    await expect(document.activeElement, 'Tab reaches the live chip remove button').toBe(composer.getByRole('button', { name: 'Remove Tax alert brief' }))
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(composer.queryByRole('link', { name: 'Tax alert brief' })).toBeNull())
    await expect(document.activeElement, 'focus moves to the update field').toBe(composer.getAllByRole('textbox', { name: 'Update line' }).at(-1))
    await userEvent.click(c.getByRole('radio', { name: 'Comment' }))
    await c.findByRole('textbox', { name: 'Comment' })
  },
}
export const ProjectIssues: Story = { ...page('/project/q1-launch?tab=issues'), name: 'Project issues' }
export const NewProject: Story = {
  ...page('/projects'), name: 'New project',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'New project' }))
    const d = within(await screen.findByRole('dialog', { name: 'New project' }))
    await waitFor(() => expect(d.getByRole('button', { name: /^Status Backlog/ })).toBeVisible())
    await expect(d.queryByRole('button', { name: 'Cancel' })).toBeNull()
    await waitFor(() => expect(d.getByRole('button', { name: 'Create project' })).toBeVisible())
  },
}
export const ProjectFiles: Story = {
  ...page('/project/q1-launch', { setup: () => { addProjectFiles(); addDeck() } }), name: 'Project files',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText('Can’t use .mov files')
    await userEvent.click(await c.findByRole('button', { name: /^Budget 2027\.xlsx/ }))
    const d = within(await screen.findByRole('dialog', { name: 'Budget 2027.xlsx' }))
    await expect(d.getByRole('switch', { name: 'Used by Legan' })).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(d.getByRole('switch', { name: 'Used by Legan' }))
    await expect(d.getByRole('switch', { name: 'Used by Legan' })).toHaveAttribute('aria-checked', 'true')
    await expect(d.getByRole('region', { name: 'Text Legan reads' })).toHaveTextContent('Briefing')
    await userEvent.click(d.getByRole('button', { name: 'Done' }))
    await c.findByRole('button', { name: /^Budget 2027\.xlsx 1\.3 MB, used by Legan/ })
  },
}
export const DeleteProjectUndo: Story = {
  ...page('/projects', { setup: () => addProjectFiles() }), name: 'Delete project, Undo',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.pointer({ keys: '[MouseRight]', target: await c.findByText('Tax alert') })
    const menu = within(await screen.findByRole('menu'))
    await waitFor(() => expect(menu.getByRole('menuitem', { name: /^Delete/ })).toBeVisible())
    await userEvent.click(menu.getByRole('menuitem', { name: /^Delete/ }))
    await waitFor(() => expect(c.queryByText('Tax alert')).toBeNull())
    await waitFor(() => expect(screen.getByText('Tax alert deleted with 2 files')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await c.findByText('Tax alert')
  },
}
const glyphEdge = (node: Node, index: number) => {
  const range = document.createRange()
  range.setStart(node, index)
  range.setEnd(node, index + 1)
  return range.getBoundingClientRect()
}
const dotGaps = (sub: Element, dot: Element) => {
  const walker = document.createTreeWalker(sub, NodeFilter.SHOW_TEXT)
  const texts: Node[] = []
  while (walker.nextNode()) if (walker.currentNode.textContent!.trim() && !walker.currentNode.parentElement!.closest('.file-row-sep')) texts.push(walker.currentNode)
  const before = texts.filter(node => node.compareDocumentPosition(dot) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1)!
  const after = texts.find(node => node.compareDocumentPosition(dot) & Node.DOCUMENT_POSITION_PRECEDING)!
  const box = dot.getBoundingClientRect()
  return {
    before: box.left - glyphEdge(before, before.textContent!.trimEnd().length - 1).right,
    after: glyphEdge(after, after.textContent!.length - after.textContent!.trimStart().length).left - box.right,
  }
}
export const ProjectFilePreviewStatus: Story = {
  ...page('/project/q1-launch', { setup: () => addFileStates() }), name: 'A file Legan couldn’t read says so in its preview, as on its row',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Show all 8' }))
    for (const [name, note] of [
      ['hỏng.docx', 'Legan couldn’t read the text in this file, so it sees only its name. Open it, save it again as DOCX or PDF, and upload it.'],
      ['legacy.xls', 'Legan can’t read this kind of file, so it sees only its name. Save it as DOCX, XLSX, PPTX or PDF and upload it.'],
    ] as const) {
      await userEvent.click(await c.findByRole('button', { name: new RegExp('^' + name.replace('.', '\\.')) }))
      const d = within(await screen.findByRole('dialog', { name }))
      await waitFor(() => expect(d.getByText(note)).toBeVisible())
      await expect(d.queryByText(/No text found/)).toBeNull()
      await userEvent.click(d.getByRole('button', { name: 'Done' }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name })).toBeNull())
    }
  },
}
export const ProjectFileStates: Story = {
  ...page('/project/q1-launch', { setup: () => addFileStates() }), name: 'Project file states',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Show all 8' }))
    const broken = await c.findByRole('button', { name: /^hỏng\.docx/ })
    await expect(broken).toHaveAccessibleName(/Couldn’t read the text/)
    await expect(broken).not.toHaveAccessibleName(/used by Legan/)
    await expect(c.getByRole('button', { name: /^legacy\.xls/ })).toHaveAccessibleName(/can’t read this kind of file/)
    await expect(c.getByRole('button', { name: /^sổ-cái-lớn\.txt/ })).toHaveAccessibleName(/first 26,363 lines/)
    await expect(c.getByRole('button', { name: /^ghi-chú-họp\.txt/ })).toHaveAccessibleName(/used by Legan/)
    await expect(c.getByRole('button', { name: /^photo\.png/ })).toHaveAccessibleName(/used by Legan/)
    const grid = canvasElement.querySelector('.ws-resdocs')!.getBoundingClientRect()
    const fileRows = [...canvasElement.querySelectorAll('.ws-resdocs .file-row')]
    const problems = fileRows.map(row => !!row.querySelector('.reslink-dot'))
    await expect(problems).toEqual([...problems].sort((a, b) => Number(a) - Number(b)))
    for (const row of fileRows) {
      if (!row.querySelector('.reslink-dot')) continue
      await expect(Math.abs(row.getBoundingClientRect().width - grid.width)).toBeLessThanOrEqual(1)
      const title = row.querySelector('.reslink-title')!
      await expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth)
      const sub = row.querySelector('.reslink-sub')!
      const dot = row.querySelector('.reslink-dot')!
      await expect(sub.contains(dot)).toBe(true)
      await expect(dot.getBoundingClientRect().width).toBeGreaterThan(4)
      const before = document.createRange()
      before.setStart(sub, 0)
      before.setEndBefore(dot)
      await expect(before.toString().trim()).toMatch(/^[\d.,]+ (B|KB|MB|GB),?$/)
      await expect(dot.getBoundingClientRect().right).toBeLessThan(sub.getBoundingClientRect().right - 40)
      const gaps = dotGaps(sub, dot)
      const margin = parseFloat(getComputedStyle(dot).marginRight)
      await expect(margin).toBeGreaterThan(0)
      await expect(Math.abs(gaps.before - margin)).toBeLessThanOrEqual(1)
      await expect(Math.abs(gaps.after - margin)).toBeLessThanOrEqual(1)
    }
    await expect(broken).toHaveAccessibleName(/Couldn’t read the text\. Open it and save it again as DOCX or PDF/)
    await userEvent.click(c.getByRole('button', { name: /^sổ-cái-lớn\.txt/ }))
    const d = within(await screen.findByRole('dialog', { name: 'sổ-cái-lớn.txt' }))
    await waitFor(() => expect(d.getByText(/Showing the first 200 of 260 lines/)).toBeVisible())
    await userEvent.click(d.getByRole('button', { name: 'Done' }))
    await userEvent.click(c.getByRole('button', { name: /^photo\.png/ }))
    const img = within(await screen.findByRole('dialog', { name: 'photo.png' }))
    await waitFor(() => expect(img.getByText(/gets this picture as it is/)).toBeVisible())
    await expect(img.queryByText(/only its name/)).toBeNull()
    await userEvent.click(img.getByRole('button', { name: 'Done' }))
  },
}
export const ProjectManyFiles: Story = { ...page('/project/q1-launch', { setup: () => addFileStates({ many: true }) }), name: 'Project many files' }
export const ProjectOldIdLinkOpens: Story = {
  ...page('/project/i-t-c', { setup: () => update(s => ({ projects: [...s.projects, { ...s.projects.find(p => p.id === 'q1-launch')!, id: 'i-t-c', name: 'Đối tác' }] })) }),
  name: 'Project old id link opens',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const main = await c.findByRole('main')
    await waitFor(() => expect(within(main).getAllByText('Đối tác')[0]).toBeVisible())
    await expect(c.queryByText(/not found/i)).toBeNull()
  },
}

const drawing = (el: Element) => el.getElementsByTagName('svg')[0]!.innerHTML
const registered = (name: keyof typeof icons) => {
  const box = document.createElement('div')
  box.innerHTML = icons[name] ?? '<svg></svg>'
  return (box.firstChild as Element).innerHTML
}

export const ProjectDocumentMarksLink: Story = {
  ...page('/project/q1-launch', { setup: addServerDocuments }),
  name: 'Project document marks, Link a document lists documents by kind',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Add source' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Link a document/ }))
    await expect(drawing(await screen.findByRole('menuitem', { name: 'Land rights memo' }))).toBe(registered('docRow'))
    await expect(drawing(screen.getByRole('menuitem', { name: 'Land review deck' }))).toBe(registered('deck'))
  },
}

const linkedUpdate = () => {
  addServerDocuments()
  update(s => ({ updates: s.updates.map(u => u.id === 'u-1' ? { ...u, links: [{ type: 'doc', id: 'doc-run-1' }, { type: 'doc', id: 'deck-run-1' }] } : u) }))
  return '/project/q1-launch?tab=activity'
}
const chipTo = (id: string) => document.querySelector(`.ws-upd-chips a[href$="/document/${id}"]`)

export const ProjectDocumentMarksUpdates: Story = {
  ...page('/project/q1-launch?tab=activity', { setup: linkedUpdate }),
  name: 'Project document marks, an update links documents by kind',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(chipTo('doc-run-1')).not.toBeNull())
    await expect(drawing(chipTo('doc-run-1')!)).toBe(registered('docRow'))
    await expect(drawing(chipTo('deck-run-1')!)).toBe(registered('deck'))
    await userEvent.click(await within(canvasElement).findByRole('radio', { name: 'Comment' }))
  },
}

export const ProjectDocumentMarksUpdateLink: Story = {
  ...page('/project/q1-launch?tab=activity&compose=update', { setup: addServerDocuments }),
  name: 'Project document marks, linking in an update lists documents by kind',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Link an issue or document' }))
    await expect(drawing(await screen.findByRole('menuitem', { name: 'Land rights memo' }))).toBe(registered('docRow'))
    await expect(drawing(screen.getByRole('menuitem', { name: 'Land review deck' }))).toBe(registered('deck'))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(await within(canvasElement).findByRole('radio', { name: 'Comment' }))
  },
}

export const ProjectDocumentMarksNewProject: Story = {
  ...page('/projects', { setup: addServerDocuments }),
  name: 'Project document marks, a new project picks resources by kind',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'New project' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New project' }))
    await userEvent.click(await dialog.findByRole('button', { name: /^Sources/ }))
    await expect(drawing(await screen.findByRole('menuitemcheckbox', { name: 'Land rights memo' }))).toBe(registered('docRow'))
    await expect(drawing(screen.getByRole('menuitemcheckbox', { name: 'Land review deck' }))).toBe(registered('deck'))
  },
}

const PROJECT = '/project/q1-launch?tab=issues'
const LISTING = 'Clean up the client mailing list'
const FAQ = 'Review the client FAQ'
const idOf = (title: string) => getState().issues.find(i => i.title === title)?.id

async function menuOn(canvasElement: HTMLElement, title: string) {
  await userEvent.pointer({ keys: '[MouseRight]', target: await within(canvasElement).findByText(title) })
  const menu = await screen.findByRole('menu')
  await waitFor(() => expect(menu).toBeVisible())
  return within(menu)
}

const copies = (name: string, path: string): Story => ({
  ...page(path),
  name,
  play: async ({ canvasElement }) => {
    const before = getState().issues.length
    await userEvent.click((await menuOn(canvasElement, LISTING)).getByRole('menuitem', { name: 'Make a copy…' }))
    const form = within(await screen.findByRole('dialog', { name: 'New issue' }))
    await waitFor(() => expect(form.getByRole('textbox', { name: 'Issue title' })).toHaveValue(LISTING))
    await waitFor(() => expect(form.getByRole('button', { name: /Todo$/ })).toBeVisible())
    await waitFor(() => expect(form.getByRole('button', { name: /Tax alert$/ })).toBeVisible())
    await expect(getState().issues, 'nothing is created before the form is sent').toHaveLength(before)
  },
})

export const CopyFromProject = copies('Make a copy in a project’s list opens a new issue with the same title, status and project', PROJECT)
export const CopyFromTeam = copies('Make a copy in a team’s list opens a new issue with the same title, status and project', '/team/mkt/issues')

const deletes = (name: string, path: string): Story => ({
  ...page(path),
  name,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const id = idOf(FAQ)!
    const { path: at } = getRoute()
    await userEvent.click((await menuOn(canvasElement, FAQ)).getByRole('menuitem', { name: /^Delete/ }))
    await waitFor(() => expect(c.queryByText(FAQ)).toBeNull())
    await expect(idOf(FAQ)).toBeUndefined()
    await waitFor(() => expect(screen.getByText(id + ' deleted')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(c.getByText(FAQ)).toBeVisible())
    await expect([idOf(FAQ), getRoute().path]).toEqual([id, at])
  },
})

export const DeleteFromProject = deletes('Delete in a project’s list removes the issue, and Undo brings it back', PROJECT)
export const DeleteFromTeam = deletes('Delete in a team’s list removes the issue, and Undo brings it back', '/team/mkt/issues')

export const DeleteSeveralFromProject: Story = {
  ...page(PROJECT),
  name: 'Delete in a project’s list removes every selected issue and ends the selection',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const picked = [FAQ, LISTING]
    const box = (title: string) => within(c.getByText(title).closest<HTMLElement>('.issue-row')!).getByRole('checkbox')
    await c.findByText(FAQ)
    for (const title of picked) box(title).click()
    for (const title of picked) await waitFor(() => expect(box(title)).toBeChecked())
    await userEvent.click((await menuOn(canvasElement, FAQ)).getByRole('menuitem', { name: /^Delete/ }))
    await waitFor(() => expect(screen.getByText('2 issues deleted')).toBeVisible())
    await expect(picked.map(idOf)).toEqual([undefined, undefined])
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => { for (const title of picked) expect(c.getByText(title)).toBeVisible() })
    for (const title of picked) await expect(box(title), title + ' is no longer selected').not.toBeChecked()
  },
}

export const CompletedHiddenInProject: Story = {
  ...page(PROJECT),
  name: 'Completed issues, None, hides the finished issues of a project',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const finished = 'Approve the research hours'
    await expect(await c.findByText(finished)).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Display options' }))
    const display = within(await screen.findByRole('dialog', { name: 'Display options' }))
    for (const absent of [/^Nested sub-issues/, /^Sub-grouping/, 'Project']) await expect(display.queryByRole('button', { name: absent }), 'only options that change this list are offered').toBeNull()
    await userEvent.click(display.getByRole('button', { name: 'Completed issues: All' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'None' }))
    await expect(await display.findByRole('button', { name: 'Completed issues: None' })).toBeVisible()
    await waitFor(() => expect(c.queryByText(finished)).toBeNull())
    await expect(c.getByText(FAQ), 'an open issue stays').toBeInTheDocument()
  },
}

const asBoard = () => update(s => ({ issuesList: { ...s.issuesList, prefs: { ...s.issuesList.prefs, 'project:q1-launch': { view: 'board' } as IssueListPrefs } } }))

export const DeleteBesideHiddenColumn: Story = {
  ...page(PROJECT, { setup: asBoard }),
  name: 'Delete on a project’s board leaves a selected issue of a hidden column alone',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const [faq, listing] = [idOf(FAQ)!, idOf(LISTING)!]
    const card = (id: string, title: string) => c.getByRole('button', { name: `${id} ${title}` })
    await c.findByText(FAQ)
    for (const [id, title] of [[faq, FAQ], [listing, LISTING]] as const) {
      fireEvent.click(card(id, title), { ctrlKey: true })
      await waitFor(() => expect(card(id, title)).toHaveAccessibleDescription('Selected'))
    }
    await userEvent.click(c.getByRole('button', { name: 'Todo column options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Hide column' }))
    await waitFor(() => expect(c.queryByText(LISTING)).toBeNull())
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await userEvent.click((await menuOn(canvasElement, FAQ)).getByRole('menuitem', { name: /^Delete/ }))
    await waitFor(() => expect(screen.getByText(faq + ' deleted')).toBeVisible())
    await expect([idOf(FAQ), idOf(LISTING)]).toEqual([undefined, listing])
  },
}

export const UpdateLinkChoices: Story = {
  ...page('/project/q1-launch?tab=activity&compose=update', { setup: () => {
    goneDocumentDraft()
    update(s => ({ documents: [...s.documents, { ...s.documents.find(d => d.id === 'q1-brief')!, id: 'notes', title: 'Planning notes' }] }))
  } }),
  name: 'An update links the documents you can open',
  play: async ({ canvasElement }) => {
    const composer = within(await within(canvasElement).findByRole('region', { name: 'New update' }))
    await composer.findByRole('link', { name: 'Tax alert brief' })
    await userEvent.click(composer.getByRole('button', { name: 'Link an issue or document' }))
    await screen.findByRole('menuitem', { name: 'Planning notes' })
    update(s => ({ documents: s.documents.map(d => d.id === 'notes' || d.id === 'q1-brief' ? { ...d, visibility: 'Only you', owner: 'ln', access: [] } : d) }))
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Planning notes' })).toBeNull())
    await userEvent.keyboard('{Escape}')
    await expect(composer.getAllByRole('button', { name: 'Remove the link to a document you can’t open' })).toHaveLength(2)
    await expect(composer.queryByText('Tax alert brief')).toBeNull()
  },
}

const newProject = async (canvasElement: HTMLElement) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'New project' }))
  return within(await screen.findByRole('dialog', { name: 'New project' }))
}
const noNewProject = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'New project' })).toBeNull())
const discardAsked = async () => {
  const question = within(await screen.findByRole('alertdialog', { name: 'Discard this new project?' }))
  await waitFor(() => expect(question.getByText('Everything you wrote and added here is removed. This can’t be undone.')).toBeVisible())
  await waitFor(() => expect(question.getByRole('button', { name: 'Cancel' })).toHaveFocus())
  return question
}
const noDiscardQuestion = () => waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())

export const NewProjectDiscard: Story = {
  ...page('/projects'), name: 'New project, discarding asks and then closes the form',
  play: async ({ canvasElement }) => {
    let form = await newProject(canvasElement)
    await userEvent.click(form.getByRole('button', { name: 'Discard project' }))
    await noNewProject()
    await expect(screen.queryByRole('alertdialog'), 'an empty form closes without a question').toBeNull()
    form = await newProject(canvasElement)
    const before = getState().projects.length
    await userEvent.click(form.getByRole('button', { name: 'Add' }))
    await userEvent.type(await form.findByRole('textbox', { name: 'Milestone name' }), 'Venue booked')
    await userEvent.click(form.getByRole('button', { name: 'Discard project' }))
    const question = await discardAsked()
    await userEvent.click(question.getByRole('button', { name: 'Discard project' }))
    await noDiscardQuestion()
    await noNewProject()
    await expect(getState().projects).toHaveLength(before)
    await waitFor(() => expect(within(canvasElement).getByRole('button', { name: 'New project' })).toHaveFocus())
  },
}

export const NewProjectDiscardCanceled: Story = {
  ...page('/projects'), name: 'New project, Escape asks and a second Escape keeps the form',
  play: async ({ canvasElement }) => {
    const form = await newProject(canvasElement)
    const name = form.getByRole('textbox', { name: 'Project name' })
    await userEvent.type(name, 'Spring campaign')
    await userEvent.keyboard('{Escape}')
    await discardAsked()
    await userEvent.keyboard('{Escape}')
    await noDiscardQuestion()
    await expect(name).toBeVisible()
    await expect(name).toHaveValue('Spring campaign')
    await waitFor(() => expect(name).toHaveFocus())
    await userEvent.click(document.querySelector('.scrim')!)
    await discardAsked()
    await userEvent.keyboard('{Escape}')
    await noDiscardQuestion()
    await expect(name).toHaveValue('Spring campaign')
    await userEvent.click(form.getByRole('button', { name: 'Create project' }))
    await noNewProject()
    await expect(screen.queryByRole('alertdialog'), 'creating never asks').toBeNull()
    await expect(getState().projects.some(p => p.name === 'Spring campaign')).toBe(true)
  },
}

export const NewProjectDiscardAsks: Story = {
  ...page('/projects'), name: 'New project, the question before the form is discarded',
  play: async ({ canvasElement }) => {
    const form = await newProject(canvasElement)
    await userEvent.type(form.getByRole('textbox', { name: 'Project name' }), 'Spring campaign')
    await userEvent.click(form.getByRole('button', { name: 'Discard project' }))
    await discardAsked()
  },
}
