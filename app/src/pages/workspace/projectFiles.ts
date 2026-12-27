import type { Project, ProjectFile } from '../../../../shared/index.ts'
import { toast } from '../../design-system/index.ts'
import { TODAY } from '../../data/seed.ts'
import { getState, update, uid } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { api, newRequestId } from '../../lib/remote/index.ts'
import { extractText } from './extract.ts'
import { KINDS, MAX_FILE, kindOf } from '../../lib/files/files.ts'
import { followText } from '../../lib/files/followText.ts'

type ProjectUpload = AppState['projectUploads'][number]

type UploadItem = ProjectUpload & { source: File }

type FileSort = { key?: string | undefined; dir?: string | undefined }

type UploadedRef = { id: string; name?: string; size?: number; text?: { status?: string; lineCount?: number | null; truncated?: boolean; damaged?: true } }

type Refusal = { name?: string; code?: string; message?: string; network?: boolean } | null | undefined

const MB = 1024 * 1024

export const UNSUPPORTED = 'This file type isn’t supported'
export const TOO_LARGE = `Larger than ${MAX_FILE.size}`
export const EMPTY_FILE = 'This file is empty'

const pad = (n: number): string => String(n).padStart(2, '0')
const today = (): string => {
  if (available('demoCalendar')) return TODAY
  const now = new Date()
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  const now = today()
  if (iso === now) return 'Today'
  const [ty, tm] = now.split('-').map(Number)
  return `${MONTHS[m! - 1]} ${d}` + ((ty! - y!) * 12 + tm! - m! < 11 ? '' : `, ${y}`)
}

const collator = new Intl.Collator('vi')
export const FILE_SORTS = [
  { id: 'addedAt', label: 'Date added', value: (f: ProjectFile): string | number => f.addedAt, firstDir: 'desc' },
  { id: 'name', label: 'Name', value: (f: ProjectFile): string | number => f.name, firstDir: 'asc' },
  { id: 'size', label: 'Size', value: (f: ProjectFile): string | number => f.size, firstDir: 'desc' },
  { id: 'kind', label: 'Type', value: (f: ProjectFile): string | number => KINDS[f.kind as keyof typeof KINDS]?.label || '', firstDir: 'asc' },
]
export function sortFiles(files: readonly ProjectFile[], sort: FileSort): ProjectFile[] {
  const by = FILE_SORTS.find(s => s.id === sort.key) || FILE_SORTS[0]!
  const dir = sort.dir === 'desc' ? -1 : 1
  return [...files].sort((a, b) => {
    const x = by.value(a), y = by.value(b)
    const order = typeof x === 'number' ? x - Number(y) : collator.compare(x, String(y))
    return (order || collator.compare(a.name, b.name)) * dir
  })
}

const setProjects = (fn: (list: Project[]) => Project[]): void => update(s => ({ projects: fn(s.projects) }))
const patchProject = (id: string, changes: Partial<Project> | ((p: Project) => Partial<Project>)): void =>
  setProjects(list => list.map(p => p.id === id ? { ...p, ...(typeof changes === 'function' ? changes(p) : changes) } : p))
const filesOf = (project: Project): ProjectFile[] => project.files ?? []

export function setUsedByLegan(projectId: string, ids: readonly string[], usedByLegan: boolean): void {
  patchProject(projectId, p => ({ files: filesOf(p).map(f => ids.includes(f.id) ? { ...f, usedByLegan } : f) }))
}

export function deleteFiles(projectId: string, ids: readonly string[]): void {
  const project = getState().projects.find(p => p.id === projectId)
  if (!project) return
  const removed = filesOf(project).map((file, index) => ({ file, index })).filter(x => ids.includes(x.file.id))
  if (!removed.length) return
  patchProject(projectId, p => ({ files: filesOf(p).filter(f => !ids.includes(f.id)) }))
  const restore = () => patchProject(projectId, p => {
    const files = filesOf(p).filter(f => !ids.includes(f.id))
    for (const { file, index } of removed) files.splice(Math.min(index, files.length), 0, file)
    return { files }
  })
  toast(removed.length === 1 ? 'File deleted' : `${removed.length} files deleted`, { action: 'Undo', onAction: restore, replaceKey: 'project-file-delete' })
}

const TICK = 150
const BYTES_PER_SECOND = 2 * MB
let timer: ReturnType<typeof setInterval> | null = null
const sending = new Map<string, AbortController>()

const REFUSED: Record<string, string> = { file_too_large: TOO_LARGE, file_empty: EMPTY_FILE, file_type_unsupported: UNSUPPORTED }

export function uploadFiles(projectId: string, files: Iterable<File>): void {
  const items = [...files].map((f): UploadItem => {
    const kind = kindOf(f.name)
    const error = !kind ? UNSUPPORTED : f.size > MAX_FILE.bytes ? TOO_LARGE : !f.size ? EMPTY_FILE : null
    return { id: available('localFiles') ? uid('upload') : newRequestId('upload'), fileId: uid('f'), project: projectId, name: f.name, kind, size: f.size, progress: 0, error, source: f }
  })
  if (!items.length) return
  update(s => ({ projectUploads: [...s.projectUploads, ...items.map(({ source, ...u }) => u)] }))
  if (!available('localFiles')) {
    for (const item of items) if (!item.error) send(item)
    return
  }
  for (const item of items) if (!item.error) readInto(item)
  resumeUploads()
}

const changeUpload = (id: string, values: Partial<ProjectUpload>): void => update(s => ({ projectUploads: s.projectUploads.map(u => u.id === id ? { ...u, ...values } : u) }))

function send({ id, project, name, kind, source }: UploadItem): void {
  const controller = new AbortController()
  sending.set(id, controller)
  api().files.upload(source, { idempotencyKey: id, signal: controller.signal, onProgress: ({ loaded, total }) => changeUpload(id, { progress: total ? loaded / total : 0 }) }).then(
    uploaded => {
      const ref = uploaded as UploadedRef
      if (!getState().projectUploads.some(u => u.id === id)) return
      const file: ProjectFile = { id: ref.id, fileId: ref.id, name: ref.name || name, kind, size: ref.size ?? source.size, addedAt: today(), addedBy: getState().session.me, usedByLegan: true, text: ref.text?.status ?? 'ok', lineCount: ref.text?.lineCount ?? null, truncated: !!ref.text?.truncated, ...(ref.text?.damaged && { damaged: true }) }
      update(s => ({
        projectUploads: s.projectUploads.filter(u => u.id !== id),
        projects: s.projects.map(p => p.id !== project ? p : { ...p, files: [file, ...filesOf(p).filter(f => f.id !== file.id)] }),
      }))
      if (file.text === 'waiting') void followText(ref.id)
      toast(`Added ${file.name}`, { replaceKey: 'project-file-upload' })
    },
    (failure: unknown) => {
      const error = failure as Refusal
      if (error?.name === 'AbortError') return
      changeUpload(id, { error: REFUSED[String(error?.code)] ?? (error?.network ? error.message : 'The upload failed. Try again.') })
    },
  ).finally(() => sending.delete(id))
}

async function readInto({ id, fileId, project, kind, source }: UploadItem): Promise<void> {
  const excerpt = await extractText(source, kind)
  if (!excerpt?.length) return
  update(s => s.projectUploads.some(u => u.id === id)
    ? { projectUploads: s.projectUploads.map(u => u.id === id ? { ...u, excerpt } : u) }
    : { projects: s.projects.map(p => p.id !== project ? p : { ...p, files: filesOf(p).map(f => f.id === fileId ? { ...f, excerpt } : f) }) })
}

export function resumeUploads(): void {
  if (!available('localFiles')) return
  if (!timer && getState().projectUploads?.some(u => !u.error)) timer = setInterval(step, TICK)
}

export function dismissUpload(id: string): void {
  sending.get(id)?.abort()
  update(s => ({ projectUploads: s.projectUploads.filter(u => u.id !== id) }))
}

function step(): void {
  const uploads = getState().projectUploads || []
  const active = uploads.filter(u => !u.error)
  if (!active.length) {
    clearInterval(timer ?? undefined)
    timer = null
    return
  }
  const done: ProjectUpload[] = []
  const next = uploads.map(u => {
    if (u.error) return u
    const progress = Math.min(1, u.progress + TICK / Math.max(1200, u.size / BYTES_PER_SECOND * 1000))
    if (progress >= 1) done.push(u)
    return { ...u, progress }
  })
  const doneIds = new Set(done.map(u => u.id))
  update(s => ({
    projectUploads: next.filter(u => !doneIds.has(u.id)),
    projects: done.length ? s.projects.map(p => {
      const mine = done.filter(u => u.project === p.id)
      if (!mine.length) return p
      const added = mine.map((u): ProjectFile => ({
        id: u.fileId ?? uid('f'), name: u.name, kind: u.kind, size: u.size, addedAt: today(), addedBy: 'me', usedByLegan: true,
        ...(u.excerpt ? { excerpt: u.excerpt } : {}),
      }))
      return { ...p, files: [...added, ...filesOf(p)] }
    }) : s.projects,
  }))
  if (done.length) toast(done.length === 1 ? `Added ${done[0]!.name}` : `${done.length} files added`, { replaceKey: 'project-file-upload' })
}
