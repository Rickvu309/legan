import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadRoles, readSpec } from '../../../app/scripts/linear-roles.mjs'
import { MEASURE } from './look-page.mjs'
import { LOOK_FORMAT, compareLooks, describeLook, who } from './look-text.mjs'

export const NEIGHBOURS = 3
export const CHILDREN = 40
export const PICTURE_PAD = 8
const QUIET = new Set(['generic', 'none', 'InlineTextBox', 'StaticText', 'LineBreak', 'ListMarker'])

export const READ_ONLY_CALLS = ['Accessibility.getFullAXTree', 'DOM.resolveNode', 'Runtime.callFunctionOn', 'Page.captureScreenshot']

let referencesOnce = null
export const loadReferences = () => (referencesOnce ??= Promise.all([loadRoles(), readSpec()]).then(([roles, spec]) => ({
  roles,
  selectors: [...new Set(roles.map(r => r.selector))],
  colours: spec.measured.typography.reference.colors,
})))

const nameOf = node => String(node?.name?.value ?? '').replace(/\s+/g, ' ').trim()

export function axFamily(nodes, backendNodeId) {
  const byId = new Map(nodes.map(n => [n.nodeId, n]))
  const meaningful = n => !n.ignored && !QUIET.has(n.role?.value) && n.backendDOMNodeId
  const childrenOf = n => (n.childIds ?? []).flatMap(id => {
    const child = byId.get(id)
    if (!child) return []
    return meaningful(child) ? [child] : childrenOf(child)
  })
  const target = nodes.find(n => n.backendDOMNodeId === backendNodeId && !n.ignored) ?? nodes.find(n => n.backendDOMNodeId === backendNodeId)
  if (!target) return { target: null, before: [], after: [], children: [], more: 0 }
  let parent = byId.get(target.parentId)
  while (parent && !meaningful(parent)) parent = byId.get(parent.parentId)
  const siblings = parent ? childrenOf(parent) : []
  const at = siblings.indexOf(target)
  const kids = childrenOf(target)
  return {
    target,
    before: at < 0 ? [] : siblings.slice(Math.max(0, at - NEIGHBOURS), at),
    after: at < 0 ? [] : siblings.slice(at + 1, at + 1 + NEIGHBOURS),
    children: kids.slice(0, CHILDREN),
    more: Math.max(0, kids.length - CHILDREN),
  }
}

async function measureNode(page, backendNodeId, options) {
  const { object } = await page.cdp.send('DOM.resolveNode', { backendNodeId })
  const answer = await page.cdp.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: MEASURE, arguments: [{ value: options }], returnByValue: true })
  if (answer.exceptionDetails) throw new Error(`look could not measure the control: ${answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text}`)
  return answer.result.value
}

export async function collect(page, backendNodeId, { selectors = [] } = {}) {
  const { nodes } = await page.cdp.send('Accessibility.getFullAXTree')
  const family = axFamily(nodes, backendNodeId)
  const item = async (node, extra = {}) => ({ role: node.role?.value ?? 'generic', name: nameOf(node), ...extra, ...(await measureNode(page, node.backendDOMNodeId, { whole: false })) })
  const target = await measureNode(page, backendNodeId, { whole: true, selectors })
  const neighbours = []
  for (const node of family.before) neighbours.push(await item(node, { side: 'before' }))
  for (const node of family.after) neighbours.push(await item(node, { side: 'after' }))
  const children = []
  for (const node of family.children) children.push(await item(node))
  return {
    format: LOOK_FORMAT,
    role: family.target?.role?.value ?? 'generic',
    name: nameOf(family.target),
    target,
    neighbours,
    children,
    moreChildren: family.more,
  }
}

export function pictureClip(box, viewport, pad = PICTURE_PAD) {
  const left = Math.max(0, Math.floor(box.x - pad))
  const top = Math.max(0, Math.floor(box.y - pad))
  const right = Math.min(viewport.width, Math.ceil(box.x + box.width + pad))
  const bottom = Math.min(viewport.height, Math.ceil(box.y + box.height + pad))
  if (right - left < 1 || bottom - top < 1) return null
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export const fileBase = base => `${base}.look`

export function createLook({ page, dir, nextBase, references = loadReferences }) {
  const earlier = new Map()
  const record = async (step, backendNodeId) => {
    const refs = await references()
    const look = await collect(page, backendNodeId, { selectors: refs.selectors })
    look.said = step.said
    look.references = refs.roles.filter(r => look.target.matches.includes(r.selector)).map(({ part, label, check, expected }) => ({ part, label, check, expected }))
    look.referenceColours = refs.colours?.[look.target.theme] ?? {}
    const base = fileBase(nextBase(`look-${look.role}-${look.name}`.slice(0, 60)))
    const clip = look.target.offscreen ? null : pictureClip(look.target.box, look.target.viewport)
    if (clip) {
      const { data } = await page.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip: { ...clip, scale: 1 / (look.target.viewport.scale || 1) } })
      writeFileSync(join(dir, `${base}.png`), Buffer.from(data, 'base64'))
      look.picture = { file: `${base}.png`, width: clip.width, height: clip.height }
    }
    let text = describeLook(look)
    const key = who(look)
    if (earlier.has(key)) text += `\n${compareLooks(earlier.get(key).look, look, { labels: [earlier.get(key).base, base] }).text}`
    earlier.set(key, { look, base })
    writeFileSync(join(dir, `${base}.json`), JSON.stringify(look) + '\n')
    writeFileSync(join(dir, `${base}.txt`), text + '\n')
    return { look: `${base}.txt`, picked: `${base}.txt\n${text}` }
  }
  return { record }
}
