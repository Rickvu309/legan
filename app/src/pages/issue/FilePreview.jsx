import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useExit, LeganLogo } from '../../design-system'
export function FilePreview({ file, onClose }) {
  const exitRef = useExit([[null, [{ opacity: 1 }, { opacity: 0 }]]], 150)
  useEffect(() => {
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])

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
    <div ref={exitRef} className="fp" role="dialog" aria-modal="true" aria-label={file.name} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="fp-bar">
        <span className="fp-name">{file.name}</span>
        <span className="spacer" />
        <button className="fp-btn" onClick={download}>Download</button>
        <button className="fp-btn" onClick={onClose}>Close</button>
      </div>
      <div className="fp-page">
        <LeganLogo size={30} />
        <h1>{file.title}</h1>
        <div className="fp-meta">{file.meta.map((m, i) => <span key={i}>{i > 0 && <i>/</i>}{m}</span>)}</div>
        <hr />
        {file.sections.map(s => <section key={s.h}><h2>{s.h}</h2><p>{s.p}</p></section>)}
        <footer><span>Minh Corp</span><span>1 / 1</span></footer>
      </div>
    </div>,
    document.body)
}
