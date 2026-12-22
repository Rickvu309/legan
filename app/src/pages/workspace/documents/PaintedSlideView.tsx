import { memo, useLayoutEffect, useRef } from 'react'
import type { PaintedSlide } from '../../../../../shared/index.ts'
import './pageFont.css'
import './PaintedSlideView.css'

const PAGE = `
.page {
  all: initial;
  display: block;
  position: absolute;
  left: 0;
  top: 0;
  width: 1920px;
  height: 1080px;
  transform-origin: 0 0;
  transform: scale(tan(atan2(100cqw, 1920px)));
}
`

let sheet: CSSStyleSheet | null = null

function pageSheet() {
  if (sheet) return sheet
  sheet = new CSSStyleSheet()
  sheet.replaceSync(PAGE)
  return sheet
}

function pageOf(html: string) {
  const parsed = new DOMParser().parseFromString(`<div class="page">${html}</div>`, 'text/html').body.firstElementChild!
  const styles = [...parsed.querySelectorAll('*')].map(el => {
    const style = el.getAttribute('style')
    el.removeAttribute('style')
    return style
  })
  const page = document.importNode(parsed, true)
  page.querySelectorAll<HTMLElement | SVGElement>('*').forEach((el, i) => { if (styles[i]) el.style.cssText = styles[i] })
  return page
}

type Props = { slide: PaintedSlide; label?: string | undefined; className?: string | undefined }

export const PaintedSlideView = memo(function PaintedSlideView({ slide, label = '', className = '' }: Props) {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: 'open' })
    root.adoptedStyleSheets = [pageSheet()]
    root.replaceChildren(pageOf(slide.html))
  }, [slide.html])
  return <div ref={host} className={'ps ' + className} role={label ? 'group' : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : true} />
})
