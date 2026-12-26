import { resolve } from 'node:path'

export default async function* ran(events) {
  for await (const { type, data } of events) {
    if (type === 'test:complete' && data.file && resolve(data.name) === data.file) yield `ran ${(data.details.duration_ms / 1000).toFixed(1)}s ${data.name}\n`
  }
}
