import { api } from '../remote/index.ts'
import { update } from '../store.ts'
import { knownText, rememberText, type Read } from './knownText.ts'

const following = new Map<string, Promise<Read | null>>()

function record(fileId: string, read: Read): void {
  const isIt = (file: { fileId?: string | undefined; text?: string | undefined }) => file.fileId === fileId && file.text === 'waiting'
  update(s => ({
    projects: s.projects.map(project => project.files?.some(isIt) ? { ...project, files: project.files.map(file => isIt(file) ? { ...file, ...read } : file) } : project),
    issues: s.issues.map(issue => issue.files?.some(isIt) ? { ...issue, files: issue.files.map(file => isIt(file) ? { ...file, ...read } : file) } : issue),
  }))
}

async function follow(fileId: string): Promise<Read | null> {
  const answer = await api().files.text(fileId).catch(() => null) as { status: string; lines?: unknown[]; truncated?: boolean; damaged?: true } | null
  if (!answer || answer.status === 'waiting') return null
  const read = { text: answer.status, lineCount: answer.lines?.length ?? 0, truncated: !!answer.truncated, ...(answer.damaged && { damaged: true as const }) }
  rememberText(fileId, read)
  return read
}

function readText(fileId: string): Promise<Read | null> {
  const joined = following.get(fileId)
  if (joined) return joined
  const read = follow(fileId).finally(() => following.delete(fileId))
  following.set(fileId, read)
  return read
}

export async function followText(fileId: string, { readOnly = false } = {}): Promise<Read | null> {
  const read = (readOnly && knownText(fileId)) || await readText(fileId)
  if (read && !readOnly) record(fileId, read)
  return read
}
