import { expect, screen, userEvent, within } from 'storybook/test'
import { navigate } from '../../lib/router.js'
import { actions } from '../../shell/actions.js'
import { page, pageParameters } from '../StoryPage.jsx'

// Stories run on the preview engine: a recorded Claude Code run replayed at about half a second per event.
export default {
  title: 'Pages/Features/Tasks',
  id: 'pages-feature-tasks',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const RUN = { timeout: 8000 }
const main = async canvasElement => within(await within(canvasElement).findByRole('main'))

export const Page = {
  ...page('/beta/tasks'),
  play: async ({ canvasElement }) => {
    let m = await main(canvasElement)
    await expect(await m.findByText('Preview, no local worker')).toBeVisible()
    const done = m.getByRole('tab', { name: /^Done/ })
    await userEvent.click(done)
    await expect(done).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(m.getByRole('link', { name: 'Soạn thư tư vấn về hạn nộp thuế GTGT quý 4' }))
    m = await main(canvasElement)
    await expect(await m.findByRole('button', { name: /thu-tu-van\.md/, pressed: true })).toBeVisible()
    await expect(await m.findByText(/Kính gửi Ban Giám đốc/)).toBeVisible()
    // Markdown files read as a document: headings and lists, no ## or ** left over.
    const preview = within(m.getByRole('region', { name: 'Preview of thu-tu-van.md' }))
    await expect(preview.getByRole('heading', { name: 'Rủi ro nếu nộp chậm' })).toBeVisible()
    await expect(preview.getAllByRole('listitem').length).toBeGreaterThan(3)
    await expect(preview.queryByText(/##|\*\*/)).toBeNull()

    // A failed run shows its error. Run again starts a new run, Stop ends it, and it can run again.
    await userEvent.click(m.getByRole('link', { name: 'Tasks' }))
    m = await main(canvasElement)
    await userEvent.click(await m.findByRole('link', { name: 'Tóm tắt hợp đồng dịch vụ của ABC với Công ty An Phát' }))
    m = await main(canvasElement)
    await expect(await m.findByText('API Error: 529 Overloaded. The model is busy right now.')).toBeVisible()
    await userEvent.click(m.getByRole('button', { name: 'Run again' }))
    await expect(await m.findByText(/^Working for/, {}, RUN)).toBeVisible()
    await userEvent.click(m.getByRole('button', { name: 'Stop' }))
    await expect(await m.findByText(/^Stopped after/)).toBeVisible()
    await userEvent.click(m.getByRole('button', { name: 'Run again' }))
    await expect(await m.findByText(/^Working for/, {}, RUN)).toBeVisible()
  },
}

export const Fresh = {
  ...page('/beta/tasks', { fresh: true }),
  name: 'Fresh workspace',
  play: async ({ canvasElement }) => {
    let m = await main(canvasElement)
    // The empty list says what Tasks are for, with no row of zero counts.
    await expect(await m.findByText(/^Write what you need and hand it to Legan/)).toBeVisible()
    await expect(m.getByRole('tab', { name: 'Active' })).toBeVisible()
    await expect(m.getByRole('tab', { name: 'Done' })).toBeVisible()

    // Try an example fills in a first task that saves a file.
    await userEvent.click(m.getByRole('button', { name: 'Try an example' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New task' }))
    await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveValue('Ghi nhớ hạn nộp tờ khai thuế GTGT quý 4/2026')
    await expect(dialog.getByText('No projects yet. A task works on its own too.')).toBeInTheDocument()
    await expect(dialog.getByRole('switch', { name: 'Hand to Legan' })).toBeChecked()
    await userEvent.click(dialog.getByRole('button', { name: 'Create and hand to Legan' }))

    // The preview run reaches Done and its file appears in Outputs.
    m = await main(canvasElement)
    await expect(await m.findByRole('heading', { name: 'Ghi nhớ hạn nộp tờ khai thuế GTGT quý 4/2026' })).toBeVisible()
    await expect(await m.findByText(/^Worked for/, {}, RUN)).toBeVisible()
    await expect(await m.findByRole('button', { name: /ghi-nho-thue\.md/ })).toBeVisible()
    await expect(m.getByRole('region', { name: 'Preview of ghi-nho-thue.md' })).toHaveTextContent('Rủi ro chính')

    // Back on the list, Active is empty but points to the finished task.
    await userEvent.click(m.getByRole('link', { name: 'Tasks' }))
    m = await main(canvasElement)
    await expect(await m.findByText('No active tasks')).toBeVisible()
    await userEvent.click(m.getByRole('button', { name: 'Show Done' }))
    await expect(m.getByRole('tab', { name: 'Done 1' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(await m.findByRole('link', { name: 'Ghi nhớ hạn nộp tờ khai thuế GTGT quý 4/2026' }))

    // A follow-up starts a second run that resumes the session and edits the same file.
    m = await main(canvasElement)
    await userEvent.type(await m.findByRole('textbox', { name: 'Ask Legan for a change…' }), 'Thêm một mục khuyến nghị{Enter}')
    await expect(await m.findByText('Thêm một mục khuyến nghị')).toBeVisible()
    await expect(await m.findByText('Read ghi-nho-thue.md', {}, RUN)).toBeVisible()
    await expect(m.getByRole('textbox', { name: 'Ask Legan for a change…' })).toBeDisabled()
  },
}

// A person keeps a task, then marks it Done from the Status property.
export const FreshTaskMine = {
  ...page('/beta/tasks', { fresh: true }),
  name: 'Fresh task handled by me',
  play: async ({ canvasElement }) => {
    let m = await main(canvasElement)
    await m.findByText(/^Write what you need/)
    await userEvent.keyboard('c')
    const dialog = within(await screen.findByRole('dialog', { name: 'New task' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Title' }), 'Gọi khách hàng xác nhận lịch họp')
    await userEvent.click(dialog.getByRole('switch', { name: 'Hand to Legan' }))
    await expect(dialog.getByText('You keep the task. Hand it to Legan from the task page any time.')).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('button', { name: 'Create task' }))
    m = await main(canvasElement)
    await expect(await m.findByText('You’re handling this task')).toBeVisible()
    await userEvent.click(m.getByRole('button', { name: 'Status: Todo' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Done' }))
    await expect(await m.findByText('You finished this task')).toBeVisible()
    await userEvent.click(m.getByRole('link', { name: 'Tasks' }))
    m = await main(canvasElement)
    await expect(await m.findByText('No active tasks')).toBeVisible()
    await userEvent.click(m.getByRole('tab', { name: 'Done 1' }))
    await expect(await m.findByRole('link', { name: 'Gọi khách hàng xác nhận lịch họp' })).toBeVisible()
  },
}

// A 2,000-character request folds to a few lines until the person opens it.
export const TaskLongRequest = {
  ...page('/beta/tasks', { fresh: true }),
  name: 'Task with a long request',
  play: async ({ canvasElement }) => {
    let m = await main(canvasElement)
    await m.findByText(/^Write what you need/)
    actions.createTask({ title: 'Rà soát hợp đồng thuê văn phòng Sông Hồng Tower', request: 'Đọc kỹ hợp đồng và liệt kê các điều khoản bất lợi cho bên thuê. '.repeat(32).slice(0, 2000), owner: 'me' })
    navigate('/beta/task/T-1')
    await within(canvasElement).findByRole('heading', { name: 'Rà soát hợp đồng thuê văn phòng Sông Hồng Tower' })
    m = await main(canvasElement)
    const more = await m.findByRole('button', { name: 'Show more' })
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(more)
    await expect(m.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true')
  },
}

export const TaskDone = { ...page('/beta/task/T-3'), name: 'Task done' }
export const TaskFailed = { ...page('/beta/task/T-5'), name: 'Task failed' }
export const TaskMine = { ...page('/beta/task/T-7'), name: 'Task handled by me' }
export const TaskStopped = { ...page('/beta/task/T-10'), name: 'Task stopped' }

// The beta Projects pages open New task through actions.newTask with their project filled in.
export const NewTaskInProject = {
  ...page('/beta/tasks'),
  name: 'New task in a project',
  play: async ({ canvasElement }) => {
    let m = await main(canvasElement)
    await m.findByText('Preview, no local worker')
    actions.newTask({ project: 'abc-acquisition' })
    const dialog = within(await screen.findByRole('dialog', { name: 'New task' }))
    await expect(dialog.getByRole('button', { name: 'Project: Thẩm định mua lại Công ty ABC' })).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('switch', { name: 'Hand to Legan' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Title' }), 'Rà soát danh sách tài sản của ABC')
    await userEvent.click(dialog.getByRole('button', { name: 'Run with: Claude Code' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /^Codex/ }))
    await userEvent.click(dialog.getByRole('button', { name: 'Create task' }))
    m = await main(canvasElement)
    await expect(await m.findByRole('heading', { name: 'Rà soát danh sách tài sản của ABC' })).toBeVisible()
    await expect(m.getByText('You’re handling this task')).toBeVisible()
    await expect(m.getByRole('button', { name: 'Project: Thẩm định mua lại Công ty ABC' })).toBeVisible()

    // Handing it over runs it with the agent picked in the dialog.
    await expect(m.getByRole('button', { name: 'Runs with: Codex' })).toBeVisible()
    await userEvent.click(m.getByRole('button', { name: 'Hand to Legan' }))
    await expect(await m.findByText('Created draft.md', {}, RUN)).toBeVisible()
    await expect(await m.findByText(/^Last run took .+ and used [\d,]+ tokens$/, {}, RUN)).toBeVisible()
  },
}

// Codex can't write when its Linux sandbox can't start. The run says so and offers Claude Code instead.
export const TaskCodexBlocked = {
  ...page('/beta/task/T-9'),
  name: 'Task blocked by the Codex sandbox',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    await expect(await m.findByText('Codex couldn’t write files because its sandbox isn’t available on this computer.')).toBeVisible()
    await userEvent.click(m.getByRole('button', { name: 'Run with Claude Code instead' }))
    await expect(await m.findByText(/^Working for/, {}, RUN)).toBeVisible()
    await expect(m.getByRole('button', { name: 'Runs with: Claude Code' })).toBeDisabled()
  },
}

// A task shows the documents and decks written for it and the channel messages that reached it.
export const TaskWithWork = {
  ...page('/beta/task/T-16'),
  name: 'Task with its documents',
  play: async ({ canvasElement }) => {
    let m = await main(canvasElement)
    await expect(await m.findByRole('heading', { name: 'Documents and decks' })).toBeVisible()
    await expect(m.getByRole('link', { name: 'New document' })).toHaveAttribute('href', '#/beta/doc/new?project=lease-renewal&task=T-16')
    await expect(m.getByRole('link', { name: 'New deck' })).toHaveAttribute('href', '#/beta/deck/new?project=lease-renewal&task=T-16')
    await userEvent.click(m.getByRole('button', { name: 'Open Rủi ro khi gia hạn hợp đồng thuê văn phòng Sông Hồng Tower' }))
    m = await main(canvasElement)
    await expect((await m.findAllByRole('link', { name: /T-16/ }))[0]).toHaveAttribute('href', '#/beta/task/T-16')
  },
}

export const TaskFromChannels = {
  ...page('/beta/task/T-14'),
  name: 'Task from email',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    await expect(await m.findByRole('heading', { name: 'From email' })).toBeVisible()
    await expect(m.getByRole('link', { name: 'Soạn hợp đồng dịch vụ tư vấn cho Công ty An Phát' })).toHaveAttribute('href', '#/beta/channels/message/msg-102')
    await expect(m.getByRole('link', { name: 'Re: [T-14] Hợp đồng dịch vụ tư vấn An Phát' })).toBeVisible()
  },
}

// The default agent picked in Setup is the one a new task runs with.
export const NewTaskSetupAgent = {
  ...page('/beta/setup/computer'),
  name: 'New task uses the Setup agent',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /^Default agent: Claude Code/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /^Codex/ }))
    navigate('/beta/tasks')
    await c.findByText('Preview, no local worker')
    actions.newTask()
    const dialog = within(await screen.findByRole('dialog', { name: 'New task' }))
    await expect(dialog.getByRole('button', { name: 'Run with: Codex' })).toBeInTheDocument()
  },
}
