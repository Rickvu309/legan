(() => {
  const APP = '/assets/app/'
  const KEY = 'legan-recovered-at'
  const QUIET_MS = 60000
  const SETTLE_MS = 1500
  const IMPORT_FAILED = /dynamically imported module|Importing a module script failed/i
  let started = false

  const fromApp = address => {
    try {
      return new URL(address, location.href).pathname.startsWith(APP)
    } catch {
      return false
    }
  }

  const mayReload = () => {
    try {
      const last = Number(sessionStorage.getItem(KEY)) || 0
      if (Date.now() - last < QUIET_MS) return false
      sessionStorage.setItem(KEY, String(Date.now()))
      return true
    } catch {
      return false
    }
  }

  const explain = () => {
    const root = document.getElementById('root')
    if (!root || root.childElementCount) return
    const page = document.createElement('main')
    page.style.height = '100%'
    page.innerHTML = '<div class="empty"><div class="empty-col"><h2 class="empty-title"></h2><p class="empty-text"></p><div class="empty-acts"><button type="button" class="btn primary md"></button></div></div></div>'
    page.querySelector('h2').textContent = 'Legan didn’t finish loading'
    page.querySelector('p').textContent = 'Check your connection, then reload the page.'
    const button = page.querySelector('button')
    button.textContent = 'Reload'
    button.addEventListener('click', () => location.reload())
    root.append(page)
    button.focus()
  }

  const recover = () => {
    if (started) return
    started = true
    if (mayReload()) setTimeout(() => location.reload(), SETTLE_MS)
    else if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', explain, { once: true })
    else explain()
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
