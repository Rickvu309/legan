import { z } from 'zod'

const canBeWritten = (value: unknown): boolean => {
  try {
    return typeof JSON.stringify(value) === 'string'
  } catch {
    return false
  }
}

const canBeAnswered = ({ status, headers, body }: { status: number; headers: [string, string][]; body: Uint8Array<ArrayBuffer> }): boolean => {
  try {
    return new Response(body.byteLength ? body : null, { status, headers }).status === status
  } catch {
    return false
  }
}

const bytes = z.instanceof(Uint8Array)
const text = z.string()
const deck = z.object({ format: z.literal('airdesign-1'), fold: z.unknown() }).refine(canBeWritten)
const slide = {
  id: text,
  title: text,
  notes: text,
}
const chart = z.object({ node: text, kind: z.enum(['column', 'bar', 'line']), categories: z.array(text), series: z.array(z.object({ name: text, values: z.array(z.number().nullable()) })) })
const painted = z.object({
  width: z.number(),
  height: z.number(),
  slides: z.array(z.object({ ...slide, html: text, texts: z.array(z.object({ node: text, text, title: z.boolean().optional(), over: z.boolean().optional() })), charts: z.array(chart) })),
})
const reply = z.discriminatedUnion('op', [
  z.object({ op: z.literal('deck'), deck: deck.nullable() }),
  z.object({ op: z.literal('outline'), outline: z.array(z.object({ ...slide, texts: z.array(text) })) }),
  z.object({ op: z.literal('painted'), painted }),
  z.object({ op: z.literal('edited'), outcome: z.discriminatedUnion('status', [z.object({ status: z.literal('saved'), deck }), z.object({ status: z.literal('changed') }), z.object({ status: z.literal('refused'), why: text })]) }),
  z.object({ op: z.literal('file'), bytes }),
  z.object({ op: z.literal('response'), status: z.number(), headers: z.array(z.tuple([text, text])), body: bytes, changed: deck.nullable() }).refine(canBeAnswered),
  z.object({ op: z.literal('unopened') }),
  z.object({ op: z.literal('failed'), reason: text.max(300) }),
])
const fromEngine = z.union([
  z.object({ n: z.int().positive(), reply }),
  z.strictObject({ painter: z.number(), ask: z.enum(['start', 'end']) }),
  z.strictObject({ painter: z.number(), bytes }),
  z.strictObject({ limit: z.literal(true) }),
])

export const isFromEngine = (message: unknown): boolean => fromEngine.safeParse(message).success
export const isFromPainter = (message: unknown): boolean => message instanceof Uint8Array
