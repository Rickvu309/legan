import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildPrompt } from './prompt.ts'

const RULES = [
  'You are Legan, working in this folder on the person’s computer. Save every file you produce in this folder; Legan sends what you change back to the person.',
  'Write your final answer for the person in the language of their request. Do not mention this folder’s path.',
  'If you need information you cannot find in these files or on the web, do not guess. End your turn with one line that starts with LEGAN_QUESTION: followed by your question, and stop. The person’s answer comes back in this conversation.',
].join('\n')

const none = { issue: null, document: null, project: null, sources: { documents: [], issues: [] }, files: [], resuming: false }

test('a first run carries the rules, the work item, the project, the sources and the files', () => {
  const prompt = buildPrompt({
    issue: { id: 'MKT-1', title: 'Viết thư chào mừng', description: 'Gửi cho 248 người.\nNgắn gọn.' },
    document: { id: 'q1-brief', title: 'Q1 launch brief', kind: 'document' },
    project: { name: 'Q1 launch', client: 'Kestrel Co', description: 'Ra mắt quý 1.', notes: [{ name: 'brand.pdf', lines: ['Giọng thân thiện.'] }] },
    sources: { documents: [{ title: 'Ghi chú', lines: ['# Tiêu đề', '- ý một'] }], issues: [{ id: 'MKT-2', title: 'Danh sách', description: 'Hai dòng\nđây' }] },
    files: ['inputs/hợp đồng.docx', 'report.md'],
    message: '  Viết bản nháp đầu tiên.  ',
    resuming: false,
  })
  assert.equal(
    prompt,
    `${RULES}
The files for this request are in this folder: inputs/hợp đồng.docx, report.md.

---

MKT-1: Viết thư chào mừng

Gửi cho 248 người.
Ngắn gọn.

Document: Q1 launch brief (a document in Legan, id q1-brief)

Project: Q1 launch (client: Kestrel Co)
Ra mắt quý 1.
Project documents you may use. Their text is below; the files are not in this folder.
- brand.pdf
  Giọng thân thiện.

Documents to use. Their text is below; they are not in this folder.
- Ghi chú
  # Tiêu đề
  - ý một
Work items to use:
- MKT-2: Danh sách
  Hai dòng
  đây

Viết bản nháp đầu tiên.`,
  )
})

test('a request with nothing but a message says no files came with it', () => {
  assert.equal(buildPrompt({ ...none, message: 'Tóm tắt' }), `${RULES}\nThe person gave you no files for this request.\n\n---\n\nTóm tắt`)
})

test('a resumed run sends only the message and any new files, since the agent already has the rest', () => {
  assert.equal(buildPrompt({ ...none, issue: { id: 'MKT-1', title: 'x' }, message: '2025', resuming: true }), `${RULES}\n\n---\n\n2025`)
  assert.equal(
    buildPrompt({ ...none, files: ['inputs/a.csv'], message: 'Dùng file này', resuming: true }),
    `${RULES}\nThe files for this request are in this folder: inputs/a.csv.\n\n---\n\nDùng file này`,
  )
})

test('a resumed run keeps the rules a later module adds, since the document it hands over may have changed since the last turn', () => {
  assert.equal(buildPrompt({ ...none, files: ['report.md'], message: 'Thêm một dòng', resuming: true, instructions: 'The document is report.md.' }), `${RULES}\nThe document is report.md.\nThe files for this request are in this folder: report.md.\n\n---\n\nThêm một dòng`)
})

test('a deck is named as a slide deck', () => {
  assert.match(buildPrompt({ ...none, document: { id: 'd1', title: 'Pitch', kind: 'deck' }, message: '' }), /Document: Pitch \(a slide deck in Legan, id d1\)$/)
})
