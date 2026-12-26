const menu = document.querySelector('.menu')
const nav = document.getElementById('navigation')
const menuOpen = () => menu.getAttribute('aria-expanded') === 'true'
function setMenu(open) {
  menu.setAttribute('aria-expanded', open)
  if (open) nav.querySelector('a').focus()
}
menu.addEventListener('click', () => setMenu(!menuOpen()))
document.addEventListener('click', event => {
  if (menuOpen() && !menu.contains(event.target)) setMenu(false)
})
document.addEventListener('focusin', event => {
  if (menuOpen() && !nav.contains(event.target) && event.target !== menu) setMenu(false)
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menuOpen()) {
    setMenu(false)
    menu.focus()
  }
})

const dialog = document.querySelector('dialog')
if (dialog) {
  document.querySelector('.blueprint').addEventListener('click', () => {
    dialog.showModal()
    const view = dialog.querySelector('[role="region"]')
    view.scrollLeft = (view.scrollWidth - view.clientWidth) / (document.querySelector('.shot--end') ? 1 : 2)
    view.scrollTop = 0
  })
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close()
  })
}
