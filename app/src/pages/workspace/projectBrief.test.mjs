// A Word file uploaded to a project reaches Legan: extract.js reads its text, and the project's brief carries it
// while the file is used by Legan. Run from app/: node --test src/pages/workspace/projectBrief.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Document, Packer, Paragraph, TextRun } from 'docx'
import { extractText } from './extract.js'
import { projectBrief } from '../assist/agentSession.js'

async function wordFile(lines) {
  const doc = new Document({ sections: [{ children: lines.map(text => new Paragraph({ children: [new TextRun(text)] })) }] })
  return new File([await Packer.toBuffer(doc)], 'hop-dong-thue.docx')
}

test('a .docx excerpt feeds the project brief only while it is used by Legan', async () => {
  const file = await wordFile(['Hợp đồng thuê văn phòng số 08/2021/HĐTVP', 'Điều 4.2: thông báo gia hạn trước 90 ngày.'])
  const excerpt = await extractText(file, 'docx')
  assert.deepEqual(excerpt, ['Hợp đồng thuê văn phòng số 08/2021/HĐTVP', 'Điều 4.2: thông báo gia hạn trước 90 ngày.'])
  const project = { name: 'Gia hạn hợp đồng thuê', files: [{ id: 'f1', name: file.name, kind: 'docx', usedByLegan: true, excerpt }] }
  const brief = projectBrief(project)
  assert.match(brief, /- hop-dong-thue\.docx/)
  assert.match(brief, /Điều 4\.2: thông báo gia hạn trước 90 ngày\./)
  assert.doesNotMatch(projectBrief({ ...project, files: [{ ...project.files[0], usedByLegan: false }] }), /Điều 4\.2/)
})
