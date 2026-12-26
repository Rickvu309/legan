import { Markdown } from './kit/Markdown.tsx'
import { FileRow, openFilePreview } from '../../lib/files/FileView.tsx'
import { useStore } from '../../lib/store.ts'

const nameOf = (path: string) => path.split('/').at(-1) ?? path

export function LateAnswer({ run }: { run: string }) {
  const late = useStore(s => s.agentRuns?.find(one => one.id === run)?.late)
  if (!late) return null
  const files = late.files.map(({ fileId, path }) => ({ fileId, name: nameOf(path) }))
  return (
    <section className="ses-work" aria-label="Late answer">
      <p className="ses-note">This answer came in after {late.again ? 'you ran the job again' : 'your next message'}.{late.missing && ' Its files were not kept.'}</p>
      {late.text && <div className="ses-response"><Markdown text={late.text} breaks /></div>}
      {files.map(file => <FileRow key={file.fileId} file={file} onOpen={() => openFilePreview(file)} />)}
    </section>
  )
}
