import { createServer } from 'node:http'
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { extname, join, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { parseArgs } from 'node:util'
import { CHROME_ARGS, chromeForCheck, chromeStopper, defaultTabs } from './chrome.mjs'
import { browserError, waitForFrames, waitForPreview } from './story-probe.mjs'
import { narrow as narrowTo, readSelection, report } from './story-selection.mjs'
import { settleVisuals, steadyRead, takeChanges, watchChanges } from './settle.mjs'
import { noteShaky, onceMoreEach } from './retry-once.mjs'
import { checkInTabs } from './story-tabs.mjs'
import { SCALED_ALLOWED, SCALED_BELOW, measureScaledText, scaledTextFault, unusedAllowed } from './scaled-text.mjs'

const { values: { only, theme, a11y, 'with-a11y': withA11y, capture, narrow, browse, shard: shardArg, list, concurrency: concurrencyArg }, positionals } = parseArgs({
  options: {
    a11y: { type: 'boolean' }, 'with-a11y': { type: 'boolean' }, only: { type: 'string' }, theme: { type: 'string', default: 'light' },
    capture: { type: 'string' }, narrow: { type: 'boolean' }, browse: { type: 'boolean' },
    shard: { type: 'string' }, list: { type: 'boolean' }, concurrency: { type: 'string', default: defaultTabs },
  },
  allowPositionals: true,
})
if (a11y && withA11y) throw new Error('Use --a11y for the a11y checks alone or --with-a11y to add them to the stories checks, not both')
if (capture && withA11y) throw new Error('--capture takes no --with-a11y')
if (!['light', 'dark'].includes(theme)) throw new Error('Expected --theme light or --theme dark')
const shard = shardArg?.match(/^(\d+)\/(\d+)$/)?.slice(1).map(Number)
if (shardArg !== undefined && !(shard && shard[0] >= 1 && shard[0] <= shard[1])) throw new Error('Expected --shard k/n with 1 <= k <= n, got ' + shardArg)
if (!/^[1-9]\d*$/.test(concurrencyArg)) throw new Error('Expected --concurrency N with N >= 1, got ' + concurrencyArg)
const concurrency = capture ? 1 : Number(concurrencyArg)
const filter = only && new RegExp(only, 'i')
const root = resolve(positionals[0] || 'storybook-static')
const { viewport, measured: { typography } } = JSON.parse(await readFile(new URL('./linear-spec.json', import.meta.url), 'utf8'))
const scale = capture ? typography.reference.scale : 1
const index = JSON.parse(await readFile(join(root, 'index.json'), 'utf8'))
const selection = readSelection()
const inA11ySet = entry => {
  if (entry.type === 'docs') return entry.id === 'introduction-overview--docs'
  if (process.env.LEGAN_A11Y_CHECKS && entry.id.startsWith('checks-')) return true
  return entry.id.endsWith('--playground') || (entry.title.startsWith('Pages/') && entry.title !== 'Pages/Workflows') || entry.title.startsWith('Foundations/')
}
const candidates = Object.values(index.entries).filter(entry => filter ? filter.test(entry.id) : !a11y || inA11ySet(entry))
const axeOn = entry => a11y || (withA11y && inA11ySet(entry))
if (!candidates.length) throw new Error('No matching entries in ' + root)
const selected = narrowTo(candidates, selection)
const entries = shard
  ? selected.sort((a, b) => a.id < b.id ? -1 : 1).filter((_, i) => i % shard[1] === shard[0] - 1)
  : selected
if (!list && !capture) {
  report({ lane: a11y ? 'a11y' : 'stories', shard: shardArg, ran: entries.length, picked: selected.length, total: candidates.length, selection })
  if (withA11y) report({ lane: 'a11y', shard: shardArg, ran: entries.filter(inA11ySet).length, picked: selected.filter(inA11ySet).length, total: candidates.filter(inA11ySet).length, selection })
}
if (!entries.length) {
  const empty = shard ? `Shard ${shardArg} is empty: ${selected.length} selected for ${shard[1]} shards` : 'No entry is selected, so nothing to check'
  await new Promise(ok => process.stderr.write(empty + '\n', ok))
  process.exit(0)
}
const stories = entries.filter(e => e.type === 'story')
const docs = entries.filter(e => e.type === 'docs')
if (list) {
  await new Promise(ok => process.stdout.write([...stories, ...docs].map(e => e.id + (withA11y && inA11ySet(e) ? ' a11y' : '') + '\n').join(''), ok))
  process.exit(0)
}
if (capture && (entries.length !== 1 || !capture.endsWith('.png'))) {
  throw new Error('Use --only to select one story or docs page and --capture to specify a .png path')
}
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.png': 'image/png',
}

async function hasVariableFace({ family, weights }) {
  await document.fonts.ready
  return [...document.fonts].some(face => {
    const [min, max] = face.weight.split(' ').map(Number)
    return face.status === 'loaded' && face.style === 'normal' && face.family.replace(/['"]/g, '') === family
      && min <= weights.normal && max >= weights.semibold
  })
}

const fontProbe = `(${hasVariableFace})(${JSON.stringify({ family: typography.family, weights: typography.weights })})`

async function checkFonts(cdp, origin) {
  const { family, weights } = typography
  async function renderedFace(selector) {
    const ready = await cdp.evalJS(fontProbe)
    const { root } = await cdp.send('DOM.getDocument')
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector })
    if (!nodeId) throw new Error('Missing text sample ' + selector)
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
    if (ready && fonts.some(f => f.isCustomFont && f.familyName === family)) return
    throw new Error(`${selector} rendered ${fonts.map(f => f.postScriptName).join(', ') || 'no font'}. Expected ${family} with weight ${weights.normal}.`)
  }
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  const errors = []
  await renderedFace('.comp-heading h1').catch(e => errors.push(e.message))
  const id = 'introduction-overview--docs'
  await cdp.send('Page.navigate', { url: origin + '/?path=/docs/' + id })
  const end = Date.now() + 10000
  while (Date.now() < end) {
    if (await cdp.evalJS(`!!document.getElementById('${id}')`).catch(() => false)) break
    await new Promise(ok => setTimeout(ok, 50))
  }
  await renderedFace('#' + id).catch(e => errors.push(e.message))
  await renderedFace('[data-legan-wordmark]').catch(e => errors.push(e.message))
  await cdp.send('CSS.disable')
  await cdp.send('DOM.disable')
  return errors.join(' ')
}

async function checkInputPreview(cdp, origin, id) {
  const value = await cdp.evalJS("document.querySelector('#storybook-root input')?.value")
  if (value !== (browse ? '' : 'Draft email')) return 'Unexpected input state in the standalone preview'

  await cdp.send('Page.navigate', { url: origin + '/?path=/story/' + id })
  const end = Date.now() + 10000
  while (Date.now() < end) {
    const state = await cdp.evalJS(`(() => {
      const preview = document.getElementById('storybook-preview-iframe')?.contentWindow
      if (preview?.__STORYBOOK_ADDONS_CHANNEL__?.last('storyRendered')?.[0] !== '${id}') return
      const input = preview.document.querySelector('#storybook-root input')
      if (input) return { value: input.value, focused: input === preview.document.activeElement }
    })()`).catch(() => null)
    if (state) return state.value || state.focused ? 'Catalog ran the input play test while browsing' : ''
    await new Promise(ok => setTimeout(ok, 50))
  }
  return 'Timed out waiting for the input playground in the catalog'
}

async function checkPageNavigation(cdp, origin, id) {
  await cdp.send('Page.navigate', { url: origin + '/?path=/story/' + id })
  const end = Date.now() + 15000
  let opened = false
  while (Date.now() < end) {
    const state = await cdp.evalJS(`(() => {
      if (location.pathname.startsWith('/iframe')) return 'escaped'
      const preview = document.getElementById('storybook-preview-iframe')?.contentWindow
      if (preview?.__STORYBOOK_ADDONS_CHANNEL__?.last('storyRendered')?.[0] !== '${id}') return
      const frame = preview.document
      if (${opened}) return frame.querySelector('textarea[aria-label="Title"]')?.value
      if (frame.querySelectorAll('.ws-pin-picker [role="menuitemcheckbox"]').length !== 2) return
      const link = [...frame.querySelectorAll('a')].find(a => a.textContent.trim() === 'Demo')
      if (!link) return
      link.click()
      return 'opened'
    })()`).catch(() => null)
    if (state === 'escaped') return 'Document link replaced the Storybook manager'
    if (state === 'Demo') return ''
    if (state === 'opened') opened = true
    await new Promise(ok => setTimeout(ok, 50))
  }
  return opened ? 'Document did not retain its title in the preview' : 'Picker did not open inside Storybook'
}

async function checkNarrowPreview(id, inventory) {
  const widthError = name => {
    const width = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
    return width > innerWidth + 1 ? name + ' is ' + width + 'px wide at ' + innerWidth + 'px' : ''
  }
  const error = widthError('Preview')
  if (error) return error
  for (const el of document.querySelectorAll('.diffv.open, .diffv.open .diffv-body, .reference-variant > div')) {
    if (el.scrollWidth > el.clientWidth + 1) return 'Clipped content in ' + (el.className || el.parentElement.className)
  }
  if (id.startsWith('pages-') || id.startsWith('checks-')) {
    for (const dialog of document.querySelectorAll('.scrim > .dialog')) {
      const bounds = dialog.getBoundingClientRect()
      if (bounds.bottom > innerHeight + 1 || bounds.top < -1) return 'Dialog outside viewport'
      if (dialog.scrollHeight > dialog.clientHeight + 1 && getComputedStyle(dialog).overflowY === 'visible') {
        return 'Dialog actions can extend beyond the scrim'
      }
    }
    for (const region of document.querySelectorAll('.panel, .panel-body, .rv-col, .rv-compare-actions, .collection-results, .dtable.stackable, .setlist-card, .ap, .ap-body, .ap-head, .dialog, .dialog-body')) {
      if (region.clientWidth && region.scrollWidth > region.clientWidth + 1) {
        return 'Horizontal overflow in ' + region.className + ' at ' + innerWidth + 'px'
      }
    }
    for (const bar of document.querySelectorAll('.panel-head, .panel-tools, .composer-foot, .ap-head, .ni-foot, .ni-head, .dialog-foot, .ws-dfoot')) {
      const bounds = bar.getBoundingClientRect()
      const controls = bar.querySelectorAll('button, a[href], input, [role=tab]')
      for (const control of controls) {
        const rect = control.getBoundingClientRect()
        if (!rect.width || !rect.height) continue
        const strip = control.closest('[role=tablist]')
        const scrolls = strip && bar.contains(strip) && ['auto', 'scroll'].includes(getComputedStyle(strip).overflowX)
        const edges = scrolls ? strip.getBoundingClientRect() : rect
        const name = control.ariaLabel || control.textContent || control.className
        if (edges.left < bounds.left - 1 || edges.right > bounds.right + 1) return 'Clipped control: ' + name
        const middle = rect.left + rect.width / 2
        if (middle < edges.left || middle > edges.right) continue
        const hit = document.elementFromPoint(middle, rect.top + rect.height / 2)
        if (hit && (bar.contains(hit) || (bar.matches('.ap-head') && hit.closest('.side-toggle'))) && !control.contains(hit) && hit.closest('button, a[href], input, [role=tab]')) {
          return 'Covered control: ' + name
        }
      }
    }
  }
  if (id === 'foundations-layout--spacing') {
    const samples = [...document.querySelectorAll('.spec-bar')]
    if (!samples.length || samples.some(bar => bar.getBoundingClientRect().width !== parseFloat(bar.nextElementSibling.textContent))) {
      return 'Spacing samples must match their CSS pixel values'
    }
  }
  const frame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
  if (inventory) {
    const tabs = document.querySelectorAll('.overview-browser [role=tab]')
    if (tabs.length !== Object.keys(inventory).length) return 'Missing Overview tabs'
    for (const tab of tabs) {
      const name = tab.textContent
      tab.click()
      await frame()
      const panel = document.getElementById(tab.getAttribute('aria-controls'))
      const entries = [...panel.querySelectorAll('.overview-entry > a')]
      const links = entries.map(a => new URL(a.href).searchParams.get('path')?.split('/').at(-1))
      if (widthError(name)) return widthError(name)
      const expected = name === 'Pages' ? inventory.Pages.map(p => p.id) : inventory[name]
      const missing = expected.filter(entry => !links.includes(entry))
      const extra = links.filter(entry => !expected.includes(entry))
      if (missing.length || extra.length || links.length !== expected.length) {
        return name + ' links differ from the catalog: ' + [...missing, ...extra].join(', ')
      }
      if (name === 'Pages') {
        for (const [i, page] of inventory.Pages.entries()) {
          const group = entries[i].closest('section')?.querySelector('h2')?.textContent.trim()
          if (links[i] !== page.id || group !== page.group ||
            (group !== 'Features' && entries[i].textContent.trim() !== page.name)) {
            return 'Pages directory disagrees with the sidebar at ' + page.id
          }
        }
        const search = document.querySelector('input[aria-label="Filter pages"]')
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        set.call(search, 'settings members')
        search.dispatchEvent(new Event('input', { bubbles: true }))
        await frame()
        const member = panel.querySelector('.overview-entry a[href*="pages--settings-members"]')
        if (!member || panel.querySelector('.overview-entry a[href*="pages--members"]')) return 'Settings search mixed up the two member pages'
        continue
      }
      for (const link of entries) {
        const sample = link.parentElement.querySelector('.overview-sample')
        if (!sample?.firstElementChild || !sample.inert) return 'Missing inert preview for ' + link.textContent
        for (const el of [sample, ...sample.querySelectorAll('pre, .segmented')]) {
          if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) return 'Clipped preview for ' + link.textContent
        }
        const segment = sample.querySelector('.segmented-pills .segment[aria-checked="true"]')?.getBoundingClientRect()
        if (segment) {
          const thumb = sample.querySelector('.segment-thumb')?.getBoundingClientRect()
          if (!thumb || Math.abs(thumb.left - segment.left) > 1 || Math.abs(thumb.width - segment.width) > 1) {
            return 'Misaligned selection after resize in ' + link.textContent
          }
        }
      }
    }
    tabs[0].click()
    await frame()
    const list = document.querySelector('.overview-layout [aria-label="List view"]')
    const grid = document.querySelector('.overview-layout [aria-label="Grid view"]')
    if (!list || !grid) return 'Missing Overview layout controls'
    list.click()
    await frame()
    if (document.querySelector('.overview-sample') || document.querySelectorAll('.overview-entry > a').length !== inventory.Components.length) {
      return 'Overview list should keep every component link without its preview'
    }
    grid.click()
    await frame()
    if (document.querySelectorAll('.overview-sample').length !== inventory.Components.length) return 'Overview grid did not restore previews'
  }
  const lab = document.querySelector('.reference-lab')
  if (!lab) return ''
  async function open(name, selector) {
    const tab = [...lab.querySelectorAll('.reference-toolbar [role=tab]')].find(t => t.textContent === name)
    if (!tab) return 'Missing tab ' + name
    tab.click()
    const deadline = Date.now() + 3000
    do {
      await frame()
      if (lab.querySelector(selector)) return widthError(name)
    } while (Date.now() < deadline)
    return 'Empty ' + name
  }

  let copied
  const prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { copied = text } } })
  try {
    document.querySelector('.part-import button')?.click()
    if (!/^import \{ [\w, ]+ \} from ['"]\.\.\/\.\.\/design-system['"]$/.test(copied)) return 'Missing public import'
    const codeError = await open('Code', '.cblock-file')
    if (codeError) return codeError
    lab.querySelector('button[aria-label="Copy code"]')?.click()
    if (!copied?.includes('export default') || !copied.includes('../../design-system') || copied.includes('../../src/design-system')) {
      return 'Code does not copy a page-ready example'
    }
    const storyError = await open('Playground', '.sb-story > :not(style)')
    if (storyError) return storyError
    const centered = lab.querySelector('.reference-story.is-centered')
    if (centered) {
      const preview = centered.querySelector('.sb-story > div')
      const style = getComputedStyle(centered)
      const available = centered.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      if (!preview || preview.clientWidth < available - 1) return 'Centered playground collapsed to its content width'
    }
    const reset = lab.querySelector('.reference-toolbar > button')
    if (!reset) return 'Missing Reset'
    reset.click()
    await frame()
    return open('Example', '.reference-sample > *')
  } finally {
    if (prior) Object.defineProperty(navigator, 'clipboard', prior)
    else delete navigator.clipboard
  }
}

const ADDON_OFF = "window.__STORYBOOK_ADDONS_CHANNEL__?.last('setGlobals')?.[0]?.globals?.a11y?.manual === true"

async function checkAccessibility() {
  const result = await window.axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    resultTypes: ['violations'],
    pingWaitTime: 10000,
  })
  return result.violations.map(({ id, nodes, help }) => {
    const first = nodes[0]
    return `${id} (${nodes.length}) at ${first.target.join(' ')}. ${help}. ${first.failureSummary}`
  })
}

async function launchCdp() {
  const userDataDir = mkdtempSync(join(tmpdir(), 'legan-stories-'))
  const proc = spawn(await chromeForCheck(), [
    ...CHROME_ARGS, '--disable-gpu',
    ...(capture ? [
      `--force-device-scale-factor=${scale}`, '--disable-lcd-text', '--force-color-profile=srgb',
      '--hide-scrollbars',
      '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
    ] : []),
    `--user-data-dir=${userDataDir}`, `--window-size=${viewport.width},${viewport.height}`, 'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })
  const stop = chromeStopper(proc, userDataDir)
  const wsUrl = await new Promise((ok, bad) => {
    let buf = ''
    const onD = d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) ok(m[1]) }
    proc.stderr.on('data', onD)
    proc.stdout.on('data', onD)
    proc.once('exit', c => bad(new Error(`chrome exited early (${c})`)))
    setTimeout(() => bad(new Error('chrome CDP timeout')), 15000)
  })
  const ws = new WebSocket(wsUrl)
  await new Promise((ok, bad) => {
    ws.addEventListener('open', ok, { once: true })
    ws.addEventListener('error', bad, { once: true })
  })
  let seq = 0
  const pending = new Map()
  const buckets = new Map()
  const axReaders = new Map()
  ws.addEventListener('close', () => {
    for (const { bad } of pending.values()) bad(new Error('Chromium connection closed'))
    pending.clear()
  })
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) {
      const { ok, bad } = pending.get(m.id)
      pending.delete(m.id)
      m.error ? bad(new Error(m.error.message)) : ok(m.result)
    } else if (m.method === 'Runtime.bindingCalled' && m.params.name === AX_BINDING && axReaders.has(m.sessionId)) {
      axReaders.get(m.sessionId)(m.params)
    } else if (buckets.has(m.sessionId)) {
      const error = browserError(m)
      if (error) buckets.get(m.sessionId).push(error)
    }
  })
  const send = (method, params = {}, sessionId) => new Promise((ok, bad) => {
    const id = ++seq
    pending.set(id, { ok, bad })
    ws.send(JSON.stringify({ id, method, params, sessionId }))
  })
  const axeSource = (a11y || withA11y) && (await import('axe-core')).default.source
  const contexts = []
  async function openTab() {
    const { browserContextId } = await send('Target.createBrowserContext')
    contexts.push(browserContextId)
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', width: viewport.width, height: viewport.height, browserContextId })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const errors = []
    buckets.set(sessionId, errors)
    const tabSend = (method, params) => send(method, params, sessionId)
    await tabSend('Page.enable')
    await tabSend('Runtime.enable')
    await tabSend('Log.enable')
    await tabSend('Emulation.setFocusEmulationEnabled', { enabled: true })
    await tabSend('Runtime.addBinding', { name: AX_BINDING })
    await tabSend('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__leganAxReady = true' })
    let axOn = null
    axReaders.set(sessionId, call => readAx(tabSend, call, axOn ??= tabSend('Accessibility.enable')))
    await tabSend('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
    await tabSend('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: scale, mobile: false })
    let axeScript = null
    const useAxe = async on => {
      if (on && !axeScript) axeScript = (await tabSend('Page.addScriptToEvaluateOnNewDocument', { source: axeSource, worldName: A11Y_WORLD })).identifier
      else if (!on && axeScript) {
        await tabSend('Page.removeScriptToEvaluateOnNewDocument', { identifier: axeScript })
        axeScript = null
      }
    }
    const evalJS = async (expr, contextId) => {
      const r = await tabSend('Runtime.evaluate', { expression: expr, contextId, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'eval failed')
      return r.result?.value
    }
    const takeErrors = () => [...new Set(errors.splice(0))]
    return { send: tabSend, evalJS, takeErrors, useAxe }
  }
  const close = async () => {
    await Promise.race([Promise.allSettled(contexts.splice(0).map(browserContextId => send('Target.disposeBrowserContext', { browserContextId }))), new Promise(ok => setTimeout(ok, 1500))])
    try { await Promise.race([send('Browser.close'), new Promise(ok => setTimeout(ok, 1500))]) } catch {}
    try { ws.close() } catch {}
    await stop()
  }
  return { openTab, close }
}

async function saveFailure(tab, name) {
  const dir = process.env.CI_ARTIFACTS_DIR
  if (!dir) return
  try {
    const shot = tab.send('Page.captureScreenshot', { format: 'png' })
    const { data } = await Promise.race([shot, new Promise((ok, bad) => setTimeout(() => bad(new Error('timeout')), 5000))])
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, name.replace(/[^\w.-]+/g, '-') + '.png'), Buffer.from(data, 'base64'))
  } catch {}
}

const A11Y_WORLD = 'legan-accessibility'
const AX_BINDING = '__leganAxRead'
const AX_TEXT = new Set(['StaticText', 'LineBreak'])

async function readAx(send, { payload, executionContextId: contextId }, enabled) {
  const { id } = JSON.parse(payload)
  const answer = value => send('Runtime.evaluate', { expression: `window.__leganAxAnswer(${id}, ${JSON.stringify(JSON.stringify(value))})`, contextId }).catch(() => {})
  try {
    await enabled
    const { result } = await send('Runtime.evaluate', { expression: `window.__leganAxTargets.get(${id})`, contextId })
    if (!result.objectId) throw new Error('the node to read is gone')
    const { node } = await send('DOM.describeNode', { objectId: result.objectId })
    const { nodes } = await send('Accessibility.getPartialAXTree', { backendNodeId: node.backendNodeId, fetchRelatives: false })
    const own = nodes.find(n => !n.ignored) ?? nodes[0]
    const { nodes: inside } = await send('Accessibility.queryAXTree', { backendNodeId: node.backendNodeId })
    const leaves = inside.filter(n => !n.ignored && AX_TEXT.has(n.role?.value)).map(n => ({ role: n.role.value, name: String(n.name?.value ?? '') }))
    await answer({ role: String(own?.role?.value ?? ''), name: String(own?.name?.value ?? ''), leaves })
  } catch (error) {
    await answer({ error: error.message })
  }
}
let missNextSheet = false
async function checkPreviewRetry(cdp, url) {
  const probe = new URL(url)
  probe.searchParams.set('embed', 'true')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  try {
    missNextSheet = true
    await cdp.send('Page.navigate', { url: probe.href })
    const end = Date.now() + 10000
    while (Date.now() < end) {
      if (!missNextSheet && await cdp.evalJS(`performance.getEntriesByType('navigation')[0]?.type === 'reload'
        && window.__STORYBOOK_ADDONS_CHANNEL__?.last('storyRendered')?.[0] === 'pages--issue'
        && !!document.querySelector('#storybook-root main')`).catch(() => false)) return ''
      await new Promise(ok => setTimeout(ok, 50))
    }
    return missNextSheet ? 'Missing preview stylesheet request' : 'Preview did not recover from a missing stylesheet'
  } finally {
    missNextSheet = false
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
}

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const file = join(root, path === '/' ? 'index.html' : path)
  if (!file.startsWith(root + sep)) { res.writeHead(403); res.end(); return }
  if (missNextSheet && path.startsWith('/assets/StoryPage-') && path.endsWith('.css')) {
    missNextSheet = false
    res.writeHead(404)
    res.end()
    return
  }
  try {
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404); res.end()
  }
})
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
const port = server.address().port

const all = Object.values(index.entries)
const inventory = {
  Components: all.filter(e => e.type === 'docs' && /^(Atoms|Molecules|Organisms|Templates)\//.test(e.title)).map(e => e.id),
  Foundations: all.filter(e => e.type === 'docs' && e.title.startsWith('Foundations/')).map(e => e.id),
  Pages: all.filter(e => e.type === 'story' && e.title.startsWith('Pages/'))
    .map(e => ({ id: e.id, name: e.name, group: e.title.split('/')[1] })),
}

async function readAxe(tab, id) {
  const unsettled = await tab.evalJS(`(${settleVisuals})()`)
  if (unsettled) return unsettled
  if (!await tab.evalJS(ADDON_OFF)) return 'Storybook’s accessibility addon runs axe by itself here, and two runs at once can hang in a frame. Keep a11y.manual on in the checker (app/.storybook/preview.jsx).'
  const framed = await waitForFrames(tab.evalJS, settleVisuals)
  if (framed) return framed
  const { frameTree } = await tab.send('Page.getFrameTree')
  const { executionContextId } = await tab.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: A11Y_WORLD })
  const steady = await steadyRead({
    watch: () => tab.evalJS(`(${watchChanges})()`),
    read: () => tab.evalJS(`(${checkAccessibility})()`, executionContextId),
    take: () => tab.evalJS(`(${takeChanges})()`),
    settle: () => tab.evalJS(`(${settleVisuals})()`),
  })
  if (steady.rereads) reread.set(id, steady.changed)
  return steady.problem || steady.result.join('\n    ')
}

let scaledChecked = 0
const reread = new Map()
const leftToStories = new Set()
const scaledAllowed = new Set()
async function checkEntry(tab, entry) {
  const { id, type, title } = entry
  const url = new URL('/iframe.html', `http://127.0.0.1:${port}`)
  url.search = new URLSearchParams({ id, viewMode: type, globals: 'theme:' + theme, ...(entry.hold ? { hold: entry.hold } : {}) })
  if ((browse || capture) && type === 'story' && title !== 'Pages/Workflows') url.searchParams.set('embed', 'true')
  const axe = axeOn(entry)
  await tab.useAxe(axe)
  tab.takeErrors()
  await tab.send('Page.navigate', { url: url.href })
  const r = await waitForPreview(tab.evalJS, entry)
  if (id.startsWith('checks-frame-story')) r.trace = await tab.evalJS("(window.__seen ?? []).join(' ') + ' passed-or-gave-up@' + Math.round(performance.now()) + ' last=' + window.__STORYBOOK_ADDONS_CHANNEL__?.last('storyRendered')?.[0].split('--')[1]").catch(e => e.message)
  const missing = r.links?.filter(target => !index.entries[target])
  if (missing?.length) r.error = 'Broken Storybook links: ' + missing.join(', ')
  if (r.hasReference === false && /^(Atoms|Molecules|Organisms|Templates)\//.test(title)) r.error = 'Missing component reference'
  const drawn = !r.error && !r.play && !r.timeout
  if (a11y && !drawn) return r
  if (!a11y && !capture && drawn) {
    const { checked, found } = await tab.evalJS(`(${measureScaledText})(${SCALED_BELOW},${JSON.stringify(SCALED_ALLOWED)})`)
    scaledChecked += checked
    for (const { allow } of found) if (allow) scaledAllowed.add(allow)
    r.error = scaledTextFault(found.filter(f => !f.allow))
  }
  if (axe && drawn) r.a11y = await readAxe(tab, id)
  if (capture && drawn) r.error = await tab.evalJS(`(${settleVisuals})()`)
  if (capture && !r.error && !r.play && !r.timeout) {
    if (!await tab.evalJS(fontProbe)) throw new Error(`Cannot capture ${id}. ${typography.family} failed to load.`)
    if (!await tab.evalJS("matchMedia('(hover: hover) and (pointer: fine)').matches")) {
      throw new Error('Chromium did not emulate a desktop pointer with hover support')
    }
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' })
    const png = Buffer.from(data, 'base64')
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20)
    if (width !== viewport.width * scale || height !== viewport.height * scale) {
      throw new Error(`Unexpected capture size ${width}×${height} for ${viewport.width}×${viewport.height} at ${scale}×`)
    }
    await writeFile(capture, png)
    console.log(`Captured ${width}×${height} PNG at ${viewport.width}×${viewport.height} CSS pixels, ${scale}× density: ${resolve(capture)}`)
  }
  if (narrow && !r.error && !r.play && !r.timeout) {
    const metrics = { ...viewport, deviceScaleFactor: scale, mobile: false }
    await tab.send('Emulation.setDeviceMetricsOverride', { ...metrics, width: 320 })
    try {
      const unsettled = await tab.evalJS(`(${settleVisuals})()`)
      const expected = id === 'introduction-overview--docs' ? inventory : null
      r.error = unsettled || await tab.evalJS(`(${checkNarrowPreview})(${JSON.stringify(id)},${JSON.stringify(expected)})`)
    } finally {
      await tab.send('Emulation.setDeviceMetricsOverride', metrics)
    }
  }
  const errors = tab.takeErrors()
  if (errors.length && !a11y && !r.error && !r.play && !r.timeout) r.error = errors.join('\n    ')
  if (id === 'introduction-overview--docs' && !a11y && !r.error && !r.timeout) {
    r.error = await checkFonts(tab, url.origin)
  }
  if (id === 'components-forms-input--playground' && !capture && !a11y && !r.error && !r.play && !r.timeout) {
    r.error = await checkInputPreview(tab, url.origin, id)
  }
  if (id === 'pages-workflows--pin-documents' && !capture && !a11y && !r.error && !r.play && !r.timeout) {
    r.error = await checkPageNavigation(tab, url.origin, id)
  }
  if (id === 'pages--issue' && !capture && !a11y && !r.error && !r.play && !r.timeout) {
    r.error = await checkPreviewRetry(tab, url)
  }
  return r
}

const ordered = [...stories, ...docs]
const SEQUENTIAL = new Set(['introduction-overview--docs', 'components-forms-input--playground', 'pages-workflows--pin-documents', 'pages--issue'])
const pooled = ordered.filter(e => !SEQUENTIAL.has(e.id))
const failures = []
const asProblem = error => {
  if (/connection closed/.test(error.message)) throw error
  return { error: 'The check itself failed: ' + error.message.replace(/^(Error: )+/, '').split('\n')[0], crashed: true }
}
const PARTS = {
  stories: r => r.error || r.play || (r.timeout ? 'timed out' : ''),
  a11y: r => a11y && r.crashed ? r.error : r.a11y,
}
const partsOf = entry => Object.fromEntries(Object.entries(PARTS).filter(([part]) => part === 'a11y' ? axeOn(entry) : !a11y))
async function runEntry(tab, entry) {
  const outcome = await onceMoreEach(() => checkEntry(tab, entry).catch(asProblem), partsOf(entry))
  const files = [join('app', entry.importPath)]
  for (const [lane, { problem, shaky }] of Object.entries(outcome)) {
    if (shaky) noteShaky({ lane, name: entry.id, files, error: shaky })
    if (problem === undefined) leftToStories.add(entry.id)
    if (problem) failures.push({ id: entry.id, type: entry.type, lane, problem, at: ordered.indexOf(entry) })
  }
  const bad = Object.values(outcome).some(o => o.problem)
  if (bad) await saveFailure(tab, entry.id)
  process.stdout.write(bad ? 'x' : '.')
}

const holds = [...new Set([...Array.from({ length: 15 }, (_, i) => 500 + 50 * i), ...Array.from({ length: 21 }, (_, i) => 560 + 10 * i)])].sort((a, b) => a - b)
const plan = [...[1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6].flatMap(rate => Array.from({ length: 4 }, () => ({ ...pooled[0], rate, hold: 0 }))), ...holds.flatMap(hold => [1, 2].map(() => ({ ...pooled[0], rate: 1, hold })))]
let tries = 0
async function counted(tab, entry) {
  const n = ++tries
  await tab.send('Emulation.setCPUThrottlingRate', { rate: entry.rate })
  const r = await checkEntry(tab, entry).catch(asProblem)
  const problem = PARTS.stories(r)
  console.log(`TRY ${n} slow ${entry.rate} hold ${entry.hold} ${problem ? 'RED ' + String(problem).split('\n')[0].slice(0, 120) : 'ok'} | ${r.trace}`)
  if (problem) failures.push({ id: entry.id, type: entry.type, lane: 'stories', problem, at: n })
}
const browser = await launchCdp()
try {
  const tabs = []
  for (let i = 0; i < Math.max(1, 2); i++) tabs.push(await browser.openTab())
  await checkInTabs({ lane: a11y ? 'a11y' : 'stories', tabs, entries: plan, check: counted, send: (tab, method) => tab.send(method) })
  for (const entry of ordered.filter(e => SEQUENTIAL.has(e.id))) await runEntry(tabs[0], entry)
} finally {
  console.log(`TRIES ${tries} RED ${failures.length}`)
  await browser.close()
  server.close()
}
const failed = failures.sort((a, b) => a.at - b.at)
const failedIds = type => new Set(failed.filter(f => f.type === type && (a11y || f.lane === 'stories')).map(f => f.id)).size
for (const [type, group, label] of [['story', stories, 'stories'], ['docs', docs, 'documentation pages']]) {
  if (group.length) console.log(`\n${group.length - failedIds(type)}/${group.length} ${label} passed (${theme})`)
}
if (withA11y) {
  const checked = entries.filter(inA11ySet).length
  console.log(`${checked - failed.filter(f => f.lane === 'a11y').length}/${checked} entries passed the a11y checks (${theme})`)
}
if (a11y || withA11y) {
  if (leftToStories.size) console.log(`a11y: left ${leftToStories.size} ${leftToStories.size === 1 ? 'entry' : 'entries'} to the stories lane, which reports their render, play and console failures: ${[...leftToStories].join(', ')}.`)
  const line = `a11y: read ${reread.size} ${reread.size === 1 ? 'entry' : 'entries'} again after the page changed during the check${reread.size ? ': ' + [...reread].map(([entry, changed]) => entry + ' (' + changed + ')').join('; ') : ''}.`
  console.log(line)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${line}\n`)
  if (process.env.CI_ARTIFACTS_DIR) {
    mkdirSync(process.env.CI_ARTIFACTS_DIR, { recursive: true })
    writeFileSync(join(process.env.CI_ARTIFACTS_DIR, 'a11y-reread.txt'), line + '\n')
  }
}
if (!a11y && !capture) {
  console.log(`Scaled text: ${scaledChecked} text elements checked`)
  if (!shard && !filter && selected.length === candidates.length) for (const line of unusedAllowed(SCALED_ALLOWED, scaledAllowed)) console.log(line)
}
const brief = text => {
  const lines = String(text).split(/\n\s*(?:Ignored nodes:|<html|<body)/)[0].trimEnd().split('\n')
  return lines.length > 15 ? [...lines.slice(0, 15), `… ${lines.length - 15} more lines`].join('\n') : lines.join('\n')
}
for (const f of failed) console.error(`  ${f.id}${withA11y && f.lane === 'a11y' ? ' [a11y]' : ''}: ${brief(f.problem)}`)
process.exit(failed.length ? 1 : 0)
