import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkMdx from 'remark-mdx'
import remarkGfm from 'remark-gfm'
import remarkFrontmatter from 'remark-frontmatter'
import remarkStringify from 'remark-stringify'
import { keepOpen } from '../held.mjs'
import { liftKitItems } from './remark-kit.mjs'
import { addressRows, productFact, productRows } from './product-rows.mjs'
import { SITE, STEPS } from '../products.mjs'

const TONE_LABELS = { neutral: 'Note', accent: 'Tip', pending: 'Caution', error: 'Warning' }

const text = value => ({ type: 'text', value })
const strong = value => ({ type: 'strong', children: [text(value)] })
const inlineCode = value => ({ type: 'inlineCode', value })
const tableRow = (...cells) => ({ type: 'tableRow', children: cells.map(children => ({ type: 'tableCell', children })) })
const paragraph = (...children) => ({ type: 'paragraph', children })

const isJsx = node => node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement'
const isPhrasing = node => !['paragraph', 'heading', 'list', 'listItem', 'blockquote', 'code', 'table', 'thematicBreak', 'html'].includes(node.type)

export function attribute(node, name) {
  const found = node.attributes?.find(attr => attr.type === 'mdxJsxAttribute' && attr.name === name)
  if (!found) return undefined
  if (found.value === null || found.value === undefined) return true
  if (typeof found.value === 'string') return found.value
  const source = found.value.value.trim()
  try {
    return JSON.parse(source)
  } catch {
    try {
      return JSON.parse(source.replace(/'/g, '"').replace(/,\s*([\]}])/g, '$1'))
    } catch {
      return source
    }
  }
}

const plainText = node => node.type === 'text' || node.type === 'inlineCode' ? node.value : (node.children ?? []).map(plainText).join('')

const toFlow = nodes => {
  const out = []
  let run = []
  const flush = () => {
    if (run.length) out.push(paragraph(...run))
    run = []
  }
  for (const node of nodes) {
    if (isPhrasing(node)) run.push(node)
    else {
      flush()
      out.push(node)
    }
  }
  flush()
  return out
}

const phrasingOf = nodes => {
  const out = []
  nodes.forEach((node, i) => {
    if (i && out.length) out.push(text(' '))
    if (node.type === 'paragraph') out.push(...node.children)
    else if (isPhrasing(node)) out.push(node)
    else out.push(text(plainText(node)))
  })
  return out
}

const absolute = (url, origin) => origin && typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') ? origin.replace(/\/$/, '') + url : url

export const componentToMarkdown = {
  Callout(node, children) {
    const title = attribute(node, 'title')
    const label = typeof title === 'string' && title ? title : TONE_LABELS[attribute(node, 'tone')] ?? TONE_LABELS.neutral
    const body = toFlow(children)
    if (body[0]?.type === 'paragraph') body[0] = paragraph(strong(label), text(': '), ...body[0].children)
    else body.unshift(paragraph(strong(label)))
    return [{ type: 'blockquote', children: body }]
  },
  Steps(node, children) {
    return [{ type: 'list', ordered: true, start: 1, spread: true, children: children.filter(child => child.type === 'listItem') }]
  },
  Step(node, children) {
    return [{ type: 'listItem', spread: true, children: [paragraph(strong(String(attribute(node, 'title') ?? ''))), ...toFlow(children)] }]
  },
  Cards(node, children) {
    return [{ type: 'list', ordered: false, spread: false, children: children.filter(child => child.type === 'listItem') }]
  },
  Card(node, children, options) {
    const link = { type: 'link', url: absolute(String(attribute(node, 'href') ?? ''), options.origin), children: [text(String(attribute(node, 'title') ?? ''))] }
    const rest = phrasingOf(children)
    return [{ type: 'listItem', spread: false, children: [paragraph(link, ...(rest.length ? [text(': '), ...rest] : []))] }]
  },
  Products() {
    return [{
      type: 'list',
      ordered: false,
      spread: false,
      children: productRows().map(({ name, stage, line, note, link, parts }) => {
        const title = link ? { type: 'link', url: link, children: [text(name)] } : strong(name)
        return { type: 'listItem', spread: false, children: [paragraph(title, text([` (${stage}): ${line}`, ...(note ? [note] : []), ...parts.map(part => `${part.name} (${part.stage}).`)].join(' ')))] }
      }),
    }]
  },
  Product(node) {
    return [text(productFact({ of: attribute(node, 'of'), part: attribute(node, 'part'), show: attribute(node, 'show') }))]
  },
  ProductAddresses(node) {
    return [{
      type: 'table',
      children: [
        tableRow([text('Address')], [text('What you find there')]),
        tableRow([inlineCode(new URL(SITE).host)], [text(String(attribute(node, 'site') ?? ''))]),
        ...addressRows().map(({ host, name, line }) => tableRow([inlineCode(host)], [strong(name), text(`: ${line}`)])),
      ],
    }]
  },
  ProductSteps() {
    return [{ type: 'list', ordered: true, start: 1, spread: false, children: STEPS.map(({ who, text: does }) => ({ type: 'listItem', spread: false, children: [paragraph(strong(who), text(' ' + does))] })) }]
  },
  Kbd(node, children) {
    return [text(children.map(plainText).join(''))]
  },
  Tabs(node, children) {
    return children
  },
  Tab(node, children) {
    return [paragraph(strong(String(attribute(node, 'value') ?? ''))), ...toFlow(children)]
  },
  Accordion(node, children) {
    return [paragraph(strong(String(attribute(node, 'title') ?? ''))), ...toFlow(children)]
  },
  Screenshot(node, children, options) {
    if (!options.origin) return []
    const story = String(attribute(node, 'story') ?? '')
    const image = { type: 'image', url: absolute(`/shots/${story}-light.webp`, options.origin), alt: String(attribute(node, 'alt') ?? ''), title: null }
    return node.type === 'mdxJsxTextElement' ? [image] : [paragraph(image)]
  },
}

function transform(node, options) {
  if (!node.children) return [node]
  node.children = node.children.flatMap(child => {
    if (child.type === 'yaml' || child.type === 'toml' || child.type === 'mdxjsEsm' || child.type === 'mdxFlowExpression' || child.type === 'mdxTextExpression') return []
    if (child.type === 'code') return [{ ...child, meta: null }]
    if ((child.type === 'link' || child.type === 'definition') && options.origin) child.url = absolute(child.url, options.origin)
    if (!isJsx(child)) return transform(child, options)
    const inner = transform({ type: 'fragment', children: child.children ?? [] }, options)[0].children
    const convert = componentToMarkdown[child.name]
    if (convert) return convert(child, inner, options)
    return child.type === 'mdxJsxFlowElement' ? toFlow(inner) : inner
  })
  if (node.type === 'paragraph' || node.type === 'heading') {
    node.children = node.children.filter((child, i, all) => !(child.type === 'text' && child.value === '' && all.length > 1))
  }
  return [node]
}

const processor = unified().use(remarkParse).use(remarkMdx).use(remarkFrontmatter, ['yaml']).use(remarkGfm)
const printer = unified().use(remarkGfm).use(remarkStringify, { bullet: '-', emphasis: '_', strong: '*', fence: '`', fences: true, rule: '-', listItemIndent: 'one', incrementListMarker: true })

export const parseMdx = source => processor.runSync(processor.parse(source))

export function mdxToMarkdown(source, options = {}) {
  const tree = parseMdx(source)
  keepOpen(tree, options.open)
  liftKitItems(tree)
  transform(tree, options)
  tree.children = tree.children.filter(child => !(child.type === 'paragraph' && !child.children.length))
  const markdown = printer.stringify(tree).replace(/\n{3,}/g, '\n\n').trim()
  return markdown ? markdown + '\n' : ''
}
