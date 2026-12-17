const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)')

if (document.fonts && typeof document.fonts.load === 'function') {
  document.fonts.load('500 16px "Inter Variable"').catch(() => {})
}

initClock()
initNavigation()
initPlateOne()
initPlateTwo()
initVault()
initPrint()

function initClock() {
  const staticEl = document.querySelector('[data-clock-static]')
  const btn = document.querySelector('[data-clock-btn]')
  const timeEl = document.querySelector('[data-clock-time]')
  const wideHost = document.querySelector('[data-clock-host="wide"]')
  const menuHost = document.querySelector('[data-clock-host="menu"]')
  if (!btn || !timeEl || !wideHost || !menuHost) return

  let formatter
  try {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
  } catch {
    return
  }

  let paused = false
  let timer = 0

  const render = () => {
    const label = formatter.format(new Date())
    timeEl.textContent = label
    btn.dataset.paused = String(paused)
    btn.setAttribute('aria-label', `Hà Nội ${label}, ${paused ? 'resume' : 'pause'} clock`)
  }

  const scheduleNext = () => {
    clearTimeout(timer)
    if (paused || document.hidden) return
    const now = Date.now()
    const delay = 60000 - (now % 60000) + 50
    timer = window.setTimeout(() => {
      render()
      scheduleNext()
    }, delay)
  }

  const syncHost = () => {
    const compact = window.matchMedia('(max-width: 42.4375rem)').matches
    const target = compact ? menuHost : wideHost
    if (btn.parentElement !== target) target.appendChild(btn)
  }

  if (staticEl) staticEl.hidden = true
  btn.hidden = false
  syncHost()
  render()
  scheduleNext()

  btn.addEventListener('click', () => {
    paused = !paused
    render()
    if (paused) clearTimeout(timer)
    else scheduleNext()
  })

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTimeout(timer)
    } else if (!paused) {
      render()
      scheduleNext()
    }
  })

  window.addEventListener('resize', syncHost, { passive: true })
}

function initNavigation() {
  const menu = document.querySelector('[data-index-menu]')
  const navLinks = [...document.querySelectorAll('[data-nav-link]')]
  const menuLinks = [...document.querySelectorAll('[data-menu-link]')]
  const sectionIds = ['engagement', 'protocols', 'vault', 'setup', 'questions']
  const sections = sectionIds.map(id => document.getElementById(id)).filter(Boolean)
  const header = document.querySelector('[data-header]')

  if (menu) {
    const summary = menu.querySelector('summary')
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && menu.open) {
        menu.open = false
        if (summary) summary.focus()
      }
    })
    document.addEventListener('pointerdown', event => {
      if (menu.open && !menu.contains(event.target)) {
        menu.open = false
      }
    })
    for (const link of menuLinks) {
      link.addEventListener('click', () => {
        menu.open = false
        const targetId = link.getAttribute('href')?.slice(1)
        const target = targetId ? document.getElementById(targetId) : null
        const heading = target?.querySelector('h2')
        if (heading) {
          heading.setAttribute('tabindex', '-1')
          heading.focus({ preventScroll: true })
        }
      })
    }
  }

  let raf = 0
  const updateCurrent = () => {
    raf = 0
    const headerHeight = header ? header.getBoundingClientRect().bottom : 88
    const threshold = Math.max(headerHeight + 48, Math.round(window.innerHeight * 0.35))
    const closing = document.getElementById('closing')
    let activeId = null

    if (!closing || closing.getBoundingClientRect().top > threshold) {
      for (const section of sections) {
        if (section.getBoundingClientRect().top <= threshold) {
          activeId = section.id
        }
      }
    }

    for (const link of navLinks) {
      if (link.dataset.navLink === activeId) link.setAttribute('aria-current', 'location')
      else link.removeAttribute('aria-current')
    }
    for (const link of menuLinks) {
      const id = link.getAttribute('href')?.slice(1)
      if (id === activeId) link.setAttribute('aria-current', 'location')
      else link.removeAttribute('aria-current')
    }
  }

  const onScroll = () => {
    if (!raf) raf = requestAnimationFrame(updateCurrent)
  }

  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onScroll, { passive: true })
  updateCurrent()
}

function initPlateOne() {
  const figure = document.querySelector('[data-plate1]')
  if (!figure) return

  const transport = figure.querySelector('[data-p1-transport]')
  const transportLabel = figure.querySelector('[data-p1-transport-label]')
  const fallbackDate = figure.querySelector('[data-p1-fallback]')
  const statusEl = figure.querySelector('[data-p1-status]')
  const railBtns = [...figure.querySelectorAll('[data-p1-step]')]
  const compactBtns = [...figure.querySelectorAll('[data-p1-cstep]')]
  const checks = [1, 2, 3].map(n => figure.querySelector(`[data-p1-check="${n}"]`))
  const slips = {
    v1: figure.querySelector('[data-p1-slip="v1"]'),
    v2: figure.querySelector('[data-p1-slip="v2"]'),
    followup: figure.querySelector('[data-p1-slip="followup"]'),
    question: figure.querySelector('[data-p1-slip="question"]'),
  }

  const stepSummary = {
    1: 'Step 1 of 4. Telegram request with November trading.xlsx.',
    2: 'Step 2 of 4. Studio MacBook reads both files and edits report.md.',
    3: 'Step 3 of 4. Lotus Hotels Q4 brief updates to Version 2 with the target comparison.',
    4: 'Step 4 of 4. Legan asks in Telegram whether to hold rates through Tết.',
  }

  const seekTime = { 1: 500, 2: 2900, 3: 4650, 4: 7100 }
  const DURATION = 7100

  let elapsed = DURATION
  let playing = false
  let hasPlayed = false
  let manualMode = false
  let guidedMode = false
  let autoInterrupted = false
  let lastTs = 0
  let rafId = 0
  let generation = 0

  const setSlip = key => {
    for (const [name, el] of Object.entries(slips)) {
      if (!el) continue
      const show = name === key
      el.classList.toggle('is-shown', show)
      el.setAttribute('aria-hidden', String(!show))
    }
  }

  const setPressed = beat => {
    figure.dataset.beat = String(beat)
    for (const btn of [...railBtns, ...compactBtns]) {
      const val = Number(btn.dataset.p1Step || btn.dataset.p1Cstep)
      btn.setAttribute('aria-pressed', String(val === beat))
    }
  }

  const applyFrame = t => {
    const beat = t < 1450 ? 1 : t < 3300 ? 2 : t < 4250 ? 3 : 4
    setPressed(beat)
    figure.dataset.fileLit = String(t >= 80 && t < 1450)
    if (guidedMode) {
      if (checks[0]) checks[0].classList.add('is-done')
      if (checks[1]) checks[1].classList.add('is-done')
      if (checks[2]) checks[2].classList.add('is-done')
      figure.dataset.docState = 'v2'
      setSlip('question')
      return
    }
    if (checks[0]) checks[0].classList.toggle('is-done', t >= 1740)
    if (checks[1]) checks[1].classList.toggle('is-done', t >= 2250)
    if (checks[2]) checks[2].classList.toggle('is-done', t >= 2700)
    figure.dataset.docState = t < 3300 ? 'v1' : 'v2'
    if (t < 4250) setSlip('v1')
    else if (t < 5570) setSlip('v2')
    else if (t < 6820) setSlip('followup')
    else setSlip('question')
  }

  const syncTransport = () => {
    if (!transport || !transportLabel) return
    if (reducedMotion.matches) {
      transport.hidden = true
      if (fallbackDate) fallbackDate.hidden = false
      return
    }
    if (fallbackDate) fallbackDate.hidden = true
    transport.hidden = false
    if (playing) {
      transportLabel.textContent = 'Pause'
      transport.setAttribute('aria-label', 'Pause example')
    } else if (manualMode) {
      transportLabel.textContent = 'Play example'
      transport.setAttribute('aria-label', 'Play example')
    } else if (elapsed >= DURATION) {
      transportLabel.textContent = 'Replay'
      transport.setAttribute('aria-label', 'Replay example')
    } else {
      transportLabel.textContent = 'Resume'
      transport.setAttribute('aria-label', 'Resume example')
    }
  }

  const stopLoop = () => {
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
    playing = false
    syncTransport()
  }

  const startLoop = (fromStart = false, guided = false) => {
    if (reducedMotion.matches) {
      guidedMode = false
      elapsed = DURATION
      applyFrame(elapsed)
      syncTransport()
      return
    }
    generation += 1
    const myGen = generation
    if (fromStart) {
      elapsed = 0
      guidedMode = guided
    }
    manualMode = false
    autoInterrupted = false
    playing = true
    hasPlayed = true
    lastTs = performance.now()
    applyFrame(elapsed)
    syncTransport()

    const tick = now => {
      if (myGen !== generation || !playing) return
      elapsed = Math.min(DURATION, elapsed + Math.max(0, now - lastTs))
      lastTs = now
      applyFrame(elapsed)
      if (elapsed >= DURATION) {
        playing = false
        guidedMode = false
        rafId = 0
        syncTransport()
        return
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
  }

  const seekToStep = (step, announce = true) => {
    generation += 1
    guidedMode = false
    stopLoop()
    manualMode = true
    elapsed = seekTime[step] ?? DURATION
    applyFrame(elapsed)
    syncTransport()
    if (announce && statusEl) {
      statusEl.textContent = stepSummary[step] || ''
    }
  }

  applyFrame(DURATION)
  syncTransport()

  if (transport) {
    transport.addEventListener('click', event => {
      if (reducedMotion.matches) return
      const isKeyboard = event.detail === 0
      if (playing) {
        generation += 1
        autoInterrupted = false
        stopLoop()
      } else if (isKeyboard && elapsed >= DURATION && !manualMode) {
        seekToStep(1, false)
        if (statusEl) statusEl.textContent = 'Step 1 of 4. Use the step buttons to continue.'
      } else if (elapsed >= DURATION || manualMode) {
        startLoop(true)
      } else {
        startLoop(false)
      }
    })
  }

  for (const btn of [...railBtns, ...compactBtns]) {
    btn.addEventListener('click', () => {
      const step = Number(btn.dataset.p1Step || btn.dataset.p1Cstep)
      seekToStep(step, true)
    })
  }

  figure.addEventListener('focusin', () => {
    if (playing) {
      generation += 1
      autoInterrupted = false
      stopLoop()
    }
  })

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && playing) {
      generation += 1
      autoInterrupted = true
      stopLoop()
    } else if (!document.hidden && autoInterrupted && !manualMode && !reducedMotion.matches) {
      startLoop(false)
    }
  })

  reducedMotion.addEventListener('change', event => {
    if (event.matches) {
      generation += 1
      autoInterrupted = false
      stopLoop()
      elapsed = DURATION
      applyFrame(elapsed)
      syncTransport()
    } else {
      syncTransport()
    }
  })

  if (!reducedMotion.matches && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      const entry = entries[0]
      if (!entry) return
      if (entry.isIntersecting && entry.intersectionRatio >= 0.4) {
        if (!hasPlayed && !document.hidden && !reducedMotion.matches) {
          startLoop(true, true)
        } else if (autoInterrupted && !manualMode && !document.hidden && !reducedMotion.matches) {
          startLoop(false)
        }
      } else if (playing) {
        generation += 1
        autoInterrupted = true
        stopLoop()
      }
    }, { threshold: [0, 0.4] })
    observer.observe(figure)
  }
}

function initPlateTwo() {
  const root = document.querySelector('[data-plate2]')
  if (!root) return

  const tablist = root.querySelector('[data-p2-tablist]')
  const tabs = [...root.querySelectorAll('[data-p2-tab]')]
  const panels = [...root.querySelectorAll('[data-p2-panel]')]
  const rail = root.querySelector('[data-p2-rail]')
  const captionEl = root.querySelector('[data-p2-caption]')

  let activeTab = 'intake'
  let intakeChannel = 'telegram'

  const captions = {
    intake: () =>
      intakeChannel === 'email'
        ? 'Write from an allowed address. Reply in the same thread to keep the work together.'
        : 'Link a private chat. Reply to Legan’s message to continue the same work item.',
    execution: () => 'The workbook supplied the numbers. The rate decision was still yours.',
    draft: () => 'Edit the document in place. Restore an earlier version to make it current, then export a DOCX.',
    library: () => 'A project keeps work items, documents, decks and source files together.',
  }

  const selectTab = (key, focusTab = false) => {
    const idx = tabs.findIndex(t => t.dataset.p2Tab === key)
    if (idx < 0) return
    activeTab = key
    tabs.forEach((tab, i) => {
      const selected = i === idx
      tab.setAttribute('aria-selected', String(selected))
      tab.tabIndex = selected ? 0 : -1
      if (selected && focusTab) tab.focus()
    })
    panels.forEach(panel => {
      const active = panel.dataset.p2Panel === key
      panel.classList.toggle('is-active', active)
      panel.inert = !active
      panel.setAttribute('aria-hidden', String(!active))
    })
    if (rail) {
      rail.style.transform = `translateX(${idx * 100}%)`
    }
    if (captionEl && captions[key]) {
      captionEl.textContent = captions[key]()
    }
  }

  if (tablist) {
    tablist.addEventListener('click', event => {
      const tab = event.target.closest('[data-p2-tab]')
      if (!tab) return
      selectTab(tab.dataset.p2Tab, false)
    })

    tablist.addEventListener('keydown', event => {
      const current = tabs.findIndex(t => t.getAttribute('aria-selected') === 'true')
      let next = current
      if (event.key === 'ArrowRight') next = (current + 1) % tabs.length
      else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length
      else if (event.key === 'Home') next = 0
      else if (event.key === 'End') next = tabs.length - 1
      else return
      event.preventDefault()
      selectTab(tabs[next].dataset.p2Tab, true)
    })
  }

  const channelRadios = [...root.querySelectorAll('[data-channel-radio]')]
  const chHead = root.querySelector('[data-ch-head]')
  const chSubject = root.querySelector('[data-ch-subject]')
  const intakePanel = root.querySelector('[data-p2-panel="intake"]')

  for (const radio of channelRadios) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return
      intakeChannel = radio.value
      if (intakePanel) intakePanel.dataset.channel = intakeChannel
      if (chHead) chHead.textContent = intakeChannel === 'email' ? 'To task@in.legan.app' : 'Telegram · Private chat'
      if (chSubject) chSubject.textContent = intakeChannel === 'email' ? 'Re: Lotus Hotels, Q4 brief' : 'Lotus Hotels, Q4 brief'
      if (activeTab === 'intake' && captionEl) captionEl.textContent = captions.intake()
    })
  }

  const runGroup = root.querySelector('[data-run-group]')
  if (runGroup) {
    const runSteps = [...runGroup.querySelectorAll('details')]
    for (const step of runSteps) {
      step.addEventListener('toggle', () => {
        if (!step.open) return
        for (const other of runSteps) {
          if (other !== step && other.open) other.open = false
        }
      })
    }
  }

  initScrubber(root)
}

function initScrubber(root) {
  const draftPanel = root.querySelector('[data-p2-panel="draft"]')
  const track = root.querySelector('[data-scrub-track]')
  const fill = root.querySelector('[data-scrub-fill]')
  const disc = root.querySelector('[data-scrub-disc]')
  const hairline = root.querySelector('[data-scrub-hairline]')
  const radios = [...root.querySelectorAll('[data-ver-radio]')]
  const bodies = [...root.querySelectorAll('[data-ver-body]')]
  const docVerEl = root.querySelector('[data-doc-ver]')
  const exportEl = root.querySelector('[data-export-line]')
  const showV3Btn = root.querySelector('[data-show-v3]')
  const showV3Label = root.querySelector('[data-show-v3-label]')
  const statusEl = root.querySelector('[data-version-status]')
  if (!draftPanel || !track || !fill || !disc) return

  const meta = {
    1: {
      heading: 'Version 1',
      exportLine: 'DOCX · v1 · 08:42 · First draft',
      announce: 'Version 1. First draft.',
      ratio: 0,
      posPct: 16.6667,
    },
    2: {
      heading: 'Version 2',
      exportLine: 'DOCX · v2 · 09:17 · Target added',
      announce: 'Version 2. Target added.',
      ratio: 0.5,
      posPct: 50,
    },
    3: {
      heading: 'Version 3',
      exportLine: 'DOCX · v3 · 09:24 · Current',
      announce: 'Version 3. Your answer added.',
      ratio: 1,
      posPct: 83.3333,
    },
  }

  let version = 2

  const positionControls = v => {
    const info = meta[v]
    const width = track.clientWidth
    const px = width ? (width * info.posPct) / 100 : 0
    if (width) {
      disc.style.transform = `translateX(${px}px)`
    } else {
      disc.style.left = `${info.posPct}%`
      disc.style.transform = ''
    }
    fill.style.transform = `scaleX(${info.ratio})`
  }

  const setVersion = (next, { announce = false, fromDrag = false } = {}) => {
    const v = Math.min(3, Math.max(1, Number(next) || 2))
    version = v
    draftPanel.dataset.version = String(v)

    for (const radio of radios) {
      radio.checked = Number(radio.value) === v
    }
    for (const body of bodies) {
      const active = Number(body.dataset.verBody) === v
      body.classList.toggle('is-active', active)
      body.setAttribute('aria-hidden', String(!active))
    }

    const info = meta[v]
    if (docVerEl) docVerEl.textContent = info.heading
    if (exportEl) exportEl.textContent = info.exportLine
    if (showV3Btn && showV3Label) {
      const isV3 = v === 3
      showV3Btn.setAttribute('aria-pressed', String(isV3))
      showV3Label.textContent = isV3 ? 'Showing v3' : 'Show my edit'
    }
    if (!fromDrag) positionControls(v)
    else positionControls(v)
    if (announce && statusEl) {
      statusEl.textContent = info.announce
    }
  }

  for (const radio of radios) {
    radio.addEventListener('change', () => {
      if (radio.checked) setVersion(Number(radio.value), { announce: false })
    })
    radio.addEventListener('keydown', event => {
      if (event.key === 'Home') {
        event.preventDefault()
        setVersion(1, { announce: false })
        radios[0]?.focus()
      } else if (event.key === 'End') {
        event.preventDefault()
        setVersion(3, { announce: false })
        radios[2]?.focus()
      }
    })
  }

  if (showV3Btn) {
    showV3Btn.addEventListener('click', () => {
      setVersion(3, { announce: true })
    })
  }

  let drag = null

  const stopForX = (x, width, prev) => {
    const b1 = width / 3
    const b2 = (2 * width) / 3
    const dead = 3
    if (prev === 1) {
      if (x >= b2 + dead) return 3
      if (x >= b1 + dead) return 2
      return 1
    }
    if (prev === 2) {
      if (x < b1 - dead) return 1
      if (x >= b2 + dead) return 3
      return 2
    }
    if (x < b1 - dead) return 1
    if (x < b2 - dead) return 2
    return 3
  }

  const endDrag = (commit = true) => {
    if (!drag) return
    const state = drag
    drag = null
    if (state.raf) cancelAnimationFrame(state.raf)
    track.classList.remove('is-dragging')
    if (track.hasPointerCapture(state.pointerId)) {
      try { track.releasePointerCapture(state.pointerId) } catch {}
    }
    if (!commit) {
      setVersion(state.startVersion, { announce: false })
      return
    }
    if (!state.dragging) {
      const localX = Math.max(0, Math.min(state.rect.width, state.startX - state.rect.left))
      const tapped = 1 + Math.min(2, Math.max(0, Math.floor((3 * localX) / state.rect.width)))
      setVersion(tapped, { announce: true })
    } else {
      setVersion(version, { announce: true })
    }
  }

  track.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return
    const rect = track.getBoundingClientRect()
    if (!rect.width) return
    const discRect = disc.getBoundingClientRect()
    const discCenter = discRect.left + discRect.width / 2
    const insideDisc = Math.abs(event.clientX - discCenter) <= 18
    drag = {
      pointerId: event.pointerId,
      startVersion: version,
      startX: event.clientX,
      startY: event.clientY,
      grabOffset: insideDisc ? event.clientX - discCenter : 0,
      rect,
      dragging: false,
      raf: 0,
      pendingX: event.clientX,
    }
  })

  track.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId) return
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      endDrag(false)
      return
    }
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY

    if (!drag.dragging) {
      if (Math.abs(dx) < 8) return
      if (Math.abs(dy) >= Math.abs(dx)) {
        drag = null
        return
      }
      drag.dragging = true
      track.classList.add('is-dragging')
      try { track.setPointerCapture(drag.pointerId) } catch {}
    }

    drag.pendingX = event.clientX
    if (!drag.raf) {
      drag.raf = requestAnimationFrame(() => {
        if (!drag) return
        drag.raf = 0
        const w = drag.rect.width
        const rawX = drag.pendingX - drag.rect.left - drag.grabOffset
        const clamped = Math.max(w / 6, Math.min((5 * w) / 6, rawX))
        if (hairline) hairline.style.transform = `translateX(${clamped}px)`
        const next = stopForX(clamped, w, version)
        if (next !== version) setVersion(next, { announce: false, fromDrag: true })
      })
    }
  })

  window.addEventListener('pointerup', event => {
    if (!drag || event.pointerId !== drag.pointerId) return
    endDrag(true)
  })

  window.addEventListener('pointercancel', event => {
    if (!drag || event.pointerId !== drag.pointerId) return
    endDrag(false)
  })

  track.addEventListener('lostpointercapture', () => {
    if (drag && drag.dragging) endDrag(false)
  })

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && drag) endDrag(false)
  })

  window.addEventListener('resize', () => {
    if (drag) endDrag(false)
    positionControls(version)
  }, { passive: true })

  if ('ResizeObserver' in window) {
    new ResizeObserver(() => positionControls(version)).observe(track)
  }

  setVersion(2, { announce: false })
}

function initVault() {
  const wrap = document.querySelector('[data-vault]')
  if (!wrap) return

  const buttons = [...wrap.querySelectorAll('[data-vault-room]')]
  const notes = [...wrap.querySelectorAll('[data-vault-note]')]
  const kickerMap = {
    a: 'Room A',
    b: 'Room B',
    c: 'Room C',
  }

  let selected = 'a'
  let shown = 'a'
  let hoverTimer = 0
  let keyboardFocusInside = false

  const render = () => {
    wrap.dataset.selected = selected
    wrap.dataset.active = shown

    for (const btn of buttons) {
      const id = btn.dataset.vaultRoom
      const isSelected = id === selected
      const isPreview = id === shown && !isSelected
      btn.classList.toggle('is-selected', isSelected)
      btn.classList.toggle('is-preview', isPreview)
      btn.setAttribute('aria-pressed', String(isSelected))
    }

    for (const note of notes) {
      const id = note.dataset.vaultNote
      const active = id === shown
      note.classList.toggle('is-active', active)
      note.setAttribute('aria-hidden', String(!active))
      const kicker = note.querySelector('.p4-note__kicker')
      if (kicker) {
        kicker.textContent = id === selected ? `${kickerMap[id]} · Selected` : kickerMap[id]
      }
    }
  }

  for (const btn of buttons) {
    const id = btn.dataset.vaultRoom

    btn.addEventListener('click', () => {
      clearTimeout(hoverTimer)
      selected = id
      shown = id
      render()
    })

    btn.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'mouse' || !finePointer.matches || keyboardFocusInside) return
      clearTimeout(hoverTimer)
      hoverTimer = window.setTimeout(() => {
        shown = id
        render()
      }, 100)
    })

    btn.addEventListener('pointerleave', event => {
      if (event.pointerType !== 'mouse') return
      clearTimeout(hoverTimer)
      if (!keyboardFocusInside) {
        shown = selected
        render()
      }
    })

    btn.addEventListener('focus', () => {
      if (btn.matches(':focus-visible')) {
        keyboardFocusInside = true
        clearTimeout(hoverTimer)
        shown = id
        render()
      }
    })
  }

  wrap.addEventListener('focusout', event => {
    if (!wrap.contains(event.relatedTarget)) {
      keyboardFocusInside = false
      shown = selected
      render()
    }
  })

  wrap.addEventListener('keydown', event => {
    if (event.key === 'Escape' && shown !== selected) {
      shown = selected
      render()
    }
  })

  render()
}

function initPrint() {
  const btn = document.querySelector('[data-print-btn]')
  if (!btn || typeof window.print !== 'function') return
  btn.hidden = false
  btn.addEventListener('click', () => {
    window.print()
  })
}
