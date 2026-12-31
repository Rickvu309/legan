import { memo, useState } from 'react'
import type { ClipboardEvent, KeyboardEvent, ReactNode } from 'react'
import { Button, Dialog, Icon, IconButton, Input, ProgressRing, openDialog } from '../../../design-system/index.ts'
import { fileHref } from '../../../lib/files/FileView.tsx'
import type { BlockEntry } from './docDiff.ts'
import type { PictureUpload } from './pictureUploads.ts'
import { boxOf, isLocal } from './pictures.ts'
import { pictureHtml } from './richText.ts'
import './PictureBlock.css'

type Version = BlockEntry['pictureVersion']

type Shown = { file: string; alt: string; width: number; height: number }

const MOST_WORDS = 2000
const NAME = 'Picture'

export const srcOf = (file: string, version?: Version): string | null => (isLocal(file) ? file : file ? fileHref(file, version) : null)

function Viewer({ alt, src, close }: { alt: string; src: string; close: () => void }) {
  return (
    <Dialog title={alt || NAME} width="min(1100px, calc(100vw - 48px))" top={40} className="ed-viewer" onClose={close} footer={<Button href={src} download={alt || NAME}>Download</Button>}>
      <div className="ed-viewer-body" tabIndex={0} role="region" aria-label={alt || NAME}><img src={src} alt={alt} /></div>
    </Dialog>
  )
}

function Frame({ picture, src, busy }: { picture: Shown; src: string | null; busy: boolean }) {
  const [lost, setLost] = useState(false)
  const [real, setReal] = useState<{ width: number; height: number } | null>(null)
  const { width, ratio } = boxOf(real?.width ?? picture.width, real?.height ?? picture.height)
  const style = { width, aspectRatio: String(ratio) }
  if (lost || (!src && !busy)) return <div className="ed-picture-note"><Icon name="alert" /><span className="ed-picture-said">This picture can’t be shown. Its file can’t be opened.</span></div>
  if (!src) return <div className="ed-picture-frame" style={style} />
  const image = (
    <img src={src} alt={picture.alt} data-picture={picture.file || undefined} width={picture.width} height={picture.height} draggable={false}
      onError={() => setLost(true)} onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
        if (naturalWidth && naturalHeight && (naturalWidth !== picture.width || naturalHeight !== picture.height)) setReal({ width: naturalWidth, height: naturalHeight })
      }} />
  )
  if (busy) return <div className="ed-picture-frame" data-busy="" style={style}>{image}</div>
  return (
    // oxlint-disable-next-line outtrue/no-rebuilt-primitives
    <button type="button" className="ed-picture-frame" style={style} aria-label={picture.alt ? `Open picture: ${picture.alt}` : 'Open picture'}
      onClick={() => openDialog(close => <Viewer alt={picture.alt} src={src} close={close} />)}>
      {image}
    </button>
  )
}

export function StillPicture({ picture, version, children }: { picture: Shown; version?: Version; children?: ReactNode }) {
  const src = srcOf(picture.file, version)
  return <><Frame key={src} picture={picture} src={src} busy={false} />{children}</>
}

export type PictureHandlers = {
  words: (id: string, alt: string) => void
  remove: (id: string) => void
  leave: (id: string, way: 'up' | 'down') => void
  again: (id: string) => void
  back: (e: KeyboardEvent) => void
}

type PictureProps = { version?: Version; picture: Shown & { id: string }; upload: PictureUpload | undefined; readOnly?: boolean | undefined; changed: boolean; on: PictureHandlers; changedWords: string }

export const PictureFigure = memo(function PictureFigure({ picture, version, upload, readOnly, changed, on, changedWords }: PictureProps) {
  const { id, file, alt, width, height } = picture
  const failed = !file && upload?.state === 'failed'
  const busy = !file && !failed
  const src = upload?.preview ?? srcOf(file, version)
  const inWords = (e: { target: EventTarget }) => e.target instanceof HTMLInputElement
  const copy = (e: ClipboardEvent<HTMLElement>): boolean => {
    if (!file || inWords(e) || getSelection()?.isCollapsed === false) return false
    e.preventDefault()
    e.clipboardData.setData('text/html', pictureHtml({ type: 'picture', file, alt, width, height }))
    e.clipboardData.setData('text/plain', alt)
    return true
  }
  const press = (e: KeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    on.back(e)
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const way = e.key === 'ArrowUp' ? 'up' : e.key === 'ArrowDown' || (e.key === 'Enter' && inWords(e)) ? 'down' : null
    if (way) { e.preventDefault(); on.leave(id, way) }
    else if (!inWords(e) && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); on.remove(id) }
  }
  const adding = busy && <p className="ed-picture-state" role="status"><ProgressRing size="sm" value={upload?.progress ?? 0} label="" />Adding the picture…</p>
  return (
    <figure data-block={id} className="ed-picture ed-node" data-changed={changed ? '' : undefined} aria-description={changed ? changedWords : undefined}
      onKeyDown={readOnly ? undefined : press} onCopy={copy} onCut={readOnly ? undefined : e => { if (copy(e)) on.remove(id) }}>
      {failed ? (
        <div className="ed-picture-note" role="alert">
          <Icon name="alert" /><span className="ed-picture-said">{upload.error}</span>
          {upload.again && <Button size="sm" onClick={() => on.again(id)}>Try again</Button>}
          <Button size="sm" kind="ghost" onClick={() => on.remove(id)}>Remove</Button>
        </div>
      ) : <Frame key={src} picture={picture} src={src} busy={busy} />}
      {readOnly ? <>{adding}{alt && <figcaption>{alt}</figcaption>}</> : (
        <div className="ed-picture-words">
          <Input bare value={alt} maxLength={MOST_WORDS} placeholder="Say what this shows" aria-label="Say what this shows" onChange={e => on.words(id, e.target.value)} />
          {adding}
          {!failed && <IconButton size="sm" icon="trash" label="Remove picture" onClick={() => on.remove(id)} />}
        </div>
      )}
    </figure>
  )
})
