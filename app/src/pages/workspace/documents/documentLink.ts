import { safeHref } from './richText.ts'

export function openDocumentLink(href: string | null, onOpenPage: (path: string) => void) {
  const safe = safeHref(href)
  if (!safe) return
  if (safe.startsWith('#/')) onOpenPage(safe.slice(1))
  else if (safe.startsWith('#')) location.hash = safe
  else window.open(safe, '_blank', 'noopener,noreferrer')
}

export function linkUnderFinger(target: Element, pointer: string) {
  if (pointer !== 'touch' && pointer !== 'pen') return null
  const link = target.closest<HTMLAnchorElement>('.ws-b a[href]')
  return link && safeHref(link.getAttribute('href')) ? link : null
}

export function cursorAt(link: Element, selection: Selection | null) {
  if (!link.isConnected || !selection?.rangeCount || !selection.isCollapsed) return false
  const { startContainer, startOffset } = selection.getRangeAt(0)
  const reach = document.createRange()
  reach.selectNode(link)
  const side = reach.comparePoint(startContainer, startOffset)
  if (side < 0) reach.setStart(startContainer, startOffset)
  if (side > 0) reach.setEnd(startContainer, startOffset)
  return reach.toString().replaceAll('\u200b', '') === link.textContent.replaceAll('\u200b', '')
}
