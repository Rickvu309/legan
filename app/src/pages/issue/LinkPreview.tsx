import { createPortal } from 'react-dom'
import { Button, DURATION, useExit, useLayer, LeganLogo } from '../../design-system/index.ts'
import type { IssueFilePreview } from '../../../../shared/index.ts'
export function LinkPreview({ file, onClose }: { file: IssueFilePreview; onClose: () => void }) {
  const exitRef = useExit<HTMLDivElement>([[null, [{ opacity: 1 }, { opacity: 0 }]]], DURATION.base)
  useLayer(exitRef, { modal: true, onDismiss: onClose })

  const download = () => {
    const body = [file.title, file.meta.join(' / '), '', ...file.sections.flatMap(s => [s.h, s.p, ''])].join('\n')
    const url = URL.createObjectURL(new Blob([body], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = file.name.replace(/\.pdf$/, '') + '.txt'
    a.click()
    URL.revokeObjectURL(url)
  }

  return createPortal(
    <div ref={exitRef} tabIndex={-1} className="fp fade-in" role="dialog" aria-modal="true" aria-label={file.name} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="fp-bar">
        <span className="fp-name">{file.name}</span>
        <span className="spacer" />
        <Button onClick={download}>Download</Button>
        <Button onClick={onClose}>Close</Button>
      </div>
      <div className="fp-page">
        <LeganLogo size={30} />
        <h1>{file.title}</h1>
        <div className="fp-meta">{file.meta.map((m, i) => <span key={i}>{i > 0 && <i>/</i>}{m}</span>)}</div>
        <hr />
        {file.sections.map(s => <section key={s.h}><h2>{s.h}</h2><p>{s.p}</p></section>)}
        <footer><span>Kestrel Co</span><span>1 / 1</span></footer>
      </div>
    </div>,
    document.body)
}
