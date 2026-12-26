import './confined.ts'
import { deserialize, serialize } from 'node:v8'

const send = process.send?.bind(process)
const on = process.on.bind(process)

Object.assign(process, {
  send: (message: unknown) => send?.(serialize(message)),
  on: (event: string, heard: (...given: unknown[]) => void) => on(event, event === 'message' ? (bytes: unknown) => heard(deserialize(bytes as Uint8Array)) : heard),
})
