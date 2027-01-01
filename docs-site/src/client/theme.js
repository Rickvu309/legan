(() => {
  let choice = 'system'
  try { choice = localStorage.getItem('legan-docs-theme') || 'system' } catch {}
  const dark = choice === 'dark' || (choice === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.documentElement.dataset.themePref = choice
  const color = document.querySelector('meta[name="theme-color"]')
  const syncColor = () => {
    color.content = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim()
  }
  syncColor()
  document.addEventListener('docs:theme', syncColor)
})()
