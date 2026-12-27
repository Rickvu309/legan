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

const selectChannel = tabs('.thread .segments', (_, panel, previous, direction) => {
  crossfade(previous, panel, direction)
  if (reducedMotion.matches) return
  arrive(panel.querySelector('.request'), 80, 14)
  const typing = panel.querySelector('.typing')
  if (typing) {
    const flash = [0, 1, 1, 1, 1, 0]
    play(typing, flash.map(opacity => ({ opacity })), 760, 220)
    play(typing.previousElementSibling, flash.map(value => ({ opacity: 1 - value })), 760, 220)
    arrive(panel.querySelector('.ticks'), 250, 3, 180)
  }
  arrive(panel.querySelector('.reply'), 900, 12)
  arrive(panel.querySelector('.open-brief, .mail-doc'), 1040, 7)
})

showcase(document.querySelector('.stage--inbox'), [
  [() => selectChannel(document.getElementById('telegram')), 3800],
  [() => selectChannel(document.getElementById('email')), 3800],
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
    document.querySelector('#report p').textContent = firstLine.length > 80 ? firstLine.slice(0, 79).toWellFormed() + '…' : firstLine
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
    const { saveWord } = await import('../../app/src/pages/workspace/documents/documentWord.ts')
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
const live = task.querySelector('.as-live')
const done = task.querySelector('.as-done')
const worked = task.querySelector('.as-worked')
const historySteps = panelFor(worked)
const steps = live.querySelector('.run-steps')
const guideSteps = steps.cloneNode(true)
historySteps.append(steps.cloneNode(true))
task.querySelector('#art-guide h4').after(guideSteps)

const selectArtifact = tabs('.as-art-tabs .segments', (_, panel, previous, direction) => {
  crossfade(previous, panel, direction)
})

function disclose(open) {
  worked.setAttribute('aria-expanded', open)
  historySteps.hidden = !open
  task.querySelector('.as-answer').hidden = open
}

worked.addEventListener('click', () => {
  disclose(historySteps.hidden)
  arrive(historySteps.hidden ? task.querySelector('.as-answer') : historySteps, 0, 6, 220)
})

function setRunState(running) {
  live.hidden = !running
  done.hidden = running
  const review = task.querySelector('.review-draft')
  if (running) {
    task.setAttribute('aria-busy', 'true')
    review.setAttribute('aria-disabled', 'true')
  } else {
    task.removeAttribute('aria-busy')
    review.removeAttribute('aria-disabled')
  }
  task.querySelector('.draft-status').textContent = running ? 'Writing' : 'Proposed'
  task.querySelector('.checks span').textContent = running ? 'Running' : 'Passed'
}

function markSteps(active) {
  for (const list of [steps, guideSteps]) {
    Array.from(list.children).forEach((step, index) => {
      const label = index < active ? 'Done' : index === active ? 'Running' : 'Pending'
      step.querySelector('.wsess-step-mark').setAttribute('aria-label', label)
    })
  }
}

let runTimer
function finishRun() {
  clearTimeout(runTimer)
  markSteps(steps.children.length)
  setRunState(false)
}

function replay() {
  clearTimeout(runTimer)
  disclose(false)
  selectArtifact(document.getElementById('overview'))
  if (reducedMotion.matches) return finishRun()
  setRunState(true)
  arrive(live, 0, 8)
  const durations = [900, 1000, 1300]
  function tick(index) {
    if (index === durations.length || reducedMotion.matches) {
      finishRun()
      arrive(done, 0, 9)
      arrive(task.querySelector('.as-widget'), 110, 9)
      return
    }
    markSteps(index)
    runTimer = setTimeout(() => tick(index + 1), durations[index])
  }
  tick(0)
}

task.querySelector('.replay').addEventListener('click', replay)
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches && !live.hidden) finishRun()
})

showcase(task.closest('.stage'), [
  [replay, 6400],
  [() => selectArtifact(document.getElementById('diff')), 3200],
], finishRun)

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
for (const link of document.querySelectorAll('[data-file]')) {
  link.addEventListener('click', event => {
    if (link.hasAttribute('aria-disabled')) return event.preventDefault()
    const id = link.dataset.file
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    const file = document.querySelector(`[aria-controls="${id}"]`)
    browseLibrary()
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
