import type { ReactNode } from 'react'
import { Button, Icon } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { QuotedText } from './QuotedText.tsx'
import './icons.ts'
import './thread.css'

export const Shimmer = ({ children, detail = null, still = false, className = '' }: { children?: ReactNode; detail?: ReactNode; still?: boolean; className?: string }) => (
  <p className={'as-shimmer' + (still ? ' is-still' : '') + (detail ? ' has-detail' : '') + (className ? ' ' + className : '')} role="status">
    {detail ? <><span className="as-shimmer-label">{children}</span><span className="as-shimmer-detail">{detail}</span></> : children}
  </p>
)

type Attachment = string | { name: string; open: () => void }

export function AttachedFiles({ files }: { files: readonly Attachment[] }) {
  return files.map((file, i) => typeof file === 'string'
    ? <span className="as-attached" key={i}><Icon name="attach" />{file}</span>
    : <Button className="as-attached" key={i} kind="ghost" icon="attach" onClick={event => { event.currentTarget.focus({ preventScroll: true }); file.open() }}>{file.name}</Button>)
}

export function PromptBubble({ text, files = [], connection, mark = null }: { text: string; files?: readonly Attachment[] | undefined; connection?: string | null | undefined; mark?: ReactNode }) {
  const name = useStore(s => s.connections.find(c => c.id === connection)?.name)
  return (
    <div className="as-bubble">
      {mark}
      <QuotedText text={text} />
      {name && <span className="as-attached"><Icon name="connection" />{name}</span>}
      <AttachedFiles files={files} />
    </div>
  )
}
