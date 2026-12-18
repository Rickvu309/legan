import { toast } from '../../design-system'
import { TODAY } from '../../data/seed.js'
import { getState, update, uid } from '../../lib/store.js'
import { available } from '../../lib/available.js'
import { api, newRequestId } from '../../lib/remote/index.js'
import { extractText } from './extract.js'

const KB = 1024
const MB = 1024 * KB
export const MAX_BYTES = 50 * MB

export const KINDS = {
  docx: { label: 'Word document', icon: 'file' },
  pdf: { label: 'PDF', icon: 'file' },
  xlsx: { label: 'Spreadsheet', icon: 'wsSheet' },
  pptx: { label: 'Presentation', icon: 'wsSlides' },
  md: { label: 'Markdown', icon: 'file' },
  txt: { label: 'Text', icon: 'file' },
  img: { label: 'Image', icon: 'wsImage' },
}
const EXTENSIONS = {
  docx: 'docx', doc: 'docx', pdf: 'pdf', xlsx: 'xlsx', xls: 'xlsx', csv: 'xlsx', pptx: 'pptx', ppt: 'pptx',
  md: 'md', txt: 'txt', png: 'img', jpg: 'img', jpeg: 'img', webp: 'img',
}
export const ACCEPT = Object.keys(EXTENSIONS).map(ext => '.' + ext).join(',')
export const kindOf = name => EXTENSIONS[name.split('.').pop()?.toLowerCase()] ?? null

export const UNSUPPORTED = 'This file type isn’t supported'
export const TOO_LARGE = 'Larger than 50 MB'
export const EMPTY_FILE = 'This file is empty'

export function formatSize(bytes) {
  if (bytes < KB) return bytes + ' B'
  if (bytes < MB) return Math.round(bytes / KB) + ' KB'
  return (bytes / MB).toFixed(1).replace(/\.0$/, '') + ' MB'
}

const pad = n => String(n).padStart(2, '0')
const today = () => {
  if (available('demoCalendar')) return TODAY
  const now = new Date()
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function formatDate(iso) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  const now = today()
  if (iso === now) return 'Today'
  const [ty, tm] = now.split('-').map(Number)
  return `${MONTHS[m - 1]} ${d}` + ((ty - y) * 12 + tm - m < 11 ? '' : `, ${y}`)
}

const collator = new Intl.Collator('vi')
export const FILE_SORTS = [
  { id: 'addedAt', label: 'Date added', value: f => f.addedAt, firstDir: 'desc' },
  { id: 'name', label: 'Name', value: f => f.name, firstDir: 'asc' },
  { id: 'size', label: 'Size', value: f => f.size, firstDir: 'desc' },
  { id: 'kind', label: 'Type', value: f => KINDS[f.kind]?.label || '', firstDir: 'asc' },
]
export function sortFiles(files, sort) {
  const by = FILE_SORTS.find(s => s.id === sort.key) || FILE_SORTS[0]
  const dir = sort.dir === 'desc' ? -1 : 1
  return [...files].sort((a, b) => {
    const x = by.value(a), y = by.value(b)
    const order = typeof x === 'number' ? x - y : collator.compare(x, y)
    return (order || collator.compare(a.name, b.name)) * dir
  })
}

const setProjects = fn => update(s => ({ projects: fn(s.projects) }))
const patchProject = (id, changes) =>
  setProjects(list => list.map(p => p.id === id ? { ...p, ...(typeof changes === 'function' ? changes(p) : changes) } : p))
const filesOf = project => project.files ?? []

export function setUsedByLegan(projectId, ids, usedByLegan) {
  patchProject(projectId, p => ({ files: filesOf(p).map(f => ids.includes(f.id) ? { ...f, usedByLegan } : f) }))
}

export function deleteFiles(projectId, ids) {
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
let timer = null
const sending = new Map()

const REFUSED = { file_too_large: TOO_LARGE, file_empty: EMPTY_FILE, file_type_unsupported: UNSUPPORTED }

export function uploadFiles(projectId, files) {
  const items = [...files].map(f => {
    const kind = kindOf(f.name)
    const error = !kind ? UNSUPPORTED : f.size > MAX_BYTES ? TOO_LARGE : !f.size ? EMPTY_FILE : null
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

const changeUpload = (id, values) => update(s => ({ projectUploads: s.projectUploads.map(u => u.id === id ? { ...u, ...values } : u) }))

function send({ id, project, name, kind, source }) {
  const controller = new AbortController()
  sending.set(id, controller)
  api().files.upload(source, { idempotencyKey: id, signal: controller.signal, onProgress: ({ loaded, total }) => changeUpload(id, { progress: total ? loaded / total : 0 }) }).then(
    ref => {
      if (!getState().projectUploads.some(u => u.id === id)) return
      const file = { id: ref.id, fileId: ref.id, name: ref.name || name, kind, size: ref.size ?? source.size, addedAt: today(), addedBy: getState().session.me, usedByLegan: true, text: ref.text?.status ?? 'ok' }
      update(s => ({
        projectUploads: s.projectUploads.filter(u => u.id !== id),
        projects: s.projects.map(p => p.id !== project ? p : { ...p, files: [file, ...filesOf(p).filter(f => f.id !== file.id)] }),
      }))
      toast(`Added ${file.name}`, { replaceKey: 'project-file-upload' })
    },
    error => {
      if (error?.name === 'AbortError') return
      changeUpload(id, { error: REFUSED[error?.code] ?? (error?.network ? error.message : 'The upload failed. Try again.') })
    },
  ).finally(() => sending.delete(id))
}

async function readInto({ id, fileId, project, kind, source }) {
  const excerpt = await extractText(source, kind)
  if (!excerpt?.length) return
  update(s => s.projectUploads.some(u => u.id === id)
    ? { projectUploads: s.projectUploads.map(u => u.id === id ? { ...u, excerpt } : u) }
    : { projects: s.projects.map(p => p.id !== project ? p : { ...p, files: filesOf(p).map(f => f.id === fileId ? { ...f, excerpt } : f) }) })
}

export function resumeUploads() {
  if (!available('localFiles')) return
  if (!timer && getState().projectUploads?.some(u => !u.error)) timer = setInterval(step, TICK)
}

export function dismissUpload(id) {
  sending.get(id)?.abort()
  update(s => ({ projectUploads: s.projectUploads.filter(u => u.id !== id) }))
}

function step() {
  const uploads = getState().projectUploads || []
  const active = uploads.filter(u => !u.error)
  if (!active.length) {
    clearInterval(timer)
    timer = null
    return
  }
  const done = []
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
      const added = mine.map(u => ({
        id: u.fileId ?? uid('f'), name: u.name, kind: u.kind, size: u.size, addedAt: today(), addedBy: 'me', usedByLegan: true,
        ...(u.excerpt ? { excerpt: u.excerpt } : {}),
      }))
      return { ...p, files: [...added, ...filesOf(p)] }
    }) : s.projects,
  }))
  if (done.length) toast(done.length === 1 ? `Added ${done[0].name}` : `${done.length} files added`, { replaceKey: 'project-file-upload' })
}
