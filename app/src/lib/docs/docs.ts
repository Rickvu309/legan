export const DOCS_ORIGIN = 'https://docs.legan.app'

export const DOCS = {
  home: '/',
  quickstart: '/get-started/quickstart',
  connectComputer: '/get-started/connect-your-computer',
  email: '/channels/email',
  telegram: '/channels/telegram',
  templates: '/product/templates',
  splitDocument: '/product/documents-and-decks#split-a-document-that-is-too-large',
} as const

export type DocsPage = keyof typeof DOCS

export const docsUrl = (page: DocsPage) => DOCS_ORIGIN + (DOCS[page] === '/' ? '' : DOCS[page])

export const openDocs = (page: DocsPage = 'home') => window.open(docsUrl(page), '_blank', 'noopener')
