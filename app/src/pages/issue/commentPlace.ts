type Look = { focus: boolean; answered: boolean }

export const commentPath = (issue: string, comment?: string): string => '/issue/' + issue + (comment ? '?comment=' + encodeURIComponent(comment) : '')

const typing = (): boolean => !!document.activeElement?.matches('input, textarea, [contenteditable]:not([contenteditable=false])')

function show(list: HTMLElement, comment: string, focus: boolean): boolean {
  const body = [...list.querySelectorAll<HTMLElement>('[data-comment]')].find(one => one.dataset['comment'] === comment)
  const place = body?.closest<HTMLElement>('.rp, article')
  if (!place) return false
  if (focus && !typing()) {
    place.tabIndex = -1
    place.dataset['pointed'] = ''
    place.focus({ preventScroll: true })
    place.addEventListener('blur', () => { delete place.dataset['pointed'] }, { once: true })
  }
  const tall = place.getBoundingClientRect().height > globalThis.innerHeight / 2
  place.scrollIntoView({ block: tall ? 'start' : 'center', behavior: 'instant' })
  return true
}

export function commentSeeker() {
  let settled: string | null = null
  let sought: string | null = null
  return {
    look(list: HTMLElement | null, comment: string | undefined, { focus, answered }: Look): 'settled' | 'waiting' {
      sought = comment ? `${focus} ${comment}` : null
      if (!comment || !list) settled = null
      else if (settled !== sought && (show(list, comment, focus) || answered)) settled = sought
      return settled === sought ? 'settled' : 'waiting'
    },
    giveUp() { settled = sought },
  }
}
