import { useEffect, useMemo, useRef, useState, type ComponentProps, type DragEvent } from 'react'
import type { Project } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { Icon, IconButton, Menu, ResourceLink, Toggle, Tooltip, openDialog } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { getState, useStore } from '../../lib/store.ts'
import { documentRole } from './documents/index.ts'
import { EMPTY_FILE, TOO_LARGE, UNSUPPORTED, deleteFiles, dismissUpload, formatDate, resumeUploads, setUsedByLegan, uploadFiles } from './projectFiles.ts'
import { ACCEPT, KINDS, MAX_FILE, formatSize } from '../../lib/files/files.ts'
import { FilePreview, FileRow } from '../../lib/files/FileView.tsx'
import './ProjectResources.css'
import { documentMark } from '../../lib/documentMark.ts'
import { ProjectSection, ShowAll } from './ProjectSection.tsx'
import { LINK_ROWS, type Source } from './projectEngagement.ts'

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

type FileKind = NonNullable<ComponentProps<typeof FilePreview>['kind']>

type ProjectUpload = AppState['projectUploads'][number]

type ProjectResourcesProps = {
  p: Project
  who: string
  set: (changes: Partial<Project>, note?: string) => void
  sources: Source[]
  reads: number | null
}

type ProjectFilePreviewProps = { projectId: string; fileId: string; close: () => void }

const TYPES = 'DOCX, PDF, XLSX, CSV, PPTX, text, Markdown or images'
const hasFiles = (e: DragEvent<HTMLElement>): boolean => [...(e.dataTransfer?.types || [])].includes('Files')

function uploadError(u: ProjectUpload): string | null {
  if (u.error === TOO_LARGE) return formatSize(u.size) ? `${formatSize(u.size)} is larger than ${MAX_FILE.size}` : TOO_LARGE
  if (u.error === EMPTY_FILE) return 'This file is empty'
  if (u.error === UNSUPPORTED) return /\.\w+$/.test(u.name) ? `Can’t use ${u.name.match(/\.\w+$/)![0].toLowerCase()} files` : 'Can’t use this kind of file'
  return u.error
}

export function ProjectResources({ p, who, set, sources, reads }: ProjectResourcesProps) {
  const documents = useStore(s => s.documents)
  const session = useStore(s => s.session)
  const allUploads = useStore(s => s.projectUploads)
  const uploads = useMemo(() => (allUploads || []).filter(u => u.project === p.id), [allUploads, p.id])
  const [open, setOpen] = useState(true)
  const [all, setAll] = useState(false)
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { resumeUploads() }, [])

  const linkable = documents.filter(d => !d.sample && documentRole(d, session) && !(p.resources || []).includes(d.id))
  const choose = () => input.current?.click()
  const addItems: MenuItem[] = [
    { id: 'upload', label: 'Upload files…', icon: 'wsUpload', trail: `Up to ${MAX_FILE.size}`, onSelect: choose },
    { id: 'link', label: 'Link a document', icon: 'docChip', submenuWidth: 280, submenuSearch: true,
      submenu: linkable.length ? linkable.map(d => ({ id: d.id, label: d.title, icon: documentMark(d),
        onSelect: () => set({ resources: [...(p.resources || []), d.id] }, `${who} linked ${d.title}`) })) : [{ id: 'none', label: 'All documents are linked', disabled: true }] },
  ]

  const drop = {
    onDragEnter: (e: DragEvent<HTMLElement>) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current++; setDragging(true) },
    onDragOver: (e: DragEvent<HTMLElement>) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy' },
    onDragLeave: (e: DragEvent<HTMLElement>) => { if (!hasFiles(e)) return; depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragging(false) },
    onDrop: (e: DragEvent<HTMLElement>) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth.current = 0
      setDragging(false)
      setOpen(true)
      uploadFiles(p.id, e.dataTransfer.files)
    },
  }

  const shown = all ? sources : sources.slice(0, LINK_ROWS)
  const empty = !sources.length && !uploads.length

  return (
    <ProjectSection className={'ws-presources' + (dragging ? ' wx-drop' : '')} {...drop} title="Sources" open={open} onToggle={() => setOpen(o => !o)}
      count={sources.length ? [sources.length, reads !== null && `Legan reads ${reads}`].filter(Boolean).join(', ') : null} addLabel="Add source" addItems={addItems}
      after={<>
        <input ref={input} type="file" multiple accept={ACCEPT} hidden aria-hidden="true" tabIndex={-1}
          onChange={e => { uploadFiles(p.id, e.target.files!); e.target.value = ''; setOpen(true) }} />
        {dragging && <div className="ws-dropzone" aria-hidden="true"><span className="ws-dropzone-title"><Icon name="wsUpload" />Drop files to add them to {p.name}</span><span className="ws-dropzone-hint">{TYPES}, up to {MAX_FILE.size}</span></div>}
      </>}>
      <div className="ws-reslist">
        {!empty && <div className="ws-resdocs">
          {shown.map(s => s.kind === 'doc' ? (
            <ResourceLink key={s.doc.id} variant="plain" className="ws-res" icon={documentMark(s.doc)} title={s.doc.title} onClick={() => navigate('/document/' + s.doc.id)}
              onRemove={() => set({ resources: p.resources!.filter(x => x !== s.doc.id) }, `${who} removed ${s.doc.title}`)} />
          ) : (
            <FileRow key={s.file.id} variant="plain" className="ws-res ws-res-file" file={s.file} used={!!s.file.usedByLegan} onOpen={() => openFile(p.id, s.file.id)} onRemove={() => deleteFiles(p.id, [s.file.id])}
              items={[{ id: 'legan', label: 'Used by Legan', icon: 'agent', checked: !!s.file.usedByLegan, onSelect: () => setUsedByLegan(p.id, [s.file.id], !s.file.usedByLegan) }]} />
          ))}
          {uploads.map(u => (
            <div key={u.id} className={'ws-upload' + (u.error ? ' wx-error' : '')} role={u.error ? 'alert' : undefined}>
              <Icon name={u.error ? 'alertCircle' : KINDS[u.kind as FileKind]?.icon || 'file'} />
              <span className="ws-upload-name" title={u.name}>{u.name}</span>
              {u.error
                ? u.error === UNSUPPORTED
                  ? <Tooltip label={`Use ${TYPES}`}><span className="ws-upload-msg" tabIndex={0}>{uploadError(u)}</span></Tooltip>
                  : <span className="ws-upload-msg">{uploadError(u)}</span>
                : u.progress >= 1
                ? <span className="ws-upload-reading" role="status">Saving…</span>
                : <span className="ws-upload-bar" role="progressbar" aria-label={'Uploading ' + u.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(u.progress * 100)}><i style={{ transform: `translateX(${u.progress * 100 - 100}%)` }} /></span>}
              <IconButton icon="close" size="sm" label={(u.error ? 'Dismiss ' : 'Cancel upload of ') + u.name} onClick={() => dismissUpload(u.id)} />
            </div>
          ))}
        </div>}
        <ShowAll total={sources.length} limit={LINK_ROWS} all={all} onToggle={() => setAll(a => !a)} />
        {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
        {empty && <button type="button" className="ws-res-empty" onClick={choose}>Add the files Legan should read, or drop them here…</button>}
      </div>
    </ProjectSection>
  )
}

function ProjectFilePreview({ projectId, fileId, close }: ProjectFilePreviewProps) {
  const project = useStore(s => s.projects.find(x => x.id === projectId))
  const f = project?.files?.find(x => x.id === fileId)
  const people = useStore(s => s.people)
  const session = useStore(s => s.session)
  if (!f) return null
  const by = f.addedBy === 'me' || f.addedBy === session.me ? 'You' : f.addedBy === 'legan' ? 'Legan' : people.find(x => x.id === f.addedBy)?.name || ''
  return (
    <FilePreview fileId={f.fileId} name={f.name} size={f.size} kind={f.kind as FileKind | null} text={f.text} lines={f.excerpt} onClose={close}
      meta={`Added ${formatDate(f.addedAt)}${by ? ` by ${by}` : ''}`} onDelete={() => deleteFiles(projectId, [f.id])}>
      <label className="ws-file-legan">
        <span>
          <b>Used by Legan</b>
          <small>{f.kind === 'img' ? 'Legan gets this picture' : 'Legan gets this file'} when it works on issues in {project!.name}.</small>
        </span>
        <Toggle checked={!!f.usedByLegan} label="Used by Legan" onChange={on => setUsedByLegan(projectId, [f.id], on)} />
      </label>
    </FilePreview>
  )
}

export const openFile = (projectId: string, fileId: string): void => {
  if (!getState().projects.find(x => x.id === projectId)?.files?.some(f => f.id === fileId)) return
  openDialog(close => <ProjectFilePreview projectId={projectId} fileId={fileId} close={close} />)
}
