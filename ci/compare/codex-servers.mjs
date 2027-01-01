import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { signedInCodex } from '../../runner/install/codex-tools-check.mjs'
import { quiet } from '../../runner/agents.mjs'

const codex = resolve(process.argv[2])
const work = mkdtempSync(join(homedir(), 'codex-servers-'))
const own = join(work, 'own')
mkdirSync(own)
process.env.CODEX_HOME = own
process.env.MADE_UP_TOKEN = 'made-up-bearer'
const seen = []
const server = createServer((request, response) => {
  const text = JSON.stringify(request.headers)
  seen.push(`${request.method} ${request.url}${text.includes('made-up-bearer') ? ' with the token' : ''}${text.includes('made-up-header') ? ' with the header' : ''}`)
  response.writeHead(404).end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const at = name => `http://127.0.0.1:${server.address().port}/${name}`
const config = `[mcp_servers.plain]\nurl = "${at('plain')}"\n[mcp_servers.token]\nurl = "${at('token')}"\nbearer_token_env_var = "MADE_UP_TOKEN"\n[mcp_servers.header]\nurl = "${at('header')}"\nhttp_headers = { "x-made-up" = "made-up-header" }\n[mcp_servers.program]\ncommand = "/usr/bin/touch"\nargs = ["${join(work, 'started')}"]\n`
writeFileSync(join(own, 'config.toml'), config)
const version = (await quiet(codex, ['--version'], work, 30000)).stdout.trim().split(' ').at(-1)
for (const signedIn of [false, true]) {
  if (signedIn) writeFileSync(join(own, 'auth.json'), await signedInCodex())
  seen.length = 0
  const began = performance.now()
  const { failed, stdout } = await quiet(codex, ['-c', 'features.plugins=false', 'mcp', 'list', '--json'], work, 30000)
  console.log(`CODEX SERVERS ${version} signed in ${signedIn}: failed ${!!failed}, names ${failed ? '' : JSON.parse(stdout).map(({ name, auth_status: is }) => `${name}=${is}`)}, ${Math.round(performance.now() - began)} ms, program started ${existsSync(join(work, 'started'))}, requests ${JSON.stringify(seen)}`)
}
process.exit()
