import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { deserialize, serialize } from 'node:v8'
import type { FromPainter, ToPainter } from './painter.ts'

const painters = new Map<number, EventEmitter>()
let count = 0

const tell = (message: ToPainter): boolean => process.send?.(message) ?? false

const hear = (message: FromPainter | object) => {
  if (!('painter' in message)) return
  const painter = painters.get(message.painter)
  if ('bytes' in message) return void painter?.emit('message', deserialize(message.bytes))
  painters.delete(message.painter)
  painter?.emit('exit', null, message.gone)
}

function start(): EventEmitter {
  const id = ++count
  if (id === 1) process.on('message', hear)
  const painter = Object.assign(new EventEmitter(), {
    unref: () => {},
    send: (message: unknown) => tell({ painter: id, bytes: serialize(message) }),
    kill: () => painters.delete(id) && tell({ painter: id, ask: 'end' }),
  })
  painters.set(id, painter)
  tell({ painter: id, ask: 'start' })
  return painter
}

Object.assign(childProcess, { fork: start })
process.getBuiltinModule('node:module').syncBuiltinESMExports()
