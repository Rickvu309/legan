import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join, resolve, sep } from 'node:path'
import { nameProblem } from '../reach.mjs'

const SHORTEST = 8
const LARGEST = 16 * 1024 * 1024
export const looksLikeKey = name => [name.slice(0, 100), name.slice(-100)].some(part => nameProblem(part.replace(/\W/g, '_').replace(/^(?:\d|$)/, '_')) !== null)
const isKey = (name, value) => /HEADERS$/i.test(name) || (/_PROXY$/i.test(name) && value.includes('@')) || looksLikeKey(name.replace(/^(?:ANTHROPIC|OPENAI|CLAUDE|CODEX|GROK|XAI|AWS|DBUS)_/i, ''))
const partsOf = value => [value, ...value.split('\n').map(line => line.replace(/^[^:\s]+:\s*/, '').replace(/^Bearer\s+/i, ''))]
const formsOf = value => [value, JSON.stringify(value).slice(1, -1)].flatMap(text => [Buffer.from(text), Buffer.from(text, 'utf16le')])

export function watchValues(root, env) {
  const found = new Set()
  const values = Object.entries(env).filter(([name, value]) => isKey(name, value)).flatMap(([name, value]) => [...new Set(partsOf(value))].filter(part => part.length >= SHORTEST).flatMap(formsOf).map(form => ({ name, form })))
  if (!values.length) return { found, look() {} }

  function without(bytes) {
    for (const { name, form } of values) for (let at = bytes.indexOf(form); at >= 0; at = bytes.indexOf(form, at)) {
      found.add(name)
      bytes = Buffer.from(bytes)
      for (let one = 0; one < form.length; one++) if (form[one]) bytes[at + one] = 0x2a
    }
    return bytes
  }
  function look(path) {
    const at = fs.lstatSync(path, { throwIfNoEntry: false })
    if (at?.isDirectory()) try { for (const name of fs.readdirSync(path)) if (name !== 'objects' && name !== 'node_modules') look(join(path, name)) } catch {}
    if (at?.isFile() && at.size <= LARGEST) try { without(fs.readFileSync(path)) } catch {}
  }
  for (const stream of [process.stdout, process.stderr]) {
    const { write } = stream
    stream.write = (chunk, encoding, ...more) => {
      const bytes = typeof chunk === 'string' ? Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8') : Buffer.from(chunk)
      return write.call(stream, without(bytes), ...(typeof encoding === 'function' ? [encoding] : more))
    }
  }
  for (const [from, name] of [[fs, 'rmSync'], [fs, 'rm'], [fs.promises, 'rm'], [fs, 'unlinkSync']]) {
    const plain = from[name]
    from[name] = (path, ...more) => {
      if (resolve(String(path)).startsWith(root + sep)) look(String(path))
      return plain.call(from, path, ...more)
    }
  }
  syncBuiltinESMExports()
  return { found, look }
}
