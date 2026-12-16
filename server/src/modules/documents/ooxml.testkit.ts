import assert from 'node:assert/strict'
import { posix } from 'node:path'
import JSZip from 'jszip'

export type Parts = Map<string, string>

export async function unzip(bytes: Uint8Array): Promise<Parts> {
  const zip = await JSZip.loadAsync(bytes)
  const parts: Parts = new Map()
  for (const [path, file] of Object.entries(zip.files)) {
    if (!file.dir) parts.set(path, /\.(xml|rels)$/.test(path) ? await file.async('string') : '')
  }
  return parts
}

export function part(parts: Parts, path: string): string {
  const xml = parts.get(path)
  assert.ok(xml !== undefined, `missing part ${path}`)
  return xml
}

const TOKEN = /<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|<|&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g

export function assertWellFormed(path: string, xml: string) {
  const open: string[] = []
  let root = 0
  for (const m of xml.matchAll(TOKEN)) {
    const [whole, close, name, attrs, selfClose] = m
    if (whole === '<' || whole.startsWith('&')) assert.fail(`${path}: stray ${whole} at ${m.index}`)
    if (!name) continue
    if (close) assert.equal(open.pop(), name, `${path}: </${name}> closes the wrong element`)
    else {
      if (!open.length) root++
      const seen = new Set<string>()
      for (const a of (attrs ?? '').matchAll(/([\w:.-]+)\s*=/g)) {
        assert.ok(!seen.has(a[1] as string), `${path}: duplicate attribute ${a[1]} on <${name}>`)
        seen.add(a[1] as string)
      }
      if (!selfClose) open.push(name)
    }
  }
  assert.deepEqual(open, [], `${path}: unclosed elements`)
  assert.equal(root, 1, `${path}: needs exactly one root element`)
}

export function assertPackage(parts: Parts) {
  for (const [path, xml] of parts) if (/\.(xml|rels)$/.test(path)) assertWellFormed(path, xml)
  const types = part(parts, '[Content_Types].xml')
  const attr = (tag: string, name: string) => [...types.matchAll(new RegExp(`<${tag}\\b[^>]*\\b${name}="([^"]+)"`, 'g'))].map(m => m[1] as string)
  const defaults = new Set(attr('Default', 'Extension').map(e => e.toLowerCase()))
  const overrides = new Set(attr('Override', 'PartName'))
  for (const path of parts.keys()) {
    if (path === '[Content_Types].xml') continue
    const ext = (/\.([^./]+)$/.exec(path)?.[1] ?? '').toLowerCase()
    assert.ok(overrides.has('/' + path) || defaults.has(ext), `${path} has no content type`)
  }
  for (const name of overrides) assert.ok(parts.has(name.slice(1)), `content type names missing part ${name}`)
  for (const [path, xml] of parts) {
    if (!path.endsWith('.rels')) continue
    const dir = posix.dirname(posix.dirname(path))
    for (const rel of xml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
      const attrs = rel[1] as string
      if (/TargetMode="External"/.test(attrs)) continue
      const target = /Target="([^"]+)"/.exec(attrs)?.[1] as string
      const resolved = target.startsWith('/') ? target.slice(1) : posix.normalize(posix.join(dir === '.' ? '' : dir, target))
      assert.ok(parts.has(resolved), `${path} points at missing part ${resolved}`)
    }
  }
}

export const count = (xml: string, re: RegExp) => [...xml.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))].length
