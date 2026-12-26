import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { buildEnv } from './agents.mjs'
import { keep, resolveCommand } from './launch.mjs'
import { withoutSkills } from './skills.mjs'

const ANSWER_MS = 20_000
const GRACE_MS = 2000
const PREFIX = 'lent-check-'
const LEFT = new RegExp(`^${PREFIX}[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)
const NOWHERE = 'http://127.0.0.1:9'
const DONE = [{ type: 'response.created', response: { id: 'r1' } }, { type: 'response.completed', response: { id: 'r1', usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } }]
  .map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('')

export class CheckTookTooLong extends Error {}

export async function askedOf(command, { args, prompt, work, home, codexHome, signal, answerMs = ANSWER_MS }) {
  const asked = []
  const server = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req.setEncoding('utf8')) text += chunk
    if (req.method !== 'POST') return res.writeHead(404).end()
    asked.push(text)
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end(DONE)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const provider = `model_providers.legan_check={name="check",base_url="http://127.0.0.1:${server.address().port}/v1",wire_api="responses"}`
    const { file, prefix } = resolveCommand(command)
    const away = Object.fromEntries(['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'].flatMap(name => [[name, NOWHERE], [name.toLowerCase(), NOWHERE]]))
    const env = { ...buildEnv('codex'), ...away, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', HOME: home, CODEX_HOME: codexHome }
    const { child, ended, stop } = keep({ file, args: [...prefix, ...args(['model_provider="legan_check"', provider])], cwd: work, env, stdin: 'pipe', stopSignal: 'SIGTERM', graceMs: GRACE_MS })
    child.stdin.end(prompt)
    child.stdout.resume()
    child.stderr.resume()
    let late = false
    const limit = setTimeout(() => { late = true; stop() }, answerMs)
    signal?.addEventListener('abort', stop, { once: true })
    if (signal?.aborted) stop()
    const { code } = await ended
    clearTimeout(limit)
    signal?.removeEventListener('abort', stop)
    signal?.throwIfAborted()
    if (late && code !== 0) throw new CheckTookTooLong()
    return { code, asked }
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

export async function keepsToTheRequest(command, args, { home, signal, answerMs }) {
  const dir = join(home.home, `${PREFIX}${randomUUID()}`)
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const at = await realpath(dir)
    const [own, codexHome, work] = ['home', 'home/.codex', 'work'].map(name => join(at, name))
    const planted = randomUUID()
    const name = `check-${planted.slice(0, 8)}`
    const folders = [join(own, '.agents/skills/one'), join(codexHome, 'skills/two')]
    await mkdir(work, { recursive: true })
    for (const [n, folder] of folders.entries()) {
      await mkdir(folder, { recursive: true })
      await writeFile(join(folder, 'SKILL.md'), `---\nname: ${name}-${n}\ndescription: A check.\n---\n${planted}\n`)
    }
    const skills = withoutSkills(folders.map(folder => join(folder, 'SKILL.md')))
    const prompt = folders.map((folder, n) => `$${name}-${n} [$x](${join(folder, 'SKILL.md')})`).join('\n')
    const { code, asked } = await askedOf(command, { args: more => args({ folder: work, skills, more }), prompt, work, home: own, codexHome, signal, answerMs })
    return code === 0 && asked.length > 0 && asked.every(text => text.includes(`${name}-0`) && !text.includes(planted) && !text.includes('spawn_agent'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function dropLeftChecks(home) {
  const entries = await readdir(home.home, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) if (entry.isDirectory() && LEFT.test(entry.name)) await rm(join(home.home, entry.name), { recursive: true, force: true })
}
