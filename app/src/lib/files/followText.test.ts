import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { Issue, IssueFile, Project } from '../../../../shared/index.ts'
import { api } from '../remote/index.ts'
import { getState, update } from '../store.ts'
import { followText } from './followText.ts'

const files = api().files
const { text } = files
afterEach(() => { files.text = text })

const waiting = (fileId: string): IssueFile => ({ fileId, name: `${fileId}.pdf`, size: 4, text: 'waiting', lineCount: null, truncated: false })

function records() {
  const [otherIssue, otherProject] = [{ id: 'ENG-2' } as Issue, { id: 'prj-2' } as Project]
  update({
    issues: [{ id: 'ENG-1', files: [waiting('file_1'), waiting('file_2')] }, otherIssue] as Issue[],
    projects: [{ id: 'prj-1', files: [{ ...waiting('file_1'), id: 'file_1', kind: 'pdf', addedAt: '2026-12-26', addedBy: 'me', usedByLegan: true }] }, otherProject] as Project[],
  })
  return { otherIssue, otherProject }
}

test('the text of an uploaded file is written into the records that hold the file, and into no other', async () => {
  const { otherIssue, otherProject } = records()
  let asked = 0
  files.text = async () => {
    asked++
    return { status: 'ok', lines: [{ text: 'a' }, { text: 'b' }], truncated: true }
  }
  const read = { text: 'ok', lineCount: 2, truncated: true }
  assert.deepEqual(await Promise.all([followText('file_1'), followText('file_1')]), [read, read])
  assert.equal(asked, 1)
  const { issues, projects } = getState()
  assert.deepEqual(issues[0]?.files, [{ ...waiting('file_1'), ...read }, waiting('file_2')])
  assert.deepEqual([projects[0]?.files?.[0]?.text, projects[0]?.files?.[0]?.lineCount, projects[0]?.files?.[0]?.usedByLegan], ['ok', 2, true])
  assert.deepEqual([issues[1] === otherIssue, projects[1] === otherProject], [true, true])
})

test('a file that is put off, or that cannot be asked for, stays waiting in its record', async () => {
  const { issues } = (records(), getState())
  files.text = async () => ({ status: 'waiting', lines: [], truncated: false })
  assert.equal(await followText('file_1'), null)
  files.text = async () => { throw new Error('offline') }
  assert.equal(await followText('file_1'), null)
  assert.equal(getState().issues, issues)
})
