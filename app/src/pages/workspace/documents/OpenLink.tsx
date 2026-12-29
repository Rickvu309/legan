import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Button } from '../../../design-system/index.ts'
import { besideText } from './AskSelection.tsx'
import { cursorAt, linkUnderFinger, openDocumentLink } from './documentLink.ts'

type Props = {
  root: RefObject<HTMLElement | null>
  onOpenPage: (path: string) => void
}

export function OpenLink({ root, onOpenPage }: Props) {
  const [at, setAt] = useState<{ link: HTMLAnchorElement; top: number; left: number } | null>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const el = root.current
    if (!el) return undefined
    let pointer = ''
    const place = (link: HTMLAnchorElement) => ({ link, ...besideText(el, link) })
    const down = (e: PointerEvent) => { pointer = e.pointerType }
    const tap = (e: MouseEvent) => {
      if (button.current?.contains(e.target as Node | null)) return
      const link = linkUnderFinger(e.target as Element, pointer)
      pointer = ''
      setAt(link && place(link))
    }
    const read = () => {
      if (button.current && button.current === document.activeElement) return
      setAt(now => now && cursorAt(now.link, getSelection()) ? place(now.link) : null)
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('click', tap)
    document.addEventListener('selectionchange', read)
    window.addEventListener('resize', read)
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('click', tap)
      document.removeEventListener('selectionchange', read)
      window.removeEventListener('resize', read)
    }
  }, [root])

  if (!at) return null
  return (
    <div className="ed-ask fade-in" style={{ top: at.top, left: at.left }}>
      <Button ref={button} size="sm" icon="link" onMouseDown={e => e.preventDefault()}
        onClick={() => { setAt(null); openDocumentLink(at.link.getAttribute('href'), onOpenPage) }}>Open link</Button>
    </div>
  )
}
