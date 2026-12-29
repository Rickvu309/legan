import { useEffect, useRef, useState } from 'react'
import type { TestFile } from '../../../../../shared/index.ts'
import { Button, Dialog, Icon, IconButton, ProgressRing, Spinner, openDialog, toast } from '../../../design-system/index.ts'
import { FileRow, downloadFile } from '../../../lib/files/FileView.tsx'
import { formatSize } from '../../../lib/files/files.ts'
import { api } from '../../../lib/remote/index.ts'
import { MAX_FILES, fileSrc, isPicture, videoType, type EvidenceControl } from './evidence.ts'
import './tests.css'

export function EvidenceFiles({ files }: { files: readonly TestFile[] }) {
  if (!files.length) return null
  return (
    <ul className="tst-files" aria-label="Evidence">
      {files.map(file => <li key={file.fileId}>{isPicture(file.name) ? <Picture file={file} /> : videoType(file.name) ? <Video file={file} /> : <OtherFile file={file} />}</li>)}
    </ul>
  )
}

function Picture({ file }: { file: TestFile }) {
  const [lost, setLost] = useState(false)
  const src = fileSrc(file)
  if (!src || lost) return <OtherFile file={file} lost />
  return (
    // oxlint-disable-next-line outtrue/no-rebuilt-primitives
    <button type="button" className="tst-picture" aria-label={`Open ${file.name}`} onClick={() => openDialog(close => <Viewer file={file} src={src} close={close} />)}>
      <img src={src} alt="" loading="lazy" onError={() => setLost(true)} />
    </button>
  )
}

function Viewer({ file, src, close }: { file: TestFile; src: string; close: () => void }) {
  return (
    <Dialog title={file.name} width="min(1100px, calc(100vw - 48px))" top={40} className="tst-viewer" onClose={close}
      footer={<Button href={src} download={file.name}>Download</Button>}>
      <div className="tst-viewer-body"><img src={src} alt={file.name} /></div>
    </Dialog>
  )
}

function Video({ file }: { file: TestFile }) {
  const [state, setState] = useState<'still' | 'loading' | 'lost'>('still')
  const [src, setSrc] = useState<string | null>(null)
  const stop = useRef(new AbortController())
  useEffect(() => () => { if (src) URL.revokeObjectURL(src) }, [src])
  useEffect(() => {
    stop.current = new AbortController()
    return () => stop.current.abort()
  }, [])
  const play = async () => {
    const here = fileSrc(file)
    if (!here) return setState('lost')
    if (here.startsWith('blob:')) return setSrc(here)
    setState('loading')
    try {
      const blob = await api().files.read(file.fileId, { signal: stop.current.signal })
      setSrc(URL.createObjectURL(new Blob([blob], { type: videoType(file.name)! })))
    } catch {
      if (!stop.current.signal.aborted) setState('lost')
    }
  }
  const size = formatSize(file.size)
  if (state === 'lost') return <OtherFile file={file} lost />
  if (src) return <video className="tst-video" src={src} controls autoPlay playsInline aria-label={file.name} onError={() => setState('lost')} />
  return (
    // oxlint-disable-next-line outtrue/no-rebuilt-primitives
    <button type="button" className="tst-picture tst-still" aria-label={['Play', file.name, size].filter(Boolean).join(' ')} aria-busy={state === 'loading' || undefined} onClick={() => void play()}>
      <span className="tst-play">{state === 'loading' ? <Spinner size="sm" /> : <Icon name="tstPlay" />}</span>
      <span className="tst-still-name"><span className="tst-other-name">{file.name}</span>{' '}<span>{size}</span></span>
    </button>
  )
}

const OtherFile = ({ file, lost = false }: { file: TestFile; lost?: boolean }) => (
  <div className="tst-other">
    <FileRow file={file} onOpen={() => downloadFile(file)} />
    {lost && <p className="tst-hint">This can’t be shown here. Open it to download it.</p>}
  </div>
)

export function EvidencePicker({ evidence, offline }: { evidence: EvidenceControl; offline: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  const add = (files: Iterable<File> | null) => {
    if (files && !evidence.add(files)) toast(`${MAX_FILES} files is the most for one result`, { tone: 'error' })
  }
  return (
    <div className="tst-attach">
      {evidence.files.length > 0 && (
        <ul className="tst-waiting">
          {evidence.files.map(file => (
            <li key={file.key} data-failed={file.state === 'failed' || undefined}>
              {file.state === 'uploading' ? <ProgressRing size="sm" value={file.progress} label="" /> : <Icon name={file.state === 'failed' ? 'alert' : 'attach'} />}
              <span className="tst-other-name">{file.name}</span>
              {file.error && <span className="tst-other-note">{file.error}</span>}
              <IconButton size="sm" icon="close" label={`Remove ${file.name}`} onClick={() => evidence.remove(file.key)} />
            </li>
          ))}
        </ul>
      )}
      <Button size="sm" icon="attach" disabled={offline} onClick={() => input.current?.click()}>Add evidence</Button>
      <span className="tst-hint">{offline ? 'Files can’t be added while Legan can’t be reached. The result itself can be saved.' : 'Or paste or drop pictures, videos and logs here.'}</span>
      <input ref={input} type="file" multiple hidden aria-label="Evidence files" onChange={e => { add(e.target.files); e.target.value = '' }} />
    </div>
  )
}
