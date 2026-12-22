const KEY = 'legan-docs-theme'
type Choice = 'light' | 'dark' | 'system'

const media = matchMedia('(prefers-color-scheme: dark)')
const desktop = matchMedia('(min-width: 768px)')

function applyTheme(choice: Choice) {
  const dark = choice === 'dark' || (choice === 'system' && media.matches)
  const root = document.documentElement
  root.dataset.theme = dark ? 'dark' : 'light'
  root.dataset.themePref = choice
  document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === choice))
  })
  document.querySelectorAll<HTMLSourceElement>('source[data-theme-source]').forEach(source => {
    source.media = dark ? 'all' : 'not all'
  })
  document.dispatchEvent(new CustomEvent('docs:theme', { detail: { choice, dark } }))
}

function setupTheme() {
  const stored = (document.documentElement.dataset.themePref as Choice | undefined) ?? 'system'
  applyTheme(stored)
  document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]').forEach(button => {
    button.addEventListener('click', () => {
      const choice = button.dataset.themeChoice as Choice
      try {
        if (choice === 'system') localStorage.removeItem(KEY)
        else localStorage.setItem(KEY, choice)
      } catch {}
      applyTheme(choice)
    })
  })
  media.addEventListener('change', () => applyTheme((document.documentElement.dataset.themePref as Choice) ?? 'system'))
}

const focusable = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), summary')].filter(el => el.offsetParent !== null || el === document.activeElement)

function setupSidebar() {
  const toggle = document.querySelector<HTMLButtonElement>('[data-sidebar-toggle]')
  const sidebar = document.getElementById('docs-sidebar')
  const scrim = document.querySelector<HTMLElement>('[data-sidebar-scrim]')
  const close = sidebar?.querySelector<HTMLButtonElement>('[data-sidebar-close]')
  if (!sidebar) return
  const scroller = sidebar.querySelector<HTMLElement>('.docs-sidebar-scroll')
  const active = sidebar.querySelector<HTMLElement>('[aria-current="page"]')
  if (scroller && active) {
    const top = active.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    if (top > scroller.clientHeight - 48) scroller.scrollTop = top - scroller.clientHeight / 2
  }
  if (!toggle) return
  const isOpen = () => toggle.getAttribute('aria-expanded') === 'true'
  const set = (open: boolean, restore = true) => {
    if (open === isOpen()) return
    toggle.setAttribute('aria-expanded', String(open))
    sidebar.classList.toggle('is-open', open)
    scrim?.classList.toggle('is-open', open)
    document.body.classList.toggle('docs-sidebar-open', open)
    document.querySelectorAll('.docs-header, .docs-skip, #docs-main, .docs-outline').forEach(el => el.toggleAttribute('inert', open))
    if (open) {
      const target = sidebar.querySelector<HTMLElement>('[aria-current="page"]') ?? close ?? focusable(sidebar)[0]
      requestAnimationFrame(() => target?.focus())
    } else {
      if (restore) toggle.focus()
    }
  }
  toggle.addEventListener('click', () => set(!isOpen()))
  close?.addEventListener('click', () => set(false))
  scrim?.addEventListener('click', () => set(false))
  document.addEventListener('keydown', event => {
    if (!isOpen()) return
    if (event.key === 'Escape') {
      event.preventDefault()
      set(false)
      return
    }
    if (event.key !== 'Tab') return
    const items = focusable(sidebar)
    if (!items.length) return
    const first = items[0], last = items[items.length - 1]
    const active = document.activeElement as HTMLElement | null
    if (!active || !sidebar.contains(active)) {
      event.preventDefault()
      first.focus()
    } else if (event.shiftKey && active === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      first.focus()
    }
  })
  desktop.addEventListener('change', event => { if (event.matches) set(false, false) })
}

function setupOutline() {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('.docs-outline .outline-link')]
  const idOf = (link: HTMLAnchorElement) => decodeURIComponent(link.hash.slice(1))
  if (!links.length) return
  const headings = links
    .map(link => document.getElementById(idOf(link)))
    .filter((el): el is HTMLElement => !!el)
  if (!headings.length) return
  let current = ''
  const mark = (id: string) => {
    if (id === current) return
    current = id
    for (const link of links) {
      const on = idOf(link) === id
      link.classList.toggle('is-active', on)
      if (on) link.setAttribute('aria-current', 'location')
      else link.removeAttribute('aria-current')
    }
  }
  let frame = 0
  const update = () => {
    frame = 0
    const offset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--docs-top')) || 100
    const line = offset + 72
    const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4
    let id = headings[0].id
    if (atEnd) id = headings[headings.length - 1].id
    else for (const heading of headings) {
      if (heading.getBoundingClientRect().top <= line) id = heading.id
      else break
    }
    mark(id)
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
  addEventListener('scroll', schedule, { passive: true })
  addEventListener('resize', schedule, { passive: true })
  addEventListener('hashchange', schedule)
  update()
}

function setupKeys() {
  const mac = /mac|iphone|ipad/i.test(navigator.platform)
  const [from, to] = mac ? ['Ctrl', '⌘'] : ['⌘', 'Ctrl']
  document.querySelectorAll('.docs-header kbd').forEach(kbd => {
    if (kbd.textContent === from && !kbd.querySelector('*')) kbd.textContent = to
  })
}

export function setupPage() {
  setupTheme()
  setupSidebar()
  setupOutline()
  setupKeys()
}
