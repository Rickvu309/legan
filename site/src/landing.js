import { arrive, crossfade, play, reducedMotion, showcase } from './motion.js'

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
  return select
}

const thread = document.querySelector('.thread')

function sendBrief() {
  if (reducedMotion.matches) return
  arrive(thread.querySelector('.request'), 0, 14)
  arrive(thread.querySelector('.via'), 60, 6)
  const typing = thread.querySelector('.typing')
  play(typing, [{ opacity: 0 }, { opacity: 1, offset: .24 }, { opacity: 1, offset: .85 }, { opacity: 0 }], 640, 130, 'linear')
  typing.querySelectorAll('i').forEach((dot, index) => {
    play(dot, ['0', '-4px', '0', '-4px', '0'].map(y => ({ transform: 'translateY(' + y + ')' })), 470, 175 + index * 55, 'linear')
  })
  arrive(thread.querySelector('.agent span'), 680, 4)
  arrive(thread.querySelector('.reply > p'), 680, 9)
  arrive(thread.querySelector('.attachment'), 795, 15)
}

const selectChannel = tabs('.thread .segments', (tab, panel) => {
  const email = tab.id === 'email'
  panel.querySelector('.via').textContent = email ? 'To task@in.legan.app · 09:14' : 'Sent by Telegram · 09:14'
  panel.querySelector('.request p span:first-child').hidden = email
  panel.querySelector('.request p span:last-child').hidden = !email
  sendBrief()
})

showcase(thread.closest('.stage'), [
  [() => selectChannel(document.getElementById('telegram')), 3320],
  [() => selectChannel(document.getElementById('email')), 3320],
])

const editor = document.querySelector('.editor')
const draft = () => editor.querySelector('.report [role="tabpanel"]:not([hidden])')
const edit = editor.querySelector('.edit')
const highlight = editor.querySelector('.highlight')
const download = editor.querySelector('.export')
const status = editor.querySelector('.history [role="status"]')
const versionLabels = { original: 'First draft', revision: 'Added the figures', summary: 'Tightened the summary' }

function endEdit() {
  const current = editor.querySelector('[contenteditable]')
  if (!current) return
  current.removeAttribute('contenteditable')
  current.classList.add('edited')
  edit.setAttribute('aria-pressed', 'false')
  edit.querySelector('span').textContent = 'Edit'
}

const selectVersion = tabs('.history .segments', (_, panel, previous, direction) => {
  endEdit()
  status.textContent = versionLabels[panel.id]
  highlight.disabled = !panel.querySelector('mark')
  panel.scrollTop = 0
  crossfade(previous, panel, direction)
})

showcase(editor.closest('.stage'), [
  [() => selectVersion(document.getElementById('v1')), 2000],
  [() => selectVersion(document.getElementById('v2')), 2700],
  [() => selectVersion(document.getElementById('v3')), 3300],
])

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

const exportStatus = download.querySelector('[role="status"]')
let resetExport
download.addEventListener('click', async () => {
  const title = editor.querySelector('h4').textContent
  const paragraphs = draft().innerText.split(/\n+/).map(line => line.trim()).filter(Boolean)
  download.disabled = true
  download.setAttribute('aria-busy', 'true')
  try {
    const { saveWord } = await import('../../app/src/pages/workspace/documents/documentWord.js')
    await saveWord({
      title, runningTitle: title, workspace: 'Lotus Hotels',
      blocks: [{ type: 'title', text: title }, ...paragraphs.map(text => ({ type: 'p', text }))],
    })
    clearTimeout(resetExport)
    download.classList.add('confirmed')
    exportStatus.textContent = 'Exported'
    resetExport = setTimeout(() => {
      download.classList.remove('confirmed')
      exportStatus.textContent = ''
    }, 1800)
  } catch {
    status.textContent = 'Export failed. Try again.'
  } finally {
    download.disabled = false
    download.removeAttribute('aria-busy')
  }
})

const task = document.querySelector('.task')
const steps = [...task.querySelectorAll('.steps li')]
const choices = task.querySelectorAll('.answers button')
const output = task.querySelector('.output')
const elapsed = task.querySelector('.elapsed')
const result = task.querySelector('.proposal')
const proposal = document.querySelector('#proposal p')
let generated
let clock

function finishRun() {
  clearInterval(clock)
  clock = undefined
  task.removeAttribute('aria-busy')
  for (const step of steps) step.classList.remove('reading', 'queued')
  const answered = task.querySelector('.answers [aria-pressed="true"]')
  result.hidden = !answered
  output.textContent = answered ? 'Proposal ready' : 'Waiting for your decision'
}

function run(writing) {
  clearInterval(clock)
  if (reducedMotion.matches) {
    elapsed.textContent = ''
    finishRun()
    return
  }
  task.setAttribute('aria-busy', 'true')
  result.hidden = true
  const start = performance.now()
  const deadlines = [510, 920, 1530]
  const duration = writing ? 660 : deadlines.at(-1)
  let current = -1

  function tick() {
    const time = performance.now() - start
    elapsed.textContent = (Math.min(duration, time) / 1000).toFixed(1) + 's'
    if (time >= duration) {
      finishRun()
      return
    }
    const active = writing ? steps.length : deadlines.findIndex(end => time < end)
    if (current === active) return
    current = active
    steps.forEach((step, index) => {
      step.classList.toggle('reading', index === active)
      step.classList.toggle('queued', index > active)
    })
    output.textContent = writing ? 'Writing proposal…' : 'Reading file ' + (active + 1) + ' of ' + steps.length
  }

  tick()
  clock = setInterval(tick, 90)
}

function replay() {
  for (const choice of choices) choice.setAttribute('aria-pressed', 'false')
  run(false)
}

const selectRunner = tabs('.machine .segments', replay)
task.querySelector('.replay').addEventListener('click', replay)
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches && clock) finishRun()
})

function decide(index, automatic = false) {
  const button = choices[index]
  choices.forEach(choice => choice.setAttribute('aria-pressed', button === choice))
  result.querySelector('small').textContent = index === 0 ? 'Budget included' : 'Budget omitted'
  generated = index === 0
    ? 'Two-week pilot. Phase two budget included as listed in the fee schedule.'
    : 'Phase one covers a two-week pilot. We’ll quote phase two separately.'
  if (!automatic) proposal.textContent = generated
  run(true)
}
choices.forEach((button, index) => button.addEventListener('click', () => decide(index)))

showcase(task.closest('.stage'), [
  [() => selectRunner(document.getElementById('claude')), 2850],
  [() => decide(0, true), 3650],
  [() => selectRunner(document.getElementById('codex')), 2850],
  [() => decide(0, true), 3650],
], () => {
  if (clock) finishRun()
})

const preview = document.querySelector('.preview')
function showFile(file) {
  for (const button of file.parentElement.querySelectorAll('.file')) {
    button.setAttribute('aria-pressed', button === file)
  }
  const selected = panelFor(file)
  const previous = preview.querySelector(':scope > div:not([hidden])')
  if (previous === selected) return
  previous.hidden = true
  selected.hidden = false
  const direction = previous.compareDocumentPosition(selected) & Node.DOCUMENT_POSITION_FOLLOWING ? 1 : -1
  crossfade(previous, selected, direction)
  play(preview, [
    { transform: getComputedStyle(preview).transform },
    { transform: `perspective(760px) translateY(-14px) rotateX(7deg) rotateZ(${direction * 1.8}deg)`, offset: .35 },
    { transform: preview.style.transform || 'none' },
  ], 380)
}

const selectClient = tabs('.files .segments', (_, panel) => {
  showFile(panel.querySelector('[aria-pressed="true"]'))
  arrive(panel, 0, 8, 220)
})

const files = [...document.querySelectorAll('.file')]
files.forEach(file => file.addEventListener('click', () => showFile(file)))

function openFile(file) {
  showFile(file)
  const panel = file.parentElement
  if (panel.hidden) selectClient(document.getElementById(panel.getAttribute('aria-labelledby')))
}

const browseLibrary = showcase(preview.closest('.stage'), files.map(file => [() => openFile(file), 2500]))

let destination
function linkToFile(link, id) {
  document.querySelector(link).addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    const file = document.querySelector(`[aria-controls="${id}"]`)
    browseLibrary()
    if (id === 'proposal') proposal.textContent = generated
    openFile(file)
    if (location.hash !== '#library') history.pushState(null, '', '#library')
    document.getElementById('library').scrollIntoView()
    file.focus({ preventScroll: true })
    destination?.disconnect()
    if (reducedMotion.matches) return
    destination = new IntersectionObserver(([entry], observer) => {
      if (entry.intersectionRatio < .95) return
      observer.disconnect()
      if (reducedMotion.matches) return
      file.classList.add('arrived')
      file.addEventListener('animationend', () => file.classList.remove('arrived'), { once: true })
    }, { threshold: .95, rootMargin: '-80px 0px 0px' })
    destination.observe(file)
  })
}

linkToFile('.attachment', 'brief')
linkToFile('.proposal', 'proposal')
