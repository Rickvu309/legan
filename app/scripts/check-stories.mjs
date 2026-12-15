// Renders every Storybook story in a real browser and fails on render errors or failing play() tests.
//   npm run test:stories   (builds Storybook first)
import { readFile } from 'node:fs/promises'
import { execFileSync, spawn } from 'node:child_process'
import { join, resolve } from 'node:path'

const root = resolve(process.argv[2] || 'storybook-static')
const port = 6007
const session = 'legan-check-stories'

// the static server runs in its own process: the checks below block this one while the browser loads pages
const serve = `
const { createServer } = require('node:http'); const { readFile } = require('node:fs/promises'); const { extname, join } = require('node:path')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' }
createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const file = join(${JSON.stringify(root)}, path === '/' ? 'index.html' : path)
  try { const body = await readFile(file); res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' }); res.end(body) }
  catch { res.writeHead(404); res.end() }
}).listen(${port}, () => console.log('ready'))`
const server = spawn(process.execPath, ['-e', serve], { stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise(ok => server.stdout.once('data', ok))

const ab = (...args) => execFileSync('agent-browser', ['--session', session, ...args], { encoding: 'utf8', maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const index = JSON.parse(await readFile(join(root, 'index.json'), 'utf8'))
const stories = Object.values(index.entries).filter(e => e.type === 'story')

// listen on the preview channel, then remount the story so every event is seen
const probe = id => `new Promise(done => {
  const ch = window.__STORYBOOK_ADDONS_CHANNEL__, out = {}
  const finish = () => setTimeout(() => done(JSON.stringify(out)), 400)
  ch.on('storyThrewException', e => { out.error = String(e && (e.message || e)) })
  ch.on('storyErrored', e => { out.error = (e && (e.title + ': ' + e.description)) || 'errored' })
  ch.on('playFunctionThrewException', e => { out.play = String(e && (e.message || e)) })
  ch.on('storyRendered', finish)
  ch.emit('forceRemount', { storyId: ${JSON.stringify(id)} })
  setTimeout(() => { out.timeout = true; done(JSON.stringify(out)) }, 10000)
})`

const failed = []
try {
  ab('set', 'viewport', '1440', '900')
  for (const s of stories) {
    ab('open', `http://localhost:${port}/iframe.html?id=${s.id}&viewMode=story`)
    let r
    // Navigation can replace the JS context while the browser is waiting.
    // Retry the probe in the new context without starting another navigation.
    const deadline = Date.now() + 10000
    while (!r) {
      try {
        ab('wait', '--fn', `new URLSearchParams(location.search).get('id') === ${JSON.stringify(s.id)} && !!window.__STORYBOOK_ADDONS_CHANNEL__`)
        r = JSON.parse(JSON.parse(ab('eval', probe(s.id))))
      } catch (e) {
        if (Date.now() >= deadline) {
          r = { error: 'could not run: ' + String(e.stderr || e.message).trim() }
          break
        }
        await new Promise(resolve => setTimeout(resolve, 100))
      }
    }
    if (r.error || r.play || r.timeout) failed.push({ id: s.id, ...r })
    process.stdout.write(r.error || r.play || r.timeout ? 'x' : '.')
  }
} finally {
  try { ab('close') } catch {}
  server.kill()
}
console.log(`\n${stories.length - failed.length}/${stories.length} stories passed`)
for (const f of failed) console.error(`  ${f.id}: ${f.error || f.play || 'timed out'}`)
process.exit(failed.length ? 1 : 0)
