import { z } from 'zod'
import { HttpError } from './http.ts'
import { cut, whole } from './whole.ts'

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26']

export class ToolRefused extends Error {}

export type Tool = { name: string; about: string; reads: boolean; input: z.ZodType; listed: { name: string }; use(given: unknown): Promise<string> }

export const tool = <S extends z.ZodType>(name: string, about: string, { reads, always = false, input, use }: { reads: boolean; always?: boolean; input: S; use(given: z.output<S>): Promise<string> }): Tool =>
  ({
    name, about, reads, input,
    get listed() {
      return { name, description: about, inputSchema: z.toJSONSchema(input, { io: 'input' }), annotations: { readOnlyHint: reads, destructiveHint: false, openWorldHint: false }, ...(always && { _meta: { 'anthropic/alwaysLoad': true } }) }
    },
    use: async given => use(input.parse(given)),
  })

const call = z.object({ id: z.unknown().optional().transform(id => id ?? null), method: z.string(), params: z.record(z.string(), z.unknown()).catch({}) })

type Shape = { properties?: Record<string, Shape>; items?: Shape }

function fieldsAt(input: z.ZodType, path: readonly PropertyKey[]): string[] {
  const at = path.reduce<Shape | undefined>((shape, step) => (typeof step === 'number' ? shape?.items : shape?.properties?.[String(step)]), z.toJSONSchema(input, { io: 'input' }) as Shape)
  return Object.keys(at?.properties ?? {})
}

function wrongIn(issue: z.core.$ZodIssue, input: z.ZodType): string {
  if (issue.code !== 'unrecognized_keys') return issue.message
  const extra = issue.keys.slice(0, 5).map(key => `“${cut(key, 40)}”`).join(', ')
  const fields = fieldsAt(input, issue.path)
  return `Leave out ${extra}. ${fields.length ? `The only fields here are ${fields.join(', ')}.` : 'There are no fields here.'}`
}

function readable(error: unknown, input: z.ZodType): string {
  if (error instanceof ToolRefused || (error instanceof HttpError && error.status !== 401 && error.status < 500)) return error.message
  if (error instanceof z.ZodError) return error.issues.slice(0, 5).map(issue => `${issue.path.join('.') || 'input'}: ${wrongIn(issue, input)}`).join('\n')
  throw error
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
  try {
    return said(await wanted.use(whole(params['arguments'] ?? {})), false)
  } catch (error) {
    return said(readable(error, wanted.input), true)
  }
}
