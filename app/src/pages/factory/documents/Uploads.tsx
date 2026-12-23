import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Button, Icon, IconButton, ProgressRing } from '../../../design-system/index.ts'
import { ACCEPT } from '../../../lib/files/files.ts'
import { useStore, type AppState } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'

type Upload = AppState['projectUploads'][number]

const NONE: never[] = []
const hasFiles = (event: DragEvent) => [...event.dataTransfer.types].includes('Files')

export function useUploads(project: string) {
  const all = useStore(s => s.projectUploads) ?? NONE
  const input = useRef<HTMLInputElement>(null)
  const depth = useRef(0)
  const [over, setOver] = useState(false)
  useEffect(() => { actions.projectFiles?.resume() }, [])
  const add = (files: Iterable<File>) => actions.projectFiles?.upload(project, files)
  const enter = (step: 1 | -1) => (event: DragEvent) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    depth.current = Math.max(0, depth.current + step)
    setOver(depth.current > 0)
  }
  return {
    uploads: all.filter(one => one.project === project),
    over,
    choose: () => input.current?.click(),
    picker: <input ref={input} type="file" multiple accept={ACCEPT} hidden aria-label="Upload files" onChange={event => {
      add([...event.target.files ?? []])
      event.target.value = ''
    }} />,
    zone: {
      onDragEnter: enter(1),
      onDragLeave: enter(-1),
      onDragOver: (event: DragEvent) => { if (hasFiles(event)) event.preventDefault() },
      onDrop: (event: DragEvent) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        depth.current = 0
        setOver(false)
        add([...event.dataTransfer.files])
      },
    },
  }
}

export function UploadLine({ upload }: { upload: Upload }) {
  const { id, name, error, progress } = upload
  return (
    <div className="fac-doc-upload" role={error ? 'alert' : 'status'}>
      {error ? <Icon name="alertCircle" /> : <ProgressRing size="sm" value={Math.round(progress * 100)} label={`Uploading ${name}`} />}
      <span className="fac-doc-upload-name">{name}</span>
      <span className={error ? 'fac-doc-upload-note is-error' : 'fac-doc-upload-note'}>{error ?? (progress >= 1 ? 'Reading the text…' : 'Uploading…')}</span>
      <IconButton icon="close" size="sm" label={error ? `Dismiss ${name}` : `Cancel upload of ${name}`} onClick={() => actions.projectFiles?.dismiss(id)} />
    </div>
  )
}

export function DropPlace({ onChoose, children }: { onChoose: () => void; children: ReactNode }) {
  return (
    <div className="fac-doc-drop">
      <Icon name="attach" />
      <p>{children}</p>
      <Button size="sm" onClick={onChoose}>Upload files</Button>
    </div>
  )
}
