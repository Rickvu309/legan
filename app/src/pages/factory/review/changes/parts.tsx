import { useState } from 'react'
import { Button, copyWithToast, Dialog } from '../../../../design-system/index.ts'
import { safeEnd, visibleParts, visibleText } from './parse.ts'

const PATH_LIMIT = 300
const BLOCK = 4_000

export function shortPath(path: string): string {
  if (path.length <= PATH_LIMIT) return path
  return path.slice(0, safeEnd(path, 80)) + '…' + path.slice(safeEnd(path, path.length - 200))
}

export function VisibleText({ text, lines = false }: { text: string; lines?: boolean }) {
  const parts = visibleParts(text, { lines })
  if (parts.length === 1 && !parts[0]!.hidden) return text
  return parts.map((part, i) => part.hidden ? <span key={i} className="fac-cg-hidden-char">{part.text}</span> : part.text)
}

export function FilePath({ path }: { path: string }) {
  const short = shortPath(path)
  const at = short.lastIndexOf('/', short.length - 2) + 1
  const name = <bdi className="fac-cg-path-name"><VisibleText text={short.slice(at)} /></bdi>
  const folder = at > 0 && <bdi className="fac-cg-path-folder"><VisibleText text={short.slice(0, at)} /></bdi>
  return (
    <>
      <span className="sr-only">{visibleText(short)}</span>
      <span className="fac-cg-path" aria-hidden="true">{folder}{name}</span>
    </>
  )
}

export const RenamedFrom = ({ path }: { path: string }) => <><FilePath path={path} /><span className="fac-cg-arrow" aria-hidden="true">→</span><span className="sr-only"> to </span></>

export function ChangeCounts({ added, removed }: { added: number | null; removed: number | null }) {
  if (added == null && removed == null) return <span className="diffv-counts fac-cg-binary">Binary</span>
  return (
    <span className="diffv-counts">
      {!!added && <span className="diffv-plus"><span aria-hidden="true">+{added.toLocaleString('en-US')}</span><span className="sr-only"> {added} added</span></span>}
      {!!removed && <span className="diffv-minus"><span aria-hidden="true">−{removed.toLocaleString('en-US')}</span><span className="sr-only"> {removed} removed</span></span>}
    </span>
  )
}

function blocksOf(text: string): string[] {
  const blocks: string[] = []
  for (let at = 0; at < text.length;) {
    const end = safeEnd(text, at + BLOCK)
    blocks.push(text.slice(at, end))
    at = end
  }
  return blocks
}

export type WholeLine = { title: string; text: string }

export function WholeLineDialog({ line, onClose }: { line: WholeLine; onClose: () => void }) {
  const [blocks] = useState(() => blocksOf(line.text))
  return (
    <Dialog title={<VisibleText text={line.title} />} width={880} onClose={onClose}
      footer={<Button onClick={() => void copyWithToast(visibleText(line.text), 'Line copied')}>Copy line</Button>}>
      <div className="dialog-body fac-cg-whole" tabIndex={0} role="region" aria-label="Whole line">
        {blocks.map((block, i) => <div key={i} className="fac-cg-whole-block"><VisibleText text={block} /></div>)}
      </div>
    </Dialog>
  )
}
