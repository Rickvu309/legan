import { z } from 'zod'
import { HttpError } from './http.ts'
import { cut, whole } from './whole.ts'

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26']

export class ToolRefused extends Error {
  static wordsFor(error: unknown, asked?: { input: z.ZodType; given: unknown }): string | null {
    if (error instanceof ToolRefused || (error instanceof HttpError && error.status !== 401 && error.status < 500)) return error.message
    if (error instanceof z.ZodError && asked) return wrongFields(error.issues, asked.input, asked.given)
    if (error instanceof z.ZodError) return error.issues.slice(0, 5).map(issue => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('\n')
    return null
  }
}

export type Tool = { name: string; about: string; reads: boolean; input: z.ZodType; listed: { name: string }; use(given: unknown): Promise<string> }

export const tool = <S extends z.ZodType>(name: string, about: string, { reads, always = false, repeats = false, files, input, use }: { reads: boolean; always?: boolean; repeats?: boolean; files?: string; input: S; use(given: z.output<S>): Promise<string> }): Tool =>
  ({
    name, about, reads, input,
    get listed() {
      return { name, description: about, inputSchema: z.toJSONSchema(input, { io: 'input' }), annotations: { readOnlyHint: reads, destructiveHint: false, openWorldHint: false }, ...((always || repeats || files) && { _meta: { ...(always && { 'anthropic/alwaysLoad': true }), ...(repeats && { 'legan/repeats': 'same-id' }), ...(files && { 'legan/files': files }) } }) }
    },
    use: async given => use(input.parse(given)),
  })

const call = z.object({ id: z.unknown().optional().transform(id => id ?? null), method: z.string(), params: z.record(z.string(), z.unknown()).catch({}) })

type Shape = { type?: string; properties?: Record<string, Shape>; required?: string[]; items?: Shape }

const shapeAt = (input: z.ZodType, path: readonly PropertyKey[]): Shape | undefined =>
  path.reduce<Shape | undefined>((shape, step) => (typeof step === 'number' ? shape?.items : shape?.properties?.[String(step)]), z.toJSONSchema(input, { io: 'input' }) as Shape)

const fieldsAt = (input: z.ZodType, path: readonly PropertyKey[]): string[] => Object.keys(shapeAt(input, path)?.properties ?? {})

const named = (keys: readonly PropertyKey[]) => keys.slice(0, 5).map(key => `“${cut(String(key), 40)}”`)
const inWords = (names: readonly string[]): string => names.join(', ').replace(/, (?=[^,]*$)/, ' and ')

function wrongIn(issue: z.core.$ZodIssue, input: z.ZodType): string {
  if (issue.code !== 'unrecognized_keys') return issue.message
  const fields = fieldsAt(input, issue.path)
  return `Leave out ${named(issue.keys).join(', ')}. ${fields.length ? `The only fields here are ${fields.join(', ')}.` : 'There are no fields here.'}`
}

const inside = (value: unknown, step: PropertyKey): unknown => (typeof value === 'object' && value !== null && Object.hasOwn(value, step) ? (value as Record<PropertyKey, unknown>)[step] : undefined)

const isMissing = ({ code, path }: z.core.$ZodIssue, given: unknown): boolean =>
  ['invalid_type', 'invalid_value', 'invalid_union'].includes(code) && typeof path.at(-1) === 'string' && path.reduce(inside, given) === undefined

const place = (path: readonly PropertyKey[]) => path.join('.') || 'input'

const PLACEHOLDERS: Partial<Record<string, string>> = { array: '["…"]', object: '{…}', boolean: 'true', number: '1', integer: '1' }
const isEmpty = (value: unknown): boolean => value === '' || value === null || value === '[]' || (Array.isArray(value) && !value.length)

type Misplaced = { list: string; keys: string[]; text: string }

function belongInList(input: z.ZodType, path: readonly PropertyKey[], missing: readonly string[], extra: readonly string[], given: unknown): Misplaced | null {
  const shape = shapeAt(input, path)
  const sent = path.reduce(inside, given)
  for (const list of missing) {
    const { properties = {}, required = [] } = shape?.properties?.[list]?.items ?? {}
    const keys = extra.filter(key => Object.hasOwn(properties, key))
    const moved = keys.filter(key => required.includes(key) || !isEmpty(inside(sent, key)))
    if (!moved.length) continue
    const form = Object.keys(properties).filter(key => required.includes(key) || moved.includes(key)).map(key => `${JSON.stringify(key)}:${PLACEHOLDERS[properties[key]?.type ?? ''] ?? '"…"'}`)
    return { list, keys, text: `“${list}” is a list, and ${inWords(moved.map(key => `“${key}”`))} ${moved.length === 1 ? 'belongs' : 'belong'} inside it. Send it in this form: {${JSON.stringify(list)}:[{${form.join(',')}}]}` }
  }
  return null
}

function wrongFields(issues: readonly z.core.$ZodIssue[], input: z.ZodType, given: unknown): string {
  const missing = Map.groupBy(issues.filter(issue => isMissing(issue, given)), ({ path }) => place(path.slice(0, -1)))
  const misplaced = new Map<string, Misplaced>()
  for (const issue of issues) {
    if (issue.code !== 'unrecognized_keys') continue
    const at = place(issue.path)
    const found = belongInList(input, issue.path, (missing.get(at) ?? []).map(({ path }) => String(path.at(-1))), issue.keys, given)
    if (found) misplaced.set(at, found)
  }
  const add = [...missing].flatMap(([at, fields]) => {
    const names = fields.map(({ path }) => path.at(-1)!).filter(name => name !== misplaced.get(at)?.list)
    return names.length ? [`${at}: Add ${inWords(named(names))}.`] : []
  })
  const wrong = issues.filter(issue => !isMissing(issue, given)).flatMap(issue => {
    const at = place(issue.path)
    if (issue.code !== 'unrecognized_keys') return [`${at}: ${wrongIn(issue, input)}`]
    const keys = issue.keys.filter(key => !misplaced.get(at)?.keys.includes(key))
    return keys.length ? [`${at}: ${wrongIn({ ...issue, keys }, input)}`] : []
  })
  return [...[...misplaced].map(([at, { text }]) => `${at}: ${text}`), ...add, ...wrong].slice(0, 5).join('\n')
}

function parsed(body: string) {
  try {
    return call.safeParse(JSON.parse(body)).data ?? null
  } catch {
    return null
  }
}

export async function answerTools(body: string, tools: readonly Tool[], instructions?: string): Promise<object | null> {
  const asked = parsed(body)
  if (!asked) return { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'This is not a JSON-RPC message.' } }
  const { id, method, params } = asked
  const result = (value: object) => ({ jsonrpc: '2.0', id, result: value })
  const said = (text: string, isError: boolean) => result({ content: [{ type: 'text', text }], ...(isError && { isError }) })
  if (method.startsWith('notifications/')) return null
  if (method === 'initialize') {
    const wanted = String(params['protocolVersion'])
    return result({ protocolVersion: PROTOCOLS.includes(wanted) ? wanted : PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: { name: 'legan', version: '1' }, ...(instructions && { instructions }) })
  }
  if (method === 'ping') return result({})
  if (method === 'tools/list') return result({ tools: tools.map(({ listed }) => listed) })
  if (method !== 'tools/call') return { jsonrpc: '2.0', id, error: { code: -32601, message: `${method.slice(0, 60)} is not available here.` } }
  const wanted = tools.find(one => one.name === params['name'])
  if (!wanted) return said('There is no such tool.', true)
  const given = whole(params['arguments'] ?? {})
  try {
    return said(await wanted.use(given), false)
  } catch (error) {
    const words = ToolRefused.wordsFor(error, { input: wanted.input, given })
    if (words === null) throw error
    return said(words, true)
  }
}
