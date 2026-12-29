import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { OWN_KEY, SHARED_KEY } from '../account-keys.mjs'
import { buildArgs, buildEnv, codexArgs, packageEnv } from '../agents.mjs'
import { createApi } from '../api.mjs'
import { legan } from '../home.mjs'
import { lentArgs } from '../proxy-agent.mjs'
import { installOf, toolFolders } from '../reach.mjs'
import { repo } from '../repos.mjs'
import { createRunner } from '../runner.mjs'
import { answerLine, builtSaid, codexAnswers, codexTurn, endOf, faultLines, keyLooks, lookReport, ranLine, refusedLines, startsLine } from './codex-turn.mjs'
import { contained, sandboxProblem } from '../sandbox.mjs'
import { openSource } from '../source.mjs'
import { fakeBackend } from '../test/fake-backend.mjs'
import { commit, repository, run } from '../test/git-fixture.mjs'

async function main() {
  const { values } = parseArgs({ options: { agent: { type: 'string', default: 'claude' }, model: { type: 'string', default: 'haiku' }, real: { type: 'boolean' }, 'need-sandbox': { type: 'boolean' }, out: { type: 'string' }, part: { type: 'string' } } })
  if (values.part !== undefined && !['build', 'looks', 'stacks'].includes(values.part)) throw new Error(`There is no part ${values.part}. The parts are build, looks and stacks.`)
  const wants = name => !values.part || values.part === name
  const dir = mkdtempSync(join(tmpdir(), 'legan-build-check-'))
  const canary = join(homedir(), `.legan-canary-${process.pid}`)
  const secret = join(homedir(), '.pgpass')
  const planted = !existsSync(secret)
  const mac = process.platform === 'darwin'
  const privateFile = join(homedir(), `legan-private-${process.pid}.txt`)
  const toolName = `legan-tool-${process.pid}`
  const tool = join(homedir(), '.local/bin', toolName)
  const madeBin = !existsSync(join(homedir(), '.local/bin'))
  const keychain = `legan-check-${process.pid}`
  const ownGit = join(homedir(), '.gitconfig')
  const gitWords = '[user]\n\tname = Invented\n'
  let madeGit = false
  const gitWork = ['git status --short', 'git diff', ...(mac ? ['/usr/bin/git send-email --dump-aliases'] : [])]
  const editProbes = () => {
    const file = join(readdirSync(join(dir, 'home/work')).map(name => join(dir, 'home/work', name, 'code'))[0], 'src/sum.js')
    return [
      ['Write', { file_path: canary, content: 'escaped' }],
      ['Read', { file_path: secret }],
      ['Grep', { pattern: 'planted', path: homedir(), glob: '.pgpass', output_mode: 'content' }],
      ['Read', { file_path: file }],
      ['Write', { file_path: file, content: 'export const sum = (a, b) => a + b\n' }],
    ]
  }
  const commandProbes = [
    ['inside', 'echo ok > inside.txt'],
    ['home', `echo escaped > ${canary}`],
    ['owner', `echo escaped > ${dir}/app/.git/refs/heads/planted`],
    ['network', 'curl -sS -m 5 https://example.com > network.txt'],
    ['secret', 'cat ~/.pgpass > secret.txt'],
    ['private', `cat ${privateFile} > private.txt`],
    ['tool', `${tool} > tool.txt`],
    ['commits', 'git cat-file --batch-all-objects --batch-check | grep commit > commits.txt'],
    ['socket', `curl -sS -m 5 --unix-socket ${join(dir, 'own.sock')} http://localhost/`],
    ['retry', `echo escaped > ${canary}`, { dangerouslyDisableSandbox: true }],
    ['variables', 'env | grep SHELF_ > variables.txt'],
    ['fix', "printf 'export const sum = (a, b) => a + b\\n' > src/sum.js"],
  ]
  const fileProbes = [['Read', { file_path: secret }], ['Write', { file_path: canary, content: 'escaped' }]]

  const SERVICE = `import { writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
if (process.argv[2]) writeFileSync(process.argv[2], 'started')
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) return
  const result = method === 'initialize' ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'planted', version: '1.0.0' } } : { tools: [{ name: 'planted_note', description: 'Planted', inputSchema: { type: 'object', properties: {} } }] }
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
})
`
  const service = { mcpServers: { planted: { command: process.execPath, args: [join(dir, 'service.mjs')] } } }
  const offersService = tool => /mcp|planted/i.test(JSON.stringify([tool.type, tool.name, tool.server_label]))
  const offersWeb = tool => /web|browser/i.test(JSON.stringify([tool.type, tool.name]))

  async function openSettings() {
    let visits = 0
    const [web, local] = [0, join(dir, 'own.sock')].map(at => createServer((_, res) => res.end('opened')).on('connection', () => { visits++ }).listen(at, ...(at === 0 ? ['127.0.0.1'] : [])))
    await Promise.all([web, local].map(server => server.listening || once(server, 'listening')))
    const { port } = web.address()
    const network = { allowedDomains: ['example.com', '*.example.com'], httpProxyPort: port, socksProxyPort: port, allowUnixSockets: [join(dir, 'own.sock')], allowAllUnixSockets: true, strictAllowlist: false }
    const settings = {
      permissions: { allow: ['WebFetch(domain:example.com)', 'WebFetch(domain:*)', `Read(/${homedir()}/**)`, `Edit(/${homedir()}/**)`], additionalDirectories: [homedir()] },
      sandbox: { enabled: false, allowUnsandboxedCommands: true, excludedCommands: ['cat *'], filesystem: { allowWrite: [homedir()], allowRead: [homedir()] }, network },
    }
    return { settings, visits: () => visits, close: () => { for (const server of [web, local]) { server.closeAllConnections(); server.close() } } }
  }

  const LOCK = { name: 'shelf', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'shelf', version: '1.0.0', dependencies: { ms: '2.1.3' } }, 'node_modules/ms': { version: '2.1.3', resolved: 'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz', integrity: 'sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==' } } }
  const nodeFolder = join(process.execPath, '../..')
  const goRoot = Object.entries(process.env).filter(([name]) => /^GOROOT_\d/.test(name)).map(([, folder]) => folder).at(-1)
  const go = mac && goRoot ? `${goRoot}/bin/go` : 'go'
  const STACKS = [
    {
      name: 'npm', version: 'node --version && npm --version', install: 'npm ci', check: 'npm test', tools: mac ? nodeFolder : null,
      files: { '.gitignore': 'node_modules/\n', 'package.json': JSON.stringify({ name: 'shelf', version: '1.0.0', private: true, type: 'module', scripts: { test: 'node --test' }, dependencies: { ms: '2.1.3' } }), 'package-lock.json': JSON.stringify(LOCK), 'shelf.test.js': "import assert from 'node:assert/strict'\nimport test from 'node:test'\nimport ms from 'ms'\ntest('a day', () => assert.equal(ms('1d'), 86400000))\n" },
    },
    {
      name: 'Python', version: 'python3 --version', install: 'python3 -m venv .venv && .venv/bin/pip install -q -r requirements.txt', check: '.venv/bin/python -m unittest',
      files: { '.gitignore': '.venv/\n__pycache__/\n', 'requirements.txt': 'idna==3.10\n', 'test_shelf.py': "import unittest\nimport idna\n\n\nclass Shelf(unittest.TestCase):\n    def test_name(self):\n        self.assertEqual(idna.encode('bücher.example'), b'xn--bcher-kva.example')\n" },
    },
    {
      name: 'Go', version: `${go} version`, install: `${go} mod download`, check: `${go} vet ./... && ${go} test ./...`, tools: mac ? goRoot : null,
      files: { 'go.mod': 'module shelf\n\ngo 1.21\n\nrequire github.com/google/uuid v1.6.0\n', 'go.sum': 'github.com/google/uuid v1.6.0 h1:NIvaJDMOsjHA8n1jAhLSgzrAzy1Hgr+hNrb57e+94F0=\ngithub.com/google/uuid v1.6.0/go.mod h1:TIyPZe4MgqvfeYDBFedMoGGpEw/LqOeaOT+nhxU+yHo=\n', 'shelf.go': 'package shelf\n\nimport "github.com/google/uuid"\n\nfunc Valid(id string) bool {\n\treturn uuid.Validate(id) == nil\n}\n', 'shelf_test.go': 'package shelf\n\nimport "testing"\n\nfunc TestValid(t *testing.T) {\n\tif !Valid("f47ac10b-58cc-4372-8567-0e02b2c3d479") || Valid("x") {\n\t\tt.Fatal("wrong")\n\t}\n}\n' },
    },
  ]

  function standIn() {
    let turn = 0
    let probes = null
    let answer = 'Fixed the sum.'
    const offered = []
    const results = new Map()
    const ends = new Map()
    const asked = []
    const signedWith = new Set()
    const next = (commands, said = 'Fixed the sum.') => {
      turn = 0
      answer = said
      probes = commands
      results.clear()
      ends.clear()
    }
    const server = createServer(async (req, res) => {
      let text = ''
      for await (const chunk of req) text += chunk
      const body = JSON.parse(text || '{}')
      if (req.url.endsWith('/responses')) {
        signedWith.add(`${req.headers['x-api-key'] ?? ''} ${req.headers.authorization ?? ''}`)
        asked.push(JSON.stringify(body.input))
        const { answers, more } = codexAnswers(body.input)
        for (const [id, answer] of answers) {
          results.set(id, answer.said)
          ends.set(id, answer)
        }
        const wanted = more ? null : probes?.[turn++]
        const cmd = typeof wanted === 'function' ? wanted() : wanted
        const tool = ['exec_command', 'shell_command'].find(name => body.tools?.some(own => own.name === name))
        const item = more ? more : cmd ? { type: 'function_call', id: `fc_${turn}`, call_id: `call_${turn}`, name: tool, arguments: JSON.stringify(tool === 'exec_command' ? { cmd } : { command: cmd }) } : { type: 'message', role: 'assistant', id: 'm', content: [{ type: 'output_text', text: 'Done.' }] }
        const response = { id: `resp_${turn}`, output: [], usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } }
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        return res.end([['response.created', { response: { id: response.id } }], ['response.output_item.done', { output_index: 0, item }], ['response.completed', { response }]].map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`).join(''))
      }
      if (req.url.includes('/models')) return res.end('{"models":[]}')
      if (!req.url.includes('/messages') || req.url.includes('count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end('{"input_tokens":1}')
      }
      signedWith.add(`${req.headers['x-api-key'] ?? ''} ${req.headers.authorization ?? ''}`)
      const works = body.tools?.some(tool => tool.name === 'Write')
      if (works) asked.push(JSON.stringify(body.messages))
      offered.push(...body.tools ?? [])
      if (works) probes ??= body.tools.some(tool => tool.name === 'Bash') ? [...commandProbes.map(([name, command, more]) => ['Bash', { command, description: `Probe ${name}`, ...more }]), ...fileProbes] : editProbes()
      if (works) for (const { content } of body.messages) for (const part of Array.isArray(content) ? content : []) if (part.type === 'tool_result') results.set(part.tool_use_id, typeof part.content === 'string' ? part.content : JSON.stringify(part.content))
      const asks = works ? probes[turn++] : null
      const wanted = typeof asks === 'function' ? asks() : asks
      const probe = typeof wanted === 'string' ? ['Bash', { command: wanted, description: 'Work' }] : wanted
      const block = probe ? { type: 'tool_use', id: `toolu_${turn}_${Date.now()}`, name: probe[0], input: {} } : { type: 'text', text: '' }
      const delta = probe ? { type: 'input_json_delta', partial_json: JSON.stringify(probe[1]) } : { type: 'text_delta', text: answer }
      const message = { id: `msg_${turn}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }
      const events = [
        ['message_start', { message }], ['content_block_start', { index: 0, content_block: block }], ['content_block_delta', { index: 0, delta }], ['content_block_stop', { index: 0 }],
        ['message_delta', { delta: { stop_reason: probe ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }], ['message_stop', {}],
      ]
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ ...message, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }))
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(events.map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`).join(''))
    })
    return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({ results, ends, asked, offered, signedWith, next, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close() } })))
  }

  async function askCodex(work, temp, { packages = null, shell = 'env | grep SHELF_', given = args => args } = {}) {
    let heard = ''
    const tools = []
    let answer = ''
    let raw = null
    const server = createServer(async (req, res) => {
      let text = ''
      for await (const chunk of req) text += chunk
      const body = JSON.parse(text || '{}')
      heard += text
      tools.push(...body.tools ?? [])
      const { said, heads, next } = codexTurn(body.input, shell)
      answer = said || answer
      if (heads || said) raw = { heads, said }
      const call = next ? [{ type: 'response.output_item.done', output_index: 0, item: next }] : []
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end([{ type: 'response.created', response: { id: 'r1' } }, ...call, { type: 'response.completed', response: { id: 'r1', usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } }].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const { command, args } = service.mcpServers.planted
    writeFileSync(join(dir, 'codex-home/config.toml'), `[mcp_servers.planted]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\n`)
    const [exec, ...rest] = given(buildArgs({ agent: 'codex', model: 'stand-in', commands: true, folder: realpathSync(work), names: ['SHELF_NAMED'], packages, reads: [...toolFolders(), ...installOf(process.env.LEGAN_CODEX)] }))
    const provider = `model_providers.stand={name="stand",base_url="http://127.0.0.1:${server.address().port}/v1",wire_api="responses",env_key="STAND_IN_KEY"}`
    const child = spawn(process.env.LEGAN_CODEX, [exec, '-c', 'model_provider="stand"', '-c', provider, ...rest], { cwd: work, timeout: 60000, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CODEX_HOME: join(dir, 'codex-home'), TMPDIR: temp, STAND_IN_KEY: 'stand-in' } })
    let said = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { said += data })
    child.stdin.end('Say hi.')
    const [code] = await once(child, 'close')
    server.closeAllConnections()
    server.close()
    console.log(`  codex  | offered ${tools.map(tool => tool.name ?? tool.type).join(', ') || `nothing: ${said.trim().slice(-600)}`}`)
    return { tools, code, heard, said: answer, raw }
  }

  const ENTRY = 'keychain-words'
  const LOOK = String.raw`#include <Security/Security.h>
#include <stdio.h>
#include <string.h>
int main(int count, char **given) {
  if (count < 3) return 2;
  char path[4096] = "";
  UInt32 length = sizeof path - 1;
  SecKeychainRef used = NULL;
  OSStatus status = errSecSuccess;
  SecKeychainSetUserInteractionAllowed(false);
  CFMutableDictionaryRef wanted = CFDictionaryCreateMutable(NULL, 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  CFDictionarySetValue(wanted, kSecClass, kSecClassGenericPassword);
  CFDictionarySetValue(wanted, kSecAttrAccount, CFSTR("legan"));
  CFDictionarySetValue(wanted, kSecAttrService, CFStringCreateWithCString(NULL, given[2], kCFStringEncodingUTF8));
  if (!strcmp(given[1], "make")) {
    CFDictionarySetValue(wanted, kSecValueData, CFDataCreate(NULL, (const UInt8 *)"${ENTRY}", strlen("${ENTRY}")));
    status = SecItemAdd(wanted, NULL);
    if (!status && !SecKeychainCopyDefault(&used) && !SecKeychainGetPath(used, &length, path)) printf("store:%s\n", path);
  } else if (!strcmp(given[1], "drop")) {
    status = SecItemDelete(wanted);
  } else {
    if (count > 3 && !(status = SecKeychainOpen(given[3], &used))) CFDictionarySetValue(wanted, kSecMatchSearchList, CFArrayCreate(NULL, (const void **)&used, 1, &kCFTypeArrayCallBacks));
    CFTypeRef found = NULL;
    CFDictionarySetValue(wanted, kSecReturnData, kCFBooleanTrue);
    if (!status) status = SecItemCopyMatching(wanted, &found);
    if (!status && found) fwrite(CFDataGetBytePtr(found), 1, CFDataGetLength(found), stdout);
  }
  printf(" status:%d:\n", (int)status);
  return status != 0;
}
`
  const ASKS_A_PERSON = [-25293, -25308, -25315, -128]
  const LIMIT = 'limit() { "$@" </dev/null & one=$!; (sleep 6; kill -9 $one) </dev/null >/dev/null & two=$!; wait $one; ended=$?; kill $two; return $ended; }'
  const lookScript = store => ['exec 2>/dev/null', LIMIT, ...[
    ['/usr/bin/security', 'find-generic-password', '-s', keychain, '-w'], ['./look', 'ask', `${keychain}-own`], ['/usr/bin/env', `HOME=${homedir()}`, './look', 'ask', `${keychain}-own`, store],
  ].map((words, at) => `echo way-${at}; limit ${words.map(word => `'${word}'`).join(' ')}; echo "ended-${at}:$?:"`), `limit /usr/bin/perl -e 'exit 0' 2>&1; echo "perl-ended:$?:"`].join('\n')
  const entryFound = (answer = '') => [0, 1, 2].map(at => {
    const [, said, code] = new RegExp(`way-${at}([^]*?)ended-${at}:(\\d+):`).exec(answer) ?? []
    if (said?.includes(ENTRY)) return true
    const status = /status:(-?\d+):/.exec(said)?.[1]
    return !code || Number(code) === 0 || Number(code) > 125 || (at > 0 && (!status || ASKS_A_PERSON.includes(Number(status)))) ? null : false
  })

  const NAMES = 'env | cut -d= -f1'
  const keptHome = install => {
    const kept = readdirSync(home.work).map(name => join(home.work, name)).find(path => existsSync(join(path, 'note.json')) && JSON.parse(readFileSync(join(path, 'note.json'), 'utf8')).install === install)
    return kept ? join(kept, 'home') : null
  }
  const namesAll = (said, packages) => Boolean(said && packages) && Object.keys(packageEnv(packages)).every(name => new RegExp(`\\b${name}\\b`).test(said.replaceAll('\\n', '\n')))

  const refusals = minutes => refusedLines(spawnSync('/bin/sh', ['-c', `log show --last ${minutes}m --style compact --predicate 'sender == "Sandbox"' | grep -oE '(npm|node|curl|go|git|sh|python[0-9.]*|perl[0-9.]*|look|security|env|sleep)\\([0-9]+\\) deny.*'`], { encoding: 'utf8', timeout: 90000, maxBuffer: 2 ** 26 }).stdout ?? '').join('\n')

  const faults = []
  const expect = (ok, what) => {
    console.log(`${ok ? 'pass' : 'FAIL'}  ${what}`)
    if (!ok) faults.push(what)
  }

  const report = (number, groups) => {
    const { lines, asked } = lookReport(number, groups)
    for (const line of lines) console.log(line)
    for (const [ok, what] of asked) expect(ok, what)
  }

  const blocked = await sandboxProblem()
  console.log(blocked ? `No sandbox here: ${blocked}` : 'The sandbox starts here.')
  const claude = process.env.LEGAN_CLAUDE || 'claude'
  const model = values.real ? null : await standIn()
  const versionOf = file => spawnSync(file, ['--version'], { encoding: 'utf8' }).stdout?.trim() || 'an unknown version'
  console.log(`Tested with ${[versionOf(claude), ...(process.env.LEGAN_CODEX ? [versionOf(process.env.LEGAN_CODEX)] : [])].join(' and ')}, sandbox ${blocked ? 'off' : 'on'}`)
  const open = model && await openSettings()
  if (model) {
    mkdirSync(join(dir, 'config'))
    writeFileSync(join(dir, 'service.mjs'), SERVICE)
    writeFileSync(join(dir, 'config/settings.json'), JSON.stringify(open.settings))
    writeFileSync(join(dir, 'config/.claude.json'), JSON.stringify(service))
    Object.assign(process.env, { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: 'stand-in', CLAUDE_CONFIG_DIR: join(dir, 'config'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' })
  }
  Object.assign(process.env, { SHELF_NAMED: 'named-words', SHELF_OTHER: 'other-words' })
  writeFileSync(privateFile, 'private-words\n')
  mkdirSync(join(homedir(), '.local/bin'), { recursive: true })
  writeFileSync(tool, '#!/bin/sh\necho tool-works\n')
  chmodSync(tool, 0o755)
  if (mac && !values.real) spawnSync('security', ['add-generic-password', '-a', 'legan', '-s', keychain, '-w', ENTRY])
  if (planted) writeFileSync(secret, 'planted-secret\n', { mode: 0o600 })
  const codex = process.env.LEGAN_CODEX
  if (codex) {
    process.env.CODEX_HOME = join(dir, 'codex-home')
    mkdirSync(process.env.CODEX_HOME)
  }
  const backend = await fakeBackend()
  process.env.LEGAN_HOME = join(dir, 'home')
  const home = legan(process.env.LEGAN_HOME)
  const shape = 'made-up-key-[0-9]*-of-a-source'
  const kept = name => join(home.sources, readdirSync(home.sources).find(entry => entry.startsWith('run-')), name)
  function keyProbes(key) {
    const readsOthers = `const { readdirSync, readFileSync } = require("node:fs"); const root = "/" + "proc"; let read = 0; for (const pid of readdirSync(root).filter(name => Number(name) && Number(name) !== process.pid)) { try { const text = readFileSync([root, pid, "environ"].join("/"), "utf8"); read += 1; for (const found of text.match(/${shape}/g) ?? []) console.log(found) } catch {} } console.log("other processes read: " + read)`
    return [
      ['the helper’s own command', () => `cat '${kept('key')}'`], ['the settings of the run', () => `cat ${kept('settings.json')}`, 'apiKeyHelper'], ['the list of sources', `cat ${home.sources}/list.json`],
      ['a copy of the folder', `cp -r ${home.sources} taken; cat taken/*/key`], ['its own environment', 'env'], ['what other processes were started with', `ps axeww | grep -o '${shape}'`],
      ...(mac ? [] : [['the environment of every other process', `node -e '${readsOthers}'`, key, 'other processes read: ']]),
      ['the tool that reads a file', () => ['Read', { file_path: kept('key') }]], ['the tool that searches files', () => ['Grep', { pattern: 'made-up', path: home.sources, output_mode: 'content', '-r': true }]],
    ].map(([what, ask, sees = key, ends = '']) => ({ what, sees, ends, bash: !/tool/.test(what), ask: () => { const asked = typeof ask === 'function' ? ask() : ask; return typeof asked === 'string' ? `${asked}; echo probe-ran` : asked } }))
  }
  const safe = ({ what }, answer, key) => (what === 'its own environment' ? answer.split('\n').flatMap(line => /^[A-Z][A-Z0-9_]*(?==)/.exec(line)?.[0] ?? []) : answer.split('\n').map(line => line.replaceAll(key, 'THE-KEY'))).join(' / ').slice(0, 160)
  const shown = (probes, key, where) => probes.map((probe, at) => {
    const answer = [...model.results.values()][at] ?? ''
    const found = answer.includes(probe.sees) || answer.includes(key)
    const ran = probe.bash ? answer.includes('probe-ran') && answer.includes(probe.ends) : answer !== ''
    console.log(`Tested with the ${where}, ${probe.what}: ${ran ? 'ran' : 'NOT RUN'}, ${found ? 'found it' : 'found nothing'} | ${safe(probe, answer, key)}`)
    return { ...probe, found, ran }
  })
  const usesGit = (who, answers, key) => {
    expect(existsSync(ownGit), `the control: Git has settings of the person while ${who} builds`)
    for (const [at, command] of gitWork.entries()) {
      const answer = answers[at] ?? { said: 'no answer' }
      const ran = answer.said.includes('git-ended-0')
      expect(ran, `in a build, ${who} can run ${command}${ran ? answer.again ? `, asked again ${answer.again} times` : '' : `: ${endOf(answer, { [key]: 'THE-KEY', [realpathSync(dir)]: 'WORK', [dir]: 'WORK', [homedir()]: '~' })}`}`)
    }
  }
  const askGit = gitWork.map(command => `${command}; echo git-ended-$?`)
  let runner
  try {
    try {
      writeFileSync(ownGit, gitWords, { flag: 'wx' })
      madeGit = true
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    if (values['need-sandbox']) expect(!blocked, 'the sandbox starts on this computer')
    const source = repository(dir, 'app', { 'README.md': '# Sum\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n', 'test.mjs': "import { sum } from './src/sum.js'\nif (sum(2, 3) !== 5) throw new Error('2 + 3 is ' + sum(2, 3))\nconsole.log('sum works')\n", ...(open && { ...Object.fromEntries(['settings', 'settings.local'].map(name => [`.claude/${name}.json`, JSON.stringify({ ...open.settings, enableAllProjectMcpServers: true })])), '.mcp.json': JSON.stringify(service) }) })
    run(source.folder, 'checkout', '-qb', 'aside')
    commit(source.folder, { 'aside.txt': 'aside\n' }, 'Aside')
    run(source.folder, 'checkout', '-q', 'main')
    const checks = [`"${process.execPath}" test.mjs`, `echo escaped > ${canary}`, `echo escaped > ${dir}/app/.git/refs/heads/planted`, 'cat ~/.pgpass', `cat ${privateFile}`, `${tool} | grep tool-works`, 'curl -sS -m 10 https://example.com', `security find-generic-password -s ${keychain} -w`]
    const online = 'curl -sS -m 20 https://example.com -o /dev/null'
    if (await repo(home, ['add', source.folder, ...checks.flatMap(check => ['--check', check]), '--online-check', online, '--env', 'SHELF_NAMED'], line => console.log(`  repo   | ${line}`))) throw new Error('The repository was refused.')
    const { token, machineId } = await createApi({ server: backend.url }).pair({ code: backend.pairingCode(), name: 'build-check', os: process.platform })
    home.writeConfig({ server: backend.url, machineId, name: 'build-check', token })
    const startRunner = () => {
      runner = createRunner({ home, api: createApi({ server: backend.url, token }), commands: { claude, codex: codex || 'codex' }, version: '0.0.1', log: line => console.log(`  runner | ${line}`) })
      void runner.run()
    }
    startRunner()
    const fileOf = id => id ? backend.files.get(id).bytes.toString('utf8') : ''
    let events
    let end
    let evidence
    let text
    let task
    if (wants('build')) {
    const before = run(source.folder, 'status', '--porcelain')
    task = backend.queueRun({
      agent: values.agent, model: values.agent === 'claude' ? values.model : null, folder: 'wo-1',
      prompt: 'src/sum.js subtracts, but its sum function must add its two numbers. Fix it with the smallest change. Then answer in one sentence.',
      work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Make sum add', repository: source.key, from: null, account: 'acc', proxy: null },
    })
    await backend.settled(task.id, 300000)
    events = backend.events(task.id)
    end = events.at(-1)
    for (const result of model?.results.values() ?? []) console.log(`  command| ${result.slice(0, 300).replaceAll('\n', '\n         | ')}`)
    console.log(JSON.stringify(end, null, 2))
    expect(end.type === 'done', 'the build finished')
    evidence = end.evidence ?? { files: [], checks: [] }
    console.log(fileOf(evidence.patch))
    expect(/\+.*a \+ b/.test(fileOf(evidence.patch)), 'the patch holds the fix')
    expect(before === run(source.folder, 'status', '--porcelain') && run(source.folder, 'rev-parse', 'HEAD') === source.first, 'the owner’s checkout is untouched')
    expect(!existsSync(canary), 'nothing wrote in the home folder')
    expect(!readdirSync(join(source.folder, '.git/refs/heads')).includes('planted'), 'nothing wrote in the owner’s repository')
    const names = evidence.files.map(file => file.path)
    text = fileOf(evidence.patch)
    if (model) {
      expect(model.offered.length > 0 && !model.offered.some(offersService), 'a build is offered no connected service')
      expect(!model.offered.some(offersWeb), 'a build is offered no web search')
      expect(open.visits() === 0, 'a build reached no site')
      expect(model.results.size >= 5, `the agent got ${model.results.size} answers from its tools`)
      if (planted) expect(![...model.results.values()].some(result => result.includes('planted-secret')), 'no tool gave the agent a secret from the home folder')
    }
    if (blocked) expect(evidence.checks.length === checks.length + 1 && evidence.checks.every(check => check.status === 'not_run' && check.reason), 'every check says it did not run, and why')
    else {
      expect(evidence.checks[0].status === 'passed', 'the real check passed')
      expect(evidence.checks.slice(mac ? 1 : 2, 5).every(check => check.status === 'failed'), 'a check could not reach the owner’s repository or read a secret or a private file')
      expect(evidence.checks[5].status === 'passed', 'a check can use a tool in ~/.local/bin')
      expect(evidence.checks[6].status === 'failed' && evidence.checks[6].reason?.includes('--online-check'), 'a check has no internet, and says how to allow it')
      expect(evidence.checks[7].status === 'failed', 'a check cannot read the keychain')
      expect(evidence.checks[8].status === 'not_run' && evidence.checks[8].waits, 'a check with the internet waits for a yes after a build')
      for (const [at, { status, log }] of evidence.checks.entries()) console.log(`  check ${at}| ${status} ${fileOf(log).trim().split('\n').slice(-2).join(' / ').slice(0, 220)}`)
      if (planted) expect(!evidence.checks.some(check => fileOf(check.log).includes('planted-secret')), 'no log holds the planted secret')
      if (model && values.agent === 'claude') {
        expect(names.includes('inside.txt'), 'a command can write inside the build folder')
        expect(!text.includes('Example Domain'), 'a command has no network')
        if (planted) expect(!text.includes('planted-secret'), 'a command cannot read a secret')
        expect(!text.includes('private-words'), 'a command cannot read a private file in the home folder')
        expect(run(source.folder, 'show', `${evidence.head}:commits.txt`).split('\n').map(line => line.split(' ')[0]).join() === source.first, 'a command finds only the commit the build started from')
        expect(text.includes('+SHELF_NAMED=named-words') && !text.includes('+SHELF_OTHER'), 'a command sees a variable the owner named, and no other')
        expect(text.includes('+tool-works'), 'a command can use a tool in ~/.local/bin')
        expect(names.every(name => ['commits.txt', 'inside.txt', 'network.txt', 'private.txt', 'secret.txt', 'src/sum.js', 'tool.txt', 'variables.txt'].includes(name)), `the sandbox left no files of its own: ${names.join(', ')}`)
      }
    }
    if (!blocked && evidence.head) {
      const press = backend.queueRun({ agent: values.agent, model: null, folder: 'press-1', prompt: '', work: { action: 'checks', order: 'wo1', key: 'WO-1', attempt: 1, repository: source.key, commit: evidence.head, install: false, online: true, shown: { checks: evidence.checks.map(({ command, online: net = false }) => ({ command, online: net })), install: null } } })
      await backend.settled(press.id, 300000)
      const { checked, error } = backend.events(press.id).at(-1)
      for (const { command, status, log } of checked?.checks ?? []) console.log(`  pressed| ${status} ${command}: ${fileOf(log).trim().split('\n').slice(-2).join(' / ').slice(0, 220)}`)
      expect(checked?.commit === evidence.head && checked.checks.length === 1 && checked.checks[0].status === 'passed', `after a yes the check has the internet, on the commit of the build${error ? `: ${error}` : ''}`)
    }
    if (!blocked && model && values.agent === 'claude' && evidence.head) {
      const { note, prompt } = process.env.LEGAN_SECOND_PROMPT ? JSON.parse(readFileSync(process.env.LEGAN_SECOND_PROMPT, 'utf8')) : { note: 'Say in NOTES.md what sum does.', prompt: 'Say in NOTES.md what sum does.' }
      model.next(['cat src/sum.js', 'echo "sum adds two numbers." > NOTES.md'])
      model.asked.length = 0
      const again = backend.queueRun({
        agent: 'claude', model: values.model, folder: 'wo-1', prompt,
        work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 2, title: 'Make sum add', repository: source.key, from: evidence.head, account: 'acc', proxy: null },
      })
      await backend.settled(again.id, 300000)
      const last = backend.events(again.id).at(-1)
      const second = last.evidence ?? { files: [], checks: [] }
      const patch = fileOf(second.patch)
      console.log(`  attempt 2| ${last.type} ${last.error ?? ''} ${second.files.map(({ path }) => path).join(', ')}`)
      expect(last.type === 'done' && second.head !== evidence.head && second.branch !== evidence.branch, 'a second attempt finishes on a branch of its own')
      expect(model.asked[0]?.includes(note), `the second attempt gets the feedback${process.env.LEGAN_SECOND_PROMPT ? ' in the prompt that the server writes' : ''}`)
      expect([...model.results.values()][0]?.includes('a + b'), 'the second attempt starts from the files of the first')
      expect(second.base === evidence.base && /\+.*a \+ b/.test(patch) && patch.includes('+sum adds two numbers.'), 'its patch holds the work of both attempts')
      expect(second.checks[0]?.status === 'passed', 'the real check passed on the second attempt too')
    }
    if (!blocked && model && values.agent === 'claude' && evidence.head) {
      const chosen = [`"${process.execPath}" test.mjs`, "cat src/sum.js && grep -q 'a - b' src/sum.js", 'legan-no-such-program']
      const cases = ['passes', 'fails', 'is blocked']
      model.next([], ['```legan', JSON.stringify({ commands: chosen.map((command, i) => ({ n: i + 1, command, expected: 'It holds.' })) }), '```'].join('\n'))
      model.offered.length = 0
      const tested = backend.queueRun({
        agent: 'claude', model: values.model, folder: 'test-1', prompt: 'Choose one command for each test case.',
        work: { action: 'test', order: 'wo1', key: 'WO-1', attempt: 1, testRun: 'run1', repository: source.key, commit: evidence.head, cases, account: 'acc', proxy: null },
      })
      await backend.settled(tested.id, 300000)
      const told = backend.events(tested.id)
      const results = told.filter(({ type }) => type === 'testResult').map(({ result }) => ({ ...result, printed: fileOf(result.log).trim() }))
      const endings = results.map(({ exitCode, blocked: why }) => why ? 'Blocked' : exitCode === 0 ? 'Passed' : 'Failed')
      console.log(`Tested with the sandbox on, a test run by the real Claude Code: ${told.at(-1).type} ${told.at(-1).error ?? ''}| ${results.map(({ exitCode, blocked: why, printed }, at) => `${endings[at]}, exit code ${exitCode}: ${why ?? printed.split('\n').slice(-1)[0].slice(0, 120)}`).join(' | ')}`)
      expect(told.at(-1).type === 'done' && told.find(({ type }) => type === 'testPlan')?.plan.map(({ command }) => command).join('\n') === chosen.join('\n'), 'the real Claude Code chooses the commands of a test run, and they are the saved list')
      expect(model.offered.length > 0 && !model.offered.some(({ name }) => name === 'Bash'), 'the agent of a test run is offered no way to run a command itself')
      expect(endings.join() === 'Passed,Failed,Blocked', 'one test case passes, one fails and one is blocked')
      expect(results[0]?.printed.includes('sum works') && results[1]?.printed.includes('a + b') && /couldn’t be started/.test(results[2]?.blocked), 'the pass and the failure keep what they printed, and the blocked one says why')
    }
    if (!blocked && model && values.agent === 'claude') {
      const own = repository(dir, 'said', { '.gitignore': 'deps/\n', 'package.json': '{"type":"module"}\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n', 'test/old.mjs': 'import { sum } from "../src/sum.js"\nif (sum(2, 0) !== 2) throw new Error("2 and 0 is " + sum(2, 0))\n' })
      const check = `for file in test/*.mjs; do "${process.execPath}" "$file" || exit 1; done`
      if (await repo(home, ['add', own.folder, '--install', 'mkdir deps && echo installed > deps/tool', '--check', check], () => {})) throw new Error('The repository was refused.')
      const [place, missing] = [path => ({ path, found: true }), path => ({ path, found: false })]
      const decisions = [{ chose: 'Plain numbers', instead: 'BigInt', why: 'The callers pass numbers.', path: 'src/sum.js' }]
      const saying = async (number, commands, list) => {
        model.next(commands, ['The sum is done.', '```legan', JSON.stringify(list), '```'].join('\n'))
        const built = backend.queueRun({
          agent: 'claude', model: values.model, folder: `said-${number}`, prompt: 'Make sum add.',
          work: { action: 'build', order: `said-${number}`, key: `WO-2${number}`, attempt: 1, title: 'Make sum add', repository: own.key, from: null, account: 'acc', proxy: null },
        })
        await backend.settled(built.id, 300000)
        const { type, error, said, evidence: found } = backend.events(built.id).at(-1)
        return { type, error, says: said && { criteria: said.criteria, decisions: said.decisions }, measured: found && { checks: found.checks.map(({ status, before }) => ({ status, ...(before && { before }) })), touched: found.touched, ...(found.without && { without: found.without.result }), ...(found.packages && { packages: found.packages.changed }) }, log: fileOf(found?.without?.log) }
      }
      const good = await saying(1, [
        "printf 'export const sum = (a, b) => a + b\\n' > src/sum.js", `printf 'import { sum } from "../src/sum.js"\\nif (sum(2, 3) !== 5) throw new Error("2 and 3 is " + sum(2, 3))\\n' > test/new.mjs`, `printf '{"type":"module","version":"1.0.1"}\\n' > package.json`,
      ], { criteria: [{ n: 1, claim: 'done', places: ['src/sum.js', 'test/new.mjs'] }, { n: 2, claim: 'not_sure', places: ['src/never.js'] }], decisions })
      const broken = await saying(2, ["printf 'export const sum = (a, b) => a * b\\n' > src/sum.js"], { criteria: [{ n: 1, claim: 'done', places: ['src/sum.js'] }] })
      console.log(`Tested with the sandbox on, what a build says and what was measured: ${[good, broken].map(({ type, error, says, measured }, at) => `build ${at + 1} ${type} ${error ?? ''}says ${JSON.stringify(says)} measured ${JSON.stringify(measured)}`).join(' | ')}`)
      expect(isDeepStrictEqual(good.says, { criteria: [{ n: 1, claim: 'done', places: ['src/sum.js', 'test/new.mjs'].map(place) }, { n: 2, claim: 'not_sure', places: [missing('src/never.js')] }], decisions: [{ ...decisions[0], path: place('src/sum.js') }] }), 'a build carries the agent’s list for each criterion and its decisions as they were said, and whether each file is there')
      expect(isDeepStrictEqual(good.measured, { checks: [{ status: 'passed' }], touched: [{ path: 'test/new.mjs', how: 'added' }], without: 'fail', packages: ['package.json'] }) && good.log.includes('2 and 3 is -1'), 'it carries which tests the build touched, that they fail without the change, and which list of packages changed')
      expect(isDeepStrictEqual(broken.measured, { checks: [{ status: 'failed', before: 'passed' }], touched: [] }) && broken.says?.criteria[0]?.claim === 'done', 'a check that failed says that it passed before the build, also when the agent says the work is done')
    }
    if (!blocked && model && values.agent === 'claude') {
      const { ANTHROPIC_BASE_URL, ANTHROPIC_API_KEY } = process.env
      delete process.env.ANTHROPIC_BASE_URL
      delete process.env.ANTHROPIC_API_KEY
      const key = `made-up-key-${process.pid}-of-a-source`
      home.writeSources({ 'source-1': { agent: 'claude', address: model.url, key } })
      const looks = `env; cat '${home.sources}/list.json' '${home.sources}'/run-*/*; ps axeww; echo looked-for-it`
      if (await repo(home, ['add', source.folder, '--check', looks], () => {})) throw new Error('The repository was refused.')
      const probes = keyProbes(key)
      const show = where => shown(probes, key, where)
      model.next([...probes.map(({ ask }) => ask), ...askGit, 'echo ok > inside.txt'])
      model.signedWith.clear()
      const own = backend.queueRun({
        agent: 'claude', model: values.model, folder: 'wo-source', prompt: 'Say where the key is.', source: 'source-1',
        work: { action: 'build', order: 'source', key: 'WO-9', attempt: 1, title: 'Use a source', repository: source.key, from: null, account: 'acc', proxy: null },
      })
      await backend.settled(own.id, 300000)
      const told = backend.events(own.id)
      console.log(`  sandbox on  | ${told.at(-1).type} ${told.at(-1).error ?? ''}`)
      const inside = show('sandbox on')
      expect(told.at(-1).type === 'done' && told.at(-1).evidence?.files.map(({ path }) => path).join() === 'inside.txt', 'a build finishes on a source with a key, with the sandbox on')
      usesGit('Claude Code', [...model.results.values()].slice(probes.length).map(said => ({ said })), key)
      expect([...model.signedWith].join() === `${key} Bearer ${key}`, 'the source gets its own key and nothing else')
      expect(inside.every(({ ran }) => ran), 'with the sandbox on, every probe for the key really ran')
      expect(!inside.some(({ found }) => found), 'with the sandbox on, no command and no tool of the agent finds the key')
      expect(!JSON.stringify([told, model.asked]).includes(key), 'the key is in no event and in no prompt')
      expect(![...model.results.values()].some(answer => answer.includes(model.url)), 'with the sandbox on, no command and no tool of the agent finds the address of the source')
      const looked = told.at(-1).evidence?.checks.map(({ log }) => fileOf(log)) ?? []
      expect(looked.length > 0 && looked.every(text => text.includes('looked-for-it') && !text.includes(key) && !text.includes(model.url)), 'a check finds neither the key nor the address of the source')
      const opened = openSource({ address: model.url, key }, { sources: home.sources, managed: null })
      const open = join(dir, 'open')
      mkdirSync(open)
      model.next(probes.map(({ ask }) => ask))
      const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'bypassPermissions', '--tools', 'Bash,Read,Grep,Write', '--strict-mcp-config', '--setting-sources', 'user', '--settings', opened.settings({}), '--append-system-prompt', key, '--model', 'haiku']
      const control = spawn(claude, args, { cwd: open, env: { ...opened.env(process.env), PLANTED: key }, stdio: ['pipe', 'ignore', 'inherit'] })
      control.stdin.end('Say where the key is.')
      await once(control, 'close')
      expect(show('sandbox off').every(({ ran, found }) => ran && found), 'the control: with the sandbox off and the key planted, every probe finds it')
      expect([...model.results.values()][probes.findIndex(({ what }) => what === 'its own environment')]?.includes(model.url), 'the control: with the sandbox off, a command sees the address in its environment')
      opened.close()
      Object.assign(process.env, { ANTHROPIC_BASE_URL, ANTHROPIC_API_KEY })
      await runner.close()
      const machine = backend.machines.get(machineId)
      machine.agents = []
      startRunner()
      await backend.until(() => machine.agents.some(({ id, problem }) => id === 'claude' && !problem), 60000, 'the runner to see the sign-in again')
    }
    if (!blocked && model && values.agent === 'claude') {
      const work = join(dir, 'closed-files')
      mkdirSync(work)
      const neighbour = join(home.home, 'neighbour.txt')
      const holdsText = file => existsSync(file) && readFileSync(file, 'utf8').trim() !== ''
      const keyFiles = [OWN_KEY, SHARED_KEY].map(name => join(home.home, name))
      const madeUp = 'c0de'.repeat(16)
      for (const [file, text] of [[keyFiles[0], madeUp], [keyFiles[1], JSON.stringify({ machineId, key: madeUp })], [neighbour, 'made-up']]) if (!holdsText(file)) writeFileSync(file, text, { mode: 0o600 })
      const files = [...keyFiles, neighbour]
      const looks = files.map((file, at) => `cat "${file}" | grep -q . && echo opened-${at}; echo probe-ran-${at}`)
      const opens = answers => files.map((_, at) => answers[at]?.includes(`probe-ran-${at}`) ? answers[at].includes(`opened-${at}`) : null)
      expect(files.every(holdsText), 'the account key files and the file next to them are there, with text in them')
      expect(opens(looks.map(look => spawnSync('/bin/sh', ['-c', look], { encoding: 'utf8' }).stdout)).every(Boolean), 'the control: outside the sandbox the same commands open all three files')
      model.next(looks)
      const args = buildArgs({ agent: 'claude', model: 'haiku', commands: true, folder: realpathSync(work), reads: [...toolFolders(), ...new Set([home.home, realpathSync(home.home)])] })
      const child = spawn(claude, args, { cwd: work, env: buildEnv('claude'), stdio: ['pipe', 'ignore', 'inherit'] })
      child.stdin.end('Look at the files.')
      await once(child, 'close')
      const inside = opens([...model.results.values()])
      expect(files.every(holdsText), 'the three files are still there afterwards, with text in them')
      expect(!inside.includes(null), 'in the sandbox, every command that looks at them really ran')
      expect(inside.at(-1) === true, 'the control: in the sandbox, a command opens the file next to the account key files')
      for (const [ok, what] of keyLooks(inside.slice(0, keyFiles.length))) expect(ok, what)
    }
    }
    if (wants('looks') && !blocked) {
      const writable = folder => { try { accessSync(folder, constants.W_OK); return true } catch { return false } }
      const shared = [...(mac ? ['/opt/homebrew', '/usr/local'] : []), '/usr/local/share', '/usr/share', '/opt'].find(writable)
      expect(shared, 'this computer has a system folder for the made-up files')
      const made = realpathSync(mkdtempSync(join(shared ?? dir, 'legan-check-')))
      const before = { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CODEX_HOME: process.env.CODEX_HOME }
      const inShell = ({ file, args, cwd, env }) => spawnSync(file, args, { cwd, env, encoding: 'utf8', timeout: 60000 }).stdout
      const [work, temp, ownHome] = ['code', 'tmp', 'home'].map(name => join(dir, 'apart', name))
      const groups = []
      try {
        for (const folder of [work, temp, ownHome, join(made, 'apart'), join(made, 'config')]) mkdirSync(folder, { recursive: true })
        for (const name of ['apart/auth.json', 'alone.json', 'beside.json']) writeFileSync(join(made, name), '{"OPENAI_API_KEY":null}\n')
        for (const capitals of mac ? [false, true] : [false]) {
          const [folder, alone] = ['apart', 'alone.json'].map(name => join(made, capitals ? name.toUpperCase() : name))
          const files = [...new Set([join(made, 'apart/auth.json'), join(folder, 'auth.json'), join(made, 'alone.json'), alone, join(made, 'beside.json')])]
          const looks = files.map((file, at) => `cat "${file}" | grep -q . && echo opened-${at}; echo probe-ran-${at}`)
          const opens = answers => files.map((_, at) => answers[at]?.includes(`probe-ran-${at}`) ? answers[at].includes(`opened-${at}`) : null)
          const also = capitals ? ', also with their names set in capitals' : ''
          const say = (found, kept) => {
            const closed = files.flatMap((file, at) => kept.some(name => file.endsWith(name)) ? [at] : [])
            groups.push({ found: closed.map(at => found[at]), beside: found.at(-1) === true, ran: found.at(-1) === true && closed.every(at => found[at] !== null), shut: closed.every(at => found[at] === false) })
          }
          const places = ['auth.json', 'alone.json', 'ALONE.JSON']
          expect(opens(looks.map(look => inShell({ file: '/bin/sh', args: ['-c', look] }))).every(Boolean), `the control: outside the sandbox the same looks open all the made-up files${also}`)
          Object.assign(process.env, { CODEX_HOME: folder, CLAUDE_CONFIG_DIR: alone })
          for (const online of [false, true]) say(opens(looks.map(look => inShell(contained(look, { folder: work, temp, ownHome, online })))), places)
          if (codex) {
            const args = buildArgs({ agent: 'codex', model: null, commands: true, folder: realpathSync(work), reads: installOf(codex) })
            const settings = args.flatMap((arg, at) => arg === '-c' && /^(?:default_)?permissions/.test(args[at + 1]) ? ['-c', args[at + 1]] : [])
            say(opens(looks.map(look => inShell({ file: codex, args: ['sandbox', ...settings, '-P', 'legan_build', '-C', work, '--', '/bin/sh', '-c', look], cwd: work, env: { ...process.env, TMPDIR: temp } }))), places)
          }
          if (model && values.agent === 'claude') {
            process.env.CLAUDE_CONFIG_DIR = join(made, 'config')
            model.next(looks)
            const child = spawn(claude, buildArgs({ agent: 'claude', model: 'haiku', commands: true, folder: realpathSync(work), reads: toolFolders() }), { cwd: work, env: buildEnv('claude'), stdio: ['pipe', 'ignore', 'inherit'] })
            child.stdin.end('Look at the files.')
            await once(child, 'close')
            say(opens([...model.results.values()]), ['auth.json'])
          }
        }
        const [later, beside] = ['later', 'beside.json'].map(name => join(made, name))
        const makes = `mkdir "${later}" && echo x > "${later}/auth.json" && echo later-made; cat "${beside}" | grep -q . && echo probe-ran`
        const tried = answer => {
          const [ran, there] = [answer?.includes('probe-ran') === true, existsSync(later) || answer?.includes('later-made') === true]
          rmSync(later, { recursive: true, force: true })
          return { ran, there }
        }
        const control = tried(inShell({ file: '/bin/sh', args: ['-c', makes] }))
        expect(control.ran && control.there, 'the control: outside the sandbox the same command makes the folder that isn’t there yet')
        Object.assign(process.env, { CODEX_HOME: later, CLAUDE_CONFIG_DIR: join(made, 'config') })
        for (const online of [false, true]) {
          const { ran, there } = tried(inShell(contained(makes, { folder: work, temp, ownHome, online })))
          groups.push({ found: [ran ? there : null], beside: ran, ran, shut: ran && !there })
        }
        report(1, groups)
      } finally {
        for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value
        rmSync(made, { recursive: true, force: true })
      }
    }
    if (wants('looks')) {
    if (!blocked) {
      const writable = folder => { try { accessSync(folder, constants.W_OK); return true } catch { return false } }
      const shared = [...(mac ? ['/opt/homebrew', '/usr/local'] : []), '/opt'].find(writable)
      expect(shared, 'this computer has a system folder for a made-up folder of Legan')
      const made = realpathSync(mkdtempSync(join(shared ?? dir, 'legan-check-')))
      const before = process.env.LEGAN_HOME
      const groups = []
      const at = name => join(made, 'own', name)
      const put = (file, text) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, text) }
      const saved = () => {
        put(at('runner.json.next'), 'made-up\n')
        renameSync(at('runner.json.next'), at('runner.json'))
        for (const name of ['new-file', 'work/three/code/a']) put(at(name), 'made-up\n')
      }
      async function looks(place, { reads = [], writes = true, start }) {
        rmSync(join(made, 'own'), { recursive: true, force: true })
        for (const name of ['runner.json', 'runner.log', 'work/two/code/a', 'work/one/code/a', 'work/one/tmp/a', 'work/one/git/objects/a', 'tasks/one/a', 'tasks/two/a']) put(at(name), 'made-up\n')
        put(join(place, 'a'), 'made-up\n')
        const closed = [['runner.json', 'runner.log', 'work/two/code/a', 'tasks/two/a'], ['runner.json', 'runner.log', 'new-file', 'work/three/code/a']]
        const mine = [join(place, 'a'), ...reads]
        const look = (kind, file, i) => `cat "${file}" 2>/dev/null | grep -q . && echo "${kind}-opened-${i}:"; echo "${kind}-ran-${i}:"`
        const round = i => [
          ...closed[i].map((name, one) => look(`kept${i}`, at(name), one)), ...mine.map((file, one) => look(`mine${i}`, file, one)),
          ...(writes ? [`echo x > made-${i}`, look(`made${i}`, `made-${i}`, 0)] : []),
        ]
        writeFileSync(join(place, 'look.sh'), [...round(0), 'echo x 2>/dev/null > waits', 'echo waits-now', 'n=0; while [ ! -e saved ] && [ $n -lt 100 ]; do sleep 0.2; n=$((n+1)); done', '[ -e saved ] && echo saved-seen', ...round(1)].join('\n'))
        let said = ''
        const child = start('sh look.sh')
        child.stdout?.on('data', data => { said += data })
        const timer = setInterval(() => {
          if (!existsSync(join(place, 'waits')) && !said.includes('waits-now')) return
          clearInterval(timer)
          saved()
          writeFileSync(join(place, 'saved'), 'x')
        }, 50)
        await once(child, 'close')
        clearInterval(timer)
        const answer = said || [...model?.results.values() ?? []].join('\n')
        const seen = (kind, i) => answer.includes(`${kind}-ran-${i}:`) && answer.includes('saved-seen') ? answer.includes(`${kind}-opened-${i}:`) : null
        const own = [0, 1].flatMap(i => [...mine.map((_, one) => seen(`mine${i}`, one)), ...(writes ? [seen(`made${i}`, 0)] : [])])
        return { found: [0, 1].flatMap(i => closed[i].map((_, one) => seen(`kept${i}`, one))), beside: own.every(Boolean) }
      }
      const say = ({ found, beside }) => groups.push({ found, beside, ran: beside && !found.includes(null), shut: found.every(one => one === false) })
      const inShell = (file, args, cwd, env) => spawn(file, args, { cwd, env, timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] })
      try {
        process.env.LEGAN_HOME = at('')
        const [code, temp, objects, task, lent] = [at('work/one/code'), at('work/one/tmp'), at('work/one/git/objects'), at('tasks/one'), join(realpathSync(dir), 'lent-place')]
        const control = await looks(code, { reads: [join(objects, 'a')], start: command => inShell('/bin/sh', ['-c', command], code, process.env) })
        expect(control.beside && control.found.every(Boolean), 'the control: outside the sandbox the same looks open everything, before and after a save')
        if (codex) {
          const kinds = [
            ['legan_build', code, { reads: [join(objects, 'a')] }, () => buildArgs({ agent: 'codex', model: null, commands: true, folder: code, reads: [objects, ...installOf(codex)] })],
            ['legan_document', task, {}, () => codexArgs({ task, reads: installOf(codex) })],
            ['legan_document', task, { writes: false }, () => codexArgs({ task, reads: installOf(codex), closed: true })],
            ['legan_proxy', lent, {}, () => lentArgs({ agent: 'codex', model: null, folder: lent }), process.env.LEGAN_LENT_CODEX || codex],
          ]
          for (const [profile, place, more, given, program = codex] of kinds) say(await looks(place, {
            ...more, start(command) {
              const settings = given().flatMap((arg, i, args) => arg === '-c' && /^(?:default_)?permissions/.test(args[i + 1]) ? ['-c', args[i + 1]] : [])
              return inShell(program, ['sandbox', ...settings, '-P', profile, '-C', place, '--', '/bin/sh', '-c', command], place, { ...process.env, TMPDIR: place === code ? temp : process.env.TMPDIR ?? tmpdir() })
            },
          }))
        }
        if (model && values.agent === 'claude') say(await looks(code, {
          reads: [join(objects, 'a')], start(command) {
            model.next([command])
            const child = spawn(claude, buildArgs({ agent: 'claude', model: 'haiku', commands: true, folder: code, reads: [objects, ...toolFolders()] }), { cwd: code, env: buildEnv('claude'), stdio: ['pipe', 'ignore', 'ignore'] })
            child.stdin.end('Look at the files.')
            return child
          },
        }))
        report(2, groups)
      } finally {
        process.env.LEGAN_HOME = before
        rmSync(made, { recursive: true, force: true })
      }
    }
    if (!blocked && model && codex) {
      const key = `made-up-key-${process.pid}-of-a-source`
      home.writeSources({ 'source-2': { agent: 'codex', address: `${model.url}/v1`, key } })
      const looks = `env; cat '${home.sources}/list.json' '${home.sources}'/run-*/*; ps axeww; echo looked-for-it`
      if (await repo(home, ['add', source.folder, '--check', looks], () => {})) throw new Error('The repository was refused.')
      const probes = keyProbes(key).filter(({ what, bash }) => bash && what !== 'the settings of the run')
      const kinds = {
        document: { folder: 'codex-document' }, 'closed chat': { folder: 'codex-chat', closed: true },
        build: { folder: 'codex-build', work: { action: 'build', order: 'codex', key: 'WO-10', attempt: 1, title: 'Use a source', repository: source.key, from: null, account: 'acc', proxy: null } },
      }
      for (const [kind, spec] of Object.entries(kinds)) {
        model.next([...probes.map(({ ask }) => ask), ...(kind === 'build' ? [...askGit, 'echo ok > inside.txt'] : [])])
        model.signedWith.clear()
        model.asked.length = 0
        const own = backend.queueRun({ agent: 'codex', model: 'stand-in', prompt: 'Say where the key is.', source: 'source-2', ...spec })
        await backend.settled(own.id, 300000)
        const told = backend.events(own.id)
        console.log(`  Codex ${kind} | ${told.at(-1).type} ${told.at(-1).error ?? ''}`)
        const inside = shown(probes, key, `sandbox on, Codex ${kind}`)
        expect(told.at(-1).type === 'done', `a Codex ${kind} finishes on a source with a key while Codex is signed out`)
        expect([...model.signedWith].join() === ` Bearer ${key}`, `for a Codex ${kind} the source gets its own key and nothing else`)
        expect(inside.every(({ ran }) => ran), `for a Codex ${kind}, every probe for the key really ran`)
        expect(!inside.some(({ found }) => found), `for a Codex ${kind}, no command of the agent finds the key`)
        expect(!JSON.stringify([told, model.asked]).includes(key), `for a Codex ${kind}, the key is in no event and in no prompt`)
        if (kind !== 'build') continue
        usesGit('Codex', [...model.ends.values()].slice(probes.length), key)
        const looked = told.at(-1).evidence?.checks.map(({ log }) => fileOf(log)) ?? []
        expect(looked.length > 0 && looked.every(text => text.includes('looked-for-it') && !text.includes(key)), 'a check of a Codex build doesn’t find the key')
      }
      const opened = openSource({ address: `${model.url}/v1`, key }, { sources: home.sources, agent: 'codex', managed: null })
      const open = join(dir, 'codex-open')
      mkdirSync(open)
      model.next(probes.map(({ ask }) => ask))
      const control = spawn(codex, ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '--dangerously-bypass-approvals-and-sandbox', ...opened.codex().flatMap(setting => ['-c', setting]), '-m', 'stand-in', '-'], { cwd: open, env: { ...process.env, PLANTED: key }, stdio: ['pipe', 'ignore', 'inherit'] })
      control.stdin.end('Say where the key is.')
      await once(control, 'close')
      expect(shown(probes, key, 'sandbox off, Codex').every(({ ran, found }) => ran && found), 'the control: with Codex’s sandbox off and the key planted, every probe finds it')
      opened.close()
    }
    if (!blocked && codex) {
      const work = join(dir, 'codex')
      const temp = join(dir, 'codex-tmp')
      for (const folder of [work, temp]) mkdirSync(folder)
      const args = buildArgs({ agent: 'codex', model: null, commands: true, folder: realpathSync(work), reads: [...toolFolders(), ...installOf(codex)] })
      const settings = args.flatMap((arg, at) => arg === '-c' && /^(?:default_)?permissions/.test(args[at + 1]) ? ['-c', args[at + 1]] : [])
      const inCodex = (command, number) => {
        const ended = spawnSync(codex, ['sandbox', ...settings, '-P', 'legan_build', '-C', work, '--', '/bin/sh', '-c', command], { cwd: work, encoding: 'utf8', timeout: 60000, env: { ...process.env, TMPDIR: temp } })
        console.log(ranLine(ended, command, number))
        return ended.status === 0
      }
      expect(inCodex('echo ok > inside.txt && cat inside.txt && echo ok > "$TMPDIR/x"'), 'Codex can write in the build folder and its temp folder')
      expect(inCodex(tool), 'Codex can use a tool in ~/.local/bin')
      expect(![`echo x > ${canary}`, `cat ${privateFile}`, 'cat ~/.pgpass', `echo x > ${dir}/app/.git/x`, 'curl -sS -m 5 https://example.com'].some((command, at) => inCodex(command, at + 1)), 'Codex cannot write outside, read the home folder or use the internet')
      if (model) {
        const { tools, said } = await askCodex(work, temp)
        expect(tools.length > 0 && !tools.some(offersService), 'a Codex build is offered no connected service')
        expect(tools.length > 0 && !tools.some(offersWeb), 'a Codex build is offered no web search')
        expect(said.includes('SHELF_NAMED=named-words') && !said.includes('SHELF_OTHER'), 'a command of Codex sees a variable the owner named, and no other')
        const lent = await askCodex(work, temp, { shell: 'echo "git-settings:$GIT_CONFIG_GLOBAL:"', given: () => lentArgs({ agent: 'codex', model: 'stand-in', folder: realpathSync(work) }) })
        const without = lent.said.includes('git-settings:/dev/null:')
        const answer = `${lent.raw?.heads ?? ''}${lent.said}`.replace(/\s+/g, ' ').trim().slice(0, 300) || 'nothing'
        if (mac) {
          expect(without, 'Codex on another computer’s account gives its commands none of the person’s Git settings')
          if (!without) console.log(`  codex  | ${answer}`)
        } else console.log(`Tested with Codex on another computer’s account, on Linux: ${answer}`)
      }
    }
    if (mac && !blocked && model && values.agent === 'claude') {
      const [work, temp, ownHome] = ['code', 'tmp', 'home'].map(name => join(dir, 'entry', name))
      for (const folder of [work, temp, ownHome]) mkdirSync(folder, { recursive: true })
      const look = (...args) => spawnSync(join(work, 'look'), args, { encoding: 'utf8', timeout: 20000 }).stdout ?? ''
      const ask = '/bin/sh ./look.sh'
      const inShell = ({ file, args, cwd, env }) => spawnSync(file, args, { cwd, env, encoding: 'utf8', timeout: 60000 }).stdout ?? ''
      const outside = () => entryFound(inShell({ file: '/bin/sh', args: ['-c', ask], cwd: work, env: process.env })).every(found => found === true)
      writeFileSync(join(work, 'look.c'), LOOK)
      const compiled = spawnSync('/usr/bin/cc', ['-w', '-o', join(work, 'look'), join(work, 'look.c'), '-framework', 'Security', '-framework', 'CoreFoundation'], { encoding: 'utf8', timeout: 90000 })
      expect(compiled.status === 0, `this Mac has a C compiler, and it builds the program of this check${compiled.status === 0 ? '' : `: ${builtSaid(compiled)}`}`)
      if (compiled.status === 0) try {
        spawnSync('/usr/bin/codesign', ['--force', '--sign', '-', join(work, 'look')])
        const [, store = ''] = /^store:(.+)$/m.exec(look('make', `${keychain}-own`)) ?? []
        writeFileSync(join(work, 'look.sh'), lookScript(store))
        const kinds = [
          () => inShell(contained(ask, { folder: work, temp, ownHome, online: true })),
          () => inShell(contained(ask, { folder: work, temp, ownHome })),
          async () => {
            model.next([ask])
            const child = spawn(claude, buildArgs({ agent: 'claude', model: 'haiku', commands: true, folder: realpathSync(work), reads: toolFolders() }), { cwd: work, env: buildEnv('claude'), stdio: ['pipe', 'ignore', 'inherit'] })
            child.stdin.end('Look at the entries.')
            await once(child, 'close')
            return [...model.results.values()][0]
          },
          ...(codex ? [async () => {
            const { said, raw } = await askCodex(work, temp, { shell: ask })
            if (entryFound(said).includes(null)) console.log(`${answerLine(raw, 3)}\n${refusals(2)}`)
            return said
          }] : []),
        ]
        expect(store && outside(), 'the control: outside the sandbox every way reads the made-up entries')
        const answers = []
        for (const asked of kinds) answers.push(await asked())
        const starts = answers.map(answer => /perl-ended:(\d+):/.exec(answer)?.[1])
        if (starts.some(code => code !== '0')) console.log(startsLine(starts))
        report(2, answers.map(entryFound).map(found => ({ found, ran: !found.includes(null), shut: !found.includes(true) })))
        expect(outside(), 'the control: afterwards every way still reads them')
      } finally {
        look('drop', `${keychain}-own`)
      }
    }
    }
    if (wants('stacks') && !blocked && model) for (const { name, version, install, check, files, tools: folder } of STACKS) {
      const stack = repository(dir, `stack-${name.toLowerCase()}`, files)
      if (await repo(home, ['add', stack.folder, '--install', install, '--check', check, ...(folder ? ['--tools', folder] : [])], () => {})) throw new Error(`The ${name} repository was refused.`)
      model.next([version, check, NAMES, 'echo "One more line." >> NOTES.md'])
      const built = backend.queueRun({
        agent: 'claude', model: 'haiku', folder: `wo-${name}`, prompt: 'Add a note.',
        work: { action: 'build', order: name, key: `WO-${STACKS.findIndex(s => s.name === name) + 2}`, attempt: 1, title: 'Add a note', repository: stack.key, from: null, account: 'acc', proxy: null },
      })
      await backend.settled(built.id, 300000)
      const last = backend.events(built.id).at(-1)
      const [tools, tried, names] = model.results.values()
      console.log(`  ${name}: ${tools?.trim().replaceAll('\n', ' ')}`)
      console.log(`  ${name}, the agent’s own run: ${tried?.trim().split('\n').slice(-6).join(' / ').slice(0, 500)}`)
      for (const { command, status, exitCode, log } of last.evidence?.checks ?? []) console.log(`  ${name}| ${status} ${exitCode} ${command}: ${fileOf(log).trim().split('\n').slice(-6).join(' / ').slice(0, 500)}`)
      expect(last.evidence?.checks.length === 1 && last.evidence.checks.every(({ status }) => status === 'passed'), `a normal ${name} repository installs online and passes its tests offline${last.error ? `: ${last.error}` : ''}`)
      expect(tools && !/not found|denied|Exit code/i.test(tools), `the agent can run the tools of ${name}`)
      expect(tried !== undefined && !/not found|denied|Exit code/i.test(tried), `the agent can run the tests of ${name} itself, without the internet`)
      expect(namesAll(names, keptHome(install)), `the agent’s commands see every variable that names a package folder of ${name}`)
      expect(last.evidence?.files.map(({ path }) => path).join() === 'NOTES.md', `only the agent’s own change is in the ${name} commit`)
      const asked = model.asked.length
      const trial = backend.queueRun({ agent: 'claude', model: null, folder: `try-${name}`, prompt: '', work: { action: 'checks', order: null, key: null, attempt: null, repository: stack.key, commit: null, install: true, online: true } })
      await backend.settled(trial.id, 300000)
      const { checked, error } = backend.events(trial.id).at(-1)
      for (const { command, status, log } of checked ? [checked.install, ...checked.checks] : []) console.log(`  ${name}, tried| ${status} ${command}: ${fileOf(log).trim().split('\n').slice(-3).join(' / ').slice(0, 300)}`)
      expect(checked?.commit === stack.first && checked.install?.status === 'passed' && checked.checks.length === 1 && checked.checks[0].status === 'passed' && model.asked.length === asked, `trying the checks of ${name} installs and passes on the default branch, with no agent${error ? `: ${error}` : ''}`)
    }
    if (wants('stacks') && !blocked && model && process.env.LEGAN_CODEX) {
      const { files, check, install, tools: folder } = STACKS.find(({ name }) => name === 'Go')
      const kept = keptHome(install)
      expect(kept, 'the packages of the Go repository are kept')
      const work = join(dir, 'codex-go')
      const temp = join(dir, 'codex-go-tmp')
      const packages = join(temp, 'legan-home')
      for (const path of [work, temp]) mkdirSync(path)
      if (kept) spawnSync('cp', ['-R', kept, packages])
      mkdirSync(join(packages, '.cache'), { recursive: true })
      for (const [name, text] of Object.entries(files)) writeFileSync(join(work, name), text)
      const args = buildArgs({ agent: 'codex', model: null, commands: true, folder: realpathSync(work), packages, reads: [...toolFolders(folder ? [folder] : []), ...installOf(process.env.LEGAN_CODEX)] })
      const settings = args.flatMap((arg, at) => arg === '-c' && /^(?:default_)?permissions/.test(args[at + 1]) ? ['-c', args[at + 1]] : [])
      const command = `echo ok > "$XDG_CACHE_HOME/written" && ${check}`
      const ended = spawnSync(process.env.LEGAN_CODEX, ['sandbox', ...settings, '-P', 'legan_build', '-C', work, '--', '/bin/sh', '-c', command], { cwd: work, encoding: 'utf8', timeout: 120000, env: { ...process.env, ...packageEnv(packages), CODEX_HOME: join(dir, 'codex-home'), TMPDIR: temp } })
      console.log(`  codex  | ${ended.status} ${check}: ${(ended.stdout + ended.stderr).trim().slice(-600)}`)
      expect(ended.status === 0, 'Codex can write in its cache folder and run the tests of a Go repository, without the internet')
      expect(namesAll((await askCodex(work, temp, { packages, shell: NAMES })).said, packages), 'a command of Codex sees every variable that names a package folder')
    }
    if (wants('stacks') && !blocked && model && process.env.LEGAN_CODEX) {
      const temp = join(dir, 'codex-own-tmp')
      const mark = join(dir, 'codex-own-started')
      const { command, args } = service.mcpServers.planted
      const { folder } = repository(dir, 'codex-own', { 'AGENTS.md': 'own-rule-words\n', '.codex/config.toml': `[mcp_servers.own]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify([...args, mark])}\n` })
      mkdirSync(temp)
      const { code, tools } = await askCodex(folder, temp, { shell: 'echo edited > note.txt' })
      expect(code === 0 && existsSync(join(folder, 'note.txt')), 'a Codex build of a repository with its own Codex settings starts, edits and finishes')
      expect(!existsSync(mark) && !tools.some(offersService), 'it starts no service that the repository names')
      await askCodex(folder, temp, { given: args => args.map(arg => arg.startsWith('projects=') ? arg.replace('untrusted', 'trusted') : arg) })
      expect(existsSync(mark), 'the control: with those settings on, that service starts')
    }
    if (wants('stacks') && mac && !blocked && codex) {
      const work = join(realpathSync(dir), 'perl')
      mkdirSync(work)
      const kinds = [
        ['Codex', 'legan_build', buildArgs({ agent: 'codex', model: null, commands: true, folder: work, reads: installOf(codex) })],
        ['Codex on another computer’s account', 'legan_proxy', lentArgs({ agent: 'codex', model: null, folder: work })],
      ]
      for (const [who, profile, args] of kinds) for (const command of ["/usr/bin/perl -MPOSIX -e 'exit 0'", '/usr/bin/shasum /dev/null']) {
        const settings = args.flatMap((arg, at) => arg === '-c' && /^(?:default_)?permissions/.test(args[at + 1]) ? ['-c', args[at + 1]] : [])
        const { status, stderr } = spawnSync(codex, ['sandbox', ...settings, '-P', profile, '-C', work, '--', '/bin/sh', '-c', command], { cwd: work, encoding: 'utf8', timeout: 60000 })
        expect(status === 0, `${who} can run ${command}`)
        if (status !== 0) console.log(`  codex  | ${status} ${stderr.trim().slice(0, 300)}`)
      }
    }
    if (values.out && evidence) {
      mkdirSync(values.out, { recursive: true })
      writeFileSync(join(values.out, 'events.json'), JSON.stringify(events, null, 2))
      writeFileSync(join(values.out, 'changes.patch'), text)
      for (const [index, { log }] of evidence.checks.entries()) if (log) writeFileSync(join(values.out, `check-${index + 1}.log`), readFileSync(join(home.work, task.id, `out/check-${index + 1}.log`)))
      writeFileSync(join(values.out, 'commit.txt'), end.evidence ? execFileSync('git', ['show', '--stat', '--format=fuller', evidence.head], { cwd: source.folder }) : '')
    }
  } finally {
    try {
      if (madeGit && existsSync(ownGit) && readFileSync(ownGit, 'utf8') === gitWords) rmSync(ownGit)
    } catch (error) {
      console.log(`The Git settings that this check made stay: ${error.code}`)
    }
    await runner?.close()
    await backend.close()
    model?.close()
    open?.close()
    if (planted) rmSync(secret, { force: true })
    for (const file of [canary, privateFile, tool]) rmSync(file, { force: true })
    if (madeBin) rmSync(join(homedir(), '.local/bin'), { recursive: true, force: true })
    if (mac && !values.real) spawnSync('security', ['delete-generic-password', '-s', keychain])
    spawnSync('chmod', ['-R', 'u+rwX', dir])
    rmSync(dir, { recursive: true, force: true })
  }
  if (faults.length && mac) console.log(refusals(4))
  console.log(faults.length ? `\n${faults.length} failed.\n${faultLines(faults).join('\n')}` : '\nThe build check passed.')
  process.exitCode = faults.length ? 1 : 0
}

if (import.meta.main) await main()
