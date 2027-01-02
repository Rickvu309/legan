export const PUBLISHED = { invitations: true, invitationMail: false, home: true, legal: true, hub: true, notices: true, conversation: false, mailNotices: true, sources: true, dailyNote: true, mailTryAgain: true, telegramButtons: true, products: true }

export const EVERYTHING = Object.fromEntries(Object.keys(PUBLISHED).map(name => [name, true]))

export const FORMER = { ...PUBLISHED, home: false }

const HELD_PART = /<(section|span|p) data-when="(\w+)"([^>]*)>([\s\S]*?)<\/\1>/g
const GAP = /\[[A-Z][A-Z0-9 -]*: [^\]]*\]/g

export const markGaps = html => html.replace(GAP, '<mark>$&</mark>')

const LEGAL_TAG = '<meta name="legan-legal" content="on">'

export const withLegalTag = (page, html, published) => page === 'login.html' && published.legal ? html.replace('</head>', `  ${LEGAL_TAG}\n</head>`) : html

export function pagesFor(pages, published, { draft = false } = {}) {
  const open = name => {
    if (!Object.hasOwn(published, name)) throw new Error(`published.mjs does not say whether ${JSON.stringify(name)} is published`)
    return published[name]
  }
  const openParts = html => {
    const kept = html.replace(HELD_PART, (_, tag, name, rest, inside) => (open(name) ? `<${tag}${rest}>${inside}</${tag}>` : ''))
    if (kept.includes('data-when')) throw new Error('Only a section, a paragraph or a span can wait with data-when="name", written first')
    return kept
  }
  const shown = pages
    .filter(({ when, unless }) => (!when || open(when)) && !(unless && open(unless)))
    .map(({ file, path, html, card }) => ({ file, path, card, html: openParts(html(published)) }))
  const files = shown.map(({ file }) => file)
  const twice = files.find((file, at) => files.indexOf(file) !== at)
  if (twice) throw new Error(`Two pages want to be ${twice}`)
  for (const { file, html } of draft ? [] : shown) {
    const gaps = html.match(GAP)
    if (gaps) throw new Error(`${file} is published with ${gaps.length} unfilled: ${gaps[0]}`)
  }
  return shown
}
