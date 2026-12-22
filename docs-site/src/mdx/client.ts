async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function setupCodeCopy() {
  document.querySelectorAll<HTMLElement>('.cblock').forEach(block => {
    const button = block.querySelector<HTMLButtonElement>('.cblock-copy')
    const label = button?.querySelector('[aria-live]')
    if (!button || !label) return
    let timer: ReturnType<typeof setTimeout> | undefined
    button.addEventListener('click', async () => {
      const text = [...block.querySelectorAll('.cblock-text')].map(line => line.textContent?.replace(/\u200b/g, '') ?? '').join('\n')
      const done = await copy(text)
      label.textContent = done ? 'Copied' : 'Copy failed'
      button.classList.toggle('done', done)
      clearTimeout(timer)
      timer = setTimeout(() => {
        label.textContent = 'Copy'
        button.classList.remove('done')
      }, 1600)
    })
  })
}

function setupHeadingLinks() {
  document.querySelectorAll<HTMLAnchorElement>('[data-copy-link]').forEach(link => {
    link.addEventListener('click', () => { copy(link.href) })
  })
}

function setupTabs() {
  document.querySelectorAll<HTMLElement>('[data-docs-tabs]').forEach(group => {
    const tabs = [...group.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    const select = (tab: HTMLButtonElement, focus = false) => {
      for (const other of tabs) {
        const on = other === tab
        other.setAttribute('aria-selected', String(on))
        other.tabIndex = on ? 0 : -1
        const panel = document.getElementById(other.getAttribute('aria-controls') ?? '')
        if (panel) panel.hidden = !on
      }
      if (focus) tab.focus()
    }
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => select(tab))
      tab.addEventListener('keydown', event => {
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
        if (step) select(tabs[(i + step + tabs.length) % tabs.length], true)
        if (event.key === 'Home') select(tabs[0], true)
        if (event.key === 'End') select(tabs[tabs.length - 1], true)
      })
    })
  })
}

export function setupMdx() {
  setupCodeCopy()
  setupHeadingLinks()
  setupTabs()
}
