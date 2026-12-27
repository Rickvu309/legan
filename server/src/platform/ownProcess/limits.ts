import os from 'node:os'

const module = process.getBuiltinModule('node:module')
const startsWith = Function.prototype.call.bind(String.prototype.startsWith) as (text: string, start: string) => boolean
const refuse = (words: string) => (): never => {
  throw new Error(words)
}
const noSignal = refuse('This process signals no other process.')
const noOther = refuse('This process loads only the modules on its list.')
const noHooks = refuse('This process keeps the way its modules load.')

const { pid } = process
const { _kill: signal } = process as unknown as { _kill: (to: number, name: number) => number }
Object.assign(process, { _kill: (to: number, name: number) => (to === pid ? signal(pid, name) : noSignal()), _debugProcess: noSignal })
Object.assign(os, { setPriority: noSignal })
module.syncBuiltinESMExports()

export function loadOnly(names: readonly string[]): void {
  const listed = Object.assign(Object.create(null) as Record<string, true>, Object.fromEntries(names.map(name => [`node:${name}`, true])))
  const allow = (url: string) => url in listed || noOther()
  module.registerHooks({
    resolve(name, context, next) {
      const found = next(name, context)
      if (!startsWith(found.url, 'file:')) allow(found.url)
      return found
    },
  })
  const builtin = process.getBuiltinModule
  Object.assign(process, {
    getBuiltinModule(wanted: string) {
      const name = `${wanted}`
      const url = startsWith(name, 'node:') ? name : `node:${name}`
      allow(url)
      return builtin(url)
    },
  })
  Object.assign(module, { register: noHooks, registerHooks: noHooks })
  module.syncBuiltinESMExports()
}
