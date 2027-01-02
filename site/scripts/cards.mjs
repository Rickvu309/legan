import { SITE } from '../products.js'
import copy from './home-products.json' with { type: 'json' }
import { escape } from './pages.mjs'

export const homeCard = { path: '/', stack: true, lines: copy.task.title.split('<br>'), description: copy.task.intro }
export const formerCard = {
  path: '/',
  lines: ['Leave the legwork', 'to Legan.'],
  file: 'og.png',
  description: 'Send work by email or Telegram. Legan uses Claude Code or Codex on your computer to draft documents and decks for review.',
}

export const legalCards = [
  { path: '/privacy', lines: ['Privacy'], description: 'What Legan stores, where, for how long, who else receives it, and how to have your data deleted.' },
  { path: '/terms', lines: ['Terms'], description: 'The terms for using Legan, in plain words.' },
]

export function productCard({ key, name }, path) {
  const { photo, share } = copy[key]
  return { path, lines: share, photo, product: name }
}

export const imageName = path => path === '/' ? 'og.png' : `og-${path.slice(1)}.png`

export function shareValues({ path, lines, product, description }) {
  const headline = lines.join(' ')
  const title = product ? 'Legan ' + product : headline
  return {
    canonical: SITE + path,
    shareTitle: escape(title),
    shareAlt: escape(product ? title + '. ' + headline : 'Legan. ' + headline),
    shareImage: SITE + '/' + imageName(path),
    line: escape(description),
  }
}
