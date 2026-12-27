import { deserialize, serialize } from 'node:v8'
import { hear, send } from './channel.ts'

const on = process.on.bind(process)

Object.assign(process, {
  send: (message: unknown) => send(serialize(message)),
  on: (event: string, heard: (...given: unknown[]) => void) => (event === 'message' ? hear(bytes => heard(deserialize(bytes as Uint8Array))) : on(event, heard)),
})
