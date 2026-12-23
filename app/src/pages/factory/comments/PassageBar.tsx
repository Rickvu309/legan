import type { RefObject } from 'react'
import { Button, Tooltip } from '../../../design-system/index.ts'
import type { Picked } from './passage.ts'

type PassageBarProps = { bar: RefObject<HTMLDivElement | null>; picked: Picked; start: number; edge: number; onAsk: (() => void) | undefined; onComment: (() => void) | undefined; onLink: (() => void) | undefined }

const WIDTH = { ask: 104, comment: 104, link: 72 }

export function PassageBar({ bar, picked: { top, right }, start, edge, onAsk, onComment, onLink }: PassageBarProps) {
  const width = (onAsk ? WIDTH.ask : 0) + (onComment ? WIDTH.comment : 0) + (onLink ? WIDTH.link : 0)
  return (
    <div ref={bar} role="toolbar" aria-label="Selected text" className="cmt-bar fade-in" onMouseDown={event => event.preventDefault()}
      style={{ top, left: Math.max(start, Math.min(right - width / 2, edge - width)) }}>
      {onAsk && <Tooltip label="Ask Legan about this" keys="Mod J" side="bottom"><Button size="sm" kind="ghost" icon="agent" aria-keyshortcuts="Meta+J Control+J" onClick={onAsk}>Ask Legan</Button></Tooltip>}
      {onComment && <Tooltip label="Comment on this" keys="Mod Alt M" side="bottom"><Button size="sm" kind="ghost" icon="chat" aria-keyshortcuts="Meta+Alt+M Control+Alt+M" onClick={onComment}>Comment</Button></Tooltip>}
      {onLink && <Tooltip label="Turn into a link" keys="Mod K" side="bottom"><Button size="sm" kind="ghost" icon="link" aria-keyshortcuts="Meta+K Control+K" onClick={onLink}>Link</Button></Tooltip>}
    </div>
  )
}
