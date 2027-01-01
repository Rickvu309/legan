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
  const template = document.createElement('template')
  const match = /^<!doctype html>\s*<html data-design>\s*<head>\s*(<title>[^<]+<\/title>(?:\s*<style>[^<]*<\/style>)*)\s*<\/head>\s*<body>([\s\S]*)<\/body>\s*<\/html>$/i.exec(source.trim())
  if (!match || /<\/?(?:html|head|body)\b/i.test(match[2]!)) return null
  template.innerHTML = match[1]! + match[2]!
  const page = template.content
  const title = page.querySelector('title')?.textContent.trim()
  if (!title || page.querySelectorAll('title').length !== 1) return null
  const nodes = document.createTreeWalker(page, NodeFilter.SHOW_COMMENT)
  if (nodes.nextNode()) return null
  for (const element of page.querySelectorAll('*')) {
    if (!elements.has(element.localName)) return null
    for (const attribute of element.attributes) {
      if (!attributes.has(attribute.name) && !attribute.name.startsWith('aria-')) return null
      if (attribute.name === 'style' && unsafe.test(attribute.value)) return null
    }
  }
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
  const inline = [...content.querySelectorAll<HTMLElement>('[style]')].map(element => {
    const css = element.getAttribute('style')!
    element.removeAttribute('style')
    return { element, css }
  })
  page.body.inert = true
  page.body.replaceChildren(content)
  for (const { element, css } of inline) element.style.cssText = css
}
