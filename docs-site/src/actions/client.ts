import './actions.css'

const COPIED_MS = 2000

export function setupActions() {
  const root = document.querySelector<HTMLElement>('[data-page-actions]')
  if (!root) return
  const toggle = root.querySelector<HTMLButtonElement>('[data-actions-toggle]')
  const menu = root.querySelector<HTMLElement>('[role=menu]')
  const copy = root.querySelector<HTMLButtonElement>('[data-copy-markdown]')
  const label = root.querySelector<HTMLElement>('[data-copy-label]')
  const status = root.querySelector<HTMLElement>('[data-copy-status]')
  if (!toggle || !menu || !copy || !label || !status) return
  const items = () => [...menu.querySelectorAll<HTMLElement>('[role=menuitem]')]

  const setOpen = (open: boolean, focus = false) => {
    menu.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    if (open && focus) items()[0]?.focus()
  }
  toggle.addEventListener('click', () => setOpen(menu.hidden))
  toggle.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setOpen(true, true)
    }
  })
  menu.addEventListener('keydown', event => {
    const list = items()
    const at = list.indexOf(document.activeElement as HTMLElement)
    if (event.key === 'Escape') {
      setOpen(false)
      toggle.focus()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      list[(at + (event.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus()
    } else if (event.key === 'Tab') setOpen(false)
  })
  menu.addEventListener('click', () => setOpen(false))
  document.addEventListener('click', event => {
    if (!root.contains(event.target as Node)) setOpen(false)
  })

  let reset = 0
  const show = (text: string) => {
    label.textContent = text
    status.textContent = text
    window.clearTimeout(reset)
    reset = window.setTimeout(() => {
      label.textContent = 'Copy Markdown'
      status.textContent = ''
    }, COPIED_MS)
  }
  copy.addEventListener('click', async () => {
    try {
      const text = fetch(root.dataset.markdown ?? '').then(response => {
        if (!response.ok) throw new Error(String(response.status))
        return response.text()
      })
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(value => new Blob([value], { type: 'text/plain' })) })])
      } else await navigator.clipboard.writeText(await text)
      show('Copied')
    } catch {
      show('Could not copy')
    }
  })
}
