const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const panelFor = button => document.getElementById(button.getAttribute('aria-controls'))

function reveal(element, delay = 0) {
  element.getAnimations().forEach(animation => animation.cancel())
  if (reducedMotion.matches || document.activeElement.matches(':focus-visible')) return
  element.animate(
    [{ transform: 'translateY(6px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }],
    { duration: 240, delay, easing: 'cubic-bezier(.23, 1, .32, 1)', fill: 'backwards' },
  )
}

reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) document.getAnimations().forEach(animation => animation.cancel())
})

function tabs(selector, onChange) {
  const list = document.querySelector(selector)
  const buttons = [...list.querySelectorAll('[role="tab"]')]

  function select(tab) {
    const panel = panelFor(tab)
    for (const button of buttons) {
      button.tabIndex = button === tab ? 0 : -1
      button.setAttribute('aria-selected', button === tab)
      panelFor(button).hidden = panelFor(button) !== panel
    }
    panel.setAttribute('aria-labelledby', tab.id)
    onChange(tab, panel)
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
    select(next)
  })
  return select
}

tabs('.thread .segments', (tab, panel) => {
  const email = tab.id === 'email'
  panel.querySelector('.via').textContent = email ? 'To task@in.legan.app · 09:14' : 'Sent by Telegram · 09:14'
  panel.querySelector('.request p span:first-child').hidden = email
  panel.querySelector('.request p span:last-child').hidden = !email
  reveal(panel.querySelector('.request'))
  reveal(panel.querySelector('.reply'), 120)
  reveal(panel.querySelector('.attachment'), 230)
})

const editor = document.querySelector('.editor')
const draft = () => editor.querySelector('.report [role="tabpanel"]:not([hidden])')
const edit = editor.querySelector('.edit')
const highlight = editor.querySelector('.highlight')
const download = editor.querySelector('.export')
const status = editor.querySelector('[role="status"]')
const versionLabels = { original: 'First draft', revision: 'Added the figures', summary: 'Tightened the summary' }

function endEdit() {
  const current = editor.querySelector('[contenteditable]')
  if (!current) return
  current.removeAttribute('contenteditable')
  current.classList.add('edited')
  edit.setAttribute('aria-pressed', 'false')
  edit.querySelector('span').textContent = 'Edit'
}

tabs('.history .segments', (_, panel) => {
  endEdit()
  status.textContent = versionLabels[panel.id]
  highlight.disabled = !panel.querySelector('mark')
  panel.scrollTop = 0
  reveal(panel)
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
  if (current.id === 'summary') {
    const firstLine = current.innerText.trim().split('\n')[0]
    document.querySelector('#report p').textContent = firstLine.length > 80 ? firstLine.slice(0, 79) + '…' : firstLine
  }
})

highlight.addEventListener('click', () => {
  highlight.setAttribute('aria-pressed', highlight.getAttribute('aria-pressed') !== 'true')
})

download.addEventListener('click', async () => {
  const title = editor.querySelector('h4').textContent
  const paragraphs = draft().innerText.split(/\n+/).map(line => line.trim()).filter(Boolean)
  download.disabled = true
  try {
    const { saveWord } = await import('../../app/src/pages/workspace/documents/documentWord.js')
    await saveWord({
      title, runningTitle: title, workspace: 'Lotus Hotels',
      blocks: [{ type: 'title', text: title }, ...paragraphs.map(text => ({ type: 'p', text }))],
    })
  } catch {
    status.textContent = 'Export failed. Try again.'
  } finally {
    download.disabled = false
  }
})

const output = document.querySelector('.output')
const choices = document.querySelectorAll('.answers button')
const proposal = document.querySelector('#proposal p')
const preview = document.querySelector('.preview')

tabs('.machine .segments', (tab, panel) => {
  panel.querySelectorAll('li').forEach((step, index) => reveal(step, index * 120))
  reveal(panel.querySelector('.decision'), 340)
  if (!output.classList.contains('ready')) output.textContent = tab.textContent + ' needs your input'
})

choices.forEach((button, index) => button.addEventListener('click', () => {
  choices.forEach(choice => choice.setAttribute('aria-pressed', button === choice))
  document.querySelector('.result a').hidden = false
  output.classList.add('ready')
  output.textContent = index === 0
    ? 'Budget included'
    : 'Budget omitted'
  proposal.textContent = index === 0
    ? 'Two-week pilot. Phase two budget included as listed in the fee schedule.'
    : 'Phase one covers a two-week pilot. We’ll quote phase two separately.'
  reveal(output)
}))

function showFile(file) {
  for (const button of file.parentElement.querySelectorAll('.file')) {
    button.setAttribute('aria-pressed', button === file)
  }
  const selected = panelFor(file)
  for (const sheet of preview.children) sheet.hidden = sheet !== selected
  reveal(selected)
}

const selectClient = tabs('.files .segments', (_, panel) => {
  showFile(panel.querySelector('[aria-pressed="true"]'))
  reveal(panel)
})

document.querySelectorAll('.file').forEach(file => file.addEventListener('click', () => showFile(file)))

function linkToFile(link, id) {
  document.querySelector(link).addEventListener('click', () => {
    const file = document.querySelector(`[aria-controls="${id}"]`)
    selectClient(document.getElementById('minh'))
    showFile(file)
    file.focus({ preventScroll: true })
  })
}

linkToFile('.attachment', 'brief')
linkToFile('.result a', 'proposal')
