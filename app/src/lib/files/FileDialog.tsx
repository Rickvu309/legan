import type { ReactNode } from 'react'
import { Button, Dialog, Icon } from '../../design-system/index.ts'
import { KINDS, formatSize, kindOf } from './files.ts'
import { previewResult } from './preview.ts'
import './files.css'

type FileKind = NonNullable<ReturnType<typeof kindOf>>

export type TextRead = { status: string; lines: string[]; truncated?: boolean; damaged?: true; errorStatus?: number | undefined }

type FileDialogProps = {
  read: TextRead
  href: string | null
  fileId?: string | null | undefined
  name: string
  size?: unknown
  kind?: FileKind | null
  note?: ReactNode
  meta?: ReactNode
  children?: ReactNode
  onDelete?: (() => void) | undefined
  onClose: () => void
}

export function FileDialog({ read, href, fileId, name, size, kind = kindOf(name), note, meta, children, onDelete, onClose }: FileDialogProps) {
  const shown = previewResult({ kind, ...read })
  const textId = `file-view-text-${fileId || 'local'}`
  return (
    <Dialog title={name} onClose={onClose} width={620} className="file-view" footer={<>
      {onDelete && <Button kind="ghost" icon="trash" onClick={() => { onClose(); onDelete() }}>Delete file</Button>}
      <span className="file-view-spacer" />
      {shown.download && href && <Button icon="fileDownload" href={href} download={name}>Download</Button>}
      <Button kind="primary" onClick={onClose}>Done</Button>
    </>}>
      <div className="file-view-body">
        <div className="file-view-meta">
          <span><Icon name={KINDS[kind as FileKind]?.icon || 'file'} />{KINDS[kind as FileKind]?.label || 'File'}</span>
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
