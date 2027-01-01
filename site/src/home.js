const q = (selector) => document.querySelector(selector)
const tabs = [...document.querySelectorAll('.tab')]
const suite = q('#suite'),
  model = q('.model')
let current = 0,
  openProduct = 0

const hero = q('.hero')
const scene = q('.scene')
const sizes = q('.pic').sizes
const reduced = matchMedia('(prefers-reduced-motion:reduce)')
let pending
function prepare(tab) {
  if (pending?.dataset.photo === tab.dataset.photo) return pending
  const image = new Image()
  image.className = 'pic'
  image.dataset.photo = tab.dataset.photo
  image.alt = tab.dataset.alt
  image.sizes = sizes
  image.srcset = tab.dataset.srcset
  image.src = tab.dataset.src
  pending = image
  return image
}
async function switchPhoto(tab) {
  if (scene.lastElementChild.dataset.photo === tab.dataset.photo) return
  const image = prepare(tab)
  try {
    await image.decode()
  } catch {
    if (pending === image) pending = null
    return
  }
  if (tabs[current] !== tab || image.isConnected) return
  const previous = [...scene.children]
  previous.forEach(el => el.setAttribute('aria-hidden', 'true'))
  scene.append(image)
  await Promise.allSettled(image.getAnimations().map(animation => animation.finished))
  previous.forEach(el => el.remove())
}
function show(index, keyboard = false) {
  const tab = tabs[index]
  if (current === index) return switchPhoto(tab)
  const { first, second, intro } = tab.dataset
  current = index
  hero.dataset.i = index
  switchPhoto(tab)
  q('h1').replaceChildren(first, document.createElement('br'), second)
  q('.opening p').textContent = intro
  q('.actions span').textContent = 'Explore ' + tab.querySelector('strong').textContent
  tabs.forEach((button, i) => button.setAttribute('aria-pressed', index === i))
  if (!keyboard && !reduced.matches) {
    for (const el of hero.querySelectorAll('h1, .opening p, .actions span')) {
      el.getAnimations().forEach(animation => animation.cancel())
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' })
    }
  }
}

for (const button of document.querySelectorAll('[data-show]')) {
  const index = Number(button.dataset.show)
  let warm
  button.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse' && !navigator.connection?.saveData && index !== current) {
      warm = setTimeout(() => prepare(tabs[index]), 140)
    }
  })
  button.addEventListener('pointerleave', () => clearTimeout(warm))
  button.addEventListener('click', event => {
    clearTimeout(warm)
    button.closest('dialog')?.close()
    show(index, !event.detail)
    if (!button.matches('.tab')) window.scrollTo({ top: 0, behavior: reduced.matches ? 'instant' : 'smooth' })
  })
}
for (const button of document.querySelectorAll('[data-select]')) {
  button.addEventListener('click', () => selectProduct(Number(button.dataset.select)))
}
for (const button of document.querySelectorAll('[data-dialog],[data-explore]')) {
  button.setAttribute('aria-haspopup', 'dialog')
  button.addEventListener('click', () => {
    const panel = document.getElementById(button.dataset.dialog ?? `product-${current}`)
    panel.showModal()
    panel.scrollTop = 0
  })
}
for (const popup of document.querySelectorAll('dialog')) {
  popup.querySelector('[data-close]').addEventListener('click', () => popup.close())
  popup.addEventListener('click', (event) => {
    const r = popup.getBoundingClientRect()
    if (
      event.target.closest('a[href^="#"]') ||
      (event.target === popup &&
        (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom))
    )
      popup.close()
  })
}
for (const button of document.querySelectorAll('[data-tour]')) {
  button.addEventListener('click', () => {
    button.closest('dialog')?.close()
    window.scrollTo({ top: pinnedStart + (travel * current) / 3, behavior: reduced.matches ? 'instant' : 'smooth' })
    controls[current].focus({ preventScroll: true })
  })
}
const plates = Array.from(document.querySelectorAll('.tile'))
const controls = Array.from(document.querySelectorAll('.switch'))
const tour = q('#tour')
const positions = [
  [0, 36, 55, 74],
  [0, 25, 57, 74],
  [0, 16, 44, 75],
  [0, 14, 28, 75],
]
const clamp = (n) => Math.min(1, Math.max(0, n))
const ease = (n) => n * n * (3 - 2 * n)
let lastStep = -1, lastEnter = -1
let pinnedStart = 0,
  travel = 0
function activate(i) {
  openProduct = i
  model.dataset.active = i
  plates.forEach((plate, k) => {
    plate.querySelector('button').setAttribute('aria-pressed', k === i)
    controls[k].setAttribute('aria-expanded', k === i)
  })
}
function draw(step) {
  const a = Math.floor(step),
    b = Math.min(a + 1, 3)
  const mix = ease(clamp((step - a - 0.15) / 0.7))
  plates.forEach((el, k) => {
    const shift = positions[a][k] * (1 - mix) + positions[b][k] * mix
    const focus = (a === k ? 1 - mix : 0) + (b === k ? mix : 0)
    el.firstElementChild.style.transform = `translate3d(${k === 0 ? 0 : -4.1 * focus}%, ${shift}%, 0)`
  })
}
function unfold() {
  const y = window.scrollY
  const exposure = clamp((y + innerHeight - tour.offsetTop) / (suite.offsetHeight * 0.86))
  const enter = reduced.matches ? 0 : 1 - ease(exposure)
  if (lastEnter !== enter) {
    plates.forEach((plate, i) => {
      plate.style.transform = `translateY(${enter * (49 - i * 16)}%)`
    })
    lastEnter = enter
  }
  const step = 3 * clamp((y - pinnedStart) / travel)
  const nearest = Math.round(step)
  if (nearest !== openProduct) activate(nearest)
  if (Math.abs(lastStep - step) > 0.00001) {
    draw(reduced.matches ? nearest : step)
    lastStep = step
  }
}
function measureTour() {
  const overhang = Math.max(0, suite.offsetHeight - innerHeight)
  suite.style.top = -overhang + 'px'
  pinnedStart = tour.offsetTop + overhang
  travel = Math.max(1, tour.offsetHeight - suite.offsetHeight)
  unfold()
}
function selectProduct(index) {
  const distance = pinnedStart + (travel * index) / 3
  model.classList.add('choosing')
  clearTimeout(selectProduct.timer)
  selectProduct.timer = setTimeout(() => model.classList.remove('choosing'), 460)
  window.scrollTo({ top: distance, behavior: 'instant' })
  unfold()
}
addEventListener('scroll', unfold, { passive: true })
addEventListener('resize', measureTour)
new ResizeObserver(measureTour).observe(suite)
reduced.addEventListener('change', () => {
  lastStep = -1
  unfold()
})
document.addEventListener('keydown', (e) => {
  if (
    document.querySelector('dialog[open]') ||
    suite.getBoundingClientRect().bottom < innerHeight * 0.5 ||
    q('#work').contains(document.activeElement) ||
    e.metaKey ||
    e.altKey ||
    e.ctrlKey ||
    !['ArrowLeft', 'ArrowRight'].includes(e.key)
  )
    return
  e.preventDefault()
  const direction = e.key === 'ArrowRight' ? 1 : -1
  if (suite.getBoundingClientRect().top < innerHeight * 0.5) {
    selectProduct((openProduct + direction + 4) % 4)
    if (suite.contains(document.activeElement)) controls[openProduct].focus({ preventScroll: true })
  } else {
    show((current + direction + 4) % 4, true)
    if (document.activeElement.matches('.tab')) tabs[current].focus({ preventScroll: true })
  }
})
activate(0)
measureTour()

const finePointer = matchMedia('(hover:hover) and (pointer:fine)')
model.addEventListener('pointermove', event => {
  if (reduced.matches || !finePointer.matches || event.pointerType !== 'mouse') return
  const rect = model.getBoundingClientRect()
  const x = (event.clientX - rect.left) / rect.width - 0.5
  const y = (event.clientY - rect.top) / rect.height - 0.5
  model.style.transform = `perspective(1200px) rotateX(${-5 * y}deg) rotateY(${6 * x}deg)`
})
function resetTilt() {
  model.style.removeProperty('transform')
}
model.addEventListener('pointerleave', resetTilt)
reduced.addEventListener('change', resetTilt)
finePointer.addEventListener('change', resetTilt)

const arrivals = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue
    arrivals.unobserve(entry.target)
    if (!reduced.matches) entry.target.classList.add('arriving')
  }
})
for (const el of document.querySelectorAll('#suite .heading, .sample-top, #faq-title, #start > div')) arrivals.observe(el)

const reader = q('#reader'),
  work = q('#work'),
  volume = q('.volume')
const sheets = Array.from(work.querySelectorAll('.sheet')),
  smallScreen = matchMedia('(max-width:680px)')
const artwork = sheets.map((s) => Array.from(s.querySelectorAll('img')))
let sample = 0,
  flips = []
function pressPage(image, left) {
  const previous = image.parentElement.querySelector('canvas')
  if (previous?.dataset.mobile === String(smallScreen.matches) && previous.dataset.src === image.currentSrc) return
  const paper = document.createElement('canvas')
  paper.dataset.mobile = String(smallScreen.matches)
  paper.dataset.src = image.currentSrc
  paper.width = 1240
  paper.height = 1590
  const g = paper.getContext('2d')
  if (!g) return
  const start = left ? 40 : 0
  const bound = smallScreen.matches
  const wave = (t) => (bound ? 0 : Math.pow(Math.sin(Math.PI * Math.pow(t, 0.57)), 1.6))
  const curve = (t) => wave(t) * (1.13 - 0.45 * t)
  g.save()
  if (!left) {
    g.translate(1240, 0)
    g.scale(-1, 1)
  }
  for (let i = 12; i >= 1; i--) {
    const top = 38 + 2 * i
    const x = 40 - 1.98 * i
    g.beginPath()
    g.moveTo(x, top)
    for (let s = 0; s <= 100; s++) g.lineTo(x + ((1240 - x) * s) / 100, top - 21 * (1 - i / 15) * curve(1 - s / 100))
    for (let s = 100; s >= 0; s--) g.lineTo(x + ((1240 - x) * s) / 100, top + 1497 + 18 * (1 - i / 15) * curve(1 - s / 100))
    g.closePath()
    g.fillStyle = i === 12 ? '#696760' : ['#b8b6ac', '#e8e6dd', '#d0cec1', '#f5f2eb'][i % 4]
    g.fill()
    g.strokeStyle = '#514d4344'
    g.lineWidth = 0.77
    g.stroke()
  }
  g.restore()
  const flat = document.createElement('canvas')
  flat.width = 1200
  flat.height = 1500
  const surface = flat.getContext('2d')
  if (!surface) return
  surface.drawImage(image, 0, 0, flat.width, flat.height)
  for (let x = 0; x < flat.width; x++) {
    const t = left ? 1 - x / 1200 : x / 1200
    const r = curve(t)
    g.drawImage(flat, x, 0, 1, flat.height, x + start, 38 - r * 23, 1, 1500 + r * 44)
  }
  const grad = g.createLinearGradient(left ? 1240 : 0, 0, left ? 40 : 1200, 0)
  const profile = bound
    ? [
        [0, 0.17],
        [0.008, 0.06],
        [0.025, 0.015],
        [0.78, 0.01],
        [0.96, 0.04],
        [0.974, 0.11],
        [0.983, 0.07],
        [1, 0.23],
      ]
    : left
      ? [
          [0, 0.46],
          [0.009, 0.28],
          [0.028, 0.11],
          [0.07, 0.04],
          [0.21, 0],
          [0.55, 0.018],
          [0.86, 0.045],
          [1, 0.075],
        ]
      : [
          [0, 0.52],
          [0.01, 0.39],
          [0.03, 0.24],
          [0.073, 0.14],
          [0.145, 0.047],
          [0.25, 0.005],
          [0.67, 0.03],
          [0.95, 0.047],
          [1, 0.064],
        ]
  for (const [u, a] of profile) grad.addColorStop(u, 'rgba(31,24,13,' + a + ')')
  g.globalCompositeOperation = 'source-atop'
  g.fillStyle = grad
  g.fillRect(0, 0, 1240, 1590)
  g.fillStyle = '#fff7'
  g.fillRect(start, 38, 0.8, 1500)
  image.parentElement.querySelector('canvas')?.remove()
  image.parentElement.append(paper)
}

function loadSheet(index) {
  artwork[index].forEach((image, j) => {
    if (!image.hasAttribute('src')) {
      image.sizes = artwork[0][j].sizes
      image.srcset = `${image.dataset.src} 576w, ${image.dataset.large} 1200w`
      image.src = image.dataset.src
    }
    image.hidden = false
    image.onload = () => pressPage(image, j === 0)
    if (image.complete && image.naturalWidth) pressPage(image, j === 0)
  })
}
function updateSample() {
  const item = sheets[sample].dataset
  loadSheet(sample)
  q('.sample-foot button span').textContent = 'Read ' + item.title.split(' ')[1]
  q('#sample-name').textContent = item.summary
  volume.setAttribute('aria-label', 'Read ' + item.title.toLowerCase())
  q('.folio-count').firstChild.nodeValue = '0' + (sample + 1) + ' '
  sheets.forEach((s, i) => s.classList.toggle('shown', i === sample))
}
function turn(direction) {
  flips.forEach((a) => a.cancel())
  flips = []
  const old = sheets[sample]
  sample = (sample + direction + sheets.length) % sheets.length
  const next = sheets[sample]
  updateSample()
  if (reduced.matches || !next.animate) return
  const flip = (el, frames, options) =>
    flips.push(el.animate(frames, { duration: 740, easing: 'cubic-bezier(.43,.06,.24,.98)', ...options }))
  if (smallScreen.matches) {
    flip(
      old,
      [
        { visibility: 'visible', opacity: 1, transform: 'translateX(0)' },
        { opacity: 0, visibility: 'visible', transform: 'translateX(' + -direction * 10 + '%)' },
      ],
      { duration: 375 },
    )
    flip(
      next,
      [
        { opacity: 0, transform: 'translateX(' + direction * 10 + '%)' },
        { opacity: 1, transform: 'translateX(0)' },
      ],
      { duration: 480 },
    )
  } else {
    const front = direction > 0 ? 1 : 0,
      back = 1 - front
    const shown = { visibility: 'visible' }
    flip(old.children[back], [shown, shown], { duration: 690 })
    flip(
      old.children[front],
      [
        { ...shown, transform: 'rotateY(0deg)', filter: 'brightness(1)' },
        { ...shown, transform: 'rotateY(' + -direction * 92 + 'deg)', filter: 'brightness(.72)' },
      ],
      { duration: 330, easing: 'cubic-bezier(.5,0,.8,.55)' },
    )
    flip(
      next.children[back],
      [
        { transform: 'rotateY(' + 90 * direction + 'deg)', filter: 'brightness(.67)' },
        { transform: 'rotateY(0deg)', filter: 'brightness(1)' },
      ],
      { duration: 440, delay: 325, fill: 'backwards', easing: 'cubic-bezier(.15,.55,.22,1)' },
    )
    flip(next.children[front], [{ filter: 'brightness(.63)' }, { filter: 'brightness(1)' }], { duration: 510 })
    flip(
      old,
      [
        { ...shown, zIndex: 2 },
        { ...shown, zIndex: 2 },
      ],
      { duration: 328 },
    )
    flip(next, [{ zIndex: 2 }, { zIndex: 2 }], { duration: 445, delay: 328 })
  }
}
function readSample() {
  const item = sheets[sample].dataset
  q('#reader-title').textContent = item.title
  q('#save-doc').href = item.pdf
  q('#save-doc').download = item.title.replace(' ', '-') + '.pdf'
  const pages = q('.reader-pages')
  pages.replaceChildren(
    ...artwork[sample].map((page) => {
      const image = new Image(1200, 1500)
      image.alt = page.alt
      image.src = page.dataset.large
      return image
    }),
  )
  reader.showModal()
  reader.scrollTop = pages.scrollTop = 0
}
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight'].includes(e.key))
    return
  const rect = work.getBoundingClientRect()
  if (rect.top >= innerHeight * 0.5 || rect.bottom < innerHeight * 0.5) return
  e.preventDefault()
  turn(e.key === 'ArrowRight' ? 1 : -1)
})
function onSwipe(element, move) {
  let gesture
  element.addEventListener('touchstart', event => {
    gesture = event.touches.length === 1 ? event.touches[0] : null
  }, { passive: true })
  element.addEventListener('touchcancel', () => { gesture = null })
  element.addEventListener('touchend', event => {
    if (!gesture) return
    const dx = event.changedTouches[0].clientX - gesture.clientX
    const dy = event.changedTouches[0].clientY - gesture.clientY
    gesture = null
    if (Math.abs(dx) <= 40 || Math.abs(dx) <= Math.abs(dy) * 1.5) return
    if (event.cancelable) event.preventDefault()
    move(dx < 0 ? 1 : -1)
  }, { passive: false })
}
const stage = q('.paper-stage')
onSwipe(stage, turn)
onSwipe(hero, direction => show((current + direction + tabs.length) % tabs.length))
onSwipe(model, direction => selectProduct((openProduct + direction + plates.length) % plates.length))
function followPhoto() {
  if (reduced.matches) {
    volume.style.removeProperty('--z')
    volume.style.removeProperty('--move')
    return
  }
  const f = stage.getBoundingClientRect()
  const zoom = ease(clamp((innerHeight - f.top) / (innerHeight * 0.78)))
  volume.style.setProperty('--move', (1 - zoom) * 6 + '%')
  volume.style.setProperty('--z', 0.925 + 0.075 * zoom)
}
for (const button of work.querySelectorAll('[data-read]')) button.addEventListener('click', readSample)
for (const button of work.querySelectorAll('[data-turn]')) button.addEventListener('click', () => turn(Number(button.dataset.turn)))
loadSheet(0)
smallScreen.addEventListener('change', () => loadSheet(sample))
followPhoto()
addEventListener('scroll', followPhoto, { passive: true })
reduced.addEventListener('change', followPhoto)
