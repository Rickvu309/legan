import { anchorId } from '../client/anchor.ts'
import './mdx.css'

const TAB_KEY = 'legan-docs-tab'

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
      button.setAttribute('aria-label', done ? 'Copied' : 'Copy failed')
      button.classList.toggle('done', done)
      clearTimeout(timer)
      timer = setTimeout(() => {
        label.textContent = 'Copy'
        button.setAttribute('aria-label', 'Copy code')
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

const readTabChoices = (): string[] => {
  try {
    const value = JSON.parse(localStorage.getItem(TAB_KEY) ?? '[]')
    return Array.isArray(value) ? value.filter(item => typeof item === 'string') : []
  } catch {
    return []
  }
}

const saveTabChoice = (value: string) => {
  try {
    localStorage.setItem(TAB_KEY, JSON.stringify([value, ...readTabChoices().filter(item => item !== value)].slice(0, 12)))
  } catch {}
}

function setupTabs() {
  const groups = [...document.querySelectorAll<HTMLElement>('[data-mdx-tabs]')].map(group => {
    const tabs = [...group.querySelectorAll<HTMLButtonElement>(':scope > [role="tablist"] > [role="tab"]')]
    const select = (value: string, focus = false) => {
      const target = tabs.find(tab => tab.dataset.value === value)
      if (!target) return false
      for (const tab of tabs) {
        const on = tab === target
        tab.setAttribute('aria-selected', String(on))
        tab.tabIndex = on ? 0 : -1
        const panel = document.getElementById(tab.getAttribute('aria-controls') ?? '')
        if (panel) panel.hidden = !on
      }
      if (focus) target.focus()
      return true
    }
    return { group, tabs, select }
  })
  const choose = (value: string, origin: HTMLElement, focus: boolean) => {
    const before = origin.getBoundingClientRect().top
    for (const { group, select } of groups) select(value, focus && group.contains(origin))
    const after = origin.getBoundingClientRect().top
    if (after !== before) window.scrollBy(0, after - before)
    saveTabChoice(value)
  }
  const preferred = readTabChoices()
  for (const { tabs, select } of groups) {
    const value = preferred.find(item => tabs.some(tab => tab.dataset.value === item))
    if (value) select(value)
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => choose(tab.dataset.value ?? '', tab, false))
      tab.addEventListener('keydown', event => {
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
        const next = step ? tabs[(i + step + tabs.length) % tabs.length] : event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length - 1] : null
        if (!next) return
        event.preventDefault()
        choose(next.dataset.value ?? '', next, true)
      })
    })
  }
}

function setupAccordions() {
  document.querySelectorAll<HTMLElement>('[data-mdx-accordion]').forEach(accordion => {
    const trigger = accordion.querySelector<HTMLButtonElement>('.mdx-accordion-trigger')
    const collapse = accordion.querySelector<HTMLElement>('.collapse')
    const chev = accordion.querySelector<HTMLElement>('.mdx-accordion-chev')
    if (!trigger || !collapse) return
    const set = (open: boolean) => {
      trigger.setAttribute('aria-expanded', String(open))
      chev?.classList.toggle('shut', !open)
      collapse.toggleAttribute('data-open', open)
      collapse.toggleAttribute('inert', !open)
    }
    trigger.addEventListener('click', () => set(trigger.getAttribute('aria-expanded') !== 'true'))
    const target = location.hash ? document.getElementById(anchorId(location.hash)) : null
    if (target && accordion.contains(target)) set(true)
  })
}

function setupThemeSources() {
  const apply = () => {
    const dark = document.documentElement.dataset.theme === 'dark'
    document.querySelectorAll<HTMLSourceElement>('.mdx-shot source[data-theme-source]').forEach(source => {
      source.media = dark ? 'all' : 'not all'
    })
  }
  apply()
  document.addEventListener('docs:theme', apply)
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
}

function setupZoom() {
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-mdx-zoom]')
  if (!buttons.length) return
  const dialog = document.createElement('dialog')
  dialog.className = 'mdx-zoom'
  const close = document.createElement('button')
  close.type = 'button'
  close.className = 'mdx-zoom-close'
  close.setAttribute('aria-label', 'Close')
  close.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'
  const image = document.createElement('img')
  image.className = 'mdx-zoom-image'
  dialog.append(close, image)
  document.body.append(dialog)
  close.addEventListener('click', () => dialog.close())
  image.addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close() })
  dialog.addEventListener('close', () => { image.removeAttribute('src') })
  buttons.forEach(button => {
    button.addEventListener('click', () => {
      const shown = button.querySelector('img')
      if (!shown) return
      image.src = shown.currentSrc || shown.src
      image.alt = shown.alt
      dialog.setAttribute('aria-label', shown.alt || 'Screenshot')
      dialog.showModal()
      close.focus()
    })
  })
}

export function setupMdx() {
  setupCodeCopy()
  setupHeadingLinks()
  setupTabs()
  setupAccordions()
  setupThemeSources()
  setupZoom()
}
