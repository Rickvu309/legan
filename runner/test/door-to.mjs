import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { toolsDoor } from '../tools-door.mjs'

export function doorTo(t, url, key, more = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'legan-door-'))
  const door = toolsDoor({
    folder, againMs: 20,
    ask: (body, { signal, version }) => fetch(url, { method: 'POST', body, signal, redirect: 'error', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...(version && { 'mcp-protocol-version': version }) } }),
    ...more,
  })
  t.after(() => { door.close(); rmSync(folder, { recursive: true, force: true }) })
  return door
}

export async function toolsFrom(t, toolsOf, { url, key = 'made-up-key', allow }) {
  const door = doorTo(t, url, key)
  const tools = toolsOf({ allow, file: door.file })
  await door.open(tools.opens)
  return tools
}
