import { parseId, type FileId, type RunId } from '../../platform/index.ts'
import { nfc } from '../../platform/whole.ts'
import type { TextStatus } from '../files/index.ts'
import type { WorkspaceRecord } from '../workspace/index.ts'
import type { PromptDocument, PromptIssue, PromptProject, PromptSources } from './prompt.ts'
import type { Unseen } from './pictures.ts'

type Data = Record<string, unknown>

export type RunFile = { fileId: FileId; path: string; text?: TextStatus; document?: string; project?: true; textLater?: true; textFrom?: RunId; broughtBy?: RunId; aside?: true; sha256?: string; size?: number; withheld?: Unseen }

export type Context = {
  issue: PromptIssue | null
  document: PromptDocument | null
  project: PromptProject | null
  sources: PromptSources
  projectFiles: Array<RunFile & { name: string }>
  outsideNotes: ReadonlySet<string>
  projectId: string | null
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)

const NAME_MAX = 120
const EXT_MAX = 16

export function safeName(name: string): string {
  const base = nfc(name).split(/[\\/]/).at(-1) ?? ''
  const clean = base.replace(/[\p{Cc}<>:"|?*]/gu, '').replace(/^[.\s]+/, '').trim()
  const chars = [...clean]
  if (chars.length <= NAME_MAX) return clean || 'file'
  const dot = clean.lastIndexOf('.')
  const ext = dot > 0 && clean.length - dot <= EXT_MAX ? clean.slice(dot) : ''
  const stem = Array.from(clean.slice(0, clean.length - ext.length)).slice(0, NAME_MAX - [...ext].length).join('').trimEnd()
  return stem + ext
}

export const INPUT_FOLDER = 'inputs/'

export function inputPath(name: string, taken: Set<string>): string {
  const clean = safeName(name)
  const dot = clean.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, '']
  for (let n = 1; ; n++) {
    const path = `${INPUT_FOLDER}${n === 1 ? clean : `${stem} (${n})${ext}`}`
    if (!taken.has(path)) {
      taken.add(path)
      return path
    }
  }
}

function listNumbers(blocks: Data[]): Array<number | null> {
  let n = 0
  return blocks.map(b => {
    if (b['type'] === 'ol') return (n = n ? n + 1 : typeof b['start'] === 'number' ? b['start'] : 1)
    n = 0
    return null
  })
}

export function blockLines(body: unknown): string[] {
  if (!Array.isArray(body)) return []
  const blocks = body.filter(isData)
  const numbers = listNumbers(blocks)
  return blocks.flatMap((b, i) => {
    const text = str(b['text'])
    if (b['type'] === 'table') return Array.isArray(b['rows']) ? b['rows'].map(r => (Array.isArray(r) ? r.map(String).join(' | ') : '')) : []
    if (b['type'] === 'h') return ['# ' + text]
    if (b['type'] === 'li') return ['- ' + text]
    if (b['type'] === 'ol') return [`${numbers[i]}. ${text}`]
    if (b['type'] === 'quote') return ['> ' + text]
    if (b['type'] === 'code') return text.split('\n')
    if (b['type'] === 'picture') return [str(b['alt']).trim() ? `[Picture: ${str(b['alt']).replace(/\s+/g, ' ').trim()}]` : '[Picture]']
    return text ? [text] : []
  })
}

const toIssue = (id: string, data: Data): PromptIssue => ({ id, title: str(data['title']), description: str(data['description']) || null })

export type ContextRequest = { issueId: string | null; documentId: string | null; projectId: string | null; sourceIds: string[] }

export function documentsOf(data: Record<string, unknown>): string[] {
  const listed = Array.isArray(data['documents']) ? data['documents'].filter((id): id is string => typeof id === 'string' && id.length > 0) : []
  const latest = str(data['document'])
  return [...new Set(latest ? [...listed, latest] : listed)]
}

export function readContext(records: readonly WorkspaceRecord[], request: ContextRequest): Context {
  const find = (collection: string, id: string | null) => {
    if (!id) return null
    const record = records.find(r => r.collection === collection && r.id === id && !r.deleted)
    return record?.data ?? null
  }
  const issueData = find('issues', request.issueId)
  const docData = find('documents', request.documentId)
  const projectId = (issueData && str(issueData['project'])) || request.projectId
  const projectData = find('projects', projectId)
  const projectFiles: Context['projectFiles'] = []
  const outsideNotes = new Set<string>()
  const notes: PromptProject['notes'] = []
  const taken = new Set<string>()
  if (projectData && Array.isArray(projectData['files'])) {
    for (const file of projectData['files'].filter(isData)) {
      if (file['usedByLegan'] === false) continue
      const fileId = parseId('file', file['fileId']) ?? parseId('file', file['id'])
      const name = str(file['name']) || 'file'
      if (fileId) projectFiles.push({ fileId, path: inputPath(name, taken), name })
      else if (Array.isArray(file['excerpt'])) {
        notes.push({ name, lines: file['excerpt'].map(String) })
        if (file['outside'] === true) outsideNotes.add(name)
      }
    }
  }
  const sources: PromptSources = { documents: [], issues: [] }
  for (const id of request.sourceIds) {
    const doc = find('documents', id)
    if (doc) sources.documents.push({ id, title: str(doc['title']) || id, lines: blockLines(doc['body']) })
    const issue = find('issues', id)
    if (issue) sources.issues.push(toIssue(id, issue))
  }
  return {
    issue: issueData && request.issueId ? toIssue(request.issueId, issueData) : null,
    document: docData && request.documentId ? { id: request.documentId, title: str(docData['title']), kind: docData['kind'] === 'deck' ? 'deck' : 'document' } : null,
    project: projectData && projectId ? { id: projectId, name: str(projectData['name']) || str(projectId), client: str(projectData['client']) || null, description: str(projectData['description']) || null, notes } : null,
    sources,
    projectFiles,
    outsideNotes,
    projectId: projectId || null,
  }
}
