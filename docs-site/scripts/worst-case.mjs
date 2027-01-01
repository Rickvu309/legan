import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const FILE_NAME = 'Bien_ban_hop_khach_hang_quy_4_ban_cuoi_da_duyet_2026_v12.pdf'
const LONG_NAME = 'LEGAN_WORKSPACE_DIRECTORY_FOR_SCHEDULED_REPORTS'
const QUERY = `how do I move a whole workspace with its projects to another computer ${FILE_NAME}`
const NAMES = '/__worst/names'
const SHORT = '/__worst/title'
const PHONES = [320, 390]

const page = (url, title, description = 'Đặng Thị Ngọc Hân đã duyệt.') => ({ type: 'page', tab: 'docs', file: 'worst-case.mdx', url, title, description })

const FOUND = {
  url: NAMES + '/',
  excerpt: `<mark>${FILE_NAME}</mark>`,
  meta: { title: LONG_NAME, group: FILE_NAME },
  filters: { tab: ['Docs'] },
  sub_results: [{ title: FILE_NAME, url: `${NAMES}/#dat-lich`, excerpt: `Đặt lịch <mark>${LONG_NAME}</mark>`, anchor: { element: 'h2', id: 'dat-lich' } }],
}

const SEARCH = `const one = ${JSON.stringify(FOUND)}
export const options = async () => {}
export const init = async () => {}
let failed = false
export const search = async (words, options) => {
  if (words === 'retry' && options.filters.tab === 'Docs') {
    if (!failed) {
      failed = true
      throw new Error('offline')
    }
    words = 'one'
  }
  return { results: words === 'one' ? [{ id: 'one', data: async () => one }] : [] }
}
`

export async function worstCasePages({ root, dist, origin }) {
  const { renderPage } = await import(pathToFileURL(join(root, 'node_modules/.cache/legan-docs-ssr/render.mjs')).href)
  const home = readFileSync(join(dist, 'index.html'), 'utf8')
  const first = pattern => home.match(pattern)[1]
  const assets = {
    css: [...home.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(match => match[1]),
    themeScript: first(/<script src="([^"]+)"/),
    clientScript: first(/<script type="module" src="([^"]+)"/),
    font: first(/<link rel="preload" href="([^"]+)"/),
  }
  const names = page(NAMES, `${LONG_NAME} and ${FILE_NAME}`, `Send ${FILE_NAME} to every customer.`)
  const short = page(SHORT, 'Troubleshooting')
  const folder = (name, title, depth, children) => ({ type: 'folder', name, title, depth, children })
  const tabs = [
    { id: 'docs', label: 'Docs', base: '/', pages: [names, short], children: [
      folder('long', FILE_NAME, 0, [names, { type: 'separator', label: LONG_NAME }, folder('inside', LONG_NAME, 1, [short])]),
      folder('one', 'Ý', 0, [page('/', 'Ở')]),
    ] },
    { id: 'use-cases', label: 'Use Cases', base: '/use-cases', pages: [], children: [] },
    { id: 'learn', label: 'Learn', base: '/learn', pages: [], children: [] },
  ]
  const render = shown => renderPage({
    tabs, page: shown, prev: shown === short ? names : null, next: shown === names ? short : null, assets, origin,
    hasPublicFile: path => existsSync(join(dist, path)), readPublicFile: () => null, module: '/test/fixtures/worst-case.mdx', warn: message => { throw new Error(message) },
  })
  return new Map([
    [NAMES, { type: 'text/html; charset=utf-8', body: render(names) }],
    [SHORT, { type: 'text/html; charset=utf-8', body: render(short) }],
    ['/pagefind/pagefind.js', { type: 'text/javascript; charset=utf-8', body: SEARCH }],
  ])
}

const MEASURE = `
  const linesOf = el => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const lines = []
    while (walker.nextNode()) {
      if (walker.currentNode.parentElement.closest('.docs-visually-hidden')) continue
      const range = document.createRange()
      range.selectNodeContents(walker.currentNode)
      lines.push(...[...range.getClientRects()].filter(line => line.width > 0))
    }
    return lines
  }
  const past = selector => {
    const end = document.querySelector('.docs-article').getBoundingClientRect().right
    return [...document.querySelectorAll(selector)].flatMap(el => {
      const over = Math.round(Math.max(0, ...linesOf(el).map(line => line.right)) - end)
      return over > 1 ? [el.className + ' runs ' + over + 'px past the article'] : []
    })
  }
  const wide = selector => [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length).flatMap(el => {
    const over = Math.round(Math.max(0, ...linesOf(el).map(line => line.right)) - el.getBoundingClientRect().right)
    return over > 1 ? [el.className + ' runs ' + over + 'px past its box'] : []
  })
`

const measured = body => `(() => { ${MEASURE} ${body} })()`

export async function checkWorstCase({ cdp, origin, fail, until }) {
  const look = async (where, body) => { for (const message of await cdp.evaluate(measured(body))) fail(where, message) }
  const open = async (path, width, scheme = 'light') => {
    await cdp.open(origin + path, { width, height: 844 }, scheme)
    await cdp.evaluate('document.fonts.ready.then(() => true)')
  }
  const still = where => until(where, `document.getAnimations().every(one => one.playState !== 'running')`)

  for (const [width, scheme] of [[390, 'light'], [390, 'dark'], [1440, 'light'], [1440, 'dark']]) {
    const where = `guide table at ${width}px, ${scheme}`
    await open('/your-computer/claude-code-and-codex', width, scheme)
    const command = `[...document.querySelectorAll('.mdx-table code')].find(el => el.textContent === 'npm install -g @anthropic-ai/claude-code')`
    if (!await cdp.evaluate(`Boolean(${command})`)) {
      fail(where, 'the install command is missing or changed')
      continue
    }
    const table = `${command}.closest('.mdx-table')`
    await look(where, `
      const code = ${command}
      const box = code.closest('.mdx-table')
      box.scrollIntoView({ block: 'center' })
      const out = []
      if (document.documentElement.dataset.theme !== '${scheme}') out.push('the requested theme is missing')
      if (${width} === 1440) {
        if (box.scrollWidth > box.clientWidth) out.push('the table does not fit at full width')
        return out
      }
      if (box.scrollWidth <= box.clientWidth || document.documentElement.scrollWidth > innerWidth) out.push('the table must scroll inside the page')
      if (new Set(linesOf(code).map(line => line.top)).size < 2) out.push('the install command does not wrap')
      const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const node = walker.currentNode
        for (const word of node.data.matchAll(/\\S+/g)) {
          const range = document.createRange()
          range.setStart(node, word.index)
          range.setEnd(node, word.index + word[0].length)
          if (range.getClientRects().length > 1) out.push('the install command breaks inside ' + word[0])
        }
      }
      return out`)
    if (width === 390) await cdp.shot(`install-${scheme}`)
    const clip = await cdp.evaluate(`(() => {
      const box = ${table}
      box.querySelector('table').style.visibility = 'hidden'
      const rect = box.getBoundingClientRect()
      return { x: Math.floor(rect.right) - 10, y: Math.floor(rect.top + scrollY + rect.height / 2), width: 8, height: 2, scale: 1 }
    })()`)
    const edge = async () => (await cdp.send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true })).data
    const start = await edge()
    await cdp.evaluate(`${table}.scrollLeft = ${table}.scrollWidth`)
    const end = await edge()
    await cdp.evaluate(`${table}.style.backgroundImage = 'none'`)
    const plain = await edge()
    if (width === 1440) {
      if (start !== plain) fail(where, 'the cue appears when the table fits')
      continue
    }
    if (start === plain) fail(where, 'the table has no cue for more columns')
    if (end !== plain) fail(where, 'the cue remains at the last column')
    await look(where, `
      const code = ${command}
      code.replaceChildren(Object.assign(document.createElement('span'), { textContent: 'https://example.invalid/' + 'a'.repeat(120) }))
      return document.documentElement.scrollWidth > innerWidth ? ['a long address widens the page'] : []`)
  }

  for (const width of PHONES) {
    const at = `at ${width}px`
    await open(NAMES, width)
    await cdp.shot(`names-${width}`)
    await look(`worst case, words that cannot break ${at}`, `
      const parts = '.docs-title, .docs-description, .docs-heading, .docs-body > p:not(:has(.mdx-link-external)), .callout-title, .callout-text, .step-title, .step-body > p, .mdx-accordion-title, .cards-title, .cards-text, .pager-title'
      return [...new Set([...wide(parts), ...past(parts)])]`)
    await look(`worst case, a long outside link ${at}`, `
      const link = document.querySelector('.docs-body > p > .mdx-link-external')
      const last = linesOf(link).at(-1)
      const arrow = link.querySelector('.mdx-external').getBoundingClientRect()
      const beside = arrow.left >= last.right - 1 && arrow.left <= last.right + 8 && arrow.top < last.bottom && arrow.bottom > last.top
      return [...wide('.docs-body > p:has(> .mdx-link-external)'), ...(beside ? [] : ['the arrow is not right after the last word'])]`)
    await look(`worst case, the page ${at}`, `
      const over = document.documentElement.scrollWidth - document.documentElement.clientWidth
      return over > 0 ? ['it scrolls sideways by ' + over + 'px'] : []`)
    await look(`worst case, table and code ${at}`, `
      const end = document.querySelector('.docs-article').getBoundingClientRect().right
      const out = [...document.querySelectorAll('.mdx-table, .cblock')].filter(el => el.getBoundingClientRect().right > end + 1).map(el => el.className + ' is wider than the page')
      const word = [...document.querySelectorAll('.mdx-table td')].find(cell => cell.textContent === 'Troubleshooting')
      if (linesOf(word).length !== 1) out.push('a table cell breaks an ordinary word')
      const copy = document.querySelector('.cblock-copy').getBoundingClientRect()
      if (document.querySelector('.cblock-file').getBoundingClientRect().right > copy.left) out.push('the file name runs under Copy')
      return out`)
    await cdp.evaluate(`document.querySelector('.docs-body > .mdx-table').scrollIntoView({ block: 'center' })`)
    await cdp.shot(`table-${width}`)

    await cdp.evaluate(`document.querySelector('[data-sidebar-toggle]').click()`)
    await still('worst case, sidebar')
    await cdp.shot(`sidebar-${width}`)
    await checkSidebar(at)
    await look(`worst case, the focus ring in the sidebar ${at}`, `
      const link = document.querySelector('.docs-nav-link[aria-current="page"]')
      if (!link.matches(':focus-visible')) return ['the current page has no focus ring']
      const { outlineOffset, outlineWidth } = getComputedStyle(link)
      const cut = Math.round(document.querySelector('.docs-sidebar-scroll').getBoundingClientRect().left - link.getBoundingClientRect().left + parseFloat(outlineOffset) + parseFloat(outlineWidth))
      return cut > 0 ? ['it is cut by ' + cut + 'px'] : []`)

    await open(SHORT, width)
    await cdp.shot(`title-${width}`)
    await look(`worst case, title and its actions ${at}`, `
      const actions = document.querySelector('.docs-actions').getBoundingClientRect()
      const under = linesOf(document.querySelector('.docs-title')).some(line => line.right > actions.left && line.top < actions.bottom && line.bottom > actions.top)
      document.querySelector('[data-actions-toggle]').click()
      const menu = document.querySelector('.docs-actions-menu').getBoundingClientRect()
      return [...(linesOf(document.querySelector('.docs-title')).length > 1 ? ['one ordinary word of the title breaks'] : []), ...(under ? ['the title runs under Copy Markdown'] : []), ...(menu.left < 0 || menu.right > document.documentElement.clientWidth ? ['the menu leaves the page'] : [])]`)
    await cdp.shot(`menu-${width}`)

    await open('/no-such-page', width)
    await cdp.shot(`not-found-${width}`)
    await look(`worst case, the 404 page ${at}`, `
      const edge = Math.min(...[...document.querySelectorAll('.docs-not-found > *')].map(el => el.getBoundingClientRect().left))
      return edge < 16 ? ['its text starts ' + Math.round(edge) + 'px from the edge'] : []`)
  }

  await open(NAMES, 1440)
  await cdp.shot('names-1440')
  await checkSidebar('at 1440px')

  const retry = 'worst case, retry a filtered search'
  await open(NAMES, 390)
  await cdp.key('k', { meta: true })
  await until(retry, "document.activeElement?.classList.contains('cmdm-input')")
  await cdp.evaluate("document.querySelector('.docs-search-filter[aria-checked=true]').focus()")
  await cdp.key('ArrowDown')
  await look(retry, `
    const stops = [...document.querySelectorAll('.docs-search-filter')].filter(el => el.tabIndex === 0)
    const docs = stops[0]
    return stops.length === 1 && docs === document.activeElement && docs.textContent === 'Docs' && docs.matches('[aria-checked=true]') ? [] : ['the filter row did not move to Docs']`)
  await cdp.evaluate("document.querySelector('.cmdm-input').focus()")
  await cdp.type('retry')
  await until(retry, "document.querySelector('.docs-search-retry')?.textContent === 'Try again'")
  await cdp.evaluate("document.querySelector('.docs-search-retry')?.focus()")
  await cdp.key('Enter')
  await until(retry, "document.querySelector('.docs-search-title') && document.activeElement?.value === 'retry'")

  for (const width of [320, 1440]) {
    const at = `at ${width}px`
    await open(NAMES, width)
    await cdp.key('k', { meta: true })
    await until('worst case, search', `document.activeElement?.classList.contains('cmdm-input')`)
    await cdp.type(QUERY)
    await until('worst case, search with no result', `document.querySelector('.docs-search .cmdm-empty')?.textContent.startsWith('No results for')`)
    await still('worst case, search')
    await cdp.shot(`search-none-${width}`)
    await look(`worst case, search with no result ${at}`, `
      const box = document.querySelector('.docs-search .cmdm-empty')
      const rect = box.getBoundingClientRect()
      const lines = linesOf(box)
      const over = Math.round(Math.max(rect.top - Math.min(...lines.map(line => line.top)), Math.max(...lines.map(line => line.bottom)) - rect.bottom))
      return [...wide('.docs-search .cmdm-empty'), ...(over > 1 ? ['its lines run ' + over + 'px out of their row'] : [])]`)

    await open(NAMES, width)
    await cdp.key('k', { meta: true })
    await until('worst case, search', `document.activeElement?.classList.contains('cmdm-input')`)
    await cdp.type('one')
    await until('worst case, search with one result', `!!document.querySelector('.docs-search .docs-search-heading')`)
    await still('worst case, search')
    await cdp.shot(`search-one-${width}`)
    await look(`worst case, search with one result ${at}`, `
      return wide('.docs-search-crumbs, .docs-search-title, .docs-search-heading, .docs-search-excerpt')`)
  }
  for (const error of cdp.takeErrors()) fail('worst case', error)

  function checkSidebar(at) {
    return look(`worst case, sidebar ${at}`, `
      const arrows = [...document.querySelectorAll('.docs-nav-folder-title')].filter(title => title.querySelector('.docs-nav-chevron').getBoundingClientRect().right > title.getBoundingClientRect().right)
      return [...wide('.docs-nav-group-title, .docs-nav-link, .docs-nav-folder-title, .docs-nav-separator'), ...arrows.map(() => 'the arrow of a folder leaves its row')]`)
  }
}
