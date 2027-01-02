import { useRef } from 'react'
import type { MaxPictureBytes, ReviewPicture } from '../../../../../shared/index.ts'
import { Button, Icon, IconButton, ProgressRing, toast } from '../../../design-system/index.ts'
import { StillPicture } from '../../workspace/documents/index.ts'
import { MAX_FILES, type EvidenceControl } from '../tests/evidence.ts'

const MOST_BYTES: MaxPictureBytes = 10_000_000
const TAKEN = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

export function addShots(shots: EvidenceControl, picked: Iterable<File>): void {
  const all = [...picked]
  const fit = all.filter(file => TAKEN.includes(file.type) && file.size <= MOST_BYTES)
  if (fit.length < all.length) toast('Add a PNG, JPEG, GIF or WebP picture of up to 10 MB', { tone: 'error' })
  if (fit.length && !shots.add(fit)) toast(`${MAX_FILES} pictures is the most for one request`, { tone: 'error' })
}

const Shot = ({ fileId, name }: ReviewPicture) => <StillPicture picture={{ file: fileId, alt: name, width: 0, height: 0 }} />

export function AskedPictures({ pictures }: { pictures: readonly ReviewPicture[] | undefined }) {
  if (!pictures?.length) return null
  return <ul className="fac-rv-shots" aria-label="Pictures with the change request">{pictures.map(one => <li key={one.fileId}><Shot {...one} /></li>)}</ul>
}

export function ShotPicker({ shots }: { shots: EvidenceControl }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      {shots.files.length > 0 && (
        <ul className="fac-rv-shots" aria-label="Pictures with the change request">
          {shots.files.map(file => (
            <li key={file.key}>
              {file.state === 'ready' && file.fileId ? <Shot fileId={file.fileId} name={file.name} /> : file.state === 'uploading' ? <ProgressRing size="sm" value={file.progress} label="" /> : <Icon name="alert" />}
              <span className="fac-rv-shot-name"><span title={file.name}>{file.name}</span><IconButton size="sm" icon="close" label={`Remove ${file.name}`} onClick={() => shots.remove(file.key)} /></span>
              {file.error && <span role="alert">{file.error}</span>}
            </li>
          ))}
        </ul>
      )}
      <Button type="button" kind="ghost" size="sm" icon="attach" onClick={() => input.current?.click()}>Add a picture</Button>
      <input ref={input} type="file" multiple hidden accept={TAKEN.join()} aria-label="Pictures for the change request" onChange={event => { addShots(shots, event.target.files ?? []); event.target.value = '' }} />
      {shots.files.length > 0 && <p className="fac-rv-hint">The agent gets them with your note. They don’t go on the pull request.</p>}
    </>
  )
}
