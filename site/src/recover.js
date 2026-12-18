(() => {
  const APP = '/assets/app/'
  const KEY = 'legan-recovery'
  const GAPS_MS = [1000, 2000, 3000, 4000, 5000, 6000, 9000]
  const EPISODE_MS = 60000
  const GIVE_UP_MS = 600000
  const PROBE_MS = 5000
  const IMPORT_FAILED = /dynamically imported module|Importing a module script failed/i
  const SAYS = {
    updating: { title: 'Updating Legan…', text: 'This takes a few seconds.' },
    stuck: { title: 'Legan didn’t finish updating', text: 'Reload to try again.', reload: true },
    offline: { title: 'Legan can’t be reached', text: 'Check your connection, then reload.', reload: true },
  }
  let started = false

  const fromApp = address => {
    try {
      return new URL(address, location.href).pathname.startsWith(APP)
    } catch {
      return false
    }
  }

  const read = () => {
    try {
      const state = JSON.parse(sessionStorage.getItem(KEY)) || {}
      const now = Date.now()
      if (state.gaveUp && now - state.gaveUp < GIVE_UP_MS) return state
      if (!state.last || now - state.last > EPISODE_MS) return { tries: 0 }
      return { tries: state.tries || 0, last: state.last }
    } catch {
      return null
    }
  }

  const write = state => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(state))
      return true
    } catch {
      return false
    }
  }

  const reachable = async () => {
    if (navigator.onLine === false) return false
    try {
      await fetch('/version.json', { cache: 'no-store', signal: AbortSignal.timeout(PROBE_MS) })
      return true
    } catch {
      return false
    }
  }

  const show = kind => {
    const root = document.getElementById('root')
    if (!root || [...root.children].some(child => !child.hasAttribute('data-recover'))) return
    const says = SAYS[kind]
    const page = document.createElement('main')
    page.setAttribute('data-recover', kind)
    page.style.height = '100%'
    page.innerHTML = '<div class="empty"><div class="empty-col" role="status"><h2 class="empty-title"></h2><p class="empty-text"></p></div></div>'
    page.querySelector('h2').textContent = says.title
    page.querySelector('p').textContent = says.text
    if (says.reload) {
      const actions = document.createElement('div')
      actions.className = 'empty-acts'
      actions.innerHTML = '<button type="button" class="btn primary md">Reload</button>'
      actions.firstChild.addEventListener('click', () => location.reload())
      page.querySelector('.empty-col').append(actions)
    }
    root.replaceChildren(page)
    page.querySelector('button')?.focus()
  }

  const whenReady = action => {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', action, { once: true })
    else action()
  }

  const recover = async () => {
    if (started) return
    started = true
    const state = read()
    if (!state) return whenReady(() => show('stuck'))
    if (state.gaveUp) return whenReady(() => show('stuck'))
    if (!(await reachable())) {
      addEventListener('online', () => location.reload(), { once: true })
      return whenReady(() => show('offline'))
    }
    if (state.tries >= GAPS_MS.length) {
      write({ gaveUp: Date.now() })
      return whenReady(() => show('stuck'))
    }
    if (!write({ tries: state.tries + 1, last: Date.now() })) return whenReady(() => show('stuck'))
    whenReady(() => show('updating'))
    setTimeout(() => location.reload(), GAPS_MS[state.tries])
  }

  addEventListener('error', event => {
    const element = event.target
    if (element instanceof HTMLScriptElement && fromApp(element.src)) recover()
    else if (element instanceof HTMLLinkElement && element.rel === 'stylesheet' && fromApp(element.href)) recover()
  }, true)
  addEventListener('vite:preloadError', recover)
  addEventListener('unhandledrejection', event => {
    if (IMPORT_FAILED.test(String(event.reason?.message ?? ''))) recover()
  })
})()
