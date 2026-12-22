import { valueToEstree } from 'estree-util-value-to-estree'

export function slugify(text) {
  return text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/[\s-]+/g, '-') || 'section'
}

const textOf = node => node.type === 'text' || node.type === 'inlineCode' ? node.value : (node.children ?? []).map(textOf).join('')

export function remarkOutline() {
  return tree => {
    const used = new Map()
    const outline = []
    const visit = node => {
      if (node.type === 'heading' && (node.depth === 2 || node.depth === 3)) {
        const title = textOf(node).trim()
        const base = slugify(title)
        const count = used.get(base) ?? 0
        used.set(base, count + 1)
        const id = count ? `${base}-${count}` : base
        node.data = { ...node.data, hProperties: { ...node.data?.hProperties, id } }
        outline.push({ id, title, depth: node.depth })
      }
      for (const child of node.children ?? []) visit(child)
    }
    visit(tree)
    tree.children.unshift({
      type: 'mdxjsEsm',
      value: '',
      data: {
        estree: {
          type: 'Program',
          sourceType: 'module',
          body: [{
            type: 'ExportNamedDeclaration',
            specifiers: [],
            source: null,
            declaration: {
              type: 'VariableDeclaration',
              kind: 'const',
              declarations: [{ type: 'VariableDeclarator', id: { type: 'Identifier', name: 'outline' }, init: valueToEstree(outline) }],
            },
          }],
        },
      },
    })
  }
}
