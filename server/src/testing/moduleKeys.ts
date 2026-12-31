import { parseSync } from 'oxc-parser'

export type Node = { type: string; start: number; end: number; [name: string]: unknown }

const REQUEST = /(?:^|\.)(?:request|requestId|request_id)$/
const KEY_ARGUMENT: Readonly<Record<string, number>> = { once: 1, onceAsked: 1, remember: 2, remembered: 2 }
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string'
export const nodesOf = (value: unknown): Node[] => (Array.isArray(value) ? value : [value]).filter(isNode)
const childrenOf = (node: Node): Node[] => Object.values(node).flatMap(nodesOf)
export const nameOf = (value: unknown): string => (isNode(value) && value.type === 'Identifier' ? String(value['name']) : '')
export const calledIn = (node: Node): string => {
  const [callee] = nodesOf(node['callee'])
  return callee?.type === 'MemberExpression' ? nameOf(callee['property']) : nameOf(callee)
}

export function visit(node: Node, above: readonly Node[], see: (node: Node, above: readonly Node[]) => void): void {
  see(node, above)
  const path = [...above, node]
  for (const child of childrenOf(node)) visit(child, path, see)
}

const isSchema = (node: Node): boolean => node.type === 'CallExpression' && nodesOf(node['callee']).flatMap(callee => nodesOf(callee['object'])).some(object => nameOf(object) === 'z' || isSchema(object))
const partsOf = (node: Node): Node[] => (node.type === 'LogicalExpression' ? [node['left'], node['right']].flatMap(nodesOf).flatMap(partsOf) : [node])
const isPlain = (node: Node): boolean => partsOf(node).every(part => ['Identifier', 'MemberExpression', 'Literal'].includes(part.type))

export function keysBuiltIn(file: string, text: string): string[] {
  const { program, errors } = parseSync(file, text)
  if (errors.length) throw new Error(`${file} does not parse: ${errors[0]!.message}`)
  const root = program as unknown as Node
  const seen: { node: Node; above: readonly Node[] }[] = []
  visit(root, [], (node, above) => seen.push({ node, above }))
  const said = (node: Node): string => text.slice(node.start, node.end).replace(/\s+/g, ' ')
  const isRequest = (node: Node): boolean => partsOf(node).some(part => REQUEST.test(said(part)))

  function sourcesOf(node: Node, above: readonly Node[], steps = 3): Node[] {
    if (node.type === 'ArrowFunctionExpression' && node['expression'] === true) return nodesOf(node['body'])
    if (node.type !== 'Identifier' || !steps) return [node]
    const name = nameOf(node)
    for (let i = above.length - 1; i >= 0; i--) {
      const scope = above[i]!
      const place = nodesOf(scope['params']).findIndex(param => nameOf(param.type === 'AssignmentPattern' ? param['left'] : param) === name)
      if (place >= 0) {
        const called = nameOf(above[i - 1]?.['id'] ?? null) || nameOf(scope['id'])
        const calls = called ? seen.filter(one => one.node.type === 'CallExpression' && nameOf(one.node['callee']) === called) : []
        return calls.flatMap(call => nodesOf(nodesOf(call.node['arguments'])[place]).flatMap(given => sourcesOf(given, [...call.above, call.node], steps - 1)))
      }
      const declared = nodesOf(scope['body']).map(one => nodesOf(one['declaration'])[0] ?? one).filter(one => one.type === 'VariableDeclaration').flatMap(one => nodesOf(one['declarations'])).find(one => nameOf(one['id']) === name)
      if (declared) return nodesOf(declared['init']).flatMap(init => sourcesOf(init, above.slice(0, i + 1), steps - 1))
    }
    return [node]
  }

  function handedOver(node: Node, above: readonly Node[]): Node[] {
    if (node.type === 'CallExpression') {
      const at = KEY_ARGUMENT[calledIn(node)]
      const given = nodesOf(node['arguments'])
      return at === undefined || given.length < 3 ? [] : nodesOf(given[at])
    }
    if (node.type !== 'Property' || above.at(-1)?.type !== 'ObjectExpression') return []
    const name = nameOf(node['key'])
    const isKept = name === 'mutationId' || name === 'requestId' || (name === 'idempotencyKey' && above.some(one => one.type === 'CallExpression' && calledIn(one) === 'put'))
    return isKept ? nodesOf(node['value']).filter(value => name !== 'requestId' || !isPlain(value)) : []
  }

  const keys = seen.flatMap(({ node, above }) => {
    if (node.type === 'TemplateLiteral') {
      const isKey = nodesOf(node['quasis']).every(part => !/\s/.test(said(part))) && nodesOf(node['expressions']).some(isRequest)
      return isKey ? [said(node)] : []
    }
    return handedOver(node, above).flatMap(value => sourcesOf(value, [...above, node])).filter(value => value.type !== 'ArrayExpression' && !isSchema(value)).filter(value => !isPlain(value) || (node.type === 'CallExpression' && isRequest(value))).map(said)
  })
  return [...new Set(keys)].toSorted()
}
