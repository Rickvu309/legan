import type { AttemptPicture } from '../../../../../shared/index.ts'
import { StillPicture } from '../../workspace/documents/index.ts'
import { whyNot } from './pictures.ts'

export function Pictures({ pictures }: { pictures: readonly AttemptPicture[] }) {
  return (
    <ul className="fac-at-pictures">
      {pictures.map((one, i) => (
        <li key={i}>
          {one.fileId && <StillPicture picture={{ file: one.fileId, alt: one.alt || one.where, width: one.width ?? 0, height: one.height ?? 0 }} />}
          <span>{one.where}</span>
          {one.left && <span className="fac-at-left">Not given. {whyNot(one.left)}</span>}
        </li>
      ))}
    </ul>
  )
}
