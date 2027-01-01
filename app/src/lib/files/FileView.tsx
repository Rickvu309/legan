import { useEffect, useState } from 'react'
import type { ComponentProps } from 'react'
import { ContextMenu, ResourceLink, openDialog, registerIcons, toast } from '../../design-system/index.ts'
import { available } from '../available.ts'
import { api } from '../remote/index.ts'
import { startDownload } from './download.ts'
import { KINDS, fileNote, formatSize, kindOf } from './files.ts'
import { followText } from './followText.ts'
import { knownText, rememberText } from './knownText.ts'
import { FileDialog, type TextRead } from './FileDialog.tsx'
import { fileSubtitle } from './subtitle.ts'

type FileKind = NonNullable<ReturnType<typeof kindOf>>

type NoteInput = NonNullable<Parameters<typeof fileNote>[0]>

type FileId = string | null | undefined

type MenuItems = NonNullable<ComponentProps<typeof ContextMenu>['items']>

type ShownFile = NoteInput & { fileId?: FileId; name: string; size?: unknown }

type FilePreviewProps = Omit<ComponentProps<typeof FileDialog>, 'read' | 'href'> & {
  entry?: string
  text?: string | undefined
  lines?: string[] | undefined
}

type FileRowProps = {
  file: ShownFile
  used?: boolean
  onOpen?: (() => void) | undefined
  onRemove?: (() => void) | undefined
  items?: Exclude<MenuItems, (...args: never[]) => unknown>
  removeLabel?: string
  variant?: ComponentProps<typeof ResourceLink>['variant']
  className?: string
}
import './files.css'

registerIcons({
  fileSheet: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="10" height="10" rx="1.5"/><path d="M2 5.5h10M2 8.75h10M5.5 5.5v6.5"/></g></svg>',
  fileSlides: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2.25" width="11" height="7.5" rx="1.5"/><path d="M7 9.75v2.25M4.75 12h4.5"/></g></svg>',
  fileImage: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="1.75" y="2.25" width="10.5" height="9.5" rx="1.5"/><circle cx="5" cy="5.5" r="1"/><path d="M2 10.25 5.75 7l2.25 2 1.75-1.5L12 9.75"/></g></svg>',
  fileDownload: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M7 2.25v7M4.25 6.5 7 9.25 9.75 6.5M2.25 9.25v1.5c0 .55.45 1 1 1h7.5c.55 0 1-.45 1-1v-1.5"/></g></svg>',
})

type FileSource = Parameters<ReturnType<typeof api>['files']['downloadUrl']>[1]

export const fileHref = (fileId: FileId, source?: FileSource): string | null => fileId && !available('localFiles') ? api().files.downloadUrl(fileId, source) : null

export function downloadFile({ fileId, name }: { fileId?: FileId; name: string }): void {
  const href = fileHref(fileId)
  if (!fileId || !href) return
  const save = (address: string) => {
    const link = document.createElement('a')
    link.href = address
    link.download = name
    document.body.append(link)
    link.click()
    link.remove()
  }
  void startDownload({ fileId, href }, { save, missing: () => toast('This file can’t be downloaded. It may have been deleted, or you may not have access to it.', { tone: 'error' }) })
}

function useStoredText(fileId: FileId, entry?: string): TextRead | null {
  const [read, setRead] = useState<TextRead | null>(null)
  useEffect(() => {
    if (!fileId) return undefined
    const controller = new AbortController()
    api().files.text(fileId, { signal: controller.signal, entry }).then(
      answer => {
        const t = answer as { status: string; lines?: { text: string }[]; truncated?: boolean; damaged?: true }
        const rest = { truncated: !!t.truncated, ...(t.damaged && { damaged: true as const }) }
        const lines = (t.lines || []).map(l => l.text)
        rememberText(fileId, { text: t.status, lineCount: lines.length, ...rest })
        setRead({ status: t.status, lines, ...rest })
      },
      (error: unknown) => (error as Error | null)?.name !== 'AbortError' && setRead({ status: 'error', lines: [], errorStatus: (error as { status?: number } | null)?.status }),
    )
    return () => controller.abort()
  }, [fileId, entry])
  return read
}

function useFileText(fileId: FileId, localLines: string[] | undefined, text: string | undefined, entry?: string): TextRead {
  const stored = !!fileHref(fileId, entry)
  const read = useStoredText(stored ? fileId : null, entry)
  if (!stored) return { status: text === 'failed' || text === 'unsupported' ? text : 'ok', lines: localLines || [] }
  return read ?? { status: 'loading', lines: [] }
}

export function FilePreview({ fileId, entry, lines, text, ...props }: FilePreviewProps) {
  const read = useFileText(fileId, lines, text, entry)
  return <FileDialog {...props} fileId={fileId} read={read} href={fileHref(fileId, entry)} />
}

export const openFilePreview = (props: Omit<FilePreviewProps, 'onClose'>) => openDialog(close => <FilePreview {...props} onClose={close} />)

function useCurrent(file: ShownFile): ShownFile {
  const waiting = file.text === 'waiting' ? file.fileId : null
  const known = waiting ? knownText(waiting) : undefined
  const [asked, setAsked] = useState<FileId>(null)
  useEffect(() => {
    if (waiting && !known) void followText(waiting, { readOnly: true }).then(() => setAsked(waiting))
  }, [waiting, known])
  if (known) return { ...file, ...known }
  return waiting && asked !== waiting ? { ...file, reading: true } : file
}

export function FileRow({ file: given, used = false, onOpen: open, onRemove, items = [], removeLabel = 'Delete file', variant = 'pill', className = '' }: FileRowProps) {
  const file = useCurrent(given)
  const note = fileNote(file)
  const size = file.closed ? null : formatSize(file.size)
  const onOpen = file.closed ? undefined : open
  const subtitle = note ? <>{size}{size && <span className="file-row-sep">, </span>}<span className={`reslink-dot is-${note.tone}`} aria-hidden="true" />{note.text}</> : fileSubtitle(file, { used })
  const canDownload = !file.closed && !!fileHref(file.fileId)
  const menu: MenuItems = [
    ...(onOpen ? [{ id: 'open', label: 'Preview', icon: 'file', onSelect: onOpen }] : []),
    ...(canDownload ? [{ id: 'download', label: 'Download', icon: 'fileDownload', onSelect: () => downloadFile(file) }] : []),
    ...items,
    ...(onRemove ? [{ separator: true }, { id: 'del', label: removeLabel, icon: 'trash', danger: true, onSelect: onRemove }] : []),
  ]
  return (
    <ContextMenu items={menu} width={220} className="file-row-menu">
      <ResourceLink variant={variant} className={('file-row ' + className).trim()} icon={KINDS[(file.kind ?? kindOf(file.name)) as FileKind]?.icon || 'file'}
        title={file.name} subtitle={subtitle}
        onClick={onOpen} onRemove={onRemove} />
    </ContextMenu>
  )
}
