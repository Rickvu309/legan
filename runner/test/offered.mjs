import { mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, relative, sep } from 'node:path'
import { buildInstall } from '../install/build.mjs'
import { createUpdater } from '../update.mjs'
import { eventually } from './harness.mjs'

export async function offerUpdate(t, { home, dir, config, runner }) {
  const dist = join(dir, 'dist')
  buildInstall(dist, { version: '9.0.0' })
  mkdirSync(join(home.home, 'runner/0.0.1'), { recursive: true })
  symlinkSync(join(home.home, 'runner/0.0.1'), join(home.home, 'runner/current'), 'junction')
  const built = readdirSync(dist, { recursive: true, withFileTypes: true }).filter(file => file.isFile()).map(file => join(file.parentPath, file.name))
  const files = new Map(built.map(file => [`/${relative(dist, file).split(sep).join('/')}`, readFileSync(file)]))
  const server = createServer((req, res) => files.has(req.url) ? res.end(files.get(req.url)) : res.writeHead(404).end())
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  t.after(() => new Promise(ok => server.close(ok)))
  writeFileSync(join(home.home, 'downloads'), `http://127.0.0.1:${server.address().port}`)
  const lines = []
  const updater = createUpdater({ home, config, version: '0.0.1', log: line => lines.push(line), firstMs: 0, idleMs: 20 })
  updater.watch(runner)
  return {
    waitsFor: async what => {
      await eventually(() => lines.some(line => line.startsWith('The update waits for') && what.test(line)), `the update to wait for ${what}`)
      return realpathSync(join(home.home, 'runner/current')).endsWith('0.0.1')
    },
    switched: () => eventually(updater.switched, 'the switch'),
  }
}
