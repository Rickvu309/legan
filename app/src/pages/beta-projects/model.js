import { useMemo } from 'react'
import { toast } from '../../design-system'
import { TODAY } from '../../data/seed.js'
import { getState, update, uid, useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { extractText } from './extract.js'

const KB = 1024
const MB = 1024 * KB
export const MAX_BYTES = 50 * MB

export const KINDS = {
  docx: { label: 'Word document', icon: 'file' },
  pdf: { label: 'PDF', icon: 'file' },
  xlsx: { label: 'Spreadsheet', icon: 'bpSheet' },
  pptx: { label: 'Presentation', icon: 'bpSlides' },
  md: { label: 'Markdown', icon: 'file' },
  txt: { label: 'Text', icon: 'file' },
  img: { label: 'Image', icon: 'bpImage' },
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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function formatDate(iso) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  if (iso === TODAY) return 'Today'
  // Like Linear, the year shows only for dates more than about a year back.
  const [ty, tm] = TODAY.split('-').map(Number)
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

// The work other beta areas keep for projects: tasks, documents and decks.
export function useWork() {
  const tasks = useStore(s => s.tasks)
  const docs = useStore(s => s.betaDocs)
  const decks = useStore(s => s.decks)
  return useMemo(() => ({ tasks, docs, decks }), [tasks, docs, decks])
}

// Documents keep updatedAt as a timestamp and decks as a local ISO time. Both become a local YYYY-MM-DD.
export function dayOf(value) {
  const d = new Date(value)
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-')
}

export const newTask = project => actions.newTask({ project })

const setProjects = fn => update(s => ({ betaProjects: fn(s.betaProjects) }))
export const patchProject = (id, changes) =>
  setProjects(list => list.map(p => p.id === id ? { ...p, ...(typeof changes === 'function' ? changes(p) : changes) } : p))

export function createProject({ name, client, description }) {
  const id = uid('bp')
  setProjects(list => [{ id, name, client: client || undefined, description, createdAt: TODAY, files: [] }, ...list])
  return id
}

// The project's tasks, documents and decks stay, in no project. Undo puts the project and those links back.
const LINKED = ['tasks', 'betaDocs', 'decks']

export function deleteProject(id) {
  const state = getState()
  const index = state.betaProjects.findIndex(p => p.id === id)
  if (index < 0) return
  const project = state.betaProjects[index]
  const linked = Object.fromEntries(LINKED.map(key => [key, state[key].filter(r => r.project === id).map(r => r.id)]))
  const relink = to => update(s => Object.fromEntries(LINKED.map(key => [key, s[key].map(r => linked[key].includes(r.id) ? { ...r, project: to } : r)])))
  setProjects(all => all.filter(p => p.id !== id))
  update(s => ({ betaProjectUploads: s.betaProjectUploads.filter(u => u.project !== id) }))
  relink(null)
  toast('Project deleted', {
    action: 'Undo',
    onAction: () => {
      setProjects(all => all.some(p => p.id === id) ? all : [...all.slice(0, index), project, ...all.slice(index)])
      relink(id)
    },
  })
}

export function setContext(projectId, ids, usedByLegan) {
  patchProject(projectId, p => ({ files: p.files.map(f => ids.includes(f.id) ? { ...f, usedByLegan } : f) }))
}

export function deleteFiles(projectId, ids) {
  const project = getState().betaProjects.find(p => p.id === projectId)
  if (!project) return
  const removed = project.files.map((file, index) => ({ file, index })).filter(x => ids.includes(x.file.id))
  if (!removed.length) return
  patchProject(projectId, p => ({ files: p.files.filter(f => !ids.includes(f.id)) }))
  const restore = () => patchProject(projectId, p => {
    const files = p.files.filter(f => !ids.includes(f.id))
    for (const { file, index } of removed) files.splice(Math.min(index, files.length), 0, file)
    return { files }
  })
  toast(removed.length === 1 ? 'File deleted' : `${removed.length} files deleted`, { action: 'Undo', onAction: restore, replaceKey: 'bp-delete' })
}

// Uploads run on a timer at a steady rate, so a large file shows its progress for a while.
const TICK = 150
const BYTES_PER_SECOND = 2 * MB
let timer = null

export function uploadFiles(projectId, files) {
  const items = [...files].map(f => {
    const kind = kindOf(f.name)
    const error = !kind ? UNSUPPORTED : f.size > MAX_BYTES ? TOO_LARGE : !f.size ? EMPTY_FILE : null
    return { id: uid('upload'), fileId: uid('f'), project: projectId, name: f.name, kind, size: f.size, progress: 0, error, source: f }
  })
  if (!items.length) return
  update(s => ({ betaProjectUploads: [...s.betaProjectUploads, ...items.map(({ source, ...u }) => u)] }))
  for (const item of items) if (!item.error) readInto(item)
  resumeUploads()
}

// The file's text becomes what Legan reads (excerpt), on the upload while it runs or on the file once it is added.
async function readInto({ id, fileId, project, kind, source }) {
  const excerpt = await extractText(source, kind)
  if (!excerpt?.length) return
  update(s => s.betaProjectUploads.some(u => u.id === id)
    ? { betaProjectUploads: s.betaProjectUploads.map(u => u.id === id ? { ...u, excerpt } : u) }
    : { betaProjects: s.betaProjects.map(p => p.id !== project ? p : { ...p, files: p.files.map(f => f.id === fileId ? { ...f, excerpt } : f) }) })
}

// Continue any upload in the store, for example after a session is restored.
export function resumeUploads() {
  if (!timer && getState().betaProjectUploads?.some(u => !u.error)) timer = setInterval(step, TICK)
}

export const dismissUpload = id => update(s => ({ betaProjectUploads: s.betaProjectUploads.filter(u => u.id !== id) }))

function step() {
  const uploads = getState().betaProjectUploads || []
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
    betaProjectUploads: next.filter(u => !doneIds.has(u.id)),
    betaProjects: done.length ? s.betaProjects.map(p => {
      const mine = done.filter(u => u.project === p.id)
      if (!mine.length) return p
      const added = mine.map(u => ({
        id: u.fileId ?? uid('f'), name: u.name, kind: u.kind, size: u.size, addedAt: TODAY, addedBy: 'me', usedByLegan: true,
        ...(u.excerpt ? { excerpt: u.excerpt } : {}),
      }))
      return { ...p, files: [...added, ...p.files] }
    }) : s.betaProjects,
  }))
  if (done.length) toast(done.length === 1 ? `Added ${done[0].name}` : `${done.length} files added`, { replaceKey: 'bp-upload' })
}
