const fs = require('node:fs')
const { syncBuiltinESMExports } = require('node:module')
const { userInfo } = require('node:os')
const { join, resolve, sep } = require('node:path')
const { fileURLToPath } = require('node:url')

const spelled = path => process.platform === 'linux' ? path : path.toLowerCase()
const homes = [userInfo().homedir, process.env.LEGAN_PERSON].filter(Boolean)
const shut = homes.flatMap(home => ['.claude', '.claude.json', '.codex', '.legan/runner.json', '.legan/sources', '.legan/hub'].map(name => spelled(join(home, name))))
const inside = at => shut.some(place => spelled(at + sep).startsWith(place + sep))
const around = at => shut.some(place => (place + sep).startsWith(spelled(at.endsWith(sep) ? at : at + sep)) && fs.existsSync(place))
const COPIES = ['cpSync', 'copyFileSync', 'cp', 'copyFile']
function guard(from, name) {
  const plain = from[name]
  const copies = COPIES.includes(name)
  from[name] = Object.assign((path, ...more) => {
    const [at, to] = [path, copies ? more[0] : ''].map(place => typeof place === 'string' && place ? resolve(place) : place instanceof URL && place.protocol === 'file:' ? fileURLToPath(place) : '')
    if (!inside(at) && !(copies && ((at && around(at)) || inside(to)))) return plain.call(from, path, ...more)
    if (process.env.LEGAN_OPENED) fs.appendFileSync(process.env.LEGAN_OPENED, `${name} ${at}\n`)
    throw Object.assign(new Error('Tests read only folders they made.'), { code: 'EACCES' })
  }, plain)
}
for (const name of ['readFileSync', 'openSync', 'readdirSync', 'writeFileSync', 'readFile', 'open', 'createReadStream', ...COPIES]) guard(fs, name)
for (const name of ['readFile', 'open', 'readdir', 'writeFile', 'cp', 'copyFile']) guard(fs.promises, name)
syncBuiltinESMExports()

const started = Number(process.env.LEGAN_TEST_PROCESS)
function endWithTest() {
  try { process.kill(started, 0) } catch (error) { if (error.code === 'ESRCH') process.exit(1) }
}
if (started) {
  endWithTest()
  setInterval(endWithTest, 500).unref()
}
