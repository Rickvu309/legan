import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

export const RECORDED = `
const recorded = (env, asked = []) => {
  let wanted = []
  try { wanted = JSON.parse(require('node:fs').readFileSync(process.argv[1] + '.looks-for', 'utf8')) } catch {}
  const names = Object.keys(env)
  return { env: Object.fromEntries(asked.filter(name => name in env).map(name => [name, env[name]])), names, holding: Object.fromEntries(wanted.map(one => [one, names.filter(name => new RegExp(one).test(name + '=' + env[name]))])) }
}
`
export const literal = text => text.replace(/[^\w]/g, '\\$&')

export function lookFor(program, wanted) {
  writeFileSync(`${program}.looks-for`, JSON.stringify(wanted))
  return ({ names, holding }, who) => {
    assert.ok(names.some(name => /^path$/i.test(name)), who)
    assert.deepEqual(holding, Object.fromEntries(wanted.map(one => [one, []])), who)
  }
}
