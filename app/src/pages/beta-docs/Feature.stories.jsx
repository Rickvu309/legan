import { useLayoutEffect } from 'react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { insert, patch } from '../../lib/store.js'
import { page } from '../StoryPage.jsx'
import feature from './feature.json'

export default {
  title: 'Pages/Features/Beta documents',
  id: 'pages-feature-beta-docs',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', controls: { disable: true }, actions: { disable: true } },
}

// StoryPage resets the workspace while it renders. This runs after, so a story can open a document mid-state.
function Seeded({ setup, children }) {
  useLayoutEffect(() => { setup() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return children
}
const seeded = (path, setup, opts) => ({ render: () => <Seeded setup={setup}>{page(path, opts).render()}</Seeded> })
const main = async canvasElement => within(await within(canvasElement).findByRole('main'))
const slow = { timeout: 5000 }

export const Page = {
  ...page(feature.to),
  name: 'Library',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await c.findByRole('link', { name: 'Rủi ro khi gia hạn hợp đồng thuê văn phòng Sông Hồng Tower' })
    const filter = c.getByRole('textbox', { name: 'Filter documents' })
    await userEvent.type(filter, 'Công văn')
    await waitFor(() => expect(c.queryByRole('link', { name: /Sông Hồng Tower/ })).toBeNull())
    await expect(c.getByRole('link', { name: /Công văn đề nghị gia hạn/ })).toBeVisible()
    await userEvent.clear(filter)
    await userEvent.click(c.getByRole('tab', { name: /Needs review/ }))
    await expect(await c.findByRole('link', { name: 'Khuyến nghị thâm nhập chuỗi nhà thuốc bán lẻ' })).toBeVisible()
    await expect(c.queryByRole('link', { name: /Sông Hồng Tower/ })).toBeNull()
  },
}

export const Fresh = {
  ...page(feature.to, { fresh: true }),
  name: 'Fresh workspace',
  play: async ({ canvasElement }) => {
    let c = await main(canvasElement)
    await c.findByText('No documents yet')
    await userEvent.click(c.getAllByRole('button', { name: 'New document' })[0])
    await within(canvasElement).findByRole('form', { name: 'New document' })
    c = await main(canvasElement)
    await userEvent.click(c.getByRole('button', { name: /^Blank/ }))
    await expect(c.getByRole('button', { name: 'Create document' })).toBeDisabled()
    await userEvent.type(c.getByRole('textbox', { name: 'Title' }), 'Ghi chú họp khách hàng')
    await userEvent.click(c.getByRole('button', { name: 'Create document' }))
    await within(canvasElement).findByText(/Start writing, or let Legan draft it/)
    c = await main(canvasElement)
    await expect(c.getByRole('textbox', { name: 'Title' })).toHaveValue('Ghi chú họp khách hàng')
    await userEvent.click(c.getByRole('button', { name: 'Ask Legan to draft' }))
    const ask = within(await screen.findByRole('dialog', { name: 'Ask Legan' }))
    await userEvent.type(ask.getByRole('textbox', { name: 'What should Legan draft?' }), 'Tóm tắt cuộc họp và các việc cần làm')
    await userEvent.click(ask.getByRole('button', { name: 'Ask Legan' }))
    await c.findByText('Legan is drafting this document')
    await screen.findByText('Legan finished the draft', {}, slow)
    await expect(await c.findByText('Bản nháp cho yêu cầu: Tóm tắt cuộc họp và các việc cần làm.')).toBeVisible()
  },
}

export const Templates = {
  ...page(feature.to + '?tab=templates'),
  name: 'Templates and guidelines',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await userEvent.click(await c.findByRole('link', { name: /^Công văn/ }))
    await expect(await within(canvasElement).findByRole('button', { name: /^Công văn/, pressed: true })).toBeVisible()
  },
}

export const NewDocument = {
  ...page('/beta/doc/new?template=legal-memo'),
  name: 'New document',
  play: async ({ canvasElement }) => {
    let c = await main(canvasElement)
    await expect(await c.findByRole('button', { name: /^Legal memo/, pressed: true })).toBeVisible()
    await expect(c.getByRole('checkbox', { name: 'Confidential marking' })).toBeChecked()
    await userEvent.click(c.getByRole('button', { name: 'Project: No project' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Gia hạn thuê văn phòng Sông Hồng Tower' }))
    await userEvent.click(c.getByRole('button', { name: 'Task: No task' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /LB-14/ }))
    await userEvent.type(c.getByRole('textbox', { name: 'Title' }), 'Thông báo gia hạn hợp đồng thuê')
    await userEvent.type(c.getByRole('textbox', { name: /Describe the document/ }), 'thông báo gia hạn gửi bên cho thuê')
    await userEvent.click(c.getByRole('button', { name: 'Create and draft' }))
    await within(canvasElement).findByText('Legan is drafting this document')
    await screen.findByText('Legan finished the draft', {}, slow)
    c = await main(canvasElement)
    await expect(c.getAllByRole('link', { name: /LB-14/ })[0]).toHaveAttribute('href', '#/beta/task/LB-14')
    await expect(c.getByRole('textbox', { name: 'Subject' })).toHaveValue('Thông báo gia hạn hợp đồng thuê')
  },
}

export const Editor = {
  ...page('/beta/doc/lease-memo'),
  name: 'Legal memo',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    const paragraph = (await c.findAllByRole('textbox', { name: 'Paragraph' }))[0]
    await userEvent.click(paragraph)
    // user-event does not type into contenteditable="plaintext-only"; insertText fires the same input event.
    getSelection().selectAllChildren(paragraph)
    getSelection().collapseToEnd()
    document.execCommand('insertText', false, ' Thời hạn thông báo là bắt buộc.')
    await c.findByText('Saving…')
    await waitFor(() => expect(c.getByText('Saved')).toBeVisible(), slow)
    await userEvent.click(c.getByRole('tab', { name: /History/ }))
    await c.findByText('Unsaved edits')
    await userEvent.click(c.getByRole('button', { name: 'Save version' }))
    const dialog = within(await screen.findByRole('dialog'))
    await userEvent.type(dialog.getByRole('textbox', { name: 'What changed' }), 'Nhấn mạnh thời hạn thông báo')
    await userEvent.click(dialog.getByRole('button', { name: 'Save version' }))
    await screen.findByText('Saved version 4')
    await expect(c.getByRole('option', { name: /Version 4/ })).toHaveTextContent('Nhấn mạnh thời hạn thông báo')
  },
}

export const CongVan = {
  ...page('/beta/doc/cong-van-gia-han'),
  name: 'Công văn',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await expect(await c.findByRole('textbox', { name: 'Number' })).toHaveValue('126/2026/CV-HT')
    await c.findByText('Hà Nội, ngày 16 tháng 12 năm 2026')
    await userEvent.click(c.getByRole('radio', { name: 'Page' }))
    const sheet = within(await c.findByRole('document', { name: 'Page preview' }))
    await expect(sheet.getByText('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM')).toBeVisible()
    await expect(sheet.getByText('Số: 126/2026/CV-HT')).toBeVisible()
  },
}

export const PagePreview = {
  ...page('/beta/doc/cong-van-gia-han?view=page'),
  name: 'Page preview',
}

export const LegalMemoPreview = {
  ...page('/beta/doc/lease-memo?view=page&panel=none'),
  name: 'Legal memo page preview',
}

export const AskLegan = {
  ...page('/beta/doc/lease-memo?ask=1'),
  name: 'Ask Legan',
  play: async () => {
    const ask = within(await screen.findByRole('dialog', { name: 'Ask Legan' }))
    await expect(ask.getByRole('radio', { name: 'Selection' })).toBeDisabled()
    await userEvent.click(ask.getByRole('button', { name: 'Check against guidelines' }))
    await screen.findByText('Legan is editing the whole document')
    const review = within(await screen.findByRole('region', { name: 'Legan’s changes' }, slow))
    await expect(await screen.findByText('Bảo mật, đặc quyền luật sư và khách hàng.')).toBeVisible()
    await userEvent.click(review.getByRole('button', { name: 'Reject all' }))
    await screen.findByText('Rejected Legan’s changes')
    await expect(screen.queryByText('Bảo mật, đặc quyền luật sư và khách hàng.')).toBeNull()
  },
}

export const AskLeganSelection = {
  ...page('/beta/doc/cong-van-gia-han'),
  name: 'Ask Legan about a selection',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    const target = (await c.findAllByRole('textbox', { name: 'Paragraph' }))[3]
    const text = target.firstChild
    const start = text.textContent.indexOf('Do cần thêm thời gian')
    const range = document.createRange()
    range.setStart(text, start)
    range.setEnd(text, text.textContent.indexOf(',', start))
    getSelection().removeAllRanges()
    getSelection().addRange(range)
    await waitFor(() => expect(c.getAllByRole('button', { name: 'Ask Legan' })).toHaveLength(2))
    await userEvent.click(c.getAllByRole('button', { name: 'Ask Legan' })[1])
    const ask = within(await screen.findByRole('dialog', { name: 'Ask Legan' }))
    await expect(ask.getByRole('radio', { name: 'Selection' })).toBeChecked()
    await expect(ask.getByText('Do cần thêm thời gian để hoàn tất báo cáo đánh giá tác động môi trường điều chỉnh')).toBeInTheDocument()
    await userEvent.type(ask.getByRole('textbox', { name: 'How should Legan change the selection?' }), 'Viết ngắn gọn hơn')
    await userEvent.click(ask.getByRole('button', { name: 'Ask Legan' }))
    const change = within(await c.findByRole('group', { name: 'Change 1 of 1' }, slow))
    await userEvent.click(change.getByRole('button', { name: 'Accept' }))
    await screen.findByText('Accepted 1 change as version 3')
  },
}

export const LeganReview = {
  ...page('/beta/doc/market-entry'),
  name: 'Review Legan’s changes',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await c.findByText(/Legan suggested 3 changes from LB-21/)
    await userEvent.click(within(c.getByRole('group', { name: 'Change 2 of 3' })).getByRole('button', { name: 'Reject' }))
    await c.findByText(/Legan suggested 2 changes/)
    await userEvent.click(c.getByRole('button', { name: 'Accept all' }))
    await screen.findByText('Accepted 2 changes as version 2')
    await expect(c.queryByText(/Biên lợi nhuận gộp/)).toBeNull()
    await expect(c.getByText(/Tập đoàn nên mua lại 51%/)).toBeVisible()
    await expect(c.getAllByRole('img', { name: 'Written by Legan' }).length).toBeGreaterThan(0)
  },
}

export const LeganEditing = {
  ...seeded('/beta/doc/lease-memo', () => patch('betaDocs', 'lease-memo', { review: { status: 'working', scope: 'document', prompt: 'Make it more concise', at: Date.now() } })),
  name: 'Legan is editing',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await c.findByText('Legan is editing the whole document')
    await expect(c.getByRole('button', { name: 'Ask Legan' })).toBeDisabled()
    await userEvent.click(c.getByRole('button', { name: 'Stop' }))
    await screen.findByText('Stopped Legan')
  },
}

export const LeganDrafting = {
  ...seeded('/beta/doc/new-draft', () => insert('betaDocs', {
    id: 'new-draft', project: 'lease-renewal', task: 'LB-14', title: 'Thông báo gia hạn hợp đồng thuê', template: 'cong-van', guidelines: ['nd30', 'admin-style'],
    fields: {}, blocks: [], versions: [], updatedAt: Date.now(), updatedBy: 'me', saveState: 'saved',
    drafting: { prompt: 'Soạn thông báo gia hạn hợp đồng thuê số 08/2021/HĐTVP gửi Công ty TNHH Sông Hồng, thời hạn gia hạn 3 năm', at: Date.now() },
  }, true)),
  name: 'Legan is drafting',
}

export const History = {
  ...page('/beta/doc/lease-memo?panel=history&v=1'),
  name: 'Version history',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await c.findByRole('heading', { name: 'Version 1' })
    await expect(c.getByRole('table', { name: 'Changes in Version 1 to current' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Restore version 1' }))
    await screen.findByText('Restored version 1 as version 4')
    await c.findByRole('heading', { name: 'Version 4' })
    await c.findByText('This version matches the current document.')
    await expect(c.getByRole('option', { name: /Version 4/ })).toHaveTextContent('Restored version 1')
  },
}

export const Saving = {
  ...seeded('/beta/doc/lease-memo', () => patch('betaDocs', 'lease-memo', { saveState: 'saving' })),
  name: 'Saving',
}

export const Export = {
  ...page('/beta/doc/lease-memo'),
  name: 'Export to Word',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Export' }))
    await screen.findByText('Legal memo: A4, Times New Roman 13 pt')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Download Word (.docx)' }))
    await screen.findByText('Exported Legal memo as Word', {}, slow)
  },
}

export const ExportError = {
  ...seeded('/beta/doc/cong-van-gia-han', () => patch('betaDocs', 'cong-van-gia-han', d => ({
    fields: { ...d.fields, number: '', recipient: '' }, exportError: { missing: ['number', 'recipient'], at: Date.now() },
  }))),
  name: 'Export error',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await c.findByText(/Can’t export yet. Fill in Number, To/)
    await userEvent.type(c.getByRole('textbox', { name: 'Number' }), '126/2026/CV-HT')
    await waitFor(() => expect(c.queryByText(/Can’t export yet/)).toBeNull())
    await userEvent.click(c.getByRole('button', { name: 'Export' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download Word (.docx)' }))
    await c.findByText(/Can’t export yet. Fill in To/)
    await userEvent.type(c.getByRole('textbox', { name: 'To' }), 'Sở Tài chính Thành phố Hà Nội')
    await userEvent.click(c.getByRole('button', { name: 'Export' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download Word (.docx)' }))
    await screen.findByText('Exported Công văn as Word', {}, slow)
  },
}

export const EmptyDocument = {
  ...seeded('/beta/doc/empty-memo', () => insert('betaDocs', {
    id: 'empty-memo', project: 'pharma-entry', task: null, title: 'Ghi nhớ cho buổi họp với nhà đầu tư', template: 'consulting-memo', guidelines: ['answer-first'],
    fields: { to: '', from: '', date: '' }, blocks: [{ id: 'e1', type: 'p', text: '' }], updatedAt: Date.now(), updatedBy: 'me', saveState: 'saved',
    versions: [{ n: 1, at: Date.now(), by: 'me', note: 'Created from Consulting memo', blocks: [{ id: 'e1', type: 'p', text: '' }] }],
  }, true)),
  name: 'Empty document',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Insert Consulting memo outline' }))
    await expect(await c.findByText('Bước tiếp theo')).toBeVisible()
  },
}

export const NotFound = {
  ...page('/beta/doc/missing'),
  name: 'Document not found',
}
