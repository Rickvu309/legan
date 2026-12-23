import type { RefObject } from 'react'
import { Button, Tooltip } from '../../../design-system/index.ts'
import type { Picked } from './passage.ts'

type PassageBarProps = { bar: RefObject<HTMLDivElement | null>; picked: Picked; start: number; edge: number; onAsk: (() => void) | undefined; onComment: (() => void) | undefined }

const WIDTH = { one: 108, both: 204 }

export function PassageBar({ bar, picked: { top, right }, start, edge, onAsk, onComment }: PassageBarProps) {
  const width = onAsk && onComment ? WIDTH.both : WIDTH.one
  return (
    <div ref={bar} role="toolbar" aria-label="Selected text" className="cmt-bar fade-in" onMouseDown={event => event.preventDefault()}
      style={{ top, left: Math.max(start, Math.min(right - width / 2, edge - width)) }}>
      {onAsk && <Tooltip label="Ask Legan about this" keys="Mod J" side="bottom"><Button size="sm" kind="ghost" icon="agent" aria-keyshortcuts="Meta+J Control+J" onClick={onAsk}>Ask Legan</Button></Tooltip>}
      {onComment && <Tooltip label="Comment on this" keys="Mod Alt M" side="bottom"><Button size="sm" kind="ghost" icon="chat" aria-keyshortcuts="Meta+Alt+M Control+Alt+M" onClick={onComment}>Comment</Button></Tooltip>}
    </div>
  )
}
