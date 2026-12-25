const fs = require('node:fs')
const { syncBuiltinESMExports } = require('node:module')
const { userInfo } = require('node:os')
const { join, resolve, sep } = require('node:path')

const homes = [userInfo().homedir, process.env.LEGAN_PERSON].filter(Boolean)
const shut = homes.flatMap(home => ['.claude', '.claude.json', '.codex', '.legan/runner.json', '.legan/sources', '.legan/hub'].map(name => join(home, name)))
function guard(from, name) {
  const plain = from[name]
  from[name] = Object.assign((path, ...more) => {
    const at = typeof path === 'string' ? resolve(path) : path instanceof URL ? path.pathname : ''
    if (!shut.some(place => at === place || at.startsWith(place + sep))) return plain.call(from, path, ...more)
    if (process.env.LEGAN_OPENED) fs.appendFileSync(process.env.LEGAN_OPENED, `${name} ${at}\n`)
    throw Object.assign(new Error('Tests read only folders they made.'), { code: 'EACCES' })
  }, plain)
}
for (const name of ['readFileSync', 'openSync', 'readdirSync', 'writeFileSync', 'readFile', 'open', 'createReadStream']) guard(fs, name)
for (const name of ['readFile', 'open', 'readdir', 'writeFile']) guard(fs.promises, name)
syncBuiltinESMExports()
