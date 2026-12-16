import { useMemo, useRef, useState } from 'react'
import {
  Button, Checkbox, Collection, DataTable, EmptyState, GroupHead, Icon, IconButton, PrefixInput, PropertyList, PropertyRow,
  SelectionBar, Toggle, useHotkey,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import {
  EMPTY_FILE, FILE_SORTS, KINDS, TOO_LARGE, deleteFiles, dismissUpload, formatDate, formatSize, setContext, sortFiles, uploadFiles,
} from './model.js'
import { FileIcon, MenuButton, Owner, useUpload } from './parts.jsx'

const TYPES = 'DOCX, PDF, XLSX, PPTX, text, Markdown or images'
const FORMATS = TYPES + ', up to 50\u00a0MB each'
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files')

export function DocumentsTab({ p, head, fileId }) {
  const allUploads = useStore(s => s.betaProjectUploads)
  const uploads = useMemo(() => allUploads.filter(u => u.project === p.id), [allUploads, p.id])
  const [sort, setSort] = useState({ key: 'addedAt', dir: 'desc' })
  const [query, setQuery] = useState('')
  const [sel, setSel] = useState(() => new Set())
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)
  const anchor = useRef(null)
  const { input, choose } = useUpload(p.id)

  const q = query.trim().toLocaleLowerCase('vi')
  const files = useMemo(() => sortFiles(q ? p.files.filter(f => f.name.toLocaleLowerCase('vi').includes(q)) : p.files, sort), [p.files, sort, q])
  const selIds = files.filter(f => sel.has(f.id)).map(f => f.id)
  const preview = p.files.find(f => f.id === fileId)
  const base = `/beta/project/${p.id}?tab=documents`
  const openFile = f => navigate(`${base}&file=${f.id}`, { replace: !!preview })
  const closePreview = () => navigate(base, { replace: true })
  useHotkey('escape', closePreview, { enabled: !!preview && !selIds.length })

  const clear = () => { setSel(new Set()); anchor.current = null }
  const remove = ids => {
    deleteFiles(p.id, ids)
    setSel(cur => new Set([...cur].filter(id => !ids.includes(id))))
    if (preview && ids.includes(preview.id)) closePreview()
  }
  const toggle = (f, checked, event) => {
    const from = files.findIndex(x => x.id === anchor.current)
    const to = files.findIndex(x => x.id === f.id)
    setSel(cur => {
      const next = new Set(cur)
      if (event?.shiftKey && from >= 0) files.slice(Math.min(from, to), Math.max(from, to) + 1).forEach(x => next.add(x.id))
      else if (checked) next.add(f.id)
      else next.delete(f.id)
      return next
    })
    anchor.current = f.id
  }
  const allChecked = files.length > 0 && selIds.length === files.length

  const drop = {
    onDragEnter: e => { if (!hasFiles(e)) return; e.preventDefault(); depth.current++; setDragging(true) },
    onDragOver: e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy' },
    onDragLeave: e => { if (!hasFiles(e)) return; depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragging(false) },
    onDrop: e => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth.current = 0
      setDragging(false)
      uploadFiles(p.id, e.dataTransfer.files)
    },
  }

  const rowActions = f => [
    { id: 'preview', label: 'Preview', icon: 'file', onSelect: () => openFile(f) },
    f.usedByLegan
      ? { id: 'off', label: 'Stop using as context', icon: 'sparkle', onSelect: () => setContext(p.id, [f.id], false) }
      : { id: 'on', label: 'Use as context', icon: 'sparkle', onSelect: () => setContext(p.id, [f.id], true) },
    { id: 'download', label: 'Download', icon: 'bpDownload', onSelect: () => download(f) },
    { separator: true },
    { id: 'delete', label: 'Delete file', icon: 'trash', danger: true, onSelect: () => remove([f.id]) },
  ]
  const columns = [
    { key: 'select', width: 40, label: <Checkbox label="Select all files" checked={allChecked} indeterminate={selIds.length > 0 && !allChecked}
      onChange={on => { setSel(on ? new Set(files.map(f => f.id)) : new Set()); anchor.current = null }} />,
      render: f => <Checkbox label={'Select ' + f.name} checked={sel.has(f.id)} onChange={(on, e) => toggle(f, on, e)} /> },
    { key: 'name', label: 'Name', sortable: true, render: f => <span className="bp-name"><FileIcon kind={f.kind} /><b>{f.name}</b></span> },
    { key: 'size', label: 'Size', width: 88, align: 'right', sortable: true, render: f => <span className="bp-muted">{formatSize(f.size)}</span> },
    { key: 'addedAt', label: 'Added', width: 112, sortable: true, render: f => <span className="bp-muted">{formatDate(f.addedAt)}</span> },
    { key: 'addedBy', label: 'Added by', width: 104, render: f => <span className="bp-by"><Owner owner={f.addedBy} size={16} />{f.addedBy === 'legan' ? 'Legan' : 'You'}</span> },
    { key: 'context', label: 'Used by Legan', width: 144, render: f => (
      <Toggle size="sm" label={'Use ' + f.name + ' as context'} checked={!!f.usedByLegan} onChange={on => setContext(p.id, [f.id], on)} />
    ) },
  ]

  const orderItems = [{ header: 'Ordering' }, ...FILE_SORTS.map(s => ({
    id: s.id, label: s.label, checked: sort.key === s.id, keepOpen: true,
    onSelect: () => setSort(cur => ({ key: s.id, dir: cur.key === s.id ? (cur.dir === 'asc' ? 'desc' : 'asc') : s.firstDir })),
  }))]
  const tools = (
    <>
      {p.files.length > 0 && <MenuButton icon="display" label="Display options" items={orderItems} width={200} />}
      <Button icon="bpUpload" onClick={choose}>Upload</Button>
    </>
  )
  const search = p.files.length > 0 && (
    <PrefixInput bare icon="search" clearable aria-label="Filter documents by name" placeholder="Filter by name…" value={query} onChange={setQuery} />
  )
  const selection = (
    <SelectionBar count={selIds.length} noun={selIds.length === 1 ? 'file selected' : 'files selected'} onClear={clear} actions={[
      { id: 'on', label: 'Use as context', icon: 'sparkle', onClick: () => setContext(p.id, selIds, true) },
      { id: 'off', label: 'Stop using', onClick: () => setContext(p.id, selIds, false) },
      { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onClick: () => remove(selIds) },
    ]} />
  )
  const inspector = preview && <Preview key={preview.id} f={preview} projectId={p.id} onClose={closePreview} onDelete={() => remove([preview.id])} />

  return (
    <Collection {...head} search={search} tools={tools} footer={selection} inspector={inspector}>
      <div className={'bp-docs' + (dragging ? ' is-dragging' : '')} {...drop}>
        {input}
        {uploads.length > 0 && <Uploads items={uploads} />}
        {p.files.length ? (
          <DataTable label="Documents" stackOnNarrow minWidth={720} className="bp-table bp-files" columns={columns} rows={files}
            sort={sort.key in { name: 1, size: 1, addedAt: 1 } ? sort : null} onSort={setSort} selectedIds={sel}
            onRowClick={openFile} rowActions={rowActions}
            empty={<span className="bp-muted">No documents match “{query.trim()}”.</span>} />
        ) : !uploads.length && (
          <EmptyState illustration="documents" variant="feature" title="Add this project’s documents"
            text="Briefs, contracts, data and notes you add here become Legan’s context: it reads them whenever it works on a task in this project. Drop files here or choose them from your computer."
            secondaryText={FORMATS + '.'}>
            <Button kind="primary" icon="bpUpload" onClick={choose}>Upload files</Button>
          </EmptyState>
        )}
        {dragging && (
          <div className="bp-drop" aria-hidden="true">
            <div className="bp-drop-inner">
              <span className="bp-drop-icon"><Icon name="bpUpload" size={20} /></span>
              <b>Drop files to add them to this project</b>
              <span>{FORMATS}</span>
            </div>
          </div>
        )}
      </div>
    </Collection>
  )
}

function Uploads({ items }) {
  const active = items.filter(u => !u.error).length
  const failed = items.length - active
  const files = n => n === 1 ? '1 file' : n + ' files'
  const label = [active && `Uploading ${files(active)}`, failed && `${files(failed)} couldn’t be added`].filter(Boolean).join(', ')
  return (
    <section className="bp-uploads" aria-label="Uploads">
      <GroupHead label={label} />
      {items.map(u => (
        <div key={u.id} className={'bp-upload' + (u.error ? ' is-error' : '')} role={u.error ? 'alert' : undefined}>
          {u.error ? <span className="bp-upload-err"><Icon name="alertCircle" /></span> : <FileIcon kind={u.kind} />}
          <span className="bp-upload-name" title={u.name}>{u.name}</span>
          {u.error ? (
            <span className="bp-upload-msg">{uploadError(u)}</span>
          ) : (
            <span className="bp-progress">
              <span className="bp-bar" role="progressbar" aria-label={'Uploading ' + u.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(u.progress * 100)}>
                <i style={{ width: u.progress * 100 + '%' }} />
              </span>
              <span className="bp-pct">{Math.round(u.progress * 100)}%</span>
            </span>
          )}
          <IconButton icon="close" size="sm" label={(u.error ? 'Dismiss ' : 'Cancel upload of ') + u.name} onClick={() => dismissUpload(u.id)} />
        </div>
      ))}
    </section>
  )
}

function uploadError(u) {
  if (u.error === TOO_LARGE) return `${formatSize(u.size)} is larger than 50 MB. Split it or upload a smaller copy.`
  if (u.error === EMPTY_FILE) return 'This file is empty, so Legan would have nothing to read.'
  return `${u.error}. Use ${TYPES}.`
}

function download(f) {
  const body = [f.name, '', ...(f.excerpt || [])].join('\n')
  const url = URL.createObjectURL(new Blob([body], { type: 'text/plain' }))
  const a = document.createElement('a')
  a.href = url
  a.download = f.name
  a.click()
  URL.revokeObjectURL(url)
}

const LINES = [92, 100, 84, 96, 70, 100, 88, 60]
const PREVIEW_LINES = 24

function Paper({ f }) {
  const title = f.name.replace(/\.[^.]+$/, '')
  const text = f.excerpt?.length > 0
  if (f.kind === 'xlsx' && text) {
    const rows = f.excerpt.slice(0, 12).map(line => line.split('\t').slice(0, 4))
    return (
      <div className="bp-paper bp-sheet">
        {rows.map((cells, r) => (
          <div key={r} className="bp-sheet-row">{[0, 1, 2, 3].map(c => <span key={c} className={r === 0 ? 'is-head' : ''}>{cells[c] ?? ''}</span>)}</div>
        ))}
      </div>
    )
  }
  if (f.kind === 'xlsx') {
    return (
      <div className="bp-paper bp-sheet" aria-hidden="true">
        {Array.from({ length: 8 }, (_, r) => (
          <div key={r} className="bp-sheet-row">{Array.from({ length: 4 }, (_, c) => <i key={c} className={r === 0 ? 'is-head' : ''} />)}</div>
        ))}
      </div>
    )
  }
  if (f.kind === 'pptx' && !text) {
    return (
      <div className="bp-paper bp-slide" aria-hidden="true">
        <b>{title}</b>
        <span className="bp-slide-bars"><i style={{ height: '40%' }} /><i style={{ height: '62%' }} /><i style={{ height: '78%' }} /><i style={{ height: '55%' }} /></span>
      </div>
    )
  }
  if (f.kind === 'img') {
    return <div className="bp-paper bp-image" aria-hidden="true"><Icon name="bpImage" size={28} /></div>
  }
  return (
    <div className="bp-paper bp-page">
      <b>{title}</b>
      {f.excerpt?.length
        ? f.excerpt.slice(0, PREVIEW_LINES).map((line, i) => <p key={i}>{line}</p>)
        : LINES.map((w, i) => <i key={i} style={{ width: w + '%' }} aria-hidden="true" />)}
      {f.excerpt?.length > PREVIEW_LINES && <p className="bp-page-more">…</p>}
    </div>
  )
}

function Preview({ f, projectId, onClose, onDelete }) {
  return (
    <aside className="bp-preview" aria-label={'Preview of ' + f.name}>
      <header className="bp-preview-head">
        <FileIcon kind={f.kind} />
        <h2 className="bp-preview-title">{f.name}</h2>
        <IconButton icon="close" size="sm" label="Close preview" keys="Esc" onClick={onClose} />
      </header>
      <Paper f={f} />
      {!f.excerpt?.length && <p className="bp-preview-note">No text preview for this file.</p>}
      <label className="bp-ctx-row bp-preview-ctx">
        <span>
          <span className="bp-ctx-title">Used by Legan</span>
          <span className="bp-ctx-sub">{!f.usedByLegan ? 'Legan won’t read this file.'
            : f.excerpt?.length ? 'Legan reads this file when it works on your tasks.'
            : 'Legan sees this file’s name, but can’t read its contents yet.'}</span>
        </span>
        <Toggle label="Used by Legan" checked={!!f.usedByLegan} onChange={on => setContext(projectId, [f.id], on)} />
      </label>
      <PropertyList className="bp-plist">
        <div className="bp-prow"><span className="bp-pk">Type</span><div className="bp-pv"><PropertyRow icon={KINDS[f.kind]?.icon || 'file'}>{KINDS[f.kind]?.label}</PropertyRow></div></div>
        <div className="bp-prow"><span className="bp-pk">Size</span><div className="bp-pv"><PropertyRow>{formatSize(f.size)}</PropertyRow></div></div>
        <div className="bp-prow"><span className="bp-pk">Added</span><div className="bp-pv"><PropertyRow icon="calendar">{formatDate(f.addedAt)}</PropertyRow></div></div>
        <div className="bp-prow"><span className="bp-pk">Added by</span><div className="bp-pv"><PropertyRow icon={<Owner owner={f.addedBy} size={16} />}>{f.addedBy === 'legan' ? 'Legan' : 'You'}</PropertyRow></div></div>
      </PropertyList>
      <div className="bp-preview-acts">
        <Button icon="bpDownload" onClick={() => download(f)}>Download</Button>
        {actions.askLegan && <Button icon="sparkle" onClick={() => actions.askLegan(`Summarize ${f.name}`, { type: 'file', id: f.id, project: projectId })}>Ask Legan</Button>}
        <span className="spacer" />
        <Button kind="ghost" icon="trash" onClick={onDelete}>Delete</Button>
      </div>
    </aside>
  )
}
