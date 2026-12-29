import { api } from '../remote/index.ts'
import { getState, update, type AppState } from '../store.ts'
import { knownText, rememberText, watchText, type Read } from './knownText.ts'

type Pending = { session: AppState['session']; read: Promise<Read | null>; write?: Promise<Read | null> }
const following = new Map<string, Pending>()

function record(fileId: string, read: Read): void {
  const isIt = (file: { fileId?: string | undefined; text?: string | undefined }) => file.fileId === fileId && file.text === 'waiting'
  update(s => ({
    projects: s.projects.map(project => project.files?.some(isIt) ? { ...project, files: project.files.map(file => isIt(file) ? { ...file, ...read } : file) } : project),
    issues: s.issues.map(issue => issue.files?.some(isIt) ? { ...issue, files: issue.files.map(file => isIt(file) ? { ...file, ...read } : file) } : issue),
  }))
}

async function follow(fileId: string): Promise<Read | null> {
  const { session } = getState()
  const answer = await api().files.text(fileId).catch(() => null) as { status: string; lines?: unknown[]; truncated?: boolean; damaged?: true } | null
  if (getState().session !== session || !answer || answer.status === 'waiting') return null
  const read = { text: answer.status, lineCount: answer.lines?.length ?? 0, truncated: !!answer.truncated, ...(answer.damaged && { damaged: true as const }) }
  rememberText(fileId, read)
  return read
}

export function followText(fileId: string, { readOnly = false } = {}): Promise<Read | null> {
  const cached = readOnly && knownText(fileId)
  if (cached) return Promise.resolve(cached)
  const { session } = getState()
  let pending = following.get(fileId)
  if (!pending || pending.session !== session) {
    const read = follow(fileId).finally(() => {
      if (following.get(fileId)?.read === read) following.delete(fileId)
    })
    pending = { session, read }
    following.set(fileId, pending)
  }
  if (readOnly) return pending.read
  pending.write ??= pending.read.then(read => {
    if (read && getState().session === session) record(fileId, read)
    return read
  })
  return pending.write
}

followText.watch = (ids: ReadonlySet<string>, receive: (id: string, read: Read) => void) => {
  const { session } = getState()
  const stop = watchText((id, read) => {
    if (getState().session === session && ids.has(id)) receive(id, read)
  })
  for (const id of ids) {
    const read = knownText(id)
    if (read) receive(id, read)
    else void followText(id, { readOnly: true })
  }
  return stop
}
