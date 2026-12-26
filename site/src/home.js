import { crossfade } from './homeMotion.js'

const panelFor = button => document.getElementById(button.getAttribute('aria-controls'))

function tabs(selector, onChange) {
  const list = document.querySelector(selector)
  const buttons = [...list.querySelectorAll('[role="tab"]')]

  function select(tab) {
    const current = buttons.find(button => button.tabIndex === 0)
    const panel = panelFor(tab)
    for (const button of buttons) {
      button.tabIndex = button === tab ? 0 : -1
      button.setAttribute('aria-selected', button === tab)
      panelFor(button).hidden = panelFor(button) !== panel
    }
    panel.setAttribute('aria-labelledby', tab.id)
    onChange(tab, panel, panelFor(current), Math.sign(buttons.indexOf(tab) - buttons.indexOf(current)))
  }

  buttons.forEach(button => button.addEventListener('click', () => {
    if (button.getAttribute('aria-selected') !== 'true') select(button)
  }))
  list.addEventListener('keydown', event => {
    const index = buttons.indexOf(event.target)
    const next = {
      ArrowLeft: buttons.at(index - 1),
      ArrowRight: buttons[(index + 1) % buttons.length],
      Home: buttons[0],
      End: buttons.at(-1),
    }[event.key]
    if (!(next instanceof HTMLButtonElement)) return
    event.preventDefault()
    next.focus()
    if (next !== event.target) select(next)
  })
}

tabs('.thread .segments', (_, panel, previous, direction) => {
  crossfade(previous, panel, direction)
})

const editor = document.querySelector('.editor')
const draft = () => editor.querySelector('.report [role="tabpanel"]:not([hidden])')
const edit = editor.querySelector('.edit')
const highlight = editor.querySelector('.highlight')
const download = editor.querySelector('.export')
const status = editor.querySelector('.history [role="status"]')
const versionLabels = { original: 'First draft', revision: 'Added the pilot details', summary: 'Flagged the budget decision' }

function endEdit() {
  const current = editor.querySelector('[contenteditable]')
  if (!current) return
  current.removeAttribute('contenteditable')
  current.classList.add('edited')
  edit.setAttribute('aria-pressed', 'false')
  edit.querySelector('span').textContent = 'Edit'
}

tabs('.history .segments', (_, panel, previous, direction) => {
  endEdit()
  status.textContent = versionLabels[panel.id]
  highlight.disabled = !panel.querySelector('mark')
  panel.scrollTop = 0
  crossfade(previous, panel, direction)
})

edit.addEventListener('click', () => {
  const current = draft()
  if (current.isContentEditable) {
    endEdit()
    return
  }
  if (!current.classList.contains('edited')) current.replaceChildren(...current.children)
  current.contentEditable = 'plaintext-only'
  edit.setAttribute('aria-pressed', 'true')
  edit.querySelector('span').textContent = 'Done'
  current.focus()
})

editor.addEventListener('input', () => {
  const current = draft()
  versionLabels[current.id] = 'Edited by you'
  status.textContent = versionLabels[current.id]
  highlight.disabled = !current.querySelector('mark')
})

highlight.addEventListener('click', () => {
  highlight.setAttribute('aria-pressed', highlight.getAttribute('aria-pressed') !== 'true')
})

const exportDone = [download.querySelector('.export__done'), editor.querySelector('.announcement')]
const sayDone = text => exportDone.forEach(place => { place.textContent = text })
let resetExport
download.addEventListener('click', async () => {
  if (download.hasAttribute('aria-busy')) return
  const title = editor.querySelector('h4').textContent
  const paragraphs = draft().innerText.split(/\n+/).map(line => line.trim()).filter(Boolean)
  download.setAttribute('aria-busy', 'true')
  try {
    const { saveWord } = await import('../../app/src/pages/workspace/documents/documentWord.ts')
    await saveWord({
      title, runningTitle: title, workspace: 'Kestrel Co',
      blocks: [{ type: 'title', text: title }, ...paragraphs.map(text => ({ type: 'p', text }))],
    })
    clearTimeout(resetExport)
    download.classList.add('confirmed')
    sayDone('Downloaded')
    resetExport = setTimeout(() => {
      download.classList.remove('confirmed')
      sayDone('')
    }, 1800)
  } catch {
    status.textContent = 'Download failed. Try again.'
  } finally {
    download.removeAttribute('aria-busy')
  }
})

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
document.querySelector('.blueprint').addEventListener('click', () => {
  dialog.showModal()
  const view = dialog.querySelector('[role="region"]')
  view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2
  view.scrollTop = 0
})
dialog.addEventListener('click', event => {
  if (event.target === dialog) dialog.close()
})
