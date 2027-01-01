import { useMemo, useState } from 'react'
import { Button, Dialog } from '../../../design-system/index.ts'
import { designPreview, drawDesign, type Design } from './designPreview.ts'

const blank = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'"><body></body>`

function Preview({ design }: { design: Design }) {
  return (
    <div role="img" aria-label={[design.title, design.description].filter(Boolean).join('. ')}>
      <iframe title={design.title} aria-hidden="true" tabIndex={-1} className="ed-design-frame" sandbox="allow-same-origin" referrerPolicy="no-referrer" srcDoc={blank} onLoad={event => drawDesign(event.currentTarget, design)} />
    </div>
  )
}

function DesignView({ design }: { design: Design }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Preview design={design} />
      <div className="ed-design-actions"><Button size="sm" onClick={() => setOpen(true)}>Open full size</Button></div>
      {open && <Dialog title={design.title} width="100%" top={16} className="ed-design-dialog" onClose={() => setOpen(false)}><Preview design={design} /></Dialog>}
    </>
  )
}

export function useDesignView(text: string) {
  const design = useMemo(() => designPreview(text), [text])
  const [source, setSource] = useState(!design)
  const label = design ? <>
    <span className="ed-design-name">{design.title}</span>
    <Button size="sm" kind="ghost" onClick={() => setSource(!source)}>{source ? 'Preview' : 'Code'}</Button>
  </> : <span className="ed-code-lang">{design === null ? 'Preview unavailable. Use static HTML with a title and local styles only.' : 'Plaintext'}</span>
  const preview = design && !source ? <DesignView key={text} design={design} /> : null
  return { label, preview }
}
