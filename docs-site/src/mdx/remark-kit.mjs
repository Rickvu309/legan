export const CONTAINERS = { Steps: 'Step', Cards: 'Card', Tabs: 'Tab' }

const blank = node => node.type === 'text' && !node.value.trim()

function liftItems(node) {
  const item = CONTAINERS[node.name]
  node.children = (node.children ?? []).flatMap(child => {
    if (child.type !== 'paragraph') return [child]
    const rest = child.children.filter(inner => !blank(inner))
    if (!rest.length || !rest.every(inner => inner.type === 'mdxJsxTextElement' && inner.name === item)) return [child]
    return rest.map(inner => ({ ...inner, type: 'mdxJsxFlowElement' }))
  })
}

export function liftKitItems(tree) {
  const visit = node => {
    if (node.type === 'mdxJsxFlowElement' && CONTAINERS[node.name]) liftItems(node)
    for (const child of node.children ?? []) visit(child)
  }
  visit(tree)
}

export function remarkKit() {
  return liftKitItems
}
