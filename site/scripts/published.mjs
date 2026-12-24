export const PUBLISHED = { legal: false }

export const EVERYTHING = Object.fromEntries(Object.keys(PUBLISHED).map(name => [name, true]))

const GAP = /\[[A-Z][A-Z0-9 -]*: [^\]]*\]/g

export const markGaps = html => html.replace(GAP, '<mark>$&</mark>')

const LEGAL_TAG = '<meta name="legan-legal" content="on">'

export const withLegalTag = (page, html, published) => page === 'login.html' && published.legal ? html.replace('</head>', `  ${LEGAL_TAG}\n</head>`) : html

export function pagesFor(pages, published, { draft = false } = {}) {
  const open = name => {
    if (!Object.hasOwn(published, name)) throw new Error(`published.mjs does not say whether ${JSON.stringify(name)} is published`)
    return published[name]
  }
  const shown = pages
    .filter(({ when, unless }) => (!when || open(when)) && !(unless && open(unless)))
    .map(({ file, path, html }) => ({ file, path, html: html(published) }))
  const files = shown.map(({ file }) => file)
  const twice = files.find((file, at) => files.indexOf(file) !== at)
  if (twice) throw new Error(`Two pages want to be ${twice}`)
  for (const { file, html } of draft ? [] : shown) {
    const gaps = html.match(GAP)
    if (gaps) throw new Error(`${file} is published with ${gaps.length} unfilled: ${gaps[0]}`)
  }
  return shown
}
