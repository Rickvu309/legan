const island = () => import('./island.tsx')

export function setupSearch() {
  let opening = false
  const open = async () => {
    if (opening) return
    opening = true
    try {
      const { openSearch, loadPagefind } = await island()
      openSearch()
      loadPagefind().catch(() => {})
    } finally {
      opening = false
    }
  }
  const warm = () => { island().catch(() => {}) }
  document.querySelectorAll('[data-search-open]').forEach(button => {
    button.addEventListener('click', open)
    button.addEventListener('pointerenter', warm, { once: true })
    button.addEventListener('focus', warm, { once: true })
  })
  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      open()
    }
  })
}
