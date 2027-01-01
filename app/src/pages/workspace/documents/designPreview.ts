import { tokens } from './richText.ts'

const elements = new Set('title style main header footer aside section article nav div span p h1 h2 h3 h4 h5 h6 small strong b i em s u mark time code pre blockquote br hr ul ol li dl dt dd table thead tbody tfoot tr th td caption colgroup col label button input textarea select option progress meter fieldset legend figure figcaption'.split(' '))
const attributes = new Set('data-design class id style lang dir role type value placeholder checked selected disabled readonly min max step rows cols colspan rowspan scope width height'.split(' '))
const unsafe = /\/\*|@import|url\s*\(|image-set\s*\(|\\/i

function description(content: DocumentFragment) {
  const nodes = document.createTreeWalker(content, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  const words: string[] = []
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) words.push(node.textContent ?? '')
    if (node instanceof HTMLInputElement && node.type !== 'password' && node.type !== 'hidden') words.push(node.value || node.placeholder)
    if (node instanceof HTMLTextAreaElement && !node.value) words.push(node.placeholder)
  }
  return words.join(' ').replace(/\s+/g, ' ').trim()
}

export function designPreview(source: string) {
  if (!/^<!doctype html>\s*<html data-design>/i.test(source.trimStart())) return
  if (/<!--|\/\*|<\s*script\b/i.test(source)) return null
  const match = /^<!doctype html>\s*<html data-design>\s*<head>\s*(<title>[^<]+<\/title>(?:\s*<style>[^<]*<\/style>)*)\s*<\/head>\s*<body>([\s\S]*)<\/body>\s*<\/html>$/i.exec(source.trim())
  if (!match) return null
  const page = document.createDocumentFragment()
  let parent: DocumentFragment | HTMLElement = page
  for (const token of tokens(match[1]! + match[2]!)) {
    if (token.text !== undefined) {
      parent.append(token.text)
      continue
    }
    if (!elements.has(token.tag)) return null
    if (token.close) {
      if (!(parent instanceof HTMLElement) || parent.localName !== token.tag) return null
      parent = parent.parentNode as HTMLElement | DocumentFragment
      continue
    }
    const element = document.createElement(token.tag)
    for (const [name, value] of Object.entries(token.attrs)) {
      if (name === 'style') {
        if (unsafe.test(value)) return null
        element.dataset['inline'] = value
      } else if (attributes.has(name) || /^aria-[a-z-]+$/.test(name)) element.setAttribute(name, value)
      else return null
    }
    parent.append(element)
    if (!token.selfClosing && !['br', 'hr', 'input', 'col'].includes(token.tag)) parent = element
  }
  const title = page.querySelector('title')?.textContent.trim()
  if (parent !== page || !title || page.querySelectorAll('title').length !== 1) return null
  const styles = [...page.querySelectorAll('style')]
  const css = styles.map(style => style.textContent).join('\n')
  if (unsafe.test(css)) return null
  for (const style of styles) style.remove()
  page.querySelector('title')?.remove()
  return { title, css, content: page, description: description(page) }
}

export type Design = NonNullable<ReturnType<typeof designPreview>>

export function drawDesign(frame: HTMLIFrameElement, design: Design) {
  const page = frame.contentDocument
  if (!page) return
  const sheet = new page.defaultView!.CSSStyleSheet()
  sheet.replaceSync(design.css)
  page.adoptedStyleSheets = [sheet]
  const content = design.content.cloneNode(true) as DocumentFragment
  page.body.inert = true
  page.body.replaceChildren(content)
  for (const element of page.body.querySelectorAll<HTMLElement>('[data-inline]')) {
    element.style.cssText = element.dataset['inline']!
    delete element.dataset['inline']
  }
}
