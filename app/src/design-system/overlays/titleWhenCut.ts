import type { MouseEvent } from 'react'

export function titleWhenCut({ currentTarget: text }: MouseEvent<HTMLElement>): void {
  if (text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight) text.title = text.textContent
  else text.removeAttribute('title')
}
