import { createCssVariablesTheme, createHighlighter } from 'shiki'

export const LANGUAGES = {
  bash: 'Bash',
  sh: 'Shell',
  shell: 'Shell',
  zsh: 'Zsh',
  powershell: 'PowerShell',
  ps1: 'PowerShell',
  bat: 'Batch',
  json: 'JSON',
  jsonc: 'JSON',
  js: 'JavaScript',
  javascript: 'JavaScript',
  jsx: 'JSX',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  tsx: 'TSX',
  yaml: 'YAML',
  yml: 'YAML',
  toml: 'TOML',
  ini: 'INI',
  md: 'Markdown',
  markdown: 'Markdown',
  html: 'HTML',
  css: 'CSS',
  diff: 'Diff',
  python: 'Python',
  py: 'Python',
  sql: 'SQL',
  http: 'HTTP',
  xml: 'XML',
  text: 'Text',
  txt: 'Text',
  plaintext: 'Text',
}

const PLAIN = new Set(['text', 'txt', 'plaintext'])

const theme = createCssVariablesTheme({ name: 'legan', variablePrefix: '--sh-', fontStyle: true })

let highlighter
const getHighlighter = () => {
  highlighter ??= createHighlighter({
    themes: [theme],
    langs: [...new Set(Object.keys(LANGUAGES).filter(id => !PLAIN.has(id)))],
  })
  return highlighter
}

export function parseMeta(meta = '') {
  const result = { filename: undefined, highlight: new Set(), nowrap: /(?:^|\s)nowrap(?:\s|$)/.test(meta.replace(/"[^"]*"|'[^']*'/g, '')) }
  const named = /(?:title|filename)=(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(meta)
  if (named) result.filename = named[1] ?? named[2] ?? named[3]
  const ranges = /\{([\d,\s-]+)\}/.exec(meta)
  if (ranges) {
    for (const part of ranges[1].split(',')) {
      const [from, to] = part.trim().split('-').map(Number)
      if (!from) continue
      for (let line = from; line <= (to || from); line++) result.highlight.add(line)
    }
  }
  return result
}

const tokenClass = color => {
  const match = /^var\(--sh-(?:token-)?([\w-]+)\)$/.exec(color ?? '')
  return match && match[1] !== 'foreground' ? 'sh-' + match[1] : undefined
}

const textOf = node => node.type === 'text' ? node.value : (node.children ?? []).map(textOf).join('')

export function highlightLines(hl, code, language) {
  const source = code.replace(/\n$/, '')
  if (!language || PLAIN.has(language) || !LANGUAGES[language]) return source.split('\n').map(line => [{ content: line }])
  return hl.codeToTokens(source, { lang: language, theme: 'legan' }).tokens.map(line => line.map(token => ({
    content: token.content,
    className: [tokenClass(token.color), token.fontStyle & 1 ? 'sh-italic' : '', token.fontStyle & 2 ? 'sh-bold' : ''].filter(Boolean).join(' ') || undefined,
  })))
}

export function rehypeCode({ warn = message => console.warn('warning: ' + message) } = {}) {
  return async (tree, file) => {
    const hl = await getHighlighter()
    const visit = (node, inTable = false) => {
      for (const child of node.children ?? []) {
        if (child.type === 'element' && child.tagName === 'pre' && child.children?.[0]?.tagName === 'code') transform(child, file)
        else if (inTable && child.tagName === 'code') {
          child.children = textOf(child).split(/( +)/).map(value => value.startsWith(' ')
            ? { type: 'text', value }
            : { type: 'element', tagName: 'span', properties: {}, children: [{ type: 'text', value }] })
        } else visit(child, inTable || child.tagName === 'table')
      }
    }
    const transform = (pre, file) => {
      const code = pre.children[0]
      const classes = [code.properties?.className ?? []].flat()
      const language = classes.map(String).find(name => name.startsWith('language-'))?.slice('language-'.length).toLowerCase()
      if (language && !LANGUAGES[language]) warn(`${file?.path ?? 'a page'}: code block language "${language}" is not highlighted; use one of ${Object.keys(LANGUAGES).join(', ')}`)
      const meta = parseMeta(code.data?.meta ?? '')
      const lines = highlightLines(hl, textOf(code), language)
      pre.properties = {
        dataLanguage: language,
        dataLabel: language ? (LANGUAGES[language] ?? language) : undefined,
        dataFilename: meta.filename,
        dataWrap: language === 'text' && !meta.nowrap ? 'narrow' : undefined,
      }
      code.properties = {}
      code.children = lines.map((tokens, i) => ({
        type: 'element',
        tagName: 'span',
        properties: { className: meta.highlight.has(i + 1) ? ['cblock-line', 'is-highlighted'] : ['cblock-line'] },
        children: [{
          type: 'element',
          tagName: 'span',
          properties: { className: ['cblock-text'] },
          children: tokens.length && tokens.some(token => token.content)
            ? tokens.map(token => token.className
              ? { type: 'element', tagName: 'span', properties: { className: token.className.split(' ') }, children: [{ type: 'text', value: token.content }] }
              : { type: 'text', value: token.content })
            : [{ type: 'text', value: '\u200b' }],
        }],
      }))
    }
    visit(tree)
  }
}
