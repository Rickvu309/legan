const CODE = /(?<![\\`])(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g
const PAGE = /(?:(https?:\/\/)([\w.-]*)|[\w.-]*)github\.com\/[^\s/]+\/[^\s/]+\/(?:issues|pull|discussions)\/\d+/gi
const ADDRESS = /https?:\/\/[^\s<>()[\]]+/gi
const NUMBER = /(?:[\w.-]+\/[\w.-]+|[\w-]+)?\\?#\d+|(?<![A-Za-z0-9])GH-\d+/gi
const PERSON = /(?<![A-Za-z0-9])@[A-Za-z0-9][\w-]*/g

const found = (text, pattern) => text.match(pattern) ?? []

export function actsOn(text, { markdown = false } = {}) {
  const read = markdown ? text.replace(CODE, ' ') : text
  const pages = [...read.matchAll(PAGE)].filter(([, scheme, sub]) => !scheme || !sub).map(([whole]) => whole)
  const rest = read.replace(PAGE, ' ').replace(ADDRESS, ' ')
  return [...pages, ...found(rest, NUMBER), ...found(rest, PERSON)]
}

export const FORMS = [
  '#12', 'GH-12', 'acme/stock-room#12', 'acme#12', '\\#12', 'https://github.com/acme/stock-room/issues/12', 'https://GitHub.com/acme/stock-room/issues/12', 'http://github.com/acme/stock-room/issues/12',
  'https://github.com/acme/stock-room/pull/12', 'https://github.com/acme/stock-room/issues/12#issuecomment-1', 'https://github.com/acme/stock-room/issues/12?a=1', 'github.com/acme/stock-room/issues/12',
  '[the issue](https://github.com/acme/stock-room/issues/12)', '<https://github.com/acme/stock-room/issues/12>', 'redirect.github.com/acme/stock-room/issues/12', '@octocat', '@acme/owners', '*@octocat*',
]

export const HARMLESS = [
  '#\u206012', 'GH-\u206012', '@\u2060octocat', 'https://redirect.github.com/acme/stock-room/issues/12', '[the issue](https://redirect.github.com/acme/stock-room/issues/12)', 'github.com/acme/stock-room/issues/\u206012',
  'an@example.com', 'https://example.com/@octocat/post', 'https://example.com/page#12', 'https://github.com/acme/stock-room', '# 12',
]
