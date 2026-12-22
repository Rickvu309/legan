const KEY = 'legan-docs-theme'
type Choice = 'light' | 'dark' | 'system'

const media = matchMedia('(prefers-color-scheme: dark)')

function applyTheme(choice: Choice) {
  const dark = choice === 'dark' || (choice === 'system' && media.matches)
  const root = document.documentElement
  root.dataset.theme = dark ? 'dark' : 'light'
  root.dataset.themeChoice = choice
  document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === choice))
  })
  document.querySelectorAll<HTMLSourceElement>('source[data-theme-source]').forEach(source => {
    source.media = dark ? 'all' : 'not all'
  })
  document.dispatchEvent(new CustomEvent('docs:theme', { detail: { choice, dark } }))
}

function setupTheme() {
  const stored = (document.documentElement.dataset.themeChoice as Choice | undefined) ?? 'system'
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
  media.addEventListener('change', () => applyTheme((document.documentElement.dataset.themeChoice as Choice) ?? 'system'))
}

function setupSidebar() {
  const toggle = document.querySelector<HTMLButtonElement>('[data-sidebar-toggle]')
  const sidebar = document.getElementById('docs-sidebar')
  if (!toggle || !sidebar) return
  const set = (open: boolean) => {
    toggle.setAttribute('aria-expanded', String(open))
    sidebar.classList.toggle('is-open', open)
    document.body.classList.toggle('docs-sidebar-open', open)
  }
  toggle.addEventListener('click', () => set(toggle.getAttribute('aria-expanded') !== 'true'))
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      set(false)
      toggle.focus()
    }
  })
  matchMedia('(min-width: 768px)').addEventListener('change', event => { if (event.matches) set(false) })
}

export function setupPage() {
  setupTheme()
  setupSidebar()
}
