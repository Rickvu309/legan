export function setupSearch() {
  const dialog = document.querySelector<HTMLDialogElement>('[data-search-dialog]')
  if (!dialog) return
  const open = () => { if (!dialog.open) dialog.showModal() }
  document.querySelectorAll('[data-search-open]').forEach(button => button.addEventListener('click', open))
  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      open()
    }
  })
}
