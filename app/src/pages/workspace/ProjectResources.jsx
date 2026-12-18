import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, ContextMenu, Icon, IconButton, Menu, ResourceLink, Toggle, openDialog, usePopover } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { getState, useStore } from '../../lib/store.js'
import { WsDialog } from './kit/WsDialog.jsx'
import { useNewDocumentItems } from './documents/NewDocumentMenu.jsx'
import { createBlankDocument, openNew } from './documents/documentWork.js'
import { documentRole } from './documents/documentState.js'
import { api } from '../../lib/remote/index.js'
import { ACCEPT, EMPTY_FILE, KINDS, TOO_LARGE, UNSUPPORTED, deleteFiles, dismissUpload, formatDate, formatSize, resumeUploads, setUsedByLegan, uploadFiles } from './projectFiles.js'
import { available } from '../../lib/available.js'

const TYPES = 'DOCX, PDF, XLSX, PPTX, text, Markdown or images'
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files')

function uploadError(u) {
  if (u.error === TOO_LARGE) return `${formatSize(u.size)} is larger than 50 MB`
  if (u.error === EMPTY_FILE) return 'This file is empty'
  if (u.error === UNSUPPORTED) return `Unsupported type. Use ${TYPES}`
  return u.error
}

const NO_TEXT = {
  none: 'This file has no text to read, so Legan sees only its name.',
  unsupported: 'Legan can’t read this kind of file, so it sees only its name.',
  failed: 'Legan couldn’t read the text in this file, so it sees only its name.',
}

function useFileLines(f) {
  const stored = !available('localFiles') && f?.fileId
  const [read, setRead] = useState(null)
  useEffect(() => {
    if (!stored) return undefined
    const controller = new AbortController()
    api().files.text(f.fileId, { signal: controller.signal }).then(
      t => setRead({ status: t.status, lines: (t.lines || []).map(l => l.text) }),
      error => error?.name !== 'AbortError' && setRead({ status: 'error', lines: [] }),
    )
    return () => controller.abort()
  }, [stored, f?.fileId])
  if (!stored) return { lines: f?.excerpt || [], note: 'No text could be read from this file, so Legan sees only its name.' }
  if (!read) return { lines: [], note: 'Reading the text…' }
  if (read.status === 'error') return { lines: [], note: 'Couldn’t load the text. Close this and open it again.' }
  return { lines: read.lines, note: NO_TEXT[read.status] ?? NO_TEXT.none }
}

export function ProjectResources({ p, who, set }) {
  const documents = useStore(s => s.documents)
  const meId = useStore(s => s.session.me)
  const allUploads = useStore(s => s.projectUploads)
  const uploads = useMemo(() => (allUploads || []).filter(u => u.project === p.id), [allUploads, p.id])
  const [open, setOpen] = useState(true)
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)
  const input = useRef(null)
  const add = usePopover()
  useEffect(() => { resumeUploads() }, [])

  const files = p.files || []
  const resources = (p.resources || []).map(id => documents.find(d => d.id === id)).filter(Boolean)
  const linkable = documents.filter(d => documentRole(d, meId) && !(p.resources || []).includes(d.id))
  const newItems = useNewDocumentItems({ project: p.id }, () => openNew(createBlankDocument({ project: p.id })))
  const choose = () => input.current?.click()
  const addItems = [
    { id: 'upload', label: 'Upload files…', icon: 'wsUpload', onSelect: choose },
    { separator: true },
    ...newItems,
    { separator: true },
    { id: 'link', label: 'Link a document', icon: 'docChip', submenuWidth: 280, submenuSearch: true,
      submenu: linkable.length ? linkable.map(d => ({ id: d.id, label: d.title, icon: d.kind === 'deck' ? 'dkDeck' : 'docChip',
        onSelect: () => set({ resources: [...(p.resources || []), d.id] }, `${who} linked ${d.title}`) })) : [{ id: 'none', label: 'All documents are linked', disabled: true }] },
  ]

  const drop = {
    onDragEnter: e => { if (!hasFiles(e)) return; e.preventDefault(); depth.current++; setDragging(true) },
    onDragOver: e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy' },
    onDragLeave: e => { if (!hasFiles(e)) return; depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragging(false) },
    onDrop: e => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth.current = 0
      setDragging(false)
      setOpen(true)
      uploadFiles(p.id, e.dataTransfer.files)
    },
  }

  const fileItems = f => [
    { id: 'open', label: 'Preview', icon: 'file', onSelect: () => openFile(p.id, f.id) },
    { id: 'legan', label: 'Used by Legan', icon: 'agent', checked: !!f.usedByLegan, onSelect: () => setUsedByLegan(p.id, [f.id], !f.usedByLegan) },
    { separator: true },
    { id: 'del', label: 'Delete file', icon: 'trash', danger: true, onSelect: () => deleteFiles(p.id, [f.id]) },
  ]
  const empty = !resources.length && !files.length && !uploads.length

  return (
    <section className={'ws-psec ws-presources' + (dragging ? ' wx-drop' : '')} {...drop}>
      <div className="ws-psec-head">
        {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
        <button type="button" className="ws-psec-title" aria-expanded={open} onClick={() => setOpen(o => !o)}>Resources<Icon name="caretDown" className={open ? '' : 'wx-shut'} /></button>
        {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
        <button type="button" ref={add.ref} className="ws-psec-add" aria-label="Add resource" aria-haspopup="menu" aria-expanded={add.open} onClick={add.toggle}><Icon name="plus" /></button>
        {add.open && <Menu anchor={add.anchor} onClose={add.close} width={264} label="Add resource" items={addItems} />}
        <input ref={input} type="file" multiple accept={ACCEPT} hidden aria-hidden="true" tabIndex={-1}
          onChange={e => { uploadFiles(p.id, e.target.files); e.target.value = ''; setOpen(true) }} />
      </div>
      {open && (
        <div className="ws-reslist">
          {resources.length > 0 && <div className="ws-resdocs">
            {resources.map(d => (
              <ResourceLink key={d.id} variant="plain" className="ws-res" icon={d.kind === 'deck' ? 'dkDeck' : 'docRow'} title={d.title} onClick={() => navigate('/document/' + d.id)}
                onRemove={() => set({ resources: p.resources.filter(x => x !== d.id) }, `${who} removed ${d.title}`)} />
            ))}
          </div>}
          {files.map(f => (
            <ContextMenu key={f.id} items={fileItems(f)} width={220} className="ws-res-ctx">
              <ResourceLink className="ws-res ws-res-file" icon={KINDS[f.kind]?.icon || 'file'} title={f.name}
                subtitle={formatSize(f.size) + (f.usedByLegan ? ', used by Legan' : '')}
                aria-label={`${f.name}, ${formatSize(f.size)}${f.usedByLegan ? ', used by Legan' : ''}`}
                onClick={() => openFile(p.id, f.id)} onRemove={() => deleteFiles(p.id, [f.id])} />
            </ContextMenu>
          ))}
          {uploads.map(u => (
            <div key={u.id} className={'ws-upload' + (u.error ? ' wx-error' : '')} role={u.error ? 'alert' : undefined}>
              <Icon name={u.error ? 'alertCircle' : KINDS[u.kind]?.icon || 'file'} />
              <span className="ws-upload-name" title={u.name}>{u.name}</span>
              {u.error
                ? <span className="ws-upload-msg" title={uploadError(u)}>{uploadError(u)}</span>
                : <span className="ws-upload-bar" role="progressbar" aria-label={'Uploading ' + u.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(u.progress * 100)}><i style={{ width: u.progress * 100 + '%' }} /></span>}
              <IconButton icon="close" size="sm" label={(u.error ? 'Dismiss ' : 'Cancel upload of ') + u.name} onClick={() => dismissUpload(u.id)} />
            </div>
          ))}
          {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
          {empty && <button type="button" className="ws-res-empty" onClick={add.toggle}>Add a document, deck or file…</button>}
          {!empty && <span className="ws-res-hint">Drop files here to add them for Legan</span>}
        </div>
      )}
      {dragging && <div className="ws-dropzone" aria-hidden="true"><Icon name="wsUpload" />Drop files to add them to {p.name}</div>}
    </section>
  )
}

function FilePreview({ projectId, fileId, close }) {
  const project = useStore(s => s.projects.find(x => x.id === projectId))
  const f = project?.files?.find(x => x.id === fileId)
  const people = useStore(s => s.people)
  const meId = useStore(s => s.session.me)
  const { lines, note } = useFileLines(f)
  if (!f) return null
  const by = f.addedBy === 'me' || f.addedBy === meId ? 'You' : f.addedBy === 'legan' ? 'Legan' : people.find(x => x.id === f.addedBy)?.name || ''
  return (
    <WsDialog title={f.name} onClose={close} width={620}>
      <div className="ws-file">
        <div className="ws-file-meta">
          <span><Icon name={KINDS[f.kind]?.icon || 'file'} />{KINDS[f.kind]?.label || 'File'}</span>
          <span>{formatSize(f.size)}</span>
          <span>Added {formatDate(f.addedAt)}{by && ` by ${by}`}</span>
        </div>
        <label className="ws-file-legan">
          <span>
            <b>Used by Legan</b>
            <small>Legan reads this file’s text when it works on issues in {project.name}.</small>
          </span>
          <Toggle checked={!!f.usedByLegan} label="Used by Legan" onChange={on => setUsedByLegan(projectId, [f.id], on)} />
        </label>
        <div className="ws-file-h" id={`ws-file-text-${f.id}`}>Text Legan reads</div>
        {lines.length
          ? <div className="ws-file-text" tabIndex={0} role="region" aria-labelledby={`ws-file-text-${f.id}`}>{lines.slice(0, 200).map((l, i) => <p key={i}>{l}</p>)}</div>
          : <div className="ws-file-none">{note}</div>}
      </div>
      <div className="ws-dfoot">
        <Button kind="ghost" className="ws-file-del" icon="trash" onClick={() => { close(); deleteFiles(projectId, [f.id]) }}>Delete file</Button>
        <span className="spacer" />
        <Button kind="primary" onClick={close}>Done</Button>
      </div>
    </WsDialog>
  )
}

export const openFile = (projectId, fileId) => {
  if (!getState().projects.find(x => x.id === projectId)?.files?.some(f => f.id === fileId)) return
  openDialog(close => <FilePreview projectId={projectId} fileId={fileId} close={close} />)
}
