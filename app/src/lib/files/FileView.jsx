import { useEffect, useState } from 'react'
import { Button, ContextMenu, Dialog, Icon, ResourceLink, openDialog, registerIcons } from '../../design-system'
import { available } from '../available.js'
import { api } from '../remote/index.js'
import { KINDS, fileNote, fileSubtitle, formatSize, kindOf, previewText } from './files.js'
import './files.css'

registerIcons({
  fileSheet: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="10" height="10" rx="1.5"/><path d="M2 5.5h10M2 8.75h10M5.5 5.5v6.5"/></g></svg>',
  fileSlides: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2.25" width="11" height="7.5" rx="1.5"/><path d="M7 9.75v2.25M4.75 12h4.5"/></g></svg>',
  fileImage: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="1.75" y="2.25" width="10.5" height="9.5" rx="1.5"/><circle cx="5" cy="5.5" r="1"/><path d="M2 10.25 5.75 7l2.25 2 1.75-1.5L12 9.75"/></g></svg>',
  fileDownload: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M7 2.25v7M4.25 6.5 7 9.25 9.75 6.5M2.25 9.25v1.5c0 .55.45 1 1 1h7.5c.55 0 1-.45 1-1v-1.5"/></g></svg>',
})

export const fileHref = fileId => fileId && !available('localFiles') ? api().files.downloadUrl(fileId) : null

export function downloadFile({ fileId, name }) {
  const href = fileHref(fileId)
  if (!href) return
  const link = document.createElement('a')
  link.href = href
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
}

function useFileText(fileId, localLines, text) {
  const stored = !!fileHref(fileId)
  const [read, setRead] = useState(null)
  useEffect(() => {
    if (!stored) return undefined
    const controller = new AbortController()
    api().files.text(fileId, { signal: controller.signal }).then(
      t => setRead({ status: t.status, lines: (t.lines || []).map(l => l.text), truncated: !!t.truncated }),
      error => error?.name !== 'AbortError' && setRead({ status: 'error', lines: [] }),
    )
    return () => controller.abort()
  }, [stored, fileId])
  if (!stored) return { status: text === 'failed' || text === 'unsupported' ? text : 'ok', lines: localLines || [] }
  return read ?? { status: 'loading', lines: [] }
}

export function FilePreview({ fileId, name, size, kind = kindOf(name), text, note, meta, lines: localLines, children, onDelete, onClose }) {
  const read = useFileText(fileId, localLines, text)
  const shown = previewText({ kind, ...read })
  const href = fileHref(fileId)
  const textId = `file-view-text-${fileId || 'local'}`
  return (
    <Dialog title={name} onClose={onClose} width={620} className="file-view" footer={<>
      {onDelete && <Button kind="ghost" icon="trash" onClick={() => { onClose(); onDelete() }}>Delete file</Button>}
      <span className="file-view-spacer" />
      {href && <Button icon="fileDownload" href={href} download={name}>Download</Button>}
      <Button kind="primary" onClick={onClose}>Done</Button>
    </>}>
      <div className="file-view-body">
        <div className="file-view-meta">
          <span><Icon name={KINDS[kind]?.icon || 'file'} />{KINDS[kind]?.label || 'File'}</span>
          {formatSize(size) && <span>{formatSize(size)}</span>}
          {meta && <span>{meta}</span>}
        </div>
        {note && <p className="file-view-note">{note}</p>}
        {children}
        <div className="file-view-h" id={textId}>Text Legan reads</div>
        {shown.lines.length > 0 && <div className="file-view-text" tabIndex={0} role="region" aria-labelledby={textId}>{shown.lines.map((l, i) => <p key={i}>{l}</p>)}</div>}
        {shown.note && <p className={shown.lines.length ? 'file-view-count' : 'file-view-none'}>{shown.note}</p>}
      </div>
    </Dialog>
  )
}

export const openFilePreview = props => openDialog(close => <FilePreview {...props} onClose={close} />)

export function FileRow({ file, used = false, onOpen, onRemove, items = [], removeLabel = 'Delete file', variant = 'pill', className = '' }) {
  const note = fileNote(file)
  const size = formatSize(file.size)
  const subtitle = note ? <>{size}{size && <span className="file-row-sep">, </span>}<span className={`reslink-dot is-${note.tone}`} aria-hidden="true" />{note.text}</> : fileSubtitle(file, { used })
  const canDownload = !!fileHref(file.fileId)
  const menu = [
    ...(onOpen ? [{ id: 'open', label: 'Preview', icon: 'file', onSelect: onOpen }] : []),
    ...(canDownload ? [{ id: 'download', label: 'Download', icon: 'fileDownload', onSelect: () => downloadFile(file) }] : []),
    ...items,
    ...(onRemove ? [{ separator: true }, { id: 'del', label: removeLabel, icon: 'trash', danger: true, onSelect: onRemove }] : []),
  ]
  return (
    <ContextMenu items={menu} width={220} className="file-row-menu">
      <ResourceLink variant={variant} className={('file-row ' + className).trim()} icon={KINDS[file.kind ?? kindOf(file.name)]?.icon || 'file'}
        title={file.name} subtitle={subtitle}
        onClick={onOpen} onRemove={onRemove} />
    </ContextMenu>
  )
}
