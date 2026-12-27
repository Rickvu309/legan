import { Button } from '../../../design-system/index.ts'
import type { OpenEdit } from './slideEdits.ts'
import './EditNotice.css'

type NoticeProps = { entry: Pick<OpenEdit, 'status' | 'reason'>; gone?: boolean; moved?: boolean; noun?: 'text' | 'chart'; onSave?: (() => void) | undefined; onClose: () => void }

export function EditNotice({ entry, gone = false, moved = false, noun = 'text', onSave, onClose }: NoticeProps) {
  if (entry.status !== 'changed' && entry.status !== 'failed') return null
  if (gone || moved) {
    return (
      <div className="se-notice" role="alert">
        <p>{gone ? `This ${noun} is no longer on the slide.` : 'This chart has other categories now, so your numbers aren’t saved. Close it, then open it again to change them.'}</p>
        <div><Button size="sm" onClick={onClose}>Close</Button></div>
      </div>
    )
  }
  const changed = entry.status === 'changed'
  return (
    <div className="se-notice" role="alert">
      <p>{changed ? `This ${noun} changed while you were editing.` : entry.reason}</p>
      <div>
        {onSave && <Button size="sm" kind="primary" onClick={onSave}>{changed ? 'Save mine' : 'Try again'}</Button>}
        <Button size="sm" onClick={onClose}>{changed ? 'Use theirs' : 'Discard'}</Button>
      </div>
    </div>
  )
}
