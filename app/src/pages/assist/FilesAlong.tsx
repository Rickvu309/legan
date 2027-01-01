import { useId } from 'react'
import type { SubagentsFile } from '../../../../shared/index.ts'
import { Button } from '../../design-system/index.ts'
import { openFilePreview } from '../../lib/files/FileView.tsx'
import { visibleText } from '../../lib/hiddenCharacters/hiddenCharacters.ts'
import { FILE_GONE, OUTSIDE } from './filesAlong.ts'
import { HiddenShown } from './FoldedText.tsx'

export function FilesAlong({ files, line }: { files: readonly SubagentsFile[] | undefined; line: (files: readonly SubagentsFile[]) => string }) {
  const id = useId()
  if (!files?.length) return null
  return (
    <div className="ses-files">
      <p className="ses-why" id={id}>{line(files)}</p>
      <ul className="ses-files-list" aria-labelledby={id}>
        {files.map((file, i) => (
          <li key={i}>
            {'closed' in file ? FILE_GONE : <>
              <Button size="sm" variant="ghost" className="ses-files-name" onClick={() => openFilePreview({ fileId: file.id, name: visibleText(file.name) })}><bdi><HiddenShown text={file.name} /></bdi></Button>
              {file.outside && <span className="ses-files-mark">{OUTSIDE}</span>}
            </>}
          </li>
        ))}
      </ul>
    </div>
  )
}
