import type { ReactNode } from 'react'
import type { Block, FilesRead } from '../../../../../shared/index.ts'
import { Icon } from '../../../design-system/index.ts'
import { MARK_WORDS, filesLine, markedFiles, type MarkedFile } from './fileMarks.ts'
import './namedFiles.css'

const ICONS: Record<MarkedFile['mark'], ReactNode> = {
  there: <Icon name="check" className="fac-good" />,
  new: <Icon name="plus" />,
  not_found: <Icon name="alert" className="fac-files-lost" />,
  not_looked_up: <Icon name="docRow" />,
}

export function NamedFiles({ body, read, children }: { body: readonly Block[]; read: FilesRead | undefined; children: (list: ReactNode, count: number) => ReactNode }) {
  const files = markedFiles(body, read)
  if (!files.length) return null
  return children(
    <>
      <ul className="fac-files">
        {files.map(({ path, mark }) => <li key={path} data-mark={mark}>{ICONS[mark]}<code>{path}</code><span>{MARK_WORDS[mark]}</span></li>)}
      </ul>
      <p className="fac-note">{filesLine(files, read)}</p>
    </>,
    files.length,
  )
}
