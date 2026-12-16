import { useLayoutEffect, useRef } from 'react'
import { Document, Packer, Paragraph } from 'docx'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { TODAY } from '../../data/seed.js'
import { navigate } from '../../lib/router.js'
import { update } from '../../lib/store.js'
import { page } from '../StoryPage.jsx'
import feature from './feature.json'
import { resumeUploads, uploadFiles } from './model.js'

export default {
  title: 'Pages/Features/Beta projects',
  id: 'pages-feature-beta-projects',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', controls: { disable: true }, actions: { disable: true } },
}

const MB = 1024 * 1024
const ABC = '/beta/project/abc-acquisition'
const EMPTY = '/beta/project/series-b-prep'
const mainOf = async canvasElement => within(await within(canvasElement).findByRole('main'))
// Seeded stories add their project after the first render, which mounts a new main landmark.
async function seededMain(canvasElement) {
  await waitFor(() => expect(within(canvasElement).queryByText('Project not found')).toBeNull())
  return mainOf(canvasElement)
}
const rowOf = (main, name) => main.getAllByRole('row').find(row => row.textContent.includes(name))
// A file of any size without allocating it.
function file(name, size = 2048) {
  const f = new File(['Legan'], name)
  Object.defineProperty(f, 'size', { value: size })
  return f
}
// Opens a route, then puts the session into a state the page reaches through uploads.
// Browsing in Storybook skips play, so these states come from data rather than interactions.
function Seeded({ path, setup, opts }) {
  const done = useRef(false)
  useLayoutEffect(() => {
    if (done.current) return
    done.current = true
    setup()
  }, [setup])
  return page(path, opts).render()
}
const seeded = (path, setup, opts) => ({ render: () => <Seeded path={path} setup={setup} opts={opts} /> })
// A fresh workspace with the one project a person just created: no documents, no tasks.
const FIRST = { id: 'first-project', name: 'Thẩm định Công ty XYZ', client: 'Quỹ Sao Việt', description: '', createdAt: TODAY, files: [] }
const firstProject = (path = '') => seeded('/beta/project/first-project' + path, () => update({ betaProjects: [FIRST] }), { fresh: true })
// Chromium won't build a DragEvent around a fake DataTransfer, so dispatch plain events React still reads.
function drag(zone, type, files) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { files, types: ['Files'], dropEffect: 'none' } })
  zone.dispatchEvent(event)
}
const dropZone = async main => (await main.findByRole('table', { name: 'Documents' })).closest('.bp-docs')
// The Documents tab before it has a table.
const emptyZone = canvasElement => waitFor(() => canvasElement.querySelector('.bp-docs') ?? Promise.reject(new Error('No documents tab')))
const docx = async (name, lines) => new File([await Packer.toBlob(new Document({ sections: [{ children: lines.map(t => new Paragraph(t)) }] }))], name)
async function dropFiles(main, files) {
  const zone = await dropZone(main)
  for (const type of ['dragenter', 'dragover', 'drop']) drag(zone, type, files)
}

export const Page = {
  ...page(feature.to),
  name: 'All projects',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    const table = await main.findByRole('table', { name: 'Projects' })
    await expect(within(table).getAllByRole('row')).toHaveLength(10)
    await userEvent.click(main.getByRole('button', { name: 'Name' }))
    await expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Chuẩn bị hồ sơ gọi vốn Series B')
    await userEvent.click(main.getByRole('button', { name: 'Created' }))
    await expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Family office: báo cáo quý')
  },
}

export const Fresh = {
  ...page(feature.to, { fresh: true }),
  name: 'Fresh workspace',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await expect(await main.findByRole('heading', { name: 'No projects yet' })).toBeVisible()
    await expect(main.getByText('Create a project, add its documents, then hand Legan a task.')).toBeVisible()
    await expect(main.getAllByRole('button', { name: 'New project' }).length).toBeGreaterThan(0)
    // Nothing to sort yet, so no table and no display options.
    await expect(main.queryByRole('table')).toBeNull()
    await expect(main.queryByRole('button', { name: 'Display options' })).toBeNull()
  },
}

export const NewProjectDialog = {
  ...page(feature.to),
  name: 'New project dialog',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await userEvent.click(await main.findByRole('button', { name: 'New project' }))
    const dialog = within(await screen.findByRole('dialog'))
    const create = dialog.getByRole('button', { name: 'Create project' })
    await userEvent.click(create)
    await waitFor(() => expect(dialog.getByText('Enter a name for the project.')).toBeVisible())
    const name = dialog.getByRole('textbox', { name: /Name/ })
    await userEvent.type(name, 'family office: báo cáo quý')
    await waitFor(() => expect(dialog.getByText('You already have a project with this name. Choose another name.')).toBeVisible())
    await expect(create).toBeDisabled()
    await userEvent.clear(name)
    await userEvent.type(name, 'Rà soát hợp đồng phân phối Công ty Hoa Sen')
    await userEvent.type(dialog.getByRole('textbox', { name: /Client/ }), 'Công ty Hoa Sen')
    await expect(create).toBeEnabled()
  },
}

export const CreateProject = {
  ...page(feature.to, { fresh: true }),
  name: 'Create first project',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await userEvent.click(main.getAllByRole('button', { name: 'New project' })[0])
    const dialog = within(await screen.findByRole('dialog'))
    // A name of only spaces asks for a name instead of doing nothing.
    await userEvent.type(dialog.getByRole('textbox', { name: /Name/ }), '   ')
    await userEvent.click(dialog.getByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(dialog.getByText('Enter a name for the project.')).toBeVisible())
    await userEvent.clear(dialog.getByRole('textbox', { name: /Name/ }))
    await userEvent.type(dialog.getByRole('textbox', { name: /Name/ }), 'Thẩm định Công ty XYZ')
    await userEvent.click(dialog.getByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // The project page mounts a new main landmark.
    const project = await mainOf(canvasElement)
    await expect(await project.findByRole('textbox', { name: 'Project name' })).toHaveValue('Thẩm định Công ty XYZ')
    await expect(project.getByText('Legan has no context for this project yet')).toBeVisible()
    // No zero counts and no switch that can't do anything yet.
    await expect(project.getByRole('tab', { name: 'Tasks' })).toHaveTextContent(/^Tasks$/)
    await expect(project.getByRole('tab', { name: 'Documents' })).toHaveTextContent(/^Documents$/)
    await expect(project.queryByRole('switch', { name: 'Use all documents as context' })).toBeNull()
    await expect(project.getByText('No documents yet. The documents you add become Legan’s context for this project.')).toBeVisible()
  },
}

export const ProjectRowMenu = {
  ...page(feature.to),
  name: 'Project row menu',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await main.findByRole('table', { name: 'Projects' })
    const row = rowOf(main, 'Thẩm định mua lại Công ty ABC')
    const r = row.getBoundingClientRect()
    fireEvent.contextMenu(row, { clientX: r.left + 320, clientY: r.top + 22 })
    const menu = within(await screen.findByRole('menu'))
    await expect(menu.getByRole('menuitem', { name: /New task in this project/ })).toBeInTheDocument()
    await expect(menu.getByRole('menuitem', { name: /Delete project/ })).toBeInTheDocument()
  },
}

export const DeleteProjectUndo = {
  ...page(feature.to),
  name: 'Delete project with undo',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await main.findByRole('table', { name: 'Projects' })
    const row = rowOf(main, 'Tư vấn tái cấu trúc Tập đoàn X')
    fireEvent.contextMenu(row, { clientX: row.getBoundingClientRect().left + 320, clientY: row.getBoundingClientRect().top + 22 })
    await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /Delete project/ }))
    await waitFor(() => expect(rowOf(main, 'Tư vấn tái cấu trúc Tập đoàn X')).toBeUndefined())
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(rowOf(main, 'Tư vấn tái cấu trúc Tập đoàn X')).toBeDefined())
  },
}

export const ProjectOverview = {
  ...page(ABC),
  name: 'Project overview',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await expect(await main.findByText('Legan reads 8 of 9 documents in this project')).toBeVisible()
    const all = main.getByRole('switch', { name: 'Use all documents as context' })
    await userEvent.click(all)
    await expect(await main.findByText('Legan reads all 9 documents in this project')).toBeVisible()
    await expect(main.getByRole('link', { name: 'Tóm tắt hợp đồng dịch vụ của ABC với Công ty An Phát' })).toHaveAttribute('href', '#/beta/task/T-5')
  },
}

export const ProjectFresh = {
  ...page(EMPTY),
  name: 'Project without documents',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await expect(await main.findByText('Legan has no context for this project yet')).toBeVisible()
    await expect(main.getByText('No tasks yet. Do one yourself or hand it to Legan, and it shows up here.')).toBeVisible()
  },
}

export const ProjectTasks = {
  ...page(ABC + '?tab=tasks'),
  name: 'Project tasks',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    const progress = (await main.findAllByRole('button', { expanded: true }))[0]
    await expect(progress).toHaveTextContent('In progress')
    await expect(main.getByText('Failed')).toBeVisible()
    await userEvent.click(progress)
    await expect(progress).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(progress)
  },
}

export const ProjectTasksEmpty = {
  ...page(EMPTY + '?tab=tasks'),
  name: 'Project tasks, empty',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await expect(await main.findByRole('heading', { name: 'No tasks yet' })).toBeVisible()
    await expect(main.getByText('This project has no documents yet. Add them first so Legan has context.')).toBeVisible()
    await expect(main.getAllByRole('button', { name: 'New task in this project' })).toHaveLength(1)
  },
}

export const ProjectDocuments = {
  ...page(ABC + '?tab=documents'),
  name: 'Project documents',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    const table = await main.findByRole('table', { name: 'Documents' })
    await expect(within(table).getAllByRole('row')).toHaveLength(10)
    const context = main.getByRole('switch', { name: 'Use Biên bản họp HĐQT tháng 12-2026.pdf as context' })
    await expect(context).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(context)
    await expect(context).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(context)
    // Clicking a row opens its preview; Esc closes it.
    await userEvent.click(within(rowOf(main, 'Thư bày tỏ ý định (LOI) - ABC.docx')).getByText('186 KB'))
    await expect(await main.findByRole('complementary', { name: 'Preview of Thư bày tỏ ý định (LOI) - ABC.docx' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(main.queryByRole('complementary', { name: /Preview of/ })).toBeNull())
  },
}

export const DocumentsEmpty = {
  ...page(EMPTY + '?tab=documents'),
  name: 'Documents, empty',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await expect(await main.findByRole('heading', { name: 'Add this project’s documents' })).toBeVisible()
    await expect(main.getByRole('button', { name: 'Upload files' })).toBeVisible()
  },
}

export const DocumentsDragOver = {
  ...page(ABC + '?tab=documents'),
  name: 'Drag files to upload',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    drag(await dropZone(main), 'dragenter', [file('Báo cáo ngành.pdf')])
    await expect(await main.findByText('Drop files to add them to this project')).toBeVisible()
  },
}

const upload = (id, name, kind, size, progress) => ({ id, project: 'abc-acquisition', name, kind, size, progress, error: null })

export const DocumentsUploading = {
  ...seeded(ABC + '?tab=documents', () => {
    update({ betaProjectUploads: [
      upload('up-report', 'Báo cáo ngành bán lẻ 2026.pdf', 'pdf', 46 * MB, 0.42),
      upload('up-notes', 'Ghi chú phỏng vấn ban giám đốc.docx', 'docx', 12 * MB, 0.8),
    ] })
    resumeUploads()
  }),
  name: 'Uploading',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await expect(await main.findByRole('progressbar', { name: 'Uploading Báo cáo ngành bán lẻ 2026.pdf' })).toBeVisible()
    await expect(await screen.findByText('Added Ghi chú phỏng vấn ban giám đốc.docx', {}, { timeout: 5000 })).toBeInTheDocument()
    await expect(rowOf(main, 'Ghi chú phỏng vấn ban giám đốc.docx')).toBeDefined()
    await dropFiles(main, [file('Biên bản phỏng vấn kế toán trưởng.docx', 4 * MB)])
    await expect(await main.findByRole('progressbar', { name: 'Uploading Biên bản phỏng vấn kế toán trưởng.docx' })).toBeVisible()
  },
}

export const DocumentsUploadErrors = {
  ...seeded(ABC + '?tab=documents', () => uploadFiles('abc-acquisition', [file('Data room đầy đủ.pdf', 120 * MB), file('Ghi âm cuộc họp.mp4', 8 * MB)])),
  name: 'Upload errors',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await main.findByRole('table', { name: 'Documents' })
    const alerts = await main.findAllByRole('alert')
    await expect(alerts).toHaveLength(2)
    await expect(main.getByText('120 MB is larger than 50 MB. Split it or upload a smaller copy.')).toBeVisible()
    await expect(main.getByText(/This file type isn’t supported/)).toBeVisible()
    await dropFiles(main, [file('setup.exe')])
    await expect(await main.findAllByRole('alert')).toHaveLength(3)
    await userEvent.click(main.getByRole('button', { name: 'Dismiss setup.exe' }))
    await waitFor(() => expect(main.getAllByRole('alert')).toHaveLength(2))
  },
}

export const DocumentsSorted = {
  ...page(ABC + '?tab=documents'),
  name: 'Sorted by size',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    const table = await main.findByRole('table', { name: 'Documents' })
    await userEvent.click(main.getByRole('button', { name: 'Size' }))
    await expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Tóm tắt rủi ro pháp lý.md')
    await userEvent.click(main.getByRole('button', { name: 'Size' }))
    await expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Trình bày sơ bộ cho Ban đầu tư.pptx')
  },
}

export const DocumentsSelection = {
  ...page(ABC + '?tab=documents'),
  name: 'Select files',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await main.findByRole('table', { name: 'Documents' })
    await userEvent.click(main.getByRole('checkbox', { name: 'Select Trình bày sơ bộ cho Ban đầu tư.pptx' }))
    fireEvent.click(main.getByRole('checkbox', { name: 'Select Mô hình định giá DCF - ABC.xlsx' }), { shiftKey: true })
    const bar = within(await main.findByRole('toolbar', { name: 'Bulk actions' }))
    await expect(bar.getByText(/4 files selected/)).toBeInTheDocument()
    await expect(main.getByRole('checkbox', { name: 'Select all files' })).toHaveAttribute('aria-checked', 'mixed')
  },
}

export const DocumentsDeleteUndo = {
  ...page(ABC + '?tab=documents'),
  name: 'Delete files with undo',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    const table = await main.findByRole('table', { name: 'Documents' })
    await userEvent.click(main.getByRole('checkbox', { name: 'Select Tóm tắt rủi ro pháp lý.md' }))
    await userEvent.click(main.getByRole('checkbox', { name: 'Select Sơ đồ tổ chức ABC.png' }))
    await userEvent.click(within(main.getByRole('toolbar', { name: 'Bulk actions' })).getByRole('button', { name: 'Delete' }))
    await expect(within(table).getAllByRole('row')).toHaveLength(8)
    await expect(await screen.findByText('2 files deleted')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(10))
    const row = rowOf(main, 'Biên bản họp HĐQT tháng 12-2026.pdf')
    fireEvent.contextMenu(row, { clientX: row.getBoundingClientRect().left + 300, clientY: row.getBoundingClientRect().top + 22 })
    await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /Delete file/ }))
    await expect(await screen.findByText('File deleted')).toBeInTheDocument()
    await expect(within(table).getAllByRole('row')).toHaveLength(9)
  },
}

export const DocumentPreview = {
  ...page(ABC + '?tab=documents&file=f-abc-1'),
  name: 'Document preview',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    const preview = within(await main.findByRole('complementary', { name: 'Preview of Báo cáo tài chính kiểm toán 2025 - ABC.pdf' }))
    await expect(preview.getByText(/Doanh thu thuần năm 2025/)).toBeVisible()
    await userEvent.click(preview.getByRole('switch', { name: 'Used by Legan' }))
    await expect(preview.getByText('Legan won’t read this file.')).toBeVisible()
    await userEvent.click(preview.getByRole('switch', { name: 'Used by Legan' }))
    await expect(preview.getByText('Legan reads this file when it works on your tasks.')).toBeVisible()
  },
}

export const SpreadsheetPreview = {
  ...page(ABC + '?tab=documents&file=f-abc-6'),
  name: 'Spreadsheet preview',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await expect(await main.findByRole('complementary', { name: 'Preview of Mô hình định giá DCF - ABC.xlsx' })).toBeVisible()
  },
}

export const ProjectNotFound = {
  ...page('/beta/project/missing'),
  name: 'Project not found',
  play: async ({ canvasElement }) => {
    const main = await mainOf(canvasElement)
    await expect(await main.findByRole('heading', { name: 'Project not found' })).toBeVisible()
  },
}

export const FreshFirstUpload = {
  ...firstProject('?tab=documents'),
  name: 'Fresh: first documents',
  play: async ({ canvasElement }) => {
    const main = await seededMain(canvasElement)
    await expect(await main.findByRole('heading', { name: 'Add this project’s documents' })).toBeVisible()
    const zone = await emptyZone(canvasElement)
    // Dragging over the empty tab hides its text under the drop target.
    drag(zone, 'dragenter', [file('Thư chào phí.pdf')])
    await expect(await main.findByText('Drop files to add them to this project')).toBeVisible()
    await waitFor(() => expect(zone.querySelector('.empty')).not.toBeVisible())
    const contract = await docx('Hợp đồng khung.docx', ['Điều 2. Phí dịch vụ 1.200.000.000 đồng, thanh toán làm hai đợt.'])
    const notes = new File(['Biên bản họp khởi động\nBên bán gửi data room trước 15/01.'], 'Biên bản họp.txt')
    for (const type of ['dragover', 'drop']) drag(zone, type, [contract, notes, new File([], 'Ghi chú trống.md')])
    await expect(await main.findByText('This file is empty, so Legan would have nothing to read.')).toBeVisible()
    await expect(await screen.findByText('2 files added', {}, { timeout: 5000 })).toBeInTheDocument()
    // The text Legan reads comes from the file itself.
    await userEvent.click(within(rowOf(main, 'Hợp đồng khung.docx')).getByText('Hợp đồng khung.docx'))
    const preview = within(await main.findByRole('complementary', { name: 'Preview of Hợp đồng khung.docx' }))
    await expect(await preview.findByText(/Phí dịch vụ 1\.200\.000\.000 đồng/)).toBeVisible()
    await expect(preview.getByText('Legan reads this file when it works on your tasks.')).toBeVisible()
    await userEvent.click(within(rowOf(main, 'Biên bản họp.txt')).getByText('Biên bản họp.txt'))
    await expect(await main.findByText('Bên bán gửi data room trước 15/01.')).toBeVisible()
    await expect(main.getByRole('tab', { name: /Documents/ })).toHaveTextContent('2')
  },
}

export const FreshNoTextPreview = {
  ...seeded('/beta/project/first-project?tab=documents&file=f-scan', () => update({ betaProjects: [{
    ...FIRST, files: [{ id: 'f-scan', name: 'Bản scan giấy phép.pdf', kind: 'pdf', size: 912000, addedAt: TODAY, addedBy: 'me', usedByLegan: true }],
  }] }), { fresh: true }),
  name: 'Fresh: file without text',
  play: async ({ canvasElement }) => {
    const main = await seededMain(canvasElement)
    const preview = within(await main.findByRole('complementary', { name: 'Preview of Bản scan giấy phép.pdf' }))
    await expect(preview.getByText('No text preview for this file.')).toBeVisible()
    await expect(preview.getByText('Legan sees this file’s name, but can’t read its contents yet.')).toBeVisible()
  },
}

export const FreshNewTask = {
  ...firstProject(),
  name: 'Fresh: first task in the project',
  play: async ({ canvasElement }) => {
    const main = await seededMain(canvasElement)
    await userEvent.click(await main.findByRole('button', { name: 'New task in this project' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New task' }))
    await expect(dialog.getByRole('button', { name: 'Project: Thẩm định Công ty XYZ' })).toBeInTheDocument()
    await userEvent.type(dialog.getByRole('textbox', { name: 'Title' }), 'Lập danh mục tài liệu cần yêu cầu bên bán')
    await userEvent.click(dialog.getByRole('switch', { name: 'Hand to Legan' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Create task' }))
    await waitFor(() => expect(location.hash).toMatch(/^#\/beta\/task\//))
    navigate('/beta/project/first-project?tab=tasks')
    // The project page replaces the task page's main landmark.
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('link', { name: /Lập danh mục tài liệu cần yêu cầu bên bán/ })).toBeVisible()
    await expect(canvas.getByRole('tab', { name: /Tasks/ })).toHaveTextContent('1')
  },
}

export const FreshDeleteOnlyProject = {
  ...firstProject(),
  name: 'Fresh: delete the only project',
  play: async ({ canvasElement }) => {
    const main = await seededMain(canvasElement)
    await userEvent.click(await main.findByRole('button', { name: 'Project options' }))
    await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /Delete project/ }))
    // The list replaces the project page's main landmark.
    const list = within(canvasElement)
    await expect(await list.findByRole('heading', { name: 'No projects yet' })).toBeVisible()
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await expect(await list.findByRole('table', { name: 'Projects' })).toBeVisible()
    await expect(rowOf(list, 'Thẩm định Công ty XYZ')).toBeDefined()
  },
}
